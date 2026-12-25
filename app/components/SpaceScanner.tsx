"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useIdea } from "../state/IdeaContext";
import { apiPath } from "@/lib/apiPath";
import { itemKey, type SketchPt, type SketchShape, type Spot, type SpotDetail } from "@/lib/spaceScan";
import SpaceSketch from "./SpaceSketch";

// 공간 모드 (라이브): 하고 싶은 일 → 카메라 화면 하나에서 끝난다.
//
//  1. 보고 싶은 곳을 비추고 화면을 톡 = "AI야, 이 장면 봐" 신호.
//  2. 그 장면을 /api/space-spots 로 보낸다(이름+위치만, 3~5초).
//     그동안 빛줄기가 화면을 훑는다.
//  3. 결과가 오면 사물 위에 하얀 점이 하나씩 뜬다.
//  4. 손이 움직여도 점이 따라간다: 톡 했던 장면과 지금 화면을 작은 흑백
//     축소본으로 비교해 얼마나 옮겨졌는지(평행 이동) 계산한다. 많이
//     벗어나면 점을 숨기고, 다시 돌아오면 보인다. 진짜 AR이 아니라서
//     가까이 다가가거나 폰을 돌리면 어긋날 수 있다.
//  5. 점을 누르면 그 주변을 잘라 /api/space-detail 로 재질·쓰임새를 받는다.
//
// 사진은 메모리에만 두고 닫으면 버린다.

const MAX_SCENES = 8;
const MAX_INFLIGHT = 2;
const TRACK_MS = 120;
const FW = 96; // 추적용 축소본 (정밀)
const FH = 72;
const CW = 48; // 추적용 축소본 (거친 탐색)
const CH = 36;
const MIN_OVERLAP = 0.45; // 장면이 지금 화면과 이만큼은 겹쳐야 비교
// 맞춰 본 뒤 남은 차이가 그 장면 자체 대비(contrast)의 이 비율을 넘으면
// "그 장면이 아님". 합성 테스트: 진짜 겹침 ≤0.26, 전혀 다른 곳 ≈0.43.
const LOST_RATIO = 0.35;
const FULL_SEARCH_EVERY_MS = 700;
const DEDUPE_DIST = 0.07; // 같은 이름의 점이 이보다 가까우면 하나만
const FOUND_SHOW_MS = 2500;
const GUIDE_KEY = "spaceLiveGuideSeen3";
// 찾은 것이 이만큼 모이고 읽는 중인 장면이 없으면 AI가 먼저 아이디어를 낸다(한 번).
const AUTO_SUGGEST_MIN = 6;
// 그 뒤로 이만큼 더 찾으면 "새로 찾은 것으로 다시 제안"을 띄운다.
const RESUGGEST_GAIN = 4;

type Thumbs = { fine: Int16Array; coarse: Int16Array; contrast: number };
type Scene = {
  id: number;
  dataUrl: string;
  thumbs: Thumbs;
  status: "reading" | "done" | "error";
  spots: Spot[];
  doneAt: number;
  error?: string;
  // 사진첩에서 고른 사진: 카메라 화면과 추적하지 않고 크게 보기에서만 점을 띄운다.
  album?: boolean;
};
type TrackState = { cx: number; cy: number; sx: number; sy: number; ok: boolean; lastFull: number };
type Placed = {
  key: string;
  sceneId: number;
  spot: Spot;
  px: number;
  py: number;
  delay: number;
};
type Selected = { sceneId: number; spot: Spot };
// 스케치를 그릴 장면 상자가 지금 화면 어디에 있는지(추적으로 옮긴 위치).
type SceneBox = { left: number; top: number; w: number; h: number; ok: boolean };
type SketchState = { shapes: SketchShape[] } | "loading" | "error";
type PinPos = {
  key: string;
  name: string;
  px: number;
  py: number;
  exact: boolean;
  off: boolean;
  angle: number;
};
// 카메라 작업대 조각: 점 통째로, 또는 점의 특성 하나.
type TrayPiece = { key: string; ref: string; sceneId: number; spot: Spot; trait?: string };
// 해결책(AI) 또는 조합(작업대) 결과 하나. uses = 재료로 쓰는 점 ref.
type Result = {
  title: string;
  summary: string;
  steps: string[];
  uses: string[];
  core?: string[];
  principle?: string;
  need?: string;
  cause?: string;
  effect?: string;
  buy: string[];
  caution: string;
  tag?: string; // 재료 상관없이: 확실 · 간단 · 발상
};
// have = 찾은 재료로, free = 재료 상관없이
type Scope = "have" | "free";
type Results = {
  kind: "solve" | "combine";
  status: "loading" | "done" | "error";
  goalUsed: string;
  label: string;
  list: Result[];
  error?: string;
  auto?: boolean; // 주제 없이 둘러볼 때 AI가 먼저 만든 제안
  at?: number;
  flavor?: Flavor | null;
  scope?: Scope;
  hint?: string; // 해결 조건·사고확장에서 고른 방향
  // 찾은 재료로는 안 될 때 그 이유(재료 상관없는 결과에 함께 보여 준다)
  noFit?: string;
};
type Partner = { ref: string; why: string; idea: string };
// 해결 조건: 재료보다 먼저 세우는 원리 방향
type NeedCond = { id: string; name: string; science: string; criteria: string[]; materials: string[]; found: string[] };
type Angle = { field: string; borrow: string; idea: string };
// 하고 싶은 일이 없을 때 제안 종류. null = 섞어서.
type Flavor = "invent" | "fix" | "play" | "space";
const FLAVORS: { id: Flavor | null; label: string }[] = [
  { id: null, label: "골고루" },
  { id: "invent", label: "만들기·발명" },
  { id: "fix", label: "생활 문제 해결" },
  { id: "play", label: "놀이·선물" },
  { id: "space", label: "공간 꾸미기" },
];

const refOf = (sceneId: number, spot: Spot) => `${sceneId}:${spot.id}`;

const GOAL_EXAMPLES = [
  "재택근무할 책상 자리를 만들고 싶어",
  "좁은 부엌에서 홈카페를 하고 싶어",
  "이 방에서 영상 촬영을 하고 싶어",
];

// ── 화면 비교(추적) ────────────────────────────────────────

function grayZeroMean(
  src: CanvasImageSource,
  canvas: HTMLCanvasElement,
): Int16Array | null {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const n = canvas.width * canvas.height;
  const out = new Int16Array(n);
  let sum = 0;
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    const g = (data[i] * 3 + data[i + 1] * 6 + data[i + 2]) / 10;
    out[j] = g;
    sum += g;
  }
  // 자동 노출로 밝기가 바뀌어도 비교되게 평균을 뺀다.
  const mean = Math.round(sum / n);
  for (let j = 0; j < n; j++) out[j] -= mean;
  return out;
}

// 지금 화면 cur[p] ≈ 장면 scene[p + (sx,sy)] 일 때의 평균 차.
function meanDiff(
  cur: Int16Array,
  scene: Int16Array,
  w: number,
  h: number,
  sx: number,
  sy: number,
): number {
  const x0 = Math.max(0, -sx);
  const x1 = Math.min(w, w - sx);
  const y0 = Math.max(0, -sy);
  const y1 = Math.min(h, h - sy);
  const area = (x1 - x0) * (y1 - y0);
  if (x1 <= x0 || y1 <= y0 || area < MIN_OVERLAP * w * h) return Infinity;
  let s = 0;
  for (let y = y0; y < y1; y++) {
    const ro = y * w;
    const rs = (y + sy) * w + sx;
    for (let x = x0; x < x1; x++) s += Math.abs(cur[ro + x] - scene[rs + x]);
  }
  return s / area;
}

function track(
  cur: Thumbs,
  scene: Thumbs,
  near: { cx: number; cy: number } | null,
): { cx: number; cy: number; sx: number; sy: number; diff: number } {
  // 거친 탐색: 직전 위치 근처만, 놓쳤으면 넓게.
  const rx = near ? 6 : Math.floor(CW * 0.45);
  const ry = near ? 6 : Math.floor(CH * 0.45);
  const bx = near?.cx ?? 0;
  const by = near?.cy ?? 0;
  let best = { cx: 0, cy: 0, d: Infinity };
  for (let dy = by - ry; dy <= by + ry; dy++) {
    for (let dx = bx - rx; dx <= bx + rx; dx++) {
      const d = meanDiff(cur.coarse, scene.coarse, CW, CH, dx, dy);
      if (d < best.d) best = { cx: dx, cy: dy, d };
    }
  }
  if (!Number.isFinite(best.d)) return { cx: 0, cy: 0, sx: 0, sy: 0, diff: Infinity };
  // 정밀: 두 배 해상도에서 ±2.
  let fine = { x: best.cx * 2, y: best.cy * 2, d: Infinity };
  for (let dy = best.cy * 2 - 2; dy <= best.cy * 2 + 2; dy++) {
    for (let dx = best.cx * 2 - 2; dx <= best.cx * 2 + 2; dx++) {
      const d = meanDiff(cur.fine, scene.fine, FW, FH, dx, dy);
      if (d < fine.d) fine = { x: dx, y: dy, d };
    }
  }
  return { cx: best.cx, cy: best.cy, sx: fine.x / FW, sy: fine.y / FH, diff: fine.d };
}

// ── 사진 ─────────────────────────────────────────────────

function captureJpeg(v: HTMLVideoElement): string | null {
  const long = Math.max(v.videoWidth, v.videoHeight);
  if (!long) return null;
  const scale = Math.min(1, 1024 / long);
  const c = document.createElement("canvas");
  c.width = Math.round(v.videoWidth * scale);
  c.height = Math.round(v.videoHeight * scale);
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(v, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.72);
}

// 점 주변을 잘라 자세히 보기용으로.
function cropAround(dataUrl: string, x: number, y: number): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const side = Math.round(Math.min(img.width, img.height) * 0.5);
      const cx = Math.min(Math.max(x * img.width - side / 2, 0), img.width - side);
      const cy = Math.min(Math.max(y * img.height - side / 2, 0), img.height - side);
      const out = 448;
      const c = document.createElement("canvas");
      c.width = out;
      c.height = out;
      const ctx = c.getContext("2d");
      if (!ctx) return resolve(null);
      ctx.drawImage(img, cx, cy, side, side, 0, 0, out, out);
      resolve(c.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

// 사진첩 파일 → 긴 변 1024px JPEG + 썸네일용 캔버스.
function loadAlbumImage(file: File): Promise<{ dataUrl: string; canvas: HTMLCanvasElement } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const long = Math.max(img.naturalWidth, img.naturalHeight);
      if (!long) return resolve(null);
      const scale = Math.min(1, 1024 / long);
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * scale);
      c.height = Math.round(img.naturalHeight * scale);
      const ctx = c.getContext("2d");
      if (!ctx) return resolve(null);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      resolve({ dataUrl: c.toDataURL("image/jpeg", 0.72), canvas: c });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

function cameraErrorText(err: unknown): string {
  if (typeof window !== "undefined" && !window.isSecureContext) {
    return "카메라는 https 주소에서만 켜져요.";
  }
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError") return "카메라 권한을 허용해 주세요.";
  if (name === "NotFoundError") return "이 기기에서 카메라를 찾지 못했어요.";
  if (name === "NotReadableError") return "다른 앱이 카메라를 쓰고 있어요.";
  return "카메라를 켜지 못했어요.";
}

// ── 작은 조각들 ───────────────────────────────────────────

function GuideStep({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent-blue/20 text-[12px] font-semibold text-accent-blue">
        {n}
      </span>
      <span>
        <span className="font-semibold">{title}</span>
        <br />
        <span className="text-text-secondary">{children}</span>
      </span>
    </li>
  );
}

