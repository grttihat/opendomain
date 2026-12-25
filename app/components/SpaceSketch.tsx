"use client";

import { useEffect, useRef, useState } from "react";
import type { SketchAnchor, SketchPt, SketchShape } from "@/lib/spaceScan";

// 해결책을 장면 위에 하얀 분필 선으로 그린다. 부모 상자 = 장면 사진과 같은
// 비율(라이브 화면에서는 추적으로 옮긴 장면 상자, 미리보기·크게 보기에서는
// 사진 자체). 좌표는 0~1 → 상자 픽셀. 선은 살짝 흔들려 손그림처럼, 하나씩
// 그어지듯 나타난다.

type Props = {
  shapes: SketchShape[];
  // 점 ref → 장면 좌표(0~1). 이 장면에 없는 점이면 null.
  resolve: (ref: string) => SketchPt | null;
  compact?: boolean; // 작은 미리보기: 가는 선, 글자 없음
  animate?: boolean;
};

// 같은 그림은 매번 같은 흔들림
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type P = { x: number; y: number };

// 점들을 지나는 흔들리는 선
function wobblyPath(pts: P[], amp: number, rand: () => number, closed = false): string {
  const seq = closed ? [...pts, pts[0]] : pts;
  const dense: P[] = [];
  for (let i = 0; i < seq.length - 1; i++) {
    const a = seq[i];
    const b = seq[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.round(len / 28));
    const nx = -(b.y - a.y) / (len || 1);
    const ny = (b.x - a.x) / (len || 1);
    for (let j = 0; j < n; j++) {
      const t = j / n;
      const j0 = j === 0 ? 0.3 : 1;
      const off = (rand() - 0.5) * 2 * amp * j0;
      dense.push({ x: a.x + (b.x - a.x) * t + nx * off, y: a.y + (b.y - a.y) * t + ny * off });
    }
  }
  const last = seq[seq.length - 1];
  dense.push({ x: last.x + (rand() - 0.5) * amp, y: last.y + (rand() - 0.5) * amp });
  let d = `M${dense[0].x.toFixed(1)},${dense[0].y.toFixed(1)}`;
  for (let i = 1; i < dense.length - 1; i++) {
    const mx = (dense[i].x + dense[i + 1].x) / 2;
    const my = (dense[i].y + dense[i + 1].y) / 2;
    d += ` Q${dense[i].x.toFixed(1)},${dense[i].y.toFixed(1)} ${mx.toFixed(1)},${my.toFixed(1)}`;
  }
  const end = dense[dense.length - 1];
  d += ` L${end.x.toFixed(1)},${end.y.toFixed(1)}`;
  return d;
}

// 살짝 덜 닫히고 겹치는 손그림 동그라미
function wobblyRing(c: P, rx: number, ry: number, rand: () => number): string {
  const start = rand() * Math.PI * 2;
  const sweep = Math.PI * 2 + 0.35 + rand() * 0.3;
  const n = 22;
  const pts: P[] = [];
  for (let i = 0; i <= n; i++) {
    const a = start + (sweep * i) / n;
    const k = 1 + (rand() - 0.5) * 0.08 + (i / n) * 0.06;
    pts.push({ x: c.x + Math.cos(a) * rx * k, y: c.y + Math.sin(a) * ry * k });
  }
  let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2;
    const my = (pts[i].y + pts[i + 1].y) / 2;
    d += ` Q${pts[i].x.toFixed(1)},${pts[i].y.toFixed(1)} ${mx.toFixed(1)},${my.toFixed(1)}`;
  }
  return d;
}

