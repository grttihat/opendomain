"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useIdea } from "../state/IdeaContext";
import { apiPath } from "@/lib/apiPath";
import {
  KO_LABELS,
  emptyCard,
  itemKey,
  mergeCard,
  type SpaceCard,
} from "@/lib/spaceScan";

// 공간 모드: 하고 싶은 일 → 카메라로 공간 훑기 → 공간 카드.
//
// 셔터는 없다. 화면을 비추는 동안 두 가지가 동시에 돈다.
//  1) 기기 안 감지기(MediaPipe, 80종): 비추는 즉시 사물 위에 이름표.
//  2) 장면 자동 저장: 카메라가 멈춰 있고(흔들림 없음) 앞 장면과 충분히
//     다를 때 한 장 잘라 바로 /api/scan-space 로 보낸다. 장면마다 따로,
//     최대 2개씩 동시에. 결과는 도착하는 대로 공간 카드에 합친다.
// 그래서 다 훑었을 즈음엔 카드가 대부분 채워져 있다. 사진은 메모리에만
// 두고 닫으면 버린다.

const MAX_FRAMES = 6;
const MAX_INFLIGHT = 2;
const MP_VERSION = "0.10.21"; // keep in sync with package.json
const WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite";

// 장면 고르기 기준 (64×48 흑백 축소본의 평균 밝기 차, 0~255)
const SAMPLE_MS = 350;
const STEADY_MOTION = 7; // 이보다 작게 움직이면 "멈춤"
const STEADY_FOR_MS = 500; // 이만큼 멈춰 있어야 담는다
const NOVELTY_MIN = 20; // 마지막으로 담은 장면과 이만큼 달라야 새 장면
const MIN_GAP_MS = 1800;
const SEEN_TO_SHOW = 4; // 감지기가 이만큼 본 이름표만 하단 줄에

type Phase = "goal" | "scan" | "card";
type Frame = { id: number; dataUrl: string; status: "reading" | "done" | "error" };
type Dot = { key: string; label: string; x: number; y: number };

type Detector = {
  detectForVideo: (
    v: HTMLVideoElement,
    ts: number,
  ) => {
    detections: {
      boundingBox?: { originX: number; originY: number; width: number; height: number };
      categories: { categoryName: string; score: number }[];
    }[];
  };
  close: () => void;
};

const GOAL_EXAMPLES = [
  "재택근무할 책상 자리를 만들고 싶어",
  "좁은 부엌에서 홈카페를 하고 싶어",
  "이 방에서 영상 촬영을 하고 싶어",
];

function grayThumb(
  v: HTMLVideoElement,
  canvas: HTMLCanvasElement,
): Uint8ClampedArray | null {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const out = new Uint8ClampedArray(canvas.width * canvas.height);
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    out[j] = (data[i] * 3 + data[i + 1] * 6 + data[i + 2]) / 10;
  }
  return out;
}

function meanAbsDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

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