function SpotDot({
  p,
  selected,
  lit,
  num,
  bare,
  onSelect,
}: {
  p: Placed;
  selected: boolean;
  lit: boolean;
  num?: number;
  // 스케치가 이미 글로 가리키는 점: 이름표 없이 누를 자리만
  bare?: boolean;
  onSelect: () => void;
}) {
  const cond = p.spot.kind === "cond";
  if (bare && !selected) {
    return (
      <button
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
        aria-label={p.spot.name}
        className="absolute z-10 h-8 w-8"
        style={{
          left: p.px,
          top: p.py,
          transform: "translate(-50%, -50%)",
          transition: "left 0.12s linear, top 0.12s linear",
        }}
      />
    );
  }
  if (lit && !selected) {
    // 해결책 재료 / 작업대에 올린 점: 파랗게 빛나고, 작업대 순번이 있으면 숫자.
    return (
      <button
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
        className="absolute z-10 flex flex-col items-center"
        style={{
          left: p.px,
          top: p.py,
          transform: "translate(-50%, -50%)",
          transition: "left 0.12s linear, top 0.12s linear",
        }}
      >
        <span className="relative flex h-6 w-6 items-center justify-center">
          <span className="absolute inset-0 animate-ping rounded-full bg-accent-blue/60" />
          <span className="relative flex h-5 w-5 items-center justify-center rounded-full bg-accent-blue text-[10px] font-bold text-black ring-2 ring-white">
            {num ?? ""}
          </span>
        </span>
        <span className="mt-1 max-w-[10rem] truncate rounded-full bg-accent-blue px-2 py-0.5 text-[11px] font-semibold text-black">
          {p.spot.name}
        </span>
      </button>
    );
  }
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      className="absolute flex flex-col items-center"
      style={{
        left: p.px,
        top: p.py,
        transform: "translate(-50%, -50%)",
        animation: `spotin 0.35s ease-out ${p.delay}ms both`,
        transition: "left 0.12s linear, top 0.12s linear",
      }}
    >
      <span
        className={
          cond
            ? `h-3.5 w-3.5 rounded-full border-2 border-white bg-black/30 ${selected ? "ring-2 ring-accent-blue" : ""}`
            : `h-3 w-3 rounded-full bg-white shadow-[0_0_0_3px_rgba(0,0,0,0.35)] ${selected ? "ring-2 ring-accent-blue" : ""}`
        }
      />
      <span
        className={`mt-1 max-w-[9rem] truncate rounded-full px-2 py-0.5 text-[11px] ${
          selected ? "bg-accent-blue text-black" : "bg-black/60 text-white"
        }`}
      >
        {p.spot.name}
      </span>
    </button>
  );
}

// 찾은 것 칩 줄: 최신이 앞. 누르면 그 물건을 화면에 다시 띄운다.
function FoundChips({
  items,
  conds,
  selectedKey,
  onPick,
}: {
  items: { sceneId: number; spot: Spot }[];
  conds: { sceneId: number; spot: Spot }[];
  selectedKey: string | null;
  onPick: (sel: { sceneId: number; spot: Spot }) => void;
}) {
  const all = [...[...items].reverse(), ...conds];
  return (
    <div className="flex gap-1.5 overflow-x-auto pb-0.5">
      {all.map((x) => {
        const key = `${x.sceneId}:${x.spot.id}`;
        const on = key === selectedKey;
        const cond = x.spot.kind === "cond";
        return (
          <button
            key={key}
            onClick={(e) => {
              e.stopPropagation();
              onPick(x);
            }}
            className={`shrink-0 rounded-full px-3 py-1.5 text-[12px] font-medium ${
              on
                ? "bg-accent-blue text-black"
                : cond
                  ? "border border-white/50 bg-black/40 text-white"
                  : "bg-white/90 text-black"
            }`}
          >
            {cond ? `${x.spot.name} · ${x.spot.detail}` : x.spot.name}
          </button>
        );
      })}
    </div>
  );
}

// ── 본체 ─────────────────────────────────────────────────