// 꺾은선을 따라 물결치는 선(흐름 표시). shift = 선 옆으로 평행 이동.
function wavyAlong(pts: P[], amp: number, wave: number, shift: number, phase: number): { d: string; end: P; endAng: number } {
  const dense: P[] = [];
  let dist = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / len;
    const ny = (b.x - a.x) / len;
    const n = Math.max(2, Math.round(len / 4));
    for (let j = 0; j < n; j++) {
      const t = j / n;
      const off = shift + Math.sin(((dist + len * t) / wave) * Math.PI * 2 + phase) * amp;
      dense.push({ x: a.x + (b.x - a.x) * t + nx * off, y: a.y + (b.y - a.y) * t + ny * off });
    }
    dist += len;
  }
  const a = pts[pts.length - 2];
  const b = pts[pts.length - 1];
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const end = { x: b.x + (-(b.y - a.y) / len) * shift, y: b.y + ((b.x - a.x) / len) * shift };
  dense.push(end);
  let d = `M${dense[0].x.toFixed(1)},${dense[0].y.toFixed(1)}`;
  for (let i = 1; i < dense.length; i++) d += ` L${dense[i].x.toFixed(1)},${dense[i].y.toFixed(1)}`;
  return { d, end, endAng: Math.atan2(b.y - a.y, b.x - a.x) };
}

function head(p: P, ang: number, hl: number): string {
  const h1 = { x: p.x - Math.cos(ang - 0.45) * hl, y: p.y - Math.sin(ang - 0.45) * hl };
  const h2 = { x: p.x - Math.cos(ang + 0.45) * hl, y: p.y - Math.sin(ang + 0.45) * hl };
  return `M${h1.x.toFixed(1)},${h1.y.toFixed(1)} L${p.x.toFixed(1)},${p.y.toFixed(1)} L${h2.x.toFixed(1)},${h2.y.toFixed(1)}`;
}

type Drawn = {
  paths: { d: string; dash?: boolean; faint?: boolean; hatch?: boolean }[];
  labels: { x: number; y: number; text: string; anchor?: "start" | "middle" | "end"; boxed?: boolean }[];
  badge?: { x: number; y: number; n: number };
};

