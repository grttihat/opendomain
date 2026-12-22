"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useIdea } from "../state/IdeaContext";
import { apiPath } from "@/lib/apiPath";
import { itemKey, type Spot, type SpotDetail } from "@/lib/spaceScan";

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
const GUIDE_KEY = "spaceLiveGuideSeen";

type Thumbs = { fine: Int16Array; coarse: Int16Array; contrast: number };
type Scene = {
  id: number;
  dataUrl: string;
  thumbs: Thumbs;
  status: "reading" | "done" | "error";
  spots: Spot[];
  doneAt: number;
  error?: string;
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
  const rx = near ? 4 : Math.floor(CW * 0.45);
  const ry = near ? 4 : Math.floor(CH * 0.45);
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
  onSelect,
}: {
  p: Placed;
  selected: boolean;
  onSelect: () => void;
}) {
  const cond = p.spot.kind === "cond";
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

  const videoRef = useRef<HTMLVideoElement>(null);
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
    if (guideOpen || listOpen) return;
    if (selected) {
      setSelected(null);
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
      const reading = list.filter((s) => s.status === "reading");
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

  if (!open) return null;

  // ── 상태 문구 ─────────────────────────────────────────────
  const readingScenes = scenes.filter((s) => s.status === "reading");
  const errorScene = [...scenes].reverse().find((s) => s.status === "error");
  const latestDone = [...scenes].reverse().find((s) => s.status === "done");
  const justFound = latestDone && now - latestDone.doneAt < FOUND_SHOW_MS ? latestDone : null;
  const full = scenes.length >= MAX_SCENES;

  let status: { text: string; tone: "plain" | "busy" | "good" | "bad" };
  if (camError) status = { text: camError, tone: "bad" };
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
          {phase === "live" && goal.trim() && (
            <div className="truncate text-[12px] text-text-secondary">{goal.trim()}</div>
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
            카메라로 공간을 비추고 톡 치면 쓸 만한 것 위에 점이 떠요. 화면은 저장하지 않아요.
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
          {readingScenes.length > 0 && !lostReading && (
            <div className="pointer-events-none absolute inset-0 overflow-hidden">
              <div className="absolute inset-x-0 top-0 h-1/3 animate-[scansweep_1.6s_ease-in-out_infinite] bg-gradient-to-b from-transparent via-accent-blue/25 to-transparent" />
            </div>
          )}

          {/* 찾은 점들 */}
          {!guideOpen &&
            placed.map((p) => (
              <SpotDot
                key={p.key}
                p={p}
                selected={selKey === p.key}
                onSelect={() => openDetail({ sceneId: p.sceneId, spot: p.spot })}
              />
            ))}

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
          {!guideOpen && !selected && !listOpen && (
            <div className="absolute inset-x-0 bottom-0 flex items-center gap-2 px-4 pb-[calc(env(safe-area-inset-bottom)+0.9rem)] pt-6 bg-gradient-to-t from-black/70 to-transparent">
              <span className="flex-1 text-[12px] text-white/85">
                찾은 것 {allItems.length} · 공간 조건 {allConds.length} · 장면 {scenes.length}/{MAX_SCENES}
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
                  setListOpen(true);
                }}
                disabled={allItems.length + allConds.length === 0}
                className="rounded-full bg-white/90 px-3 py-1.5 text-[12px] font-semibold text-black disabled:bg-white/20 disabled:text-white/60"
              >
                목록 보기
              </button>
            </div>
          )}

          {/* 점을 눌렀을 때: 카메라 위 하단 시트 */}
          {selected && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-neutral-900/95 px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3 ring-1 ring-white/10"
            >
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />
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
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {selDetail.traits.map((t) => (
                          <span
                            key={t}
                            className="rounded-full bg-white/[0.08] px-2.5 py-1 text-[12px]"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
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
                    다른 곳을 비추고 또 톡 치면 점이 쌓여요. 아까 본 곳으로 돌아가면 그 점들이 다시 보여요.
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