export default function SpaceScanner({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { apiHeaders } = useIdea();

  const [phase, setPhase] = useState<"goal" | "live">("goal");
  const [goal, setGoal] = useState("");
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [placed, setPlaced] = useState<Placed[]>([]);
  const [lostReading, setLostReading] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [flash, setFlash] = useState(0);
  const [guideOpen, setGuideOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [details, setDetails] = useState<Record<string, SpotDetail | "loading" | "error">>({});
  const [now, setNow] = useState(() => Date.now());
  // 눈여겨볼 점들(고른 점 하나, 또는 해결책 재료들)이 지금 화면 어디쯤인지.
  // exact=false면 추적을 놓쳐서 마지막으로 알던 위치로 "대략" 찍은 것.
  const [pins, setPins] = useState<PinPos[]>([]);
  const [photoScene, setPhotoScene] = useState<number | null>(null);
  // 고칠 곳: 사용자가 정한 장면. 다른 장면의 물건은 가져다 쓰는 재료가 된다.
  const [targetScene, setTargetScene] = useState<number | null>(null);
  // 해결책 두 갈래(있는 재료로 / 재료 상관없이)를 오갈 때 다시 부르지 않게.
  const resultsCacheRef = useRef<{ have?: Results; free?: Results; noFit?: string }>({});
  // 작업대에 하나만 올렸을 때 그와 맞물릴 짝 추천(기준 조각 key별).
  const [partners, setPartners] = useState<{ key: string; status: "loading" | "done" | "error"; list: Partner[] } | null>(
    null,
  );
  // 해결 조건 시트: 문제 → 원리 방향과 만족 조건(재료는 부가).
  const [needs, setNeeds] = useState<{
    goal: string;
    status: "loading" | "done" | "error";
    list: NeedCond[];
    error?: string;
  } | null>(null);
  const [needsOpen, setNeedsOpen] = useState(false);
  // 조건에 맞는 물건을 마지막으로 맞춰 본 때의 찾은 개수
  const matchedCountRef = useRef(0);
  // 조건별 사고확장(다른 분야에서 빌린 관점)
  const [angles, setAngles] = useState<Record<string, { status: "loading" | "done" | "error"; list: Angle[] }>>({});
  const [tray, setTray] = useState<TrayPiece[]>([]);
  const [combineMode, setCombineMode] = useState(false);
  const [results, setResults] = useState<Results | null>(null);
  const [resultsOpen, setResultsOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [goalEdit, setGoalEdit] = useState<string | null>(null);
  // 해결책 스케치: 결과별(results.at:번호) 그림, 그 장면 상자 위치
  const [sketches, setSketches] = useState<Record<string, SketchState>>({});
  const [sketchBox, setSketchBox] = useState<SceneBox | null>(null);
  const sketchSceneRef = useRef<number | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  // 추적 루프가 읽는 "눈여겨볼 점들"
  const focusRef = useRef<Selected[]>([]);
  const autoRanRef = useRef(false);
  const suggestedCountRef = useRef(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fineCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const coarseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scenesRef = useRef<Scene[]>([]);
  const tracksRef = useRef<Map<number, TrackState>>(new Map());
  const queueRef = useRef<Scene[]>([]);
  const inflightRef = useRef(0);
  const goalRef = useRef(goal);
  const sessionRef = useRef(0);

  scenesRef.current = scenes;
  goalRef.current = goal;

  const resetAll = useCallback(() => {
    sessionRef.current += 1;
    setPhase("goal");
    setScenes([]);
    setPlaced([]);
    setLostReading(false);
    setCamError(null);
    setGuideOpen(false);
    setListOpen(false);
    setSelected(null);
    setDetails({});
    setPins([]);
    setPhotoScene(null);
    setTargetScene(null);
    resultsCacheRef.current = {};
    setPartners(null);
    setNeeds(null);
    setNeedsOpen(false);
    setAngles({});
    setTray([]);
    setCombineMode(false);
    setResults(null);
    setResultsOpen(false);
    setActiveIdx(null);
    setGoalEdit(null);
    setSketches({});
    setSketchBox(null);
    sketchSceneRef.current = null;
    autoRanRef.current = false;
    suggestedCountRef.current = 0;
    tracksRef.current = new Map();
    queueRef.current = [];
    inflightRef.current = 0;
  }, []);

  useEffect(() => {
    if (!open) resetAll();
  }, [open, resetAll]);

  const thumbsOf = useCallback((src: CanvasImageSource): Thumbs | null => {
    if (!fineCanvasRef.current) {
      const f = document.createElement("canvas");
      f.width = FW;
      f.height = FH;
      fineCanvasRef.current = f;
      const c = document.createElement("canvas");
      c.width = CW;
      c.height = CH;
      coarseCanvasRef.current = c;
    }
    const fine = grayZeroMean(src, fineCanvasRef.current!);
    const coarse = grayZeroMean(src, coarseCanvasRef.current!);
    if (!fine || !coarse) return null;
    let sum = 0;
    for (let i = 0; i < fine.length; i++) sum += Math.abs(fine[i]);
    return { fine, coarse, contrast: Math.max(1, sum / fine.length) };
  }, []);

  const updateScene = (id: number, patch: Partial<Scene>) => {
    const next = scenesRef.current.map((s) => (s.id === id ? { ...s, ...patch } : s));
    scenesRef.current = next;
    setScenes(next);
  };

  // ── 장면 보내기 (최대 2개씩) ──────────────────────────────
  const pump = useCallback(() => {
    while (inflightRef.current < MAX_INFLIGHT && queueRef.current.length) {
      const scene = queueRef.current.shift()!;
      const session = sessionRef.current;
      inflightRef.current += 1;
      const known = Array.from(
        new Set(
          scenesRef.current.flatMap((s) =>
            s.spots.filter((p) => p.kind === "item").map((p) => p.name),
          ),
        ),
      ).slice(0, 40);
      fetch(apiPath("/api/space-spots"), {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          image: { mediaType: "image/jpeg", data: scene.dataUrl },
          goal: goalRef.current.trim() || null,
          known,
        }),
      })
        .then(async (res) => {
          const json = await res.json();
          if (!res.ok) throw new Error(json.error ?? `오류 ${res.status}`);
          return json as { spots: Spot[] };
        })
        .then((r) => {
          if (session !== sessionRef.current) return;
          updateScene(scene.id, { status: "done", spots: r.spots, doneAt: Date.now() });
        })
        .catch((err) => {
          if (session !== sessionRef.current) return;
          updateScene(scene.id, {
            status: "error",
            doneAt: Date.now(),
            error: err instanceof Error ? err.message : String(err),
          });
        })
        .finally(() => {
          if (session !== sessionRef.current) return;
          inflightRef.current -= 1;
          pump();
        });
    }
  }, [apiHeaders]);

  // 화면을 톡 = 지금 장면을 AI에게 보여 준다.
  const onStageTap = () => {
    if (guideOpen || listOpen || goalEdit !== null) return;
    if (selected) {
      setSelected(null);
      return;
    }
    // 결과 시트가 펼쳐져 있으면 먼저 접는다(재료 점은 계속 빛남).
    if (resultsOpen) {
      setResultsOpen(false);
      return;
    }
    if (needsOpen) {
      setNeedsOpen(false);
      return;
    }
    const v = videoRef.current;
    if (!v || v.readyState < 2 || !v.videoWidth) return;
    if (scenesRef.current.length >= MAX_SCENES) return;
    const dataUrl = captureJpeg(v);
    const thumbs = thumbsOf(v);
    if (!dataUrl || !thumbs) return;
    const scene: Scene = {
      id: scenesRef.current.length,
      dataUrl,
      thumbs,
      status: "reading",
      spots: [],
      doneAt: 0,
    };
    tracksRef.current.set(scene.id, { cx: 0, cy: 0, sx: 0, sy: 0, ok: true, lastFull: performance.now() });
    const next = [...scenesRef.current, scene];
    scenesRef.current = next;
    setScenes(next);
    setFlash((n) => n + 1);
    queueRef.current.push(scene);
    pump();
  };

  // 사진첩에서 고른 사진을 장면으로. 카메라와 추적하지 않으니 크게 보기로 바로 연다.
  const albumInputRef = useRef<HTMLInputElement>(null);
  const onAlbumPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || scenesRef.current.length >= MAX_SCENES) return;
    const session = sessionRef.current;
    const loaded = await loadAlbumImage(file);
    if (!loaded || session !== sessionRef.current) return;
    const thumbs = thumbsOf(loaded.canvas);
    if (!thumbs) return;
    const scene: Scene = {
      id: scenesRef.current.length,
      dataUrl: loaded.dataUrl,
      thumbs,
      status: "reading",
      spots: [],
      doneAt: 0,
      album: true,
    };
    const next = [...scenesRef.current, scene];
    scenesRef.current = next;
    setScenes(next);
    setSelected(null);
    setResultsOpen(false);
    setPhotoScene(scene.id);
    queueRef.current.push(scene);
    pump();
  };

  const retryScene = (id: number) => {
    const s = scenesRef.current.find((x) => x.id === id);
    if (!s || s.status !== "error") return;
    updateScene(id, { status: "reading", error: undefined });
    queueRef.current.push({ ...s, status: "reading" });
    pump();
  };

  // ── 카메라 ────────────────────────────────────────────────
  useEffect(() => {
    if (!open || phase !== "live") return;
    let cancelled = false;
    setCamError(null);
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const v = videoRef.current;
        if (v) {
          v.srcObject = stream;
          await v.play().catch(() => {});
        }
      } catch (err) {
        if (!cancelled) setCamError(cameraErrorText(err));
      }
    })();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [open, phase]);

  // 처음이면 사용법.
  useEffect(() => {
    if (!open || phase !== "live") return;
    let seen = false;
    try {
      seen = window.localStorage.getItem(GUIDE_KEY) === "1";
    } catch {}
    if (!seen) setGuideOpen(true);
  }, [open, phase]);

  const closeGuide = () => {
    setGuideOpen(false);
    try {
      window.localStorage.setItem(GUIDE_KEY, "1");
    } catch {}
  };

  // ── 추적 + 점 배치 ────────────────────────────────────────
  useEffect(() => {
    if (!open || phase !== "live") return;
    const id = window.setInterval(() => {
      const v = videoRef.current;
      const stage = stageRef.current;
      if (!v || !stage || v.readyState < 2 || !v.videoWidth) return;
      const list = scenesRef.current.filter(
        (s) => s.status === "reading" || (s.status === "done" && s.spots.length),
      );
      if (!list.length) return;
      const cur = thumbsOf(v);
      if (!cur) return;
      const t = performance.now();
      let fullBudget = 1;
      for (const s of list) {
        const st = tracksRef.current.get(s.id);
        if (!st) continue;
        const lostAt = LOST_RATIO * s.thumbs.contrast;
        if (st.ok) {
          const r = track(cur, s.thumbs, st);
          if (r.diff > lostAt) st.ok = false;
          else Object.assign(st, { cx: r.cx, cy: r.cy, sx: r.sx, sy: r.sy });
        } else if (fullBudget > 0 && t - st.lastFull > FULL_SEARCH_EVERY_MS) {
          fullBudget -= 1;
          st.lastFull = t;
          const r = track(cur, s.thumbs, null);
          if (r.diff <= lostAt) Object.assign(st, { cx: r.cx, cy: r.cy, sx: r.sx, sy: r.sy, ok: true });
        }
      }

      // 장면 좌표 → 화면 좌표 (object-cover)
      const cw = stage.clientWidth;
      const ch = stage.clientHeight;
      const k = Math.max(cw / v.videoWidth, ch / v.videoHeight);
      const ox = (cw - v.videoWidth * k) / 2;
      const oy = (ch - v.videoHeight * k) / 2;
      const nowMs = Date.now();
      const out: Placed[] = [];
      // 최신 장면 먼저 — 같은 물건이 여러 장면에 있으면 최신 점만.
      for (const s of [...list].reverse()) {
        if (s.status !== "done") continue;
        const st = tracksRef.current.get(s.id);
        if (!st?.ok) continue;
        const fresh = nowMs - s.doneAt < 1500;
        s.spots.forEach((spot, i) => {
          const px = (spot.x - st.sx) * v.videoWidth * k + ox;
          const py = (spot.y - st.sy) * v.videoHeight * k + oy;
          if (px < 6 || py < 6 || px > cw - 6 || py > ch - 6) return;
          const key = itemKey(spot.name);
          const dup = out.some(
            (o) =>
              itemKey(o.spot.name) === key &&
              Math.hypot((o.px - px) / cw, (o.py - py) / ch) < DEDUPE_DIST,
          );
          if (dup) return;
          out.push({
            key: `${s.id}:${spot.id}`,
            sceneId: s.id,
            spot,
            px,
            py,
            delay: fresh ? i * 70 : 0,
          });
        });
      }
      setPlaced(out);

      // 눈여겨볼 점들: 화면에 정확히 떠 있으면 그 점, 아니면 마지막으로
      // 알던 위치로 대략. 화면 밖이면 가장자리에 붙이고 방향을 가리킨다.
      const nextPins: PinPos[] = [];
      for (const pin of focusRef.current) {
        const pk = itemKey(pin.spot.name);
        const key = refOf(pin.sceneId, pin.spot);
        const hit = out.find(
          (o) =>
            (o.sceneId === pin.sceneId && o.spot.id === pin.spot.id) ||
            (pin.spot.kind === "item" && o.spot.kind === "item" && itemKey(o.spot.name) === pk),
        );
        if (hit) {
          nextPins.push({ key, name: pin.spot.name, px: hit.px, py: hit.py, exact: true, off: false, angle: 0 });
          continue;
        }
        const st = tracksRef.current.get(pin.sceneId);
        // 사진첩 사진의 물건은 카메라 화면에 위치가 없다.
        if (!st) continue;
        const rawX = (pin.spot.x - (st?.sx ?? 0)) * v.videoWidth * k + ox;
        const rawY = (pin.spot.y - (st?.sy ?? 0)) * v.videoHeight * k + oy;
        const px = Math.min(Math.max(rawX, 40), cw - 40);
        const py = Math.min(Math.max(rawY, 70), ch - 90);
        const off = px !== rawX || py !== rawY;
        const angle = (Math.atan2(rawY - py, rawX - px) * 180) / Math.PI;
        nextPins.push({ key, name: pin.spot.name, px, py, exact: false, off, angle });
      }
      setPins(nextPins);

      // 스케치 장면 상자: 점과 같은 변환으로 장면 전체를 옮긴다.
      const skId = sketchSceneRef.current;
      const skTrack = skId !== null ? tracksRef.current.get(skId) : undefined;
      if (skId === null || !skTrack) setSketchBox(null);
      else {
        const w = v.videoWidth * k;
        const h = v.videoHeight * k;
        setSketchBox({ left: ox - skTrack.sx * w, top: oy - skTrack.sy * h, w, h, ok: skTrack.ok });
      }

      const reading = list.filter((s) => s.status === "reading" && !s.album);
      setLostReading(
        reading.length > 0 && reading.every((s) => !tracksRef.current.get(s.id)?.ok),
      );
    }, TRACK_MS);
    return () => window.clearInterval(id);
  }, [open, phase, thumbsOf]);

  // "n개 찾았어요"를 잠깐 보여 주기 위한 시계.
  const lastDone = scenes.reduce((m, s) => Math.max(m, s.doneAt), 0);
  useEffect(() => {
    if (!lastDone) return;
    setNow(Date.now());
    const id = window.setTimeout(() => setNow(Date.now()), FOUND_SHOW_MS + 50);
    return () => window.clearTimeout(id);
  }, [lastDone]);

  // ── 자세히 보기 ───────────────────────────────────────────
  const openDetail = async (sel: Selected) => {
    setSelected(sel);
    setListOpen(false);
    if (sel.spot.kind !== "item") return;
    const key = `${sel.sceneId}:${sel.spot.id}`;
    if (details[key] && details[key] !== "error") return;
    setDetails((d) => ({ ...d, [key]: "loading" }));
    const scene = scenesRef.current.find((s) => s.id === sel.sceneId);
    const crop = scene ? await cropAround(scene.dataUrl, sel.spot.x, sel.spot.y) : null;
    const session = sessionRef.current;
    try {
      const res = await fetch(apiPath("/api/space-detail"), {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          name: sel.spot.name,
          goal: goalRef.current.trim() || null,
          image: crop ? { mediaType: "image/jpeg", data: crop } : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      if (session === sessionRef.current) setDetails((d) => ({ ...d, [key]: json as SpotDetail }));
    } catch {
      if (session === sessionRef.current) setDetails((d) => ({ ...d, [key]: "error" }));
    }
  };

  // ── 카메라 작업대 ─────────────────────────────────────────
  const toggleTray = (sel: Selected, trait?: string) => {
    const ref = refOf(sel.sceneId, sel.spot);
    const key = trait ? `${ref}#${trait}` : ref;
    setTray((cur) =>
      cur.some((p) => p.key === key)
        ? cur.filter((p) => p.key !== key)
        : [...cur, { key, ref, sceneId: sel.sceneId, spot: sel.spot, trait }].slice(-6),
    );
  };

  // 찾은 것 목록(이름 겹침 없이). 작업대에 올린 점은 반드시 들어가게.
  // 고칠 곳이 있으면 그 장면을 먼저 훑어, 같은 이름이면 고칠 곳의 것이 남게 한다.
  const collectInventory = (mustRefs: Set<string>) => {
    type Place = "target" | "other";
    const byKey = new Map<
      string,
      { ref: string; name: string; note?: string; traits?: string[]; place: Place }
    >();
    const conds: { ref: string; kind: string; detail: string; place: Place }[] = [];
    const ordered = [...scenesRef.current].sort(
      (a, b) => Number(b.id === targetScene) - Number(a.id === targetScene),
    );
    for (const s of ordered) {
      const place: Place = s.id === targetScene ? "target" : "other";
      for (const spot of s.spots) {
        const ref = refOf(s.id, spot);
        if (spot.kind === "item") {
          const k = itemKey(spot.name);
          if (byKey.has(k) && !mustRefs.has(ref)) continue;
          const d = details[ref];
          byKey.set(k, {
            ref,
            name: spot.name,
            place,
            ...(d && typeof d === "object" ? { note: d.note, traits: d.traits } : {}),
          });
        } else if (spot.detail) {
          conds.push({ ref, kind: spot.name, detail: spot.detail, place });
        }
      }
    }
    return { items: Array.from(byKey.values()), conds };
  };

  // 해결책 받기(하고 싶은 일 있음/없음) 또는 작업대 조합(picks).
  // 작업대 조합은 사고확장기 작업대와 같은 규칙(조각을 모두 맞물리게)으로
  // /api/space-solve 의 picks 모드를 쓴다.
  const runSolve = async (
    goalOverride?: string,
    picks?: TrayPiece[],
    opts?: { auto?: boolean; flavor?: Flavor | null; scope?: Scope; noFit?: string; keepCache?: boolean; hint?: string },
  ) => {
    const auto = Boolean(opts?.auto);
    const flavor = opts?.flavor ?? null;
    const hint = opts?.hint?.trim() || undefined;
    const scope: Scope = picks?.length ? "have" : opts?.scope ?? "have";
    const noFit = opts?.noFit;
    if (!opts?.keepCache) resultsCacheRef.current = {};
    const g = (goalOverride ?? goalRef.current).trim();
    const kind: Results["kind"] = picks?.length ? "combine" : "solve";
    const label = picks?.length
      ? picks.map((p) => (p.trait ? `${p.spot.name}·${p.trait}` : p.spot.name)).join(" + ")
      : "";
    const { items, conds } = collectInventory(new Set(picks?.map((p) => p.ref) ?? []));
    if (kind === "solve") suggestedCountRef.current = items.length;
    const session = sessionRef.current;
    // 자동 제안은 하던 일을 방해하지 않게 시트를 열지 않고 하단 띠로만.
    if (!auto) {
      setSelected(null);
      setCombineMode(false);
      setResultsOpen(true);
    }
    setActiveIdx(null);
    setResults({ kind, status: "loading", goalUsed: g, label, list: [], auto, flavor, scope, noFit, hint });
    try {
      const res = await fetch(apiPath("/api/space-solve"), {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          goal: g || null,
          items,
          conds,
          picks: picks?.map((p) => ({ ref: p.ref, trait: p.trait })),
          flavor,
          scope,
          hint: hint ?? null,
          targetImage: (() => {
            const t = scenesRef.current.find((s) => s.id === targetScene);
            return t ? { mediaType: "image/jpeg", data: t.dataUrl } : null;
          })(),
        }),
      });
      const json = (await res.json()) as { solutions?: Result[]; error?: string; noFit?: string };
      if (session !== sessionRef.current) return;
      // 찾은 재료로는 안 됨 → 이유를 들고 재료 상관없는 해결책으로.
      if (res.ok && !json.solutions?.length && json.noFit && scope === "have") {
        resultsCacheRef.current.have = undefined;
        resultsCacheRef.current.noFit = json.noFit;
        void runSolve(g, undefined, { auto, flavor, scope: "free", noFit: json.noFit, keepCache: true, hint });
        return;
      }
      if (!res.ok || !json.solutions?.length) throw new Error(json.error ?? "결과가 없어요");
      const done: Results = {
        kind,
        status: "done",
        goalUsed: g,
        label,
        list: json.solutions,
        auto,
        flavor,
        scope,
        noFit,
        hint,
        at: Date.now(),
      };
      setResults(done);
      if (kind === "solve") resultsCacheRef.current[scope] = done;
      if (!auto) setActiveIdx(0);
    } catch (err) {
      if (session !== sessionRef.current) return;
      setResults({
        kind,
        status: "error",
        goalUsed: g,
        label,
        list: [],
        error: err instanceof Error ? err.message : String(err),
        auto,
        flavor,
        scope,
        noFit,
        hint,
      });
    }
  };

  // 있는 재료로 ↔ 재료 상관없이: 이미 받아 둔 게 있으면 바로, 없으면 새로.
  const switchScope = (next: Scope) => {
    if (!results || results.kind !== "solve" || results.status === "loading") return;
    if ((results.scope ?? "have") === next) return;
    const cached = resultsCacheRef.current[next];
    if (cached && cached.goalUsed === results.goalUsed && (cached.flavor ?? null) === (results.flavor ?? null)) {
      setActiveIdx(null);
      setResults({ ...cached, at: Date.now() });
      return;
    }
    if (next === "have" && resultsCacheRef.current.noFit) {
      // 재료로는 안 된다고 이미 확인함 — 이유만 보여 준다.
      setActiveIdx(null);
      setResults({
        ...results,
        scope: "have",
        status: "error",
        list: [],
        error: `찾은 재료로는 어려워요 · ${resultsCacheRef.current.noFit}`,
      });
      return;
    }
    void runSolve(results.goalUsed, undefined, {
      flavor: results.flavor ?? null,
      scope: next,
      keepCache: true,
      hint: results.hint,
    });
  };

  const runCombine = () => {
    if (tray.length >= 2) runSolve(undefined, tray);
  };

  // ── 해결 조건 ─────────────────────────────────────────────
  const targetImageBody = () => {
    const t = scenesRef.current.find((s) => s.id === targetScene);
    return t ? { mediaType: "image/jpeg", data: t.dataUrl } : null;
  };
  const openNeeds = () => {
    const g = goalRef.current.trim();
    if (!g) {
      setGoalEdit("");
      return;
    }
    setSelected(null);
    setResultsOpen(false);
    setNeedsOpen(true);
    if (needs && needs.goal === g && needs.status !== "error") return;
    const session = sessionRef.current;
    const { items, conds } = collectInventory(new Set());
    setNeeds({ goal: g, status: "loading", list: [] });
    setAngles({});
    fetch(apiPath("/api/space-needs"), {
      method: "POST",
      headers: apiHeaders(),
      body: JSON.stringify({
        mode: "conditions",
        goal: g,
        items: items.map(({ ref, name, note }) => ({ ref, name, note })),
        conds: conds
          .filter((c) => targetScene === null || c.place === "target")
          .map(({ ref, kind, detail }) => ({ ref, kind, detail })),
        targetImage: targetImageBody(),
      }),
    })
      .then(async (res) => {
        const json = (await res.json()) as { conditions?: NeedCond[]; error?: string };
        if (!res.ok || !json.conditions?.length) throw new Error(json.error ?? "해결 조건을 못 세웠어요");
        if (session === sessionRef.current) {
          setNeeds({ goal: g, status: "done", list: json.conditions });
          matchedCountRef.current = uniqueItemCount;
        }
      })
      .catch((err) => {
        if (session === sessionRef.current)
          setNeeds({ goal: g, status: "error", list: [], error: err instanceof Error ? err.message : String(err) });
      });
  };

  const expandNeed = (c: NeedCond) => {
    if (angles[c.id]?.status === "loading" || angles[c.id]?.status === "done") return;
    const session = sessionRef.current;
    setAngles((m) => ({ ...m, [c.id]: { status: "loading", list: [] } }));
    fetch(apiPath("/api/space-needs"), {
      method: "POST",
      headers: apiHeaders(),
      body: JSON.stringify({
        mode: "expand",
        goal: needs?.goal ?? goalRef.current,
        condition: { name: c.name, science: c.science, criteria: c.criteria },
      }),
    })
      .then(async (res) => {
        const json = (await res.json()) as { angles?: Angle[]; error?: string };
        if (!res.ok || !json.angles?.length) throw new Error(json.error);
        if (session === sessionRef.current) setAngles((m) => ({ ...m, [c.id]: { status: "done", list: json.angles! } }));
      })
      .catch(() => {
        if (session === sessionRef.current) setAngles((m) => ({ ...m, [c.id]: { status: "error", list: [] } }));
      });
  };

  // 조건(또는 사고확장 관점)을 방향으로 해결책 받기. 맞는 재료를 찾았으면 있는 재료로, 아니면 재료 상관없이.
  const solveByNeed = (c: NeedCond, angle?: Angle) => {
    const g = needs?.goal ?? goalRef.current.trim();
    const hint = angle
      ? `${c.name} — ${c.science} / ${angle.field}에서 빌림: ${angle.borrow} → ${angle.idea}`
      : `${c.name} — ${c.science} / 조건: ${c.criteria.join(", ")}`;
    setNeedsOpen(false);
    void runSolve(g, undefined, { scope: !angle && c.found.length ? "have" : "free", hint });
  };

  // 작업대에 하나만 있으면 그 조각과 맞물릴 짝을 추천받는다.
  const anchorPiece = tray.length === 1 ? tray[0] : null;
  useEffect(() => {
    if (!anchorPiece) return;
    if (partners?.key === anchorPiece.key && partners.status !== "error") return;
    const session = sessionRef.current;
    const key = anchorPiece.key;
    const { items } = collectInventory(new Set([anchorPiece.ref]));
    if (items.length < 2) return;
    setPartners({ key, status: "loading", list: [] });
    fetch(apiPath("/api/space-partners"), {
      method: "POST",
      headers: apiHeaders(),
      body: JSON.stringify({
        anchor: { ref: anchorPiece.ref, trait: anchorPiece.trait },
        items: items.map(({ ref, name, note, traits }) => ({ ref, name, note, traits })),
        goal: goalRef.current.trim() || null,
      }),
    })
      .then(async (res) => {
        const json = (await res.json()) as { partners?: Partner[]; error?: string };
        if (!res.ok || !json.partners?.length) throw new Error(json.error);
        if (session === sessionRef.current)
          setPartners((p) => (p?.key === key ? { key, status: "done", list: json.partners! } : p));
      })
      .catch(() => {
        if (session === sessionRef.current)
          setPartners((p) => (p?.key === key ? { key, status: "error", list: [] } : p));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorPiece?.key]);
  const partnerList = anchorPiece && partners?.key === anchorPiece.key ? partners : null;

  const saveGoal = (text: string, rerun: boolean) => {
    const t = text.trim();
    setGoal(t);
    goalRef.current = t;
    setGoalEdit(null);
    if (rerun) runSolve(t);
  };

  // 점 하나를 눌렀을 때: 조합 모드면 작업대에, 아니면 자세히.
  const onDotTap = (sel: Selected) => {
    if (combineMode) toggleTray(sel);
    else openDetail(sel);
  };

  // ref → 점
  const spotByRef = new Map<string, Selected>();
  for (const s of scenes) for (const spot of s.spots) spotByRef.set(refOf(s.id, spot), { sceneId: s.id, spot });

  // 지금 빛나야 할 점들: 고른 점이 있으면 그것, 아니면 고른 해결책의 재료.
  const activeResult =
    results?.status === "done" && activeIdx !== null ? results.list[activeIdx] ?? null : null;
  const litRefs = new Set<string>(activeResult ? activeResult.uses : tray.map((p) => p.ref));
  focusRef.current = selected
    ? [selected]
    : activeResult
      ? activeResult.uses.map((r) => spotByRef.get(r)).filter((x): x is Selected => Boolean(x))
      : [];
  // 스케치: 고칠 곳이 있으면 그 장면에, 없으면 재료가 가장 많이 든 장면에 그린다.
  const sketchKey = activeResult && results?.at ? `${results.at}:${activeIdx}` : null;
  let sketchSceneId: number | null = null;
  if (activeResult && targetScene !== null && scenes.some((s) => s.id === targetScene)) {
    sketchSceneId = targetScene;
  } else if (activeResult) {
    const count = new Map<number, number>();
    for (const r of activeResult.uses) {
      const sel = spotByRef.get(r);
      if (sel) count.set(sel.sceneId, (count.get(sel.sceneId) ?? 0) + 1);
    }
    let best = 0;
    count.forEach((c, id) => {
      if (c > best || (c === best && sketchSceneId !== null && id > sketchSceneId)) {
        best = c;
        sketchSceneId = id;
      }
    });
  }
  sketchSceneRef.current = sketchSceneId;
  const sketch = sketchKey ? sketches[sketchKey] : undefined;
  const sketchShapes = sketch && typeof sketch === "object" ? sketch.shapes : null;
  // 스케치가 직접 가리키는 점(글이 붙음)과, 스케치가 보일 때 남길 점(재료)
  const sketchRefs = new Set<string>();
  for (const sh of sketchShapes ?? []) {
    for (const a of [
      sh.t === "ring" || sh.t === "step" ? sh.at : null,
      sh.t === "arrow" ? sh.from : null,
      sh.t === "arrow" ? sh.to : null,
      sh.t === "bring" ? sh.to : null,
    ])
      if (typeof a === "string") sketchRefs.add(a);
  }
  const keepRef = (ref: string) => sketchRefs.has(ref) || litRefs.has(ref);
  const resolveIn = (sceneId: number | null) => (ref: string): SketchPt | null => {
    const sel = spotByRef.get(ref);
    return sel && sel.sceneId === sceneId ? [sel.spot.x, sel.spot.y] : null;
  };

  // 해결책을 고르면 그 장면 사진 위에 그릴 그림을 받아 온다(결과마다 한 번).
  useEffect(() => {
    if (!sketchKey || !activeResult || sketchSceneId === null) return;
    if (sketches[sketchKey] && sketches[sketchKey] !== "error") return;
    const scene = scenesRef.current.find((s) => s.id === sketchSceneId);
    if (!scene) return;
    const session = sessionRef.current;
    const key = sketchKey;
    const uses = new Set(activeResult.uses);
    setSketches((m) => ({ ...m, [key]: "loading" }));
    fetch(apiPath("/api/space-sketch"), {
      method: "POST",
      headers: apiHeaders(),
      body: JSON.stringify({
        image: { mediaType: "image/jpeg", data: scene.dataUrl },
        solution: {
          title: activeResult.title,
          summary: activeResult.summary,
          need: activeResult.need,
          cause: activeResult.cause,
          principle: activeResult.principle,
          effect: activeResult.effect,
          steps: activeResult.steps,
        },
        // 이 장면에 없는 재료 = 다른 곳에서 가져오는 것
        // 재료 상관없는 해결책이면 새로 필요한 것도 가져올 것으로.
        bring: Array.from(
          new Set([
            ...activeResult.uses
              .map((r) => spotByRef.get(r))
              .filter((x): x is Selected => Boolean(x) && x!.sceneId !== scene.id && x!.spot.kind === "item")
              .map((x) => x.spot.name),
            ...(activeResult.tag ? activeResult.buy.map((b) => b.replace(/\s*\(.*?\)\s*$/, "")) : []),
          ]),
        ),
        items: scene.spots.map((sp) => {
          const ref = refOf(scene.id, sp);
          return {
            ref,
            name: sp.kind === "cond" ? `[${sp.name}] ${sp.detail ?? ""}`.trim() : sp.name,
            x: sp.x,
            y: sp.y,
            use: uses.has(ref),
          };
        }),
      }),
    })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok || !Array.isArray(json.shapes)) throw new Error(json.error);
        if (session === sessionRef.current) setSketches((m) => ({ ...m, [key]: { shapes: json.shapes } }));
      })
      .catch(() => {
        if (session === sessionRef.current) setSketches((m) => ({ ...m, [key]: "error" }));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sketchKey, sketchSceneId]);

  // 찾은 것(이름 겹침 없이) 개수
  const uniqueItemCount = new Set(
    scenes.flatMap((s) => s.spots.filter((p) => p.kind === "item").map((p) => itemKey(p.name))),
  ).size;
  const readingNow = scenes.some((s) => s.status === "reading");

  // AI 선제안: 충분히 찾았고 읽는 중인 장면이 없으면 한 번 알아서.
  useEffect(() => {
    if (!open || phase !== "live" || autoRanRef.current) return;
    if (readingNow || uniqueItemCount < AUTO_SUGGEST_MIN || results) return;
    autoRanRef.current = true;
    runSolve(undefined, undefined, { auto: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, phase, readingNow, uniqueItemCount, results]);

  // 해결 조건을 세운 뒤 새 물건을 찾으면, 조건별로 맞는 물건을 다시 맞춰 본다.
  useEffect(() => {
    if (!open || needs?.status !== "done" || readingNow) return;
    if (uniqueItemCount === matchedCountRef.current) return;
    const id = window.setTimeout(() => {
      matchedCountRef.current = uniqueItemCount;
      const session = sessionRef.current;
      const g = needs.goal;
      const { items } = collectInventory(new Set());
      fetch(apiPath("/api/space-needs"), {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          mode: "match",
          items: items.map(({ ref, name, note }) => ({ ref, name, note })),
          conditions: needs.list.map(({ id, name, criteria }) => ({ id, name, criteria })),
        }),
      })
        .then(async (res) => {
          const json = (await res.json()) as { found?: Record<string, string[]> };
          if (!res.ok || !json.found || session !== sessionRef.current) return;
          setNeeds((n) =>
            n && n.goal === g && n.status === "done"
              ? { ...n, list: n.list.map((c) => ({ ...c, found: json.found![c.id] ?? c.found })) }
              : n,
          );
        })
        .catch(() => {});
    }, 800);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, needs?.status, needs?.goal, uniqueItemCount, readingNow]);

  const trayIndex = new Map<string, number>();
  tray.forEach((p, i) => {
    if (!trayIndex.has(p.ref)) trayIndex.set(p.ref, i + 1);
  });

  if (!open) return null;

  // ── 상태 문구 ─────────────────────────────────────────────
  const readingScenes = scenes.filter((s) => s.status === "reading");
  const errorScene = [...scenes].reverse().find((s) => s.status === "error");
  const latestDone = [...scenes].reverse().find((s) => s.status === "done");
  const justFound = latestDone && now - latestDone.doneAt < FOUND_SHOW_MS ? latestDone : null;
  const full = scenes.length >= MAX_SCENES;

  let status: { text: string; tone: "plain" | "busy" | "good" | "bad" };
  if (camError) status = { text: camError, tone: "bad" };
  else if (combineMode)
    status = {
      text:
        tray.length < 2
          ? "조합할 점을 톡톡 눌러 고르세요 (2개 이상)"
          : `${tray.length}개 골랐어요 · 아래 '조합하기'`,
      tone: "busy",
    };
  else if (activeResult && !resultsOpen && !selected && sketch === "loading")
    status = { text: "아이디어를 화면에 그리는 중…", tone: "busy" };
  else if (
    activeResult &&
    !resultsOpen &&
    !selected &&
    sketchShapes &&
    scenes.find((s) => s.id === sketchSceneId)?.album
  )
    status = { text: "그림은 왼쪽 위 사진에 · 눌러서 크게 보세요", tone: "busy" };
  else if (activeResult && !resultsOpen && !selected && sketchShapes && sketchBox && !sketchBox.ok)
    status = { text: "그림은 왼쪽 위 장면에 · 그 자리를 비추면 화면에 그려져요", tone: "busy" };
  else if (
    results?.status === "done" &&
    !resultsOpen &&
    !activeResult &&
    results.at &&
    Date.now() - results.at < 5000
  )
    status = {
      text: results.auto
        ? `찾은 것들로 아이디어 ${results.list.length}개를 먼저 만들었어요 · 아래에서 펼쳐 보세요`
        : `${results.list.length}개 만들었어요 · 아래에서 펼쳐 보세요`,
      tone: "good",
    };
  else if (readingScenes.length && readingScenes.every((s) => s.album))
    status = { text: "AI가 사진을 보는 중…", tone: "busy" };
  else if (readingScenes.length && lostReading)
    status = { text: "아까 장면에서 벗어났어요 · 돌아오면 점이 떠요", tone: "busy" };
  else if (readingScenes.length) status = { text: "AI가 보는 중… 잠깐 그대로 들고 있어요", tone: "busy" };
  else if (justFound)
    status = {
      text: justFound.spots.length ? `${justFound.spots.length}개 찾았어요 · 점을 눌러 보세요` : "여기선 찾은 게 없어요",
      tone: "good",
    };
  else if (errorScene && Date.now() - errorScene.doneAt < 4000)
    status = { text: "못 봤어요 · 다시 톡 해 주세요", tone: "bad" };
  else if (full) status = { text: "장면을 다 썼어요 · 목록에서 확인하세요", tone: "plain" };
  else if (scenes.length === 0) status = { text: "보고 싶은 곳을 비추고 화면을 톡", tone: "plain" };
  else status = { text: "다른 곳도 비추고 톡", tone: "plain" };

  // 목록용: 이름으로 겹침 없이
  const allItems: { sceneId: number; spot: Spot }[] = [];
  const allConds: { sceneId: number; spot: Spot }[] = [];
  {
    const seen = new Set<string>();
    for (const s of scenes) {
      for (const spot of s.spots) {
        const k = `${spot.kind}:${spot.kind === "item" ? itemKey(spot.name) : spot.detail}`;
        if (seen.has(k)) continue;
        seen.add(k);
        (spot.kind === "item" ? allItems : allConds).push({ sceneId: s.id, spot });
      }
    }
  }

  const selKey = selected ? `${selected.sceneId}:${selected.spot.id}` : null;
  const selDetail = selKey ? details[selKey] : undefined;

  // 핵심 조합 재료를 "창턱 + 접이식 테이블" 꼴로
  const coreLabel = (r?: Result) => {
    const refs = r?.core?.length ? r.core : [];
    const names = refs
      .map((ref) => spotByRef.get(ref)?.spot.name)
      .filter((n): n is string => Boolean(n));
    return names.length >= 2 ? names.join(" + ") : "";
  };

  // 카메라 작업대 줄: 하단 바와 점 자세히 시트 양쪽에서 같은 모양으로.
  // 방금 올린 조각(맨 끝)은 테두리로 강조. 조각을 누르면 뺀다.
  const trayBar = (
    <div onClick={(e) => e.stopPropagation()} className="flex flex-col gap-1.5">
    <div
      className="flex items-center gap-1.5 rounded-xl bg-black/60 p-1.5 ring-1 ring-accent-blue/40"
    >
      <span className="shrink-0 px-1.5 text-[11px] font-semibold text-accent-blue">
        작업대 {tray.length}
      </span>
      <div className="flex flex-1 gap-1 overflow-x-auto">
        {tray.map((p, i) => (
          <button
            key={p.key}
            onClick={() => setTray((cur) => cur.filter((x) => x.key !== p.key))}
            className={`shrink-0 rounded-full px-2 py-1 text-[11px] text-white ${
              i === tray.length - 1 ? "bg-accent-blue/35 ring-1 ring-accent-blue" : "bg-accent-blue/20"
            }`}
            style={i === tray.length - 1 ? { animation: "trayin 0.3s ease-out" } : undefined}
          >
            {i + 1} {p.spot.name}
            {p.trait ? ` · ${p.trait}` : ""} ✕
          </button>
        ))}
      </div>
      <button
        onClick={runCombine}
        disabled={tray.length < 2}
        className="shrink-0 rounded-full bg-accent-blue px-3 py-1.5 text-[12px] font-semibold text-black disabled:bg-white/[0.12] disabled:text-white/70"
      >
        {tray.length < 2 ? "하나 더 올리면 조합" : "조합하기"}
      </button>
    </div>
      {/* 하나만 올렸을 때: 맞물릴 짝 추천 — 누르면 작업대에 더한다 */}
      {anchorPiece && partnerList && (
        <div className="rounded-xl bg-black/60 p-2 ring-1 ring-white/10">
          <div className="mb-1.5 text-[11px] text-white/80">
            {partnerList.status === "loading"
              ? `‘${anchorPiece.spot.name}’와 맞물릴 짝 찾는 중…`
              : partnerList.status === "error"
                ? "짝을 못 찾았어요 · 직접 하나 더 골라 주세요"
                : `‘${anchorPiece.spot.name}’와 어울리는 짝 · 누르면 올려요`}
          </div>
          {partnerList.status === "done" && (
            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              {partnerList.list.map((p) => {
                const sel = spotByRef.get(p.ref);
                if (!sel) return null;
                return (
                  <button
                    key={p.ref}
                    onClick={() => toggleTray(sel)}
                    className="flex w-[9.5rem] shrink-0 flex-col items-start gap-0.5 rounded-lg bg-white/[0.08] px-2.5 py-1.5 text-left ring-1 ring-white/15 hover:bg-white/[0.14]"
                  >
                    <span className="w-full truncate text-[12px] font-semibold text-white">+ {sel.spot.name}</span>
                    <span className="w-full truncate text-[11px] text-white/90">→ {p.idea}</span>
                    <span className="line-clamp-2 text-[10.5px] leading-[14px] text-white/60">{p.why}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-black text-text-primary">
      {/* 상단 바 */}
      <div className="safe-top-offset flex items-center gap-2 px-4 pb-2 pt-3">
        <button
          onClick={onClose}
          aria-label="닫기"
          className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.08] text-text-secondary hover:bg-white/[0.16] hover:text-text-primary"
        >
          <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4">
            <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold">공간에서 찾기</div>
          {phase === "live" && (
            <button
              onClick={() => setGoalEdit(goal)}
              className="block max-w-full truncate text-left text-[12px] text-text-secondary hover:text-text-primary"
            >
              {goal.trim() ? `${goal.trim()} ✎` : "+ 하고 싶은 일 정하기"}
            </button>
          )}
        </div>
        {phase === "live" && (
          <button
            onClick={() => setGuideOpen(true)}
            className="flex h-8 items-center rounded-full bg-white/[0.08] px-3 text-[12px] text-text-secondary hover:bg-white/[0.16] hover:text-text-primary"
          >
            ? 사용법
          </button>
        )}
      </div>

      {phase === "goal" && (
        <div className="flex flex-1 flex-col justify-center gap-4 px-5 pb-10">
          <div className="text-[20px] font-semibold leading-snug">
            이 공간에서
            <br />
            무엇을 하고 싶어요?
          </div>
          <textarea
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            rows={2}
            placeholder="예: 재택근무할 책상 자리를 만들고 싶어"
            className="w-full resize-none rounded-xl bg-white/[0.06] px-4 py-3 text-[15px] outline-none ring-1 ring-white/10 placeholder:text-text-secondary/60 focus:ring-accent-blue/60"
          />
          <div className="flex flex-wrap gap-2">
            {GOAL_EXAMPLES.map((g) => (
              <button
                key={g}
                onClick={() => setGoal(g)}
                className="rounded-full bg-white/[0.06] px-3 py-1.5 text-[12px] text-text-secondary hover:bg-white/[0.12] hover:text-text-primary"
              >
                {g}
              </button>
            ))}
          </div>
          <button
            onClick={() => setPhase("live")}
            className="mt-2 h-12 rounded-xl bg-accent-blue text-[15px] font-semibold text-black"
          >
            {goal.trim() ? "카메라 켜고 둘러보기" : "일단 둘러보기"}
          </button>
          <p className="text-[12px] leading-relaxed text-text-secondary">
            카메라로 공간을 비추고 톡 치면 쓸 만한 것 위에 점이 떠요. 하고 싶은 일이 없어도 괜찮아요 — 몇 군데 톡 하면 AI가 찾은 것들을 조합해 아이디어를 먼저 제안해요. 화면은 저장하지 않아요.
          </p>
        </div>
      )}

      {phase === "live" && (
        <div ref={stageRef} onClick={onStageTap} className="relative flex-1 overflow-hidden">
          <video
            ref={videoRef}
            playsInline
            muted
            className="absolute inset-0 h-full w-full object-cover"
          />

          {/* 톡 하면 잠깐 밝게 */}
          <div
            key={flash}
            className={flash ? "pointer-events-none absolute inset-0 animate-[scanflash_0.4s_ease-out]" : "hidden"}
          />

          {/* AI가 보는 동안 빛줄기 */}
          {readingScenes.some((s) => !s.album) && !lostReading && (
            <div className="pointer-events-none absolute inset-0 overflow-hidden">
              <div className="absolute inset-x-0 top-0 h-1/3 animate-[scansweep_1.6s_ease-in-out_infinite] bg-gradient-to-b from-transparent via-accent-blue/25 to-transparent" />
            </div>
          )}

          {/* 해결책 스케치: 장면이 지금 화면과 맞으면 카메라 위에 바로 */}
          {!guideOpen && !selected && sketchShapes && sketchBox?.ok && sketchKey && (
            <div
              className="pointer-events-none absolute"
              style={{
                left: sketchBox.left,
                top: sketchBox.top,
                width: sketchBox.w,
                height: sketchBox.h,
                transition: "left 0.12s linear, top 0.12s linear",
              }}
            >
              <SpaceSketch key={sketchKey} shapes={sketchShapes} resolve={resolveIn(sketchSceneId)} />
            </div>
          )}

          {/* 찾은 점들 */}
          {!guideOpen &&
            placed
              .filter((p) => !(sketchShapes && sketchBox?.ok && !selected) || keepRef(p.key) || selKey === p.key)
              .map((p) => (
              <SpotDot
                key={p.key}
                p={p}
                selected={selKey === p.key}
                bare={Boolean(sketchShapes && sketchBox?.ok && p.sceneId === sketchSceneId && sketchRefs.has(p.key))}
                lit={litRefs.has(p.key)}
                num={combineMode || (!activeResult && tray.length) ? trayIndex.get(p.key) : undefined}
                onSelect={() => onDotTap({ sceneId: p.sceneId, spot: p.spot })}
              />
            ))}

          {/* 눈여겨볼 점이 화면에서 추적되지 않을 때: 대략 위치 / 방향 */}
          {!guideOpen &&
            pins
              .filter((pin) => !pin.exact)
              .map((pin) => (
                <div
                  key={`pin-${pin.key}`}
                  className="pointer-events-none absolute flex flex-col items-center"
                  style={{
                    left: pin.px,
                    top: pin.py,
                    transform: "translate(-50%, -50%)",
                    transition: "left 0.12s linear, top 0.12s linear",
                  }}
                >
                  {pin.off ? (
                    <svg width="34" height="34" viewBox="0 0 34 34" style={{ transform: `rotate(${pin.angle}deg)` }}>
                      <circle cx="17" cy="17" r="15" fill="rgba(0,0,0,0.55)" stroke="white" strokeWidth="1.5" strokeDasharray="3 3" />
                      <path d="M12 11l9 6-9 6" fill="none" stroke="white" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : (
                    <span className="h-7 w-7 animate-pulse rounded-full border-2 border-dashed border-accent-blue bg-accent-blue/15" />
                  )}
                  <span className="mt-1 max-w-[11rem] truncate rounded-full bg-accent-blue px-2 py-0.5 text-[11px] font-medium text-black">
                    {pin.name} · {pin.off ? "이쪽 방향" : "대략 여기"}
                  </span>
                </div>
              ))}

          {/* 장면 미리보기(왼쪽 위): 고른 물건의 장면 > 스케치 장면 > 마지막 장면.
              화면이 안 맞아도 여기서 점과 그림을 정확한 자리로 본다. */}
          {!guideOpen && photoScene === null && !listOpen && (() => {
            const id =
              selected?.sceneId ??
              sketchSceneId ??
              [...scenes].reverse().find((x) => x.status === "done" && x.spots.length)?.id;
            const sc = id === undefined || id === null ? null : scenes.find((x) => x.id === id);
            if (!sc) return null;
            const showSketch = !selected && sc.id === sketchSceneId && sketchShapes && sketchKey;
            return (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setPhotoScene(sc.id);
                }}
                className={`absolute left-3 top-14 overflow-hidden rounded-lg shadow-lg ring-2 ${
                  showSketch ? "w-36 ring-white" : "w-28 ring-white/70"
                }`}
                aria-label="장면 크게 보기"
              >
                <div className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={sc.dataUrl} alt="" className="block w-full" />
                  {sc.spots.filter((sp) => !showSketch || keepRef(refOf(sc.id, sp))).map((sp) => {
                    const ref = refOf(sc.id, sp);
                    const isSel = selected?.sceneId === sc.id && selected.spot.id === sp.id;
                    const isLit = litRefs.has(ref);
                    return (
                      <span
                        key={sp.id}
                        className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full ${
                          isSel
                            ? "h-3 w-3 bg-accent-blue ring-2 ring-white"
                            : isLit
                              ? "h-2 w-2 bg-accent-blue ring-1 ring-white"
                              : "h-1.5 w-1.5 bg-white/90 shadow-[0_0_0_1px_rgba(0,0,0,0.5)]"
                        }`}
                        style={{ left: `${sp.x * 100}%`, top: `${sp.y * 100}%` }}
                      />
                    );
                  })}
                  {showSketch && (
                    <SpaceSketch
                      key={`mini-${sketchKey}`}
                      shapes={sketchShapes}
                      resolve={resolveIn(sc.id)}
                      compact
                    />
                  )}
                </div>
                <div className="bg-black/70 px-1.5 py-0.5 text-left text-[10px] text-white">
                  {sc.album ? "사진" : "장면"} {sc.id + 1}
                  {sc.id === targetScene ? " · 고칠 곳" : ""}
                  {showSketch ? " · 그림" : ""} · 눌러서 크게
                </div>
              </button>
            );
          })()}

          {/* 상태 */}
          {!guideOpen && (
            <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center px-4">
              <span
                className={`rounded-full px-3 py-1.5 text-center text-[13px] font-medium ${
                  status.tone === "busy"
                    ? "bg-accent-blue/90 text-black"
                    : status.tone === "good"
                      ? "bg-white text-black"
                      : status.tone === "bad"
                        ? "bg-red-900/85 text-white"
                        : "bg-black/60 text-white"
                }`}
              >
                {status.text}
              </span>
            </div>
          )}

          {/* 하단: 개수 · 목록 */}
          {!guideOpen && !selected && !listOpen && !resultsOpen && !needsOpen && (
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent px-4 pb-[calc(env(safe-area-inset-bottom)+0.9rem)] pt-8">
              {/* 접어 둔 결과: 재료가 빛나는 중 */}
              {results && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="mb-2 flex items-center gap-2 rounded-xl bg-accent-blue/15 px-3 py-2 ring-1 ring-accent-blue/50"
                >
                  <span className="min-w-0 flex-1 text-[12px] text-white">
                    {results.status === "loading" ? (
                      <span className="flex items-center gap-1.5">
                        <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                        {results.auto ? "AI가 찾은 것들로 아이디어를 짜는 중…" : "해결책을 짜는 중…"}
                      </span>
                    ) : results.status === "error" ? (
                      "아이디어를 못 만들었어요"
                    ) : activeResult ? (
                      <span className="block truncate">
                        ■ {activeResult.title} · 재료 {activeResult.uses.length}개 빛나는 중
                      </span>
                    ) : (
                      <>
                        <span className="block truncate font-semibold">
                          {results.kind === "combine"
                            ? `조합 ${results.list.length}개`
                            : results.goalUsed
                              ? `해결책 ${results.list.length}개`
                              : `AI 제안 ${results.list.length}개`}
                          {" · "}
                          {results.list[0]?.title}
                        </span>
                        {coreLabel(results.list[0]) && (
                          <span className="block truncate text-[11px] text-white/70">
                            {coreLabel(results.list[0])}
                          </span>
                        )}
                      </>
                    )}
                  </span>
                  {results.kind === "solve" &&
                    results.status !== "loading" &&
                    uniqueItemCount - suggestedCountRef.current >= RESUGGEST_GAIN && (
                      <button
                        onClick={() => runSolve(undefined, undefined, { auto: !results.goalUsed, flavor: results.flavor ?? null })}
                        className="shrink-0 rounded-full bg-white/[0.15] px-2.5 py-1 text-[11px] text-white"
                      >
                        새로 찾은 {uniqueItemCount - suggestedCountRef.current}개로 다시
                      </button>
                    )}
                  <button
                    onClick={() => setResultsOpen(true)}
                    className="shrink-0 rounded-full bg-accent-blue px-3 py-1 text-[12px] font-semibold text-black"
                  >
                    펼치기
                  </button>
                  <button
                    onClick={() => {
                      setResults(null);
                      setActiveIdx(null);
                    }}
                    aria-label="결과 닫기"
                    className="shrink-0 rounded-full bg-white/[0.12] px-2 py-1 text-[12px] text-white"
                  >
                    ✕
                  </button>
                </div>
              )}
              {/* 하고 싶은 일이 있으면: 재료보다 먼저 해결 조건 */}
              {goal.trim() && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    openNeeds();
                  }}
                  className="mb-2 flex w-full items-center gap-2 rounded-xl bg-white/[0.1] px-3 py-2 text-left ring-1 ring-white/20"
                >
                  <span className="min-w-0 flex-1 truncate text-[12px] text-white">
                    {needs?.goal === goal.trim() && needs.status === "done"
                      ? `해결 조건 ${needs.list.filter((c) => c.found.length).length}/${needs.list.length} · 맞는 재료 찾는 중`
                      : "해결 조건부터 보기 · 어떤 원리로 풀 수 있나"}
                  </span>
                  <span className="shrink-0 text-[12px] font-semibold text-white">→</span>
                </button>
              )}
              {(allItems.length > 0 || allConds.length > 0) && (
                <FoundChips
                  items={allItems}
                  conds={allConds}
                  selectedKey={null}
                  onPick={(sel) => onDotTap(sel)}
                />
              )}
              {/* 카메라 작업대 */}
              {tray.length > 0 && <div className="mt-2">{trayBar}</div>}
              <div className="mt-2 flex items-center gap-2">
              <span className="flex-1 text-[11px] text-white/80">
                찾은 것 {allItems.length} · 조건 {allConds.length} · 장면 {scenes.length}/{MAX_SCENES}
                {targetScene !== null ? ` · 고칠 곳 ${targetScene + 1}` : ""}
              </span>
              {errorScene && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    retryScene(errorScene.id);
                  }}
                  className="rounded-full bg-red-900/80 px-3 py-1.5 text-[12px] text-white"
                >
                  다시 보기
                </button>
              )}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  albumInputRef.current?.click();
                }}
                disabled={full}
                aria-label="사진첩에서 사진 고르기"
                className="rounded-full bg-white/[0.15] px-2.5 py-1.5 text-[12px] text-white disabled:opacity-40"
              >
                사진첩
              </button>
              <input
                ref={albumInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onClick={(e) => e.stopPropagation()}
                onChange={onAlbumPick}
              />
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setListOpen(true);
                }}
                disabled={allItems.length + allConds.length === 0}
                aria-label="목록 보기"
                className="rounded-full bg-white/[0.15] px-2.5 py-1.5 text-[12px] text-white disabled:opacity-40"
              >
                ≡ 목록
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setSelected(null);
                  setCombineMode((m) => !m);
                }}
                disabled={allItems.length + allConds.length < 2}
                className={`rounded-full px-3 py-1.5 text-[12px] font-semibold disabled:opacity-40 ${
                  combineMode ? "bg-accent-blue text-black" : "bg-white/[0.15] text-white"
                }`}
              >
                {combineMode ? "조합 그만" : "점 조합"}
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  runSolve();
                }}
                disabled={allItems.length < 2 || results?.status === "loading"}
                className="rounded-full bg-white px-3 py-1.5 text-[12px] font-semibold text-black disabled:bg-white/20 disabled:text-white/60"
              >
                {goal.trim() ? "해결책 받기" : "AI 제안"}
              </button>
              </div>
            </div>
          )}

          {/* 점을 눌렀을 때: 카메라 위 하단 시트 */}
          {selected && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-neutral-900/95 px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3 ring-1 ring-white/10"
            >
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />
              {/* 다른 것으로 바로 바꾸기 */}
              <div className="mb-3">
                <FoundChips
                  items={allItems}
                  conds={allConds}
                  selectedKey={selKey}
                  onPick={(sel) => openDetail(sel)}
                />
              </div>
              {pins.some((p) => p.key === selKey && !p.exact) && (
                <div className="mb-2 text-[11px] text-accent-blue">
                  지금 화면과 정확히 맞지 않아 대략 위치로 보여 줘요 · 정확한 위치는 왼쪽 위 장면 사진에서
                </div>
              )}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[16px] font-semibold">{selected.spot.name}</div>
                  {selected.spot.kind === "cond" && (
                    <div className="mt-1 text-[13px] text-text-secondary">{selected.spot.detail}</div>
                  )}
                </div>
                <button
                  onClick={() => setSelected(null)}
                  className="shrink-0 rounded-full bg-white/[0.08] px-3 py-1 text-[12px] text-text-secondary"
                >
                  닫기
                </button>
              </div>
              {selected.spot.kind === "item" && (
                <div className="mt-2 min-h-[72px]">
                  {selDetail === "loading" || selDetail === undefined ? (
                    <div className="flex items-center gap-2 text-[13px] text-text-secondary">
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                      자세히 보는 중…
                    </div>
                  ) : selDetail === "error" ? (
                    <button
                      onClick={() => openDetail(selected)}
                      className="text-[13px] text-red-300"
                    >
                      못 봤어요 · 눌러서 다시
                    </button>
                  ) : (
                    <>
                      {selDetail.note && (
                        <div className="text-[13px] text-text-secondary">{selDetail.note}</div>
                      )}
                      <div className="mt-2 text-[11px] text-text-secondary">
                        특성을 누르면 작업대에 올라가요
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {selDetail.traits.map((t) => {
                          const on = tray.some((p) => p.key === `${selKey}#${t}`);
                          return (
                            <button
                              key={t}
                              onClick={() => toggleTray(selected, t)}
                              className={`rounded-full px-2.5 py-1 text-[12px] ${
                                on ? "bg-accent-blue text-black" : "bg-white/[0.08] hover:bg-white/[0.14]"
                              }`}
                            >
                              {on ? "✓ " : "+ "}
                              {t}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}
              <div className="mt-3 flex items-center gap-2">
                <button
                  onClick={() => toggleTray(selected)}
                  className={`h-10 flex-1 rounded-xl text-[13px] font-semibold ${
                    tray.some((p) => p.key === selKey)
                      ? "bg-accent-blue text-black"
                      : "bg-white/[0.1] text-text-primary"
                  }`}
                >
                  {tray.some((p) => p.key === selKey) ? "✓ 작업대에 있음 · 다시 누르면 빼기" : "통째로 작업대에 올리기"}
                </button>
              </div>
              {/* 지금 작업대: 올린 게 바로 보이게 */}
              {tray.length > 0 && <div className="mt-2">{trayBar}</div>}
            </div>
          )}

          {/* 목록: 카메라 위로 끌어올린 시트 */}
          {listOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-x-0 bottom-0 flex max-h-[75%] flex-col rounded-t-2xl bg-neutral-900/95 ring-1 ring-white/10"
            >
              <div className="flex items-center justify-between px-4 pb-2 pt-3">
                <div className="text-[15px] font-semibold">
                  찾은 것 {allItems.length} · 공간 조건 {allConds.length}
                </div>
                <button
                  onClick={() => setListOpen(false)}
                  className="rounded-full bg-white/[0.08] px-3 py-1 text-[12px] text-text-secondary"
                >
                  카메라로
                </button>
              </div>
              <div className="flex-1 overflow-y-auto px-4 pb-3">
                {allConds.length > 0 && (
                  <ul className="mb-3 flex flex-col gap-1.5">
                    {allConds.map(({ sceneId, spot }) => (
                      <li key={`${sceneId}:${spot.id}`} className="flex gap-2 text-[13px]">
                        <span className="w-16 shrink-0 text-text-secondary">{spot.name}</span>
                        <span>{spot.detail}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {allItems.map(({ sceneId, spot }) => (
                    <button
                      key={`${sceneId}:${spot.id}`}
                      onClick={() => openDetail({ sceneId, spot })}
                      className="rounded-full bg-white/[0.08] px-3 py-1.5 text-[13px] hover:bg-white/[0.14]"
                    >
                      {spot.name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="border-t border-white/10 px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3">
                <button
                  disabled
                  className="h-11 w-full rounded-xl bg-white/[0.08] text-[14px] font-semibold text-text-secondary"
                  title="다음 단계에서 연결돼요"
                >
                  해결책 받기 (준비 중)
                </button>
              </div>
            </div>
          )}

          {camError && (
            <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-[14px] text-text-secondary">
              {camError}
            </div>
          )}

          {/* 해결책 / 조합 결과: 카메라 위 시트. 고르면 재료 점이 빛난다 */}
          {resultsOpen && results && !selected && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-x-0 bottom-0 flex max-h-[62%] flex-col rounded-t-2xl bg-neutral-900/95 ring-1 ring-white/10"
            >
              <div className="flex shrink-0 items-start justify-between gap-3 px-4 pb-2 pt-3">
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-semibold">
                    {results.kind === "combine"
                      ? `조합 · ${results.label}`
                      : results.goalUsed
                        ? `‘${results.goalUsed}’ 해결책`
                        : "이 공간으로 해 볼 만한 일"}
                  </div>
                  <div className="mt-0.5 text-[11px] text-text-secondary">
                    {results.kind === "combine"
                      ? "고른 재료를 모두 맞물려 쓰는 방법이에요 · 고르면 재료가 빛나요"
                      : results.scope === "free"
                        ? "화면 속 물건은 빼고, 문제만 보고 찾은 확실 · 간단 · 발상 해결책이에요"
                        : results.goalUsed
                          ? "카메라로 찾은 것만으로 짰어요 · 고르면 재료가 빛나요"
                          : "찾은 물건을 원리로 쪼개 조합한 아이디어예요 · 고르면 재료가 빛나요"}
                  </div>
                </div>
                <button
                  onClick={() => setResultsOpen(false)}
                  className="shrink-0 rounded-full bg-white/[0.08] px-3 py-1 text-[12px] text-text-secondary"
                >
                  카메라 보기
                </button>
              </div>

              {/* 있는 재료로 먼저, 재료 상관없는 해결책은 골라서 */}
              {results.kind === "solve" && (
                <div className="mx-4 mb-2 grid shrink-0 grid-cols-2 gap-1 rounded-xl bg-black/40 p-1">
                  {(
                    [
                      ["have", "있는 재료로"],
                      ["free", "재료 상관없이"],
                    ] as Array<[Scope, string]>
                  ).map(([k, label]) => {
                    const on = (results.scope ?? "have") === k;
                    return (
                      <button
                        key={k}
                        disabled={results.status === "loading" && !on}
                        onClick={() => switchScope(k)}
                        aria-pressed={on}
                        className={`h-8 rounded-lg text-[12.5px] disabled:opacity-50 ${
                          on ? "bg-white font-semibold text-black" : "text-text-secondary hover:text-text-primary"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}
              {results.kind === "solve" && (results.hint || results.goalUsed) && (
                <div className="mx-4 mb-2 flex shrink-0 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[11px] text-text-secondary">
                    {results.hint ? `방향 · ${results.hint.split(" — ")[0].split(" / ")[0]}` : ""}
                  </span>
                  {results.goalUsed && (
                    <button
                      onClick={openNeeds}
                      className="shrink-0 rounded-full bg-white/[0.08] px-2.5 py-1 text-[11px] text-white"
                    >
                      해결 조건 보기 →
                    </button>
                  )}
                </div>
              )}
              {results.kind === "solve" && results.scope === "free" && results.noFit && (
                <div className="mx-4 mb-2 shrink-0 rounded-xl bg-white/[0.06] px-3 py-2 text-[12px] text-text-secondary">
                  찾은 재료로는 어려워요 · {results.noFit}
                </div>
              )}
              {results.kind === "solve" && !results.goalUsed && results.status !== "loading" && (
                <button
                  onClick={() => setGoalEdit("")}
                  className="mx-4 mb-2 shrink-0 rounded-xl bg-accent-blue/15 px-3 py-2 text-left text-[12px] text-accent-blue ring-1 ring-accent-blue/40"
                >
                  하고 싶은 일이 있나요? 적으면 그 일에 맞춰 다시 짜 드려요 →
                </button>
              )}
              {results.kind === "solve" && !results.goalUsed && (
                <div className="mb-2 flex shrink-0 gap-1.5 overflow-x-auto px-4 py-0.5">
                  {FLAVORS.map((f) => {
                    const on = (results.flavor ?? null) === f.id;
                    return (
                      <button
                        key={f.label}
                        disabled={results.status === "loading"}
                        onClick={() => !on && runSolve("", undefined, { flavor: f.id })}
                        className={`shrink-0 rounded-full px-3 py-1 text-[12px] disabled:opacity-50 ${
                          on ? "bg-white text-black" : "bg-white/[0.08] text-text-secondary hover:text-text-primary"
                        }`}
                      >
                        {f.label}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
                {results.status === "loading" && (
                  <div className="flex items-center gap-2 py-6 text-[13px] text-text-secondary">
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                    {results.kind === "solve"
                      ? results.scope === "free"
                        ? results.noFit
                          ? "찾은 재료로는 어려워서, 재료 상관없이 다시 찾는 중…"
                          : "재료 상관없이 가장 좋은 방법을 찾는 중… 10초쯤 걸려요"
                        : `찾은 것 ${allItems.length}개로 ${results.goalUsed ? "해결책" : "아이디어"}를 짜는 중… 10초쯤 걸려요`
                      : "조합하는 중…"}
                  </div>
                )}
                {results.status === "error" && (
                  <div className="py-4 text-[13px]">
                    <div className="text-red-300">{results.error}</div>
                    <button
                      onClick={() => (results.kind === "solve" ? runSolve(results.goalUsed) : runCombine())}
                      className="mt-2 rounded-full bg-white/[0.1] px-3 py-1.5 text-[12px]"
                    >
                      다시 해 보기
                    </button>
                  </div>
                )}
                {results.status === "done" && (
                  <ul className="flex flex-col gap-2">
                    {results.list.map((r, i) => {
                      const on = activeIdx === i;
                      return (
                        <li key={i}>
                          <div
                            className={`rounded-xl px-3 py-2.5 ring-1 ${
                              on ? "bg-accent-blue/10 ring-accent-blue/60" : "bg-white/[0.04] ring-white/[0.06]"
                            }`}
                          >
                            <button onClick={() => setActiveIdx(on ? null : i)} className="w-full text-left">
                              {r.tag ? (
                                <span className="mb-1 inline-block rounded-md px-1.5 py-0.5 text-[10px] font-semibold text-white ring-1 ring-inset ring-white/60">
                                  {r.tag}
                                </span>
                              ) : (
                                coreLabel(r) && (
                                  <div className="mb-0.5 text-[11px] font-semibold text-accent-blue">
                                    {coreLabel(r)}
                                  </div>
                                )
                              )}
                              <div className="text-[14px] font-semibold">{r.title}</div>
                              {r.need && (
                                <div className="mt-0.5 text-[11px] text-text-secondary/80">이럴 때 · {r.need}</div>
                              )}
                              {r.cause && (
                                <div className="mt-0.5 text-[11px] text-text-secondary/80">원인 · {r.cause}</div>
                              )}
                              <div className="mt-0.5 text-[12px] text-text-secondary">{r.summary}</div>
                              {r.principle && (
                                <div className="mt-1 text-[11px] text-text-secondary/80">
                                  원리 · {r.principle}
                                </div>
                              )}
                              {r.effect && (
                                <div className="mt-0.5 text-[11px] text-white/90">달라지는 것 · {r.effect}</div>
                              )}
                            </button>
                            {on && (
                              <div className="mt-2 flex flex-col gap-2 text-[12px]">
                                {r.tag && r.buy.length > 0 && (
                                  <div className="rounded-lg bg-white/[0.06] px-2.5 py-1.5">
                                    <span className="text-text-secondary">필요한 것 · </span>
                                    <span className="text-white">{r.buy.join(", ")}</span>
                                  </div>
                                )}
                                {r.uses.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  <span className="py-1 text-text-secondary">{r.tag ? "여기 있는 것" : "쓰는 것"}</span>
                                  {r.uses.map((ref) => {
                                    const s = spotByRef.get(ref);
                                    if (!s) return null;
                                    return (
                                      <button
                                        key={ref}
                                        onClick={() => {
                                          setResultsOpen(false);
                                          openDetail(s);
                                        }}
                                        className="rounded-full bg-accent-blue px-2 py-1 text-[11px] font-semibold text-black"
                                      >
                                        {s.spot.kind === "cond" ? `${s.spot.name}: ${s.spot.detail}` : s.spot.name}
                                      </button>
                                    );
                                  })}
                                </div>
                                )}
                                {r.steps.length > 0 && (
                                  <ol className="flex list-decimal flex-col gap-1 pl-5">
                                    {r.steps.map((st, j) => (
                                      <li key={j}>{st}</li>
                                    ))}
                                  </ol>
                                )}
                                {!r.tag && r.buy.length > 0 && (
                                  <div className="text-text-secondary">더 필요: {r.buy.join(", ")}</div>
                                )}
                                {r.caution && <div className="text-amber-300">주의: {r.caution}</div>}
                              </div>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* 해결 조건: 원리 방향 · 만족 조건 · 사고확장 (재료는 부가) */}
          {needsOpen && needs && !selected && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-x-0 bottom-0 flex max-h-[72%] flex-col rounded-t-2xl bg-neutral-900/95 ring-1 ring-white/10"
            >
              <div className="flex shrink-0 items-start justify-between gap-3 px-4 pb-2 pt-3">
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-semibold">‘{needs.goal}’ 해결 조건</div>
                  <div className="mt-0.5 text-[11px] text-text-secondary">
                    어떤 원리로 풀 수 있는지 먼저 · 맞는 물건을 비추면 칸이 채워져요
                  </div>
                </div>
                <button
                  onClick={() => setNeedsOpen(false)}
                  className="shrink-0 rounded-full bg-white/[0.08] px-3 py-1 text-[12px] text-text-secondary"
                >
                  카메라 보기
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
                {needs.status === "loading" && (
                  <div className="flex items-center gap-2 py-6 text-[13px] text-text-secondary">
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                    풀 수 있는 원리를 찾는 중…
                  </div>
                )}
                {needs.status === "error" && (
                  <div className="py-4 text-[13px]">
                    <div className="text-red-300">{needs.error}</div>
                    <button
                      onClick={() => {
                        setNeeds(null);
                        openNeeds();
                      }}
                      className="mt-2 rounded-full bg-white/[0.1] px-3 py-1.5 text-[12px]"
                    >
                      다시 해 보기
                    </button>
                  </div>
                )}
                {needs.status === "done" && (
                  <ul className="flex flex-col gap-2">
                    {needs.list.map((c) => {
                      const filled = c.found.length > 0;
                      const ang = angles[c.id];
                      return (
                        <li
                          key={c.id}
                          className={`rounded-xl px-3 py-2.5 ${
                            filled ? "bg-white/[0.07] ring-1 ring-white/25" : "border-[1.5px] border-dashed border-white/45"
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            {filled ? (
                              <span className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-white text-[11px] font-bold text-black">
                                ✓
                              </span>
                            ) : (
                              <span className="mt-0.5 h-[18px] w-[18px] shrink-0 rounded-full ring-[1.5px] ring-inset ring-white" />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="text-[14px] font-semibold text-white">{c.name}</div>
                              <div className="mt-0.5 text-[12px] leading-[17px] text-text-secondary">{c.science}</div>
                              {c.criteria.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap gap-1">
                                  {c.criteria.map((cr) => (
                                    <span
                                      key={cr}
                                      className="rounded-full px-2 py-0.5 text-[11px] text-white ring-1 ring-inset ring-white/30"
                                    >
                                      {cr}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {/* 부가: 찾은 것 / 재료 예 */}
                              <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px]">
                                {filled ? (
                                  <>
                                    <span className="text-text-secondary">찾은 것 ·</span>
                                    {c.found.map((ref) => {
                                      const s = spotByRef.get(ref);
                                      if (!s) return null;
                                      return (
                                        <button
                                          key={ref}
                                          onClick={() => {
                                            setNeedsOpen(false);
                                            openDetail(s);
                                          }}
                                          className="rounded-full bg-white px-2 py-0.5 font-semibold text-black"
                                        >
                                          {s.spot.name}
                                        </button>
                                      );
                                    })}
                                  </>
                                ) : (
                                  <span className="text-text-secondary/80">
                                    찾아볼 것 · {c.materials.join(", ") || "조건에 맞는 물건"}
                                  </span>
                                )}
                              </div>
                              <div className="mt-2 flex gap-1.5">
                                <button
                                  onClick={() => expandNeed(c)}
                                  disabled={ang?.status === "loading"}
                                  className="h-8 flex-1 rounded-lg bg-white/[0.1] text-[12px] text-white disabled:opacity-60"
                                >
                                  {ang?.status === "loading" ? "넓히는 중…" : "사고확장"}
                                </button>
                                <button
                                  onClick={() => solveByNeed(c)}
                                  className="h-8 flex-1 rounded-lg bg-white text-[12px] font-semibold text-black"
                                >
                                  이 방향으로 해결책
                                </button>
                              </div>
                              {ang?.status === "error" && (
                                <div className="mt-1.5 text-[11px] text-red-300">관점을 못 찾았어요 · 다시 눌러 주세요</div>
                              )}
                              {ang?.status === "done" && (
                                <div className="mt-2 flex flex-col gap-1.5 border-t border-white/10 pt-2">
                                  <span className="text-[11px] text-text-secondary">같은 원리를 쓰는 다른 곳 · 누르면 그 관점으로</span>
                                  {ang.list.map((a) => (
                                    <button
                                      key={a.field}
                                      onClick={() => solveByNeed(c, a)}
                                      className="rounded-lg bg-black/40 px-2.5 py-2 text-left ring-1 ring-white/10 hover:ring-white/30"
                                    >
                                      <div className="text-[12px] font-semibold text-white">
                                        {a.field} <span className="font-normal text-text-secondary">· {a.borrow}</span>
                                      </div>
                                      <div className="mt-0.5 text-[12px] leading-[17px] text-white/90">→ {a.idea}</div>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* 하고 싶은 일 정하기/바꾸기 */}
          {goalEdit !== null && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-0 z-20 flex items-start justify-center bg-black/75 p-4 pt-16"
            >
              <div className="w-full max-w-sm rounded-2xl bg-neutral-900 p-4 ring-1 ring-white/10">
                <div className="text-[15px] font-semibold">이 공간에서 하고 싶은 일</div>
                <textarea
                  autoFocus
                  value={goalEdit}
                  onChange={(e) => setGoalEdit(e.target.value)}
                  rows={2}
                  placeholder="예: 재택근무할 책상 자리를 만들고 싶어"
                  className="mt-3 w-full resize-none rounded-xl bg-white/[0.06] px-3 py-2.5 text-[14px] outline-none ring-1 ring-white/10 placeholder:text-text-secondary/60 focus:ring-accent-blue/60"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {GOAL_EXAMPLES.map((g) => (
                    <button
                      key={g}
                      onClick={() => setGoalEdit(g)}
                      className="rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] text-text-secondary hover:text-text-primary"
                    >
                      {g}
                    </button>
                  ))}
                </div>
                <div className="mt-4 flex gap-2">
                  <button
                    onClick={() => setGoalEdit(null)}
                    className="h-10 rounded-xl bg-white/[0.08] px-3 text-[13px] text-text-secondary"
                  >
                    취소
                  </button>
                  <button
                    onClick={() => saveGoal(goalEdit, false)}
                    className="h-10 flex-1 rounded-xl bg-white/[0.12] text-[13px] font-semibold"
                  >
                    저장
                  </button>
                  {allItems.length >= 2 && goalEdit.trim() && (
                    <button
                      onClick={() => saveGoal(goalEdit, true)}
                      className="h-10 flex-[1.6] rounded-xl bg-accent-blue text-[13px] font-semibold text-black"
                    >
                      저장하고 해결책 받기
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 장면 사진 크게: 화면이 안 맞아도 정확한 위치 확인 */}
          {photoScene !== null && (() => {
            const sc = scenes.find((s) => s.id === photoScene);
            if (!sc) return null;
            return (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute inset-0 flex flex-col bg-black/95"
              >
                <div className="flex items-center justify-between px-4 py-3">
                  <span className="min-w-0 truncate text-[14px] font-semibold">
                    {sc.album ? "사진첩" : "장면"} {sc.id + 1}
                    {sc.status === "reading" ? " · AI가 보는 중…" : ""}
                    {sc.status === "error" ? " · 못 봤어요" : ""}
                    {sc.status === "done" && sc.album && !sc.spots.length ? " · 찾은 게 없어요" : ""}
                    {sc.id === sketchSceneId && activeResult ? ` · ${activeResult.title}` : ""}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      onClick={() => setTargetScene((t) => (t === sc.id ? null : sc.id))}
                      aria-pressed={targetScene === sc.id}
                      className={`rounded-full px-3 py-1 text-[12px] ${
                        targetScene === sc.id ? "bg-white font-semibold text-black" : "bg-white/[0.1] text-white"
                      }`}
                    >
                      {targetScene === sc.id ? "고칠 곳 ✓" : "여기를 고칠 곳으로"}
                    </button>
                    <button
                      onClick={() => setPhotoScene(null)}
                      className="rounded-full bg-white/[0.1] px-3 py-1 text-[12px]"
                    >
                      카메라로
                    </button>
                  </div>
                </div>
                {targetScene === sc.id && (
                  <p className="px-4 pb-2 text-[12px] text-text-secondary">
                    해결은 이 자리에서 해요. 다른 장면에서 찾은 물건은 가져다 쓰는 재료가 돼요.
                  </p>
                )}
                <div className="flex flex-1 items-center justify-center overflow-hidden px-2 pb-4">
                  <div className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={sc.dataUrl} alt="" className="block max-h-[70vh] max-w-full" />
                    {sc.id === sketchSceneId && sketchShapes && sketchKey && (
                      <SpaceSketch key={`photo-${sketchKey}`} shapes={sketchShapes} resolve={resolveIn(sc.id)} />
                    )}
                    {sc.spots.map((spot) => {
                      const ref = refOf(sc.id, spot);
                      const drawnHere = sc.id === sketchSceneId && !!sketchShapes;
                      // 스케치가 있으면 해결책에 쓰이는 점만 남기고, 스케치가 글로 가리키는 점은 이름표 없이
                      if (drawnHere && !keepRef(ref)) return null;
                      if (drawnHere && sketchRefs.has(ref))
                        return (
                          <button
                            key={spot.id}
                            aria-label={spot.name}
                            onClick={() => {
                              setPhotoScene(null);
                              openDetail({ sceneId: sc.id, spot });
                            }}
                            className="absolute h-8 w-8 -translate-x-1/2 -translate-y-1/2"
                            style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%` }}
                          />
                        );
                      const on =
                        (selected?.sceneId === sc.id && selected.spot.id === spot.id) ||
                        (!selected && litRefs.has(ref));
                      return (
                        <button
                          key={spot.id}
                          onClick={() => {
                            setPhotoScene(null);
                            openDetail({ sceneId: sc.id, spot });
                          }}
                          className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
                          style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%` }}
                        >
                          <span
                            className={
                              on
                                ? "h-3.5 w-3.5 rounded-full bg-accent-blue ring-2 ring-white"
                                : spot.kind === "cond"
                                  ? "h-3 w-3 rounded-full border-2 border-white bg-black/30"
                                  : "h-2.5 w-2.5 rounded-full bg-white shadow-[0_0_0_2px_rgba(0,0,0,0.4)]"
                            }
                          />
                          <span
                            className={`mt-0.5 max-w-[8rem] truncate rounded-full px-1.5 text-[10px] ${
                              on ? "bg-accent-blue text-black" : "bg-black/60 text-white"
                            }`}
                          >
                            {spot.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* 사용법 */}
          {guideOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-0 flex items-center justify-center bg-black/80 p-5"
            >
              <div className="w-full max-w-sm rounded-2xl bg-neutral-900 p-5 ring-1 ring-white/10">
                <div className="text-[16px] font-semibold">이렇게 찾아요</div>
                <ol className="mt-4 flex flex-col gap-3 text-[13px] leading-relaxed">
                  <GuideStep n={1} title="비추고 톡">
                    보고 싶은 곳을 비추고 화면을 톡 치면 AI가 그 장면을 봐요.
                  </GuideStep>
                  <GuideStep n={2} title="3~5초 그대로">
                    잠깐 그대로 들고 있으면 쓸 만한 것 위에 하얀 점이 떠요. 테두리 점은 빛·전기 같은 공간 조건이에요.
                  </GuideStep>
                  <GuideStep n={3} title="점 누르기">
                    점을 누르면 재질과 쓰임새를 자세히 알려 줘요.
                  </GuideStep>
                  <GuideStep n={4} title="다른 곳도 톡">
                    다른 곳을 비추고 또 톡 치면 점이 쌓여요. 화면을 옮겨 점이 사라져도 아래 칩을 누르면 그 물건을 다시 띄워 줘요. 그 자리에 없으면 &lsquo;사진첩&rsquo;으로 찍어 둔 사진을 골라도 돼요. 고치고 싶은 자리의 장면을 크게 열어 &lsquo;여기를 고칠 곳으로&rsquo;를 누르면, 다른 장면의 물건은 가져다 쓰는 재료가 돼요.
                  </GuideStep>
                  <GuideStep n={5} title="해결책 · 조합">
                    찾은 것이 {AUTO_SUGGEST_MIN}개쯤 모이면 AI가 &ldquo;A + B로 이런 걸&rdquo; 하는 조합 아이디어를 먼저 띄워요. 하고 싶은 일을 정했으면 &lsquo;해결책 받기&rsquo;로 그 일에 맞춰 짜 줘요. &lsquo;점 조합&rsquo;을 켜고 점을 톡톡 고르면 그 점들로 직접 조합해요. 아이디어를 고르면 재료가 파랗게 빛나고, 그 장면 위에 만드는 모습이 하얀 선으로 그려져요. 화면을 옮겨도 왼쪽 위 장면에서 다시 볼 수 있어요.
                  </GuideStep>
                </ol>
                <p className="mt-4 text-[12px] text-text-secondary">
                  장면은 최대 {MAX_SCENES}번까지 볼 수 있어요. 화면은 저장하지 않아요.
                </p>
                <button
                  onClick={closeGuide}
                  className="mt-4 h-11 w-full rounded-xl bg-accent-blue text-[14px] font-semibold text-black"
                >
                  시작하기
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