export default function SpaceSketch({ shapes, resolve, compact = false, animate = true }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const drawn: Drawn[] = [];
  if (size && size.w > 0 && size.h > 0) {
    const { w, h } = size;
    const s = Math.min(w, h);
    const amp = compact ? 0.6 : Math.max(1.2, s / 260);
    const toPx = (p: SketchPt): P => ({ x: p[0] * w, y: p[1] * h });
    const at = (a: SketchAnchor): { p: P; isItem: boolean } | null => {
      if (typeof a === "string") {
        const r = resolve(a);
        return r ? { p: toPx(r), isItem: true } : null;
      }
      return { p: toPx(a), isItem: false };
    };
    const clampLabel = (x: number, y: number) => ({
      x: Math.min(Math.max(x, 8), w - 8),
      y: Math.min(Math.max(y, 14), h - 6),
    });

    shapes.forEach((sh, i) => {
      const rand = rng(i * 7919 + 17);
      const out: Drawn = { paths: [], labels: [] };
      if (sh.t === "ring") {
        const c = at(sh.at);
        if (!c) return;
        const rx = Math.max(compact ? 5 : 16, (sh.r ?? 0.06) * w);
        const ry = rx * 0.78;
        out.paths.push({ d: wobblyRing(c.p, rx, ry, rand) });
        if (!compact) out.paths.push({ d: wobblyRing(c.p, rx * 1.04, ry * 1.02, rand), faint: true });
        if (sh.label) {
          const below = c.p.y + ry + 16 < h - 6;
          out.labels.push({ ...clampLabel(c.p.x, below ? c.p.y + ry + 16 : c.p.y - ry - 8), text: sh.label });
        }
      } else if (sh.t === "arrow") {
        const a = at(sh.from);
        const b = at(sh.to);
        if (!a || !b) return;
        const dx = b.p.x - a.p.x;
        const dy = b.p.y - a.p.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        // 물건에 붙은 끝은 동그라미에 겹치지 않게 조금 띄운다
        const gap = compact ? 4 : 18;
        const p0 = a.isItem ? { x: a.p.x + ux * gap, y: a.p.y + uy * gap } : a.p;
        const p1 = b.isItem ? { x: b.p.x - ux * gap, y: b.p.y - uy * gap } : b.p;
        // 살짝 휘게
        const bend = (rand() - 0.5) * 0.25 * len;
        const mid = { x: (p0.x + p1.x) / 2 - uy * bend, y: (p0.y + p1.y) / 2 + ux * bend };
        out.paths.push({ d: wobblyPath([p0, mid, p1], amp * 0.7, rand), dash: sh.dash });
        const hl = compact ? 4 : Math.max(9, s / 40);
        const ang = Math.atan2(p1.y - mid.y, p1.x - mid.x);
        const h1 = { x: p1.x - Math.cos(ang - 0.45) * hl, y: p1.y - Math.sin(ang - 0.45) * hl };
        const h2 = { x: p1.x - Math.cos(ang + 0.45) * hl, y: p1.y - Math.sin(ang + 0.45) * hl };
        out.paths.push({ d: `M${h1.x.toFixed(1)},${h1.y.toFixed(1)} L${p1.x.toFixed(1)},${p1.y.toFixed(1)} L${h2.x.toFixed(1)},${h2.y.toFixed(1)}` });
        if (sh.label) out.labels.push({ ...clampLabel(mid.x, mid.y - 8), text: sh.label });
      } else if (sh.t === "flow") {
        const pts = sh.pts.map(toPx);
        const light = sh.kind === "light";
        const lines = compact ? [0] : [-9, 0, 9];
        const hl = compact ? 3.5 : Math.max(7, s / 55);
        lines.forEach((shift, k) => {
          const amp2 = light ? 0 : compact ? 1.2 : 3.2;
          const wave = sh.kind === "warm" ? 12 : 22;
          const wl = wavyAlong(pts, amp2, wave, shift, k * 1.7);
          out.paths.push({ d: wl.d, dash: light, faint: k !== 1 && lines.length > 1 });
          if (!sh.blocked) out.paths.push({ d: head(wl.end, wl.endAng, hl), faint: k !== 1 && lines.length > 1 });
        });
        if (sh.blocked) {
          // 끝에 막힘: 흐름을 가로지르는 굵은 막대
          const a = pts[pts.length - 2];
          const b = pts[pts.length - 1];
          const ang = Math.atan2(b.y - a.y, b.x - a.x);
          const half = compact ? 5 : 18;
          const px = Math.cos(ang + Math.PI / 2) * half;
          const py = Math.sin(ang + Math.PI / 2) * half;
          out.paths.push({ d: wobblyPath([{ x: b.x - px, y: b.y - py }, { x: b.x + px, y: b.y + py }], amp * 0.5, rand) });
          out.paths.push({ d: wobblyPath([{ x: b.x - px * 0.9 + Math.cos(ang) * 3, y: b.y - py * 0.9 + Math.sin(ang) * 3 }, { x: b.x + px * 0.9 + Math.cos(ang) * 3, y: b.y + py * 0.9 + Math.sin(ang) * 3 }], amp * 0.5, rand) });
        }
        if (sh.label) {
          const p0 = pts[0];
          out.labels.push({ ...clampLabel(p0.x, p0.y - 14), text: sh.label });
        }
      } else if (sh.t === "bring") {
        const c = at(sh.to);
        if (!c) return;
        // 가장 가까운 가장자리에서 들어온다
        const edges = [
          { d: c.p.x, p: { x: 10, y: c.p.y } },
          { d: w - c.p.x, p: { x: w - 10, y: c.p.y } },
          { d: c.p.y, p: { x: c.p.x, y: 26 } },
          { d: h - c.p.y, p: { x: c.p.x, y: h - 10 } },
        ].sort((a, b) => a.d - b.d);
        const from = edges[0].p;
        const dx = c.p.x - from.x;
        const dy = c.p.y - from.y;
        const len = Math.hypot(dx, dy) || 1;
        const gap = c.isItem ? (compact ? 4 : 18) : compact ? 2 : 6;
        const end = { x: c.p.x - (dx / len) * gap, y: c.p.y - (dy / len) * gap };
        const start = { x: from.x + (dx / len) * (compact ? 6 : 30), y: from.y + (dy / len) * (compact ? 6 : 30) };
        out.paths.push({ d: wobblyPath([start, end], amp * 0.6, rand), dash: true });
        out.paths.push({ d: head(end, Math.atan2(dy, dx), compact ? 4 : Math.max(9, s / 40)) });
        const lx = Math.min(Math.max(from.x, 40), w - 40);
        const ly = Math.min(Math.max(from.y + (edges[0].p.y >= h - 10 ? -8 : 6), 20), h - 10);
        out.labels.push({ x: lx, y: ly, text: `+ ${sh.text}`, boxed: true });
      } else if (sh.t === "dim") {
        const a = toPx(sh.from);
        const b = toPx(sh.to);
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const tx = Math.cos(ang + Math.PI / 2) * (compact ? 3 : 7);
        const ty = Math.sin(ang + Math.PI / 2) * (compact ? 3 : 7);
        out.paths.push({ d: `M${a.x.toFixed(1)},${a.y.toFixed(1)} L${b.x.toFixed(1)},${b.y.toFixed(1)}`, faint: true });
        out.paths.push({ d: `M${(a.x - tx).toFixed(1)},${(a.y - ty).toFixed(1)} L${(a.x + tx).toFixed(1)},${(a.y + ty).toFixed(1)} M${(b.x - tx).toFixed(1)},${(b.y - ty).toFixed(1)} L${(b.x + tx).toFixed(1)},${(b.y + ty).toFixed(1)}` });
        const mid = { x: (a.x + b.x) / 2 + tx * 2.2, y: (a.y + b.y) / 2 + ty * 2.2 + 4 };
        out.labels.push({ ...clampLabel(mid.x, mid.y), text: sh.text });
      } else if (sh.t === "path") {
        const pts = sh.pts.map(toPx);
        if (sh.hatch && !compact) out.paths.push({ d: wobblyPath(pts, 0, rand, true), hatch: true });
        out.paths.push({ d: wobblyPath(pts, amp, rand, sh.closed), dash: sh.dash });
        if (!compact && !sh.dash) out.paths.push({ d: wobblyPath(pts, amp, rand, sh.closed), faint: true });
        if (sh.label) {
          const top = pts.reduce((m, p) => (p.y < m.y ? p : m), pts[0]);
          const cx = pts.reduce((sum, p) => sum + p.x, 0) / pts.length;
          out.labels.push({ ...clampLabel(cx, top.y - 10), text: sh.label });
        }
      } else if (sh.t === "note") {
        const p = toPx(sh.at);
        out.labels.push({ ...clampLabel(p.x, p.y), text: sh.text });
      } else if (sh.t === "step") {
        const c = at(sh.at);
        if (!c) return;
        const off = c.isItem ? (compact ? 7 : 22) : 0;
        out.badge = { x: Math.min(c.p.x + off, w - 12), y: Math.max(c.p.y - off, 12), n: sh.n };
      }
      drawn.push(out);
    });
  }

  const stroke = compact ? 1.1 : 2.2;
  const fontSize = 13;

  // 글자끼리 겹치면 위아래로 비켜 보고, 그래도 겹치면 뺀다.
  if (!compact && size) {
    const boxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
    const boxOf = (x: number, y: number, text: string) => {
      const half = (text.length * fontSize * 0.92) / 2 + 3;
      return { x0: x - half, y0: y - fontSize - 2, x1: x + half, y1: y + 4 };
    };
    const hits = (b: { x0: number; y0: number; x1: number; y1: number }) =>
      boxes.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
    for (const dr of drawn) {
      dr.labels = dr.labels.filter((l) => {
        for (const dy of [0, fontSize + 6, -(fontSize + 6), 2 * (fontSize + 6)]) {
          const y = Math.min(Math.max(l.y + dy, 14), size.h - 6);
          const b = boxOf(l.x, y, l.text);
          if (!hits(b)) {
            boxes.push(b);
            l.y = y;
            return true;
          }
        }
        return false;
      });
    }
  }

  return (
    <div ref={ref} className="pointer-events-none absolute inset-0">
      {size && (
        <svg width={size.w} height={size.h} className="absolute inset-0 overflow-visible">
          <defs>
            <filter id="chalkglow" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="0" stdDeviation="1.2" floodColor="#000" floodOpacity="0.55" />
            </filter>
            <pattern id="chalkhatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(38)">
              <line x1="0" y1="0" x2="0" y2="9" stroke="white" strokeWidth="1.3" strokeOpacity="0.55" />
            </pattern>
          </defs>
          <g filter={compact ? undefined : "url(#chalkglow)"}>
            {drawn.map((dr, i) => {
              const delay = animate ? i * 0.28 : 0;
              return (
                <g key={i}>
                  {dr.paths.map((p, j) =>
                    p.hatch ? (
                      <path
                        key={j}
                        d={p.d}
                        fill="url(#chalkhatch)"
                        stroke="none"
                        style={animate ? { opacity: 0, animation: `sketchfade 0.6s ease-out ${delay + 0.4}s forwards` } : undefined}
                      />
                    ) : (
                    <path
                      key={j}
                      d={p.d}
                      fill="none"
                      stroke="white"
                      strokeWidth={p.faint ? stroke * 0.6 : stroke}
                      strokeOpacity={p.faint ? 0.35 : 0.95}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      {...(p.dash
                        ? {
                            strokeDasharray: compact ? "2 3" : "6 7",
                            style: animate
                              ? { opacity: 0, animation: `sketchfade 0.5s ease-out ${delay}s forwards` }
                              : undefined,
                          }
                        : {
                            pathLength: 1,
                            strokeDasharray: 1,
                            style: animate
                              ? { strokeDashoffset: 1, animation: `sketchdraw 0.6s ease-out ${delay + j * 0.08}s forwards` }
                              : undefined,
                          })}
                    />
                    ),
                  )}
                  {dr.badge && (
                    <g
                      style={animate ? { opacity: 0, animation: `sketchfade 0.4s ease-out ${delay}s forwards` } : undefined}
                    >
                      <circle cx={dr.badge.x} cy={dr.badge.y} r={compact ? 4.5 : 10} fill="white" />
                      {!compact && (
                        <text
                          x={dr.badge.x}
                          y={dr.badge.y + 4}
                          textAnchor="middle"
                          fontSize={12}
                          fontWeight={700}
                          fill="black"
                        >
                          {dr.badge.n}
                        </text>
                      )}
                    </g>
                  )}
                  {!compact &&
                    dr.labels.map((l, j) =>
                      l.boxed ? (
                        // 가져오는 재료: 흰 테두리 꼬리표
                        <g
                          key={`l${j}`}
                          style={
                            animate
                              ? { opacity: 0, animation: `sketchfade 0.4s ease-out ${delay + 0.2}s forwards` }
                              : undefined
                          }
                        >
                          <rect
                            x={l.x - (l.text.length * 12 * 0.92) / 2 - 7}
                            y={l.y - 13}
                            width={l.text.length * 12 * 0.92 + 14}
                            height={21}
                            rx={10.5}
                            fill="rgba(0,0,0,0.6)"
                            stroke="white"
                            strokeWidth={1.4}
                            strokeDasharray="4 3"
                          />
                          <text x={l.x} y={l.y + 2} textAnchor="middle" fontSize={12} fontWeight={700} fill="white">
                            {l.text}
                          </text>
                        </g>
                      ) : (
                      <text
                        key={`l${j}`}
                        x={l.x}
                        y={l.y}
                        textAnchor={l.anchor ?? "middle"}
                        fontSize={fontSize}
                        fontWeight={600}
                        fill="white"
                        stroke="rgba(0,0,0,0.65)"
                        strokeWidth={3}
                        paintOrder="stroke"
                        style={
                          animate
                            ? { opacity: 0, animation: `sketchfade 0.4s ease-out ${delay + 0.35}s forwards` }
                            : undefined
                        }
                      >
                        {l.text}
                      </text>
                      ),
                    )}
                </g>
              );
            })}
          </g>
        </svg>
      )}
    </div>
  );
}