export default function SpaceScanner({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { apiHeaders } = useIdea();

  const [phase, setPhase] = useState<Phase>("goal");
  const [goal, setGoal] = useState("");
  const [frames, setFrames] = useState<Frame[]>([]);
  const [card, setCard] = useState<SpaceCard>(emptyCard);
  const [dots, setDots] = useState<Dot[]>([]);
  const [seen, setSeen] = useState<string[]>([]);
  const [camError, setCamError] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [flash, setFlash] = useState(0);
  const [selectedItem, setSelectedItem] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectorRef = useRef<Detector | null>(null);
  const thumbCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevThumbRef = useRef<Uint8ClampedArray | null>(null);
  const lastSentThumbRef = useRef<Uint8ClampedArray | null>(null);
  const steadySinceRef = useRef(0);
  const lastSendAtRef = useRef(0);
  const frameCountRef = useRef(0);
  const queueRef = useRef<Frame[]>([]);
  const inflightRef = useRef(0);
  const cardRef = useRef<SpaceCard>(card);
  const goalRef = useRef(goal);
  const seenCountRef = useRef<Map<string, number>>(new Map());
  // 닫았다 열면 이전 요청 결과를 버리기 위한 세션 번호.
  const sessionRef = useRef(0);

  cardRef.current = card;
  goalRef.current = goal;

  const readingCount = frames.filter((f) => f.status === "reading").length;

  // ── 초기화 ─────────────────────────────────────────────
  const resetAll = useCallback(() => {
    sessionRef.current += 1;
    setPhase("goal");
    setFrames([]);
    setCard(emptyCard());
    setDots([]);
    setSeen([]);
    setCamError(null);
    setScanError(null);
    setSelectedItem(null);
    prevThumbRef.current = null;
    lastSentThumbRef.current = null;
    steadySinceRef.current = 0;
    lastSendAtRef.current = 0;
    frameCountRef.current = 0;
    queueRef.current = [];
    inflightRef.current = 0;
    seenCountRef.current = new Map();
  }, []);

  useEffect(() => {
    if (!open) resetAll();
  }, [open, resetAll]);

  // ── 장면 보내기 (최대 2개씩 동시) ─────────────────────────
  const pump = useCallback(() => {
    while (inflightRef.current < MAX_INFLIGHT && queueRef.current.length) {
      const frame = queueRef.current.shift()!;
      const session = sessionRef.current;
      inflightRef.current += 1;
      const known = cardRef.current.items.map((it) => it.name);
      fetch(apiPath("/api/scan-space"), {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          images: [{ mediaType: "image/jpeg", data: frame.dataUrl }],
          goal: goalRef.current.trim() || null,
          known,
        }),
      })
        .then(async (res) => {
          const json = await res.json();
          if (!res.ok) throw new Error(json.error ?? `오류 ${res.status}`);
          return json as SpaceCard;
        })
        .then((result) => {
          if (session !== sessionRef.current) return;
          setCard((c) => mergeCard(c, result, frame.id));
          setFrames((fs) =>
            fs.map((f) => (f.id === frame.id ? { ...f, status: "done" } : f)),
          );
        })
        .catch((err) => {
          if (session !== sessionRef.current) return;
          setScanError(err instanceof Error ? err.message : String(err));
          setFrames((fs) =>
            fs.map((f) => (f.id === frame.id ? { ...f, status: "error" } : f)),
          );
        })
        .finally(() => {
          if (session !== sessionRef.current) return;
          inflightRef.current -= 1;
          pump();
        });
    }
  }, [apiHeaders]);

  const takeFrame = useCallback(
    (thumb: Uint8ClampedArray | null) => {
      const v = videoRef.current;
      if (!v || frameCountRef.current >= MAX_FRAMES) return;
      const dataUrl = captureJpeg(v);
      if (!dataUrl) return;
      const frame: Frame = { id: frameCountRef.current, dataUrl, status: "reading" };
      frameCountRef.current += 1;
      lastSendAtRef.current = performance.now();
      if (thumb) lastSentThumbRef.current = thumb;
      setFrames((fs) => [...fs, frame]);
      setFlash((n) => n + 1);
      queueRef.current.push(frame);
      pump();
    },
    [pump],
  );

  // ── 카메라 켜고 끄기 ─────────────────────────────────────
  useEffect(() => {
    if (!open || phase !== "scan") return;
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
      setDots([]);
    };
  }, [open, phase]);

  // ── 실시간 감지기 (실패해도 훑기는 계속) ───────────────────
  useEffect(() => {
    if (!open || phase !== "scan") return;
    let stopped = false;
    let raf = 0;
    let lastRun = 0;

    const ensureDetector = async () => {
      if (detectorRef.current) return detectorRef.current;
      const { FilesetResolver, ObjectDetector } = await import(
        "@mediapipe/tasks-vision"
      );
      const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
      const make = (delegate: "GPU" | "CPU") =>
        ObjectDetector.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate },
          runningMode: "VIDEO",
          scoreThreshold: 0.4,
          maxResults: 8,
          categoryDenylist: ["person"],
        });
      const det = await make("GPU").catch(() => make("CPU"));
      detectorRef.current = det as unknown as Detector;
      return detectorRef.current;
    };

    const loop = (det: Detector) => {
      if (stopped) return;
      raf = requestAnimationFrame(() => loop(det));
      const now = performance.now();
      if (now - lastRun < 120) return;
      lastRun = now;
      const v = videoRef.current;
      const stage = stageRef.current;
      if (!v || !stage || v.readyState < 2 || !v.videoWidth) return;
      let result;
      try {
        result = det.detectForVideo(v, now);
      } catch {
        return;
      }
      // object-cover 화면 좌표로 옮긴다.
      const cw = stage.clientWidth;
      const ch = stage.clientHeight;
      const s = Math.max(cw / v.videoWidth, ch / v.videoHeight);
      const dx = (cw - v.videoWidth * s) / 2;
      const dy = (ch - v.videoHeight * s) / 2;
      const next: Dot[] = [];
      const counts = seenCountRef.current;
      let seenChanged = false;
      result.detections.forEach((d, i) => {
        const name = d.categories[0]?.categoryName;
        const label = name ? KO_LABELS[name] : undefined;
        const b = d.boundingBox;
        if (!label || !b) return;
        next.push({
          key: `${label}-${i}`,
          label,
          x: (b.originX + b.width / 2) * s + dx,
          y: (b.originY + b.height / 2) * s + dy,
        });
        const c = (counts.get(label) ?? 0) + 1;
        counts.set(label, c);
        if (c === SEEN_TO_SHOW) seenChanged = true;
      });
      setDots(next);
      if (seenChanged) {
        setSeen(
          Array.from(counts.entries())
            .filter(([, c]) => c >= SEEN_TO_SHOW)
            .map(([l]) => l),
        );
      }
    };

    ensureDetector()
      .then((det) => {
        if (!stopped) loop(det);
      })
      .catch(() => {
        // 감지기 없이도 장면 저장·읽기는 그대로 된다.
      });

    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
    };
  }, [open, phase]);

  useEffect(() => {
    return () => {
      detectorRef.current?.close();
      detectorRef.current = null;
    };
  }, []);

  // ── 장면 자동 저장 ──────────────────────────────────────
  useEffect(() => {
    if (!open || phase !== "scan") return;
    if (!thumbCanvasRef.current) {
      const c = document.createElement("canvas");
      c.width = 64;
      c.height = 48;
      thumbCanvasRef.current = c;
    }
    const canvas = thumbCanvasRef.current;
    const id = window.setInterval(() => {
      const v = videoRef.current;
      if (!v || v.readyState < 2 || !v.videoWidth) return;
      if (frameCountRef.current >= MAX_FRAMES) return;
      const thumb = grayThumb(v, canvas);
      if (!thumb) return;
      const prev = prevThumbRef.current;
      prevThumbRef.current = thumb;
      const now = performance.now();
      const motion = prev ? meanAbsDiff(thumb, prev) : 255;
      if (motion > STEADY_MOTION) {
        steadySinceRef.current = 0;
        return;
      }
      if (!steadySinceRef.current) steadySinceRef.current = now;
      if (now - steadySinceRef.current < STEADY_FOR_MS) return;
      if (now - lastSendAtRef.current < MIN_GAP_MS) return;
      const last = lastSentThumbRef.current;
      const novelty = last ? meanAbsDiff(thumb, last) : 255;
      if (novelty < NOVELTY_MIN) return;
      takeFrame(thumb);
    }, SAMPLE_MS);
    return () => window.clearInterval(id);
  }, [open, phase, takeFrame]);

  // 화면을 톡 치면 지금 장면을 바로 담는다(자동으로 안 잡힌 곳용).
  const onStageTap = () => {
    if (frameCountRef.current >= MAX_FRAMES) return;
    const v = videoRef.current;
    const canvas = thumbCanvasRef.current;
    takeFrame(v && canvas ? grayThumb(v, canvas) : null);
  };

  if (!open) return null;

  const itemNamesKeyed = card.items.map((it) => itemKey(it.name));
  const pendingSeen = seen.filter(
    (l) => !itemNamesKeyed.some((k) => k.includes(itemKey(l))),
  );
  const full = frames.length >= MAX_FRAMES;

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
          {phase !== "goal" && goal.trim() && (
            <div className="truncate text-[12px] text-text-secondary">{goal.trim()}</div>
          )}
        </div>
        {phase !== "goal" && (
          <div className="flex items-center gap-1" aria-label={`장면 ${frames.length}/${MAX_FRAMES}`}>
            {Array.from({ length: MAX_FRAMES }).map((_, i) => {
              const f = frames[i];
              return (
                <span
                  key={i}
                  className={`h-1.5 w-1.5 rounded-full ${
                    !f
                      ? "bg-white/20"
                      : f.status === "reading"
                        ? "animate-pulse bg-accent-blue"
                        : f.status === "error"
                          ? "bg-red-400"
                          : "bg-white"
                  }`}
                />
              );
            })}
          </div>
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
            onClick={() => setPhase("scan")}
            className="mt-2 h-12 rounded-xl bg-accent-blue text-[15px] font-semibold text-black"
          >
            {goal.trim() ? "카메라 켜고 둘러보기" : "일단 둘러보기"}
          </button>
          <p className="text-[12px] leading-relaxed text-text-secondary">
            카메라로 공간을 천천히 비추면 쓸 만한 것들을 찾아 드려요. 화면은 저장하지 않아요.
          </p>
        </div>
      )}

      {phase === "scan" && (
        <>
          <div
            ref={stageRef}
            onClick={onStageTap}
            className="relative flex-1 overflow-hidden"
          >
            <video
              ref={videoRef}
              playsInline
              muted
              className="absolute inset-0 h-full w-full object-cover"
            />
            {/* 담을 때 잠깐 밝게 */}
            <div
              key={flash}
              className={flash ? "pointer-events-none absolute inset-0 animate-[scanflash_0.4s_ease-out] bg-white/0" : "hidden"}
            />
            {dots.map((d) => (
              <div
                key={d.key}
                className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center transition-all duration-150"
                style={{ left: d.x, top: d.y }}
              >
                <span className="h-2.5 w-2.5 rounded-full bg-white shadow-[0_0_0_3px_rgba(0,0,0,0.35)]" />
                <span className="mt-1 rounded-full bg-black/55 px-2 py-0.5 text-[11px] text-white">
                  {d.label}
                </span>
              </div>
            ))}
            {camError && (
              <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-[14px] text-text-secondary">
                {camError}
              </div>
            )}
            {!camError && (
              <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
                <span className="rounded-full bg-black/55 px-3 py-1 text-[12px] text-white/90">
                  {full
                    ? "장면을 다 담았어요"
                    : frames.length === 0
                      ? "천천히 둘러보세요. 잠깐 멈추면 담아요"
                      : "놓친 곳은 화면을 톡 치면 담아요"}
                </span>
              </div>
            )}
          </div>

          {/* 발견한 것 */}
          <div className="border-t border-white/10 bg-black px-4 pb-4 pt-3">
            <div className="mb-2 flex items-center justify-between text-[12px] text-text-secondary">
              <span>
                발견한 것 {card.items.length}
                {readingCount > 0 && ` · 읽는 중 ${readingCount}`}
              </span>
            </div>
            <div className="flex min-h-[32px] gap-1.5 overflow-x-auto pb-1">
              {card.items.map((it) => (
                <span
                  key={it.id}
                  className="shrink-0 rounded-full bg-white px-3 py-1 text-[12px] font-medium text-black"
                >
                  {it.name}
                </span>
              ))}
              {pendingSeen.map((l) => (
                <span
                  key={`seen-${l}`}
                  className="shrink-0 rounded-full bg-white/[0.08] px-3 py-1 text-[12px] text-text-secondary"
                >
                  {l}
                </span>
              ))}
              {card.items.length === 0 && pendingSeen.length === 0 && (
                <span className="text-[12px] text-text-secondary/70">아직 없어요</span>
              )}
            </div>
            {scanError && (
              <div className="mt-1 text-[12px] text-red-300">{scanError}</div>
            )}
            <button
              onClick={() => setPhase("card")}
              disabled={frames.length === 0}
              className="mt-3 h-11 w-full rounded-xl bg-accent-blue text-[14px] font-semibold text-black disabled:bg-white/[0.08] disabled:text-text-secondary"
            >
              다 둘러봤어요
            </button>
          </div>
        </>
      )}

      {phase === "card" && (
        <div className="flex-1 overflow-y-auto px-4 pb-28">
          <div className="pt-2 text-[17px] font-semibold">
            {card.summary || (readingCount ? "공간을 읽는 중이에요" : "공간 카드")}
          </div>
          {readingCount > 0 && (
            <div className="mt-1 text-[12px] text-text-secondary">
              장면 {readingCount}개를 아직 읽고 있어요. 도착하는 대로 채워져요.
            </div>
          )}

          {/* 장면 */}
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
            {frames.map((f) => (
              <div
                key={f.id}
                className="relative aspect-[4/3] w-40 shrink-0 overflow-hidden rounded-lg bg-white/[0.06]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.dataUrl} alt={`장면 ${f.id + 1}`} className="h-full w-full object-cover" />
                {card.items
                  .filter((it) => it.where.frame === f.id)
                  .map((it) => (
                    <span
                      key={it.id}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full transition-all ${
                        selectedItem === it.id
                          ? "h-3.5 w-3.5 bg-accent-blue ring-2 ring-white"
                          : "h-2 w-2 bg-white/90 ring-1 ring-black/40"
                      }`}
                      style={{ left: `${it.where.x * 100}%`, top: `${it.where.y * 100}%` }}
                    />
                  ))}
                {f.status === "reading" && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/40 text-[11px] text-white">
                    읽는 중
                  </div>
                )}
                {f.status === "error" && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/50 text-[11px] text-red-200">
                    못 읽었어요
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* 있는 것 */}
          <h3 className="mt-5 text-[13px] font-semibold text-text-secondary">
            있는 것 {card.items.length}
          </h3>
          <ul className="mt-2 flex flex-col gap-2">
            {card.items.map((it) => (
              <li key={it.id}>
                <button
                  onClick={() => setSelectedItem((s) => (s === it.id ? null : it.id))}
                  className={`w-full rounded-xl px-3 py-2.5 text-left ring-1 transition-colors ${
                    selectedItem === it.id
                      ? "bg-accent-blue/10 ring-accent-blue/50"
                      : "bg-white/[0.04] ring-white/[0.06] hover:bg-white/[0.07]"
                  }`}
                >
                  <div className="text-[14px] font-medium">{it.name}</div>
                  {it.note && (
                    <div className="mt-0.5 text-[12px] text-text-secondary">{it.note}</div>
                  )}
                  {it.traits.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {it.traits.map((t) => (
                        <span
                          key={t}
                          className="rounded-full bg-white/[0.07] px-2 py-0.5 text-[11px] text-text-secondary"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                </button>
              </li>
            ))}
          </ul>

          {/* 공간 조건 */}
          {card.conditions.length > 0 && (
            <>
              <h3 className="mt-5 text-[13px] font-semibold text-text-secondary">공간 조건</h3>
              <ul className="mt-2 flex flex-col gap-1.5">
                {card.conditions.map((c, i) => (
                  <li key={i} className="flex gap-2 text-[13px]">
                    <span className="w-16 shrink-0 text-text-secondary">{c.kind}</span>
                    <span>{c.detail}</span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {/* 모르는 것 */}
          {card.unknowns.length > 0 && (
            <>
              <h3 className="mt-5 text-[13px] font-semibold text-text-secondary">아직 모르는 것</h3>
              <ul className="mt-2 flex flex-col gap-2">
                {card.unknowns.map((u, i) => (
                  <li
                    key={i}
                    className="flex items-start justify-between gap-3 rounded-xl bg-white/[0.04] px-3 py-2.5 text-[13px]"
                  >
                    <span>{u.question}</span>
                    {u.ask === "show" && !full && (
                      <button
                        onClick={() => setPhase("scan")}
                        className="shrink-0 rounded-full bg-white/[0.08] px-2.5 py-1 text-[11px] text-text-primary hover:bg-white/[0.16]"
                      >
                        비춰 보기
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}

          {/* 하단 버튼 */}
          <div className="fixed inset-x-0 bottom-0 flex gap-2 border-t border-white/10 bg-black px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3">
            {!full && (
              <button
                onClick={() => setPhase("scan")}
                className="h-11 flex-1 rounded-xl bg-white/[0.08] text-[14px] font-medium hover:bg-white/[0.14]"
              >
                더 둘러보기
              </button>
            )}
            <button
              disabled
              className="h-11 flex-[2] rounded-xl bg-white/[0.08] text-[14px] font-semibold text-text-secondary"
              title="다음 단계에서 연결돼요"
            >
              해결책 받기 (준비 중)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
