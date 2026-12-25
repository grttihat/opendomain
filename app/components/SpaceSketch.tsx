"use client";

import { useEffect, useRef, useState } from "react";
import type { SketchAnchor, SketchPt, SketchShape } from "@/lib/spaceScan";

// 해결책을 장면 위에 건축 설명 스케치처럼 그린다: 가는 흰 직선, 정확한 점,
// 점에서 뻗은 지시선 끝에 짧은 글. 부모 상자 = 장면 사진과 같은 비율.
// 좌표는 0~1 → 상자 픽셀. 선은 하나씩 그어지듯 나타난다.

type Props = {
  shapes: SketchShape[];
  // 점 ref → 장면 좌표(0~1). 이 장면에 없는 점이면 null.
  resolve: (ref: string) => SketchPt | null;
  compact?: boolean; // 작은 미리보기: 가는 선, 글자 없음
  animate?: boolean;
};

type P = { x: number; y: number };

const f = (n: number) => n.toFixed(1);
const line = (pts: P[], closed = false) =>
  pts.map((p, i) => `${i ? "L" : "M"}${f(p.x)},${f(p.y)}`).join(" ") + (closed ? " Z" : "");

// 열린 화살촉
function head(p: P, ang: number, hl: number): string {
  const a = 0.42;
  return `M${f(p.x - Math.cos(ang - a) * hl)},${f(p.y - Math.sin(ang - a) * hl)} L${f(p.x)},${f(p.y)} L${f(
    p.x - Math.cos(ang + a) * hl,
  )},${f(p.y - Math.sin(ang + a) * hl)}`;
}

// 꺾은선 위 일정 간격마다 흐름 방향 꺾쇠
function chevronsAlong(pts: P[], every: number, hl: number): string {
  let d = "";
  let carry = every * 0.5;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    let t = carry;
    while (t < len - hl) {
      const p = { x: a.x + Math.cos(ang) * t, y: a.y + Math.sin(ang) * t };
      d += " " + head(p, ang, hl);
      t += every;
    }
    carry = t - len;
  }
  return d;
}

type Seg = { d: string; dash?: string; faint?: boolean; hatch?: boolean };
type Leader = { p: P; text: string; dash?: boolean; dot?: boolean; group: number };
type Drawn = {
  paths: Seg[];
  dots: P[];
  badge?: { x: number; y: number; n: number };
};

const FONT = 11;
const textW = (t: string) => Array.from(t).reduce((s, ch) => s + (ch.charCodeAt(0) > 0x2e80 ? FONT * 1.0 : FONT * 0.58), 0);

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
  const leaders: Leader[] = [];
  const flowLabels: { x: number; y: number; ang: number; text: string; group: number; mid?: boolean }[] = [];
  if (size && size.w > 0 && size.h > 0) {
    const { w, h } = size;
    const s = Math.min(w, h);
    const hl = compact ? 3.5 : Math.max(6, s / 60);
    const toPx = (p: SketchPt): P => ({ x: p[0] * w, y: p[1] * h });
    const at = (a: SketchAnchor): { p: P; isItem: boolean } | null => {
      if (typeof a === "string") {
        const r = resolve(a);
        return r ? { p: toPx(r), isItem: true } : null;
      }
      return { p: toPx(a), isItem: false };
    };

    shapes.forEach((sh, i) => {
      const out: Drawn = { paths: [], dots: [] };
      if (sh.t === "ring") {
        const c = at(sh.at);
        if (!c) return;
        // 정확한 점 + 가는 테두리 원(물건 크기)
        const r = Math.min(Math.max(compact ? 4 : 10, (sh.r ?? 0.05) * w), w * 0.07);
        out.paths.push({
          d: `M${f(c.p.x + r)},${f(c.p.y)} A${f(r)},${f(r)} 0 1 1 ${f(c.p.x + r - 0.01)},${f(c.p.y - 0.5)}`,
        });
        out.dots.push(c.p);
        if (sh.label) leaders.push({ p: { x: c.p.x, y: c.p.y - r }, text: sh.label, group: i });
      } else if (sh.t === "arrow") {
        const a = at(sh.from);
        const b = at(sh.to);
        if (!a || !b) return;
        const dx = b.p.x - a.p.x;
        const dy = b.p.y - a.p.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        const gap = compact ? 3 : 8;
        const p0 = a.isItem ? { x: a.p.x + ux * gap, y: a.p.y + uy * gap } : a.p;
        const p1 = b.isItem ? { x: b.p.x - ux * gap, y: b.p.y - uy * gap } : b.p;
        out.paths.push({ d: line([p0, p1]), dash: sh.dash ? "5 4" : undefined });
        out.paths.push({ d: head(p1, Math.atan2(uy, ux), hl) });
        if (sh.label) leaders.push({ p: { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 }, text: sh.label, group: i });
      } else if (sh.t === "flow") {
        const pts = sh.pts.map(toPx);
        if (pts.length < 2) return;
        const dash = sh.kind === "light" ? "2 5" : sh.kind === "warm" ? "8 4" : sh.kind === "sound" ? "1 4" : undefined;
        out.paths.push({ d: line(pts), dash });
        if (!compact) out.paths.push({ d: chevronsAlong(pts, Math.max(34, s / 7), hl * 0.8) });
        const a = pts[pts.length - 2];
        const b = pts[pts.length - 1];
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        if (sh.blocked) {
          // 끝에서 막힘: 흐름을 가로지르는 두 줄
          const half = compact ? 4 : Math.max(9, s / 34);
          const px = Math.cos(ang + Math.PI / 2) * half;
          const py = Math.sin(ang + Math.PI / 2) * half;
          const bx = Math.cos(ang) * 3;
          const by = Math.sin(ang) * 3;
          out.paths.push({
            d: `M${f(b.x - px)},${f(b.y - py)} L${f(b.x + px)},${f(b.y + py)} M${f(b.x - px + bx)},${f(b.y - py + by)} L${f(b.x + px + bx)},${f(b.y + py + by)}`,
          });
        } else {
          out.paths.push({ d: head(b, ang, hl * 1.2) });
        }
        if (sh.label) {
          // 흐름 이름은 선을 따라 첫 구간 옆에 작게
          const p0 = pts[0];
          const p1 = pts[1];
          const ang0 = Math.atan2(p1.y - p0.y, p1.x - p0.x);
          flowLabels.push({ x: p0.x, y: p0.y, ang: ang0, text: sh.label, group: i });
        }
      } else if (sh.t === "bring") {
        const c = at(sh.to);
        if (!c) return;
        out.dots.push(c.p);
        leaders.push({ p: c.p, text: `+ ${sh.text}`, dash: true, group: i });
      } else if (sh.t === "dim") {
        const a = toPx(sh.from);
        const b = toPx(sh.to);
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const nx = Math.cos(ang + Math.PI / 2);
        const ny = Math.sin(ang + Math.PI / 2);
        const t = compact ? 2.5 : 5;
        // 치수선 + 45° 끊음 표시 + 연장선
        const tick = (p: P) =>
          `M${f(p.x - Math.cos(ang + Math.PI / 4) * t)},${f(p.y - Math.sin(ang + Math.PI / 4) * t)} L${f(
            p.x + Math.cos(ang + Math.PI / 4) * t,
          )},${f(p.y + Math.sin(ang + Math.PI / 4) * t)} M${f(p.x - nx * t * 1.6)},${f(p.y - ny * t * 1.6)} L${f(
            p.x + nx * t * 1.6,
          )},${f(p.y + ny * t * 1.6)}`;
        out.paths.push({ d: line([a, b]), faint: true });
        out.paths.push({ d: `${tick(a)} ${tick(b)}` });
        if (!compact)
          flowLabels.push({
            x: (a.x + b.x) / 2,
            y: (a.y + b.y) / 2,
            ang,
            text: sh.text,
            group: i,
            mid: true,
          });
      } else if (sh.t === "path") {
        const pts = sh.pts.map(toPx);
        if (pts.length < 2) return;
        if (sh.hatch && !compact) out.paths.push({ d: line(pts, true), hatch: true });
        out.paths.push({ d: line(pts, sh.closed), dash: sh.dash ? "5 4" : undefined });
        if (sh.label) {
          const cx = pts.reduce((sum, p) => sum + p.x, 0) / pts.length;
          const cy = pts.reduce((sum, p) => sum + p.y, 0) / pts.length;
          out.dots.push({ x: cx, y: cy });
          leaders.push({ p: { x: cx, y: cy }, text: sh.label, group: i });
        }
      } else if (sh.t === "note") {
        const p = toPx(sh.at);
        out.dots.push(p);
        leaders.push({ p, text: sh.text, group: i });
      } else if (sh.t === "step") {
        const c = at(sh.at);
        if (!c) return;
        const off = c.isItem ? (compact ? 6 : 14) : 0;
        out.badge = { x: Math.min(c.p.x + off, w - 10), y: Math.max(c.p.y - off, 10), n: sh.n };
      }
      drawn[i] = out;
    });
  }

  // 지시선 배치: 점에서 비스듬히 올라가 가까운 쪽 가장자리로 가로선, 글자는 가로선 위.
  type Placed = Leader & { side: "l" | "r"; ly: number; ex: number; tw: number };
  const placedLeaders: Placed[] = [];
  if (!compact && size) {
    const { w, h } = size;
    const M = 8;
    const gapY = FONT + 12;
    const pre = leaders.map((l) => {
      const tw = textW(l.text);
      let side: "l" | "r" = l.p.x < w / 2 ? "l" : "r";
      // 점이 글자 자리 안쪽에 묻히면 반대편으로
      if (side === "l" && l.p.x < M + tw + 10 && w - l.p.x > M + tw + 10) side = "r";
      else if (side === "r" && w - l.p.x < M + tw + 10 && l.p.x > M + tw + 10) side = "l";
      return { ...l, side, tw, ly: Math.min(Math.max(l.p.y - 26, FONT + 6), h - 6), ex: 0 };
    });
    for (const side of ["l", "r"] as const) {
      const col = pre.filter((l) => l.side === side).sort((a, b) => a.ly - b.ly);
      for (let k = 1; k < col.length; k++) col[k].ly = Math.max(col[k].ly, col[k - 1].ly + gapY);
      const over = col.length ? col[col.length - 1].ly - (h - 6) : 0;
      if (over > 0) col.forEach((l) => (l.ly = Math.max(FONT + 6, l.ly - over)));
      for (const l of col) {
        const minEx = side === "l" ? M + l.tw + 6 : w - M - l.tw - 6;
        l.ex = side === "l" ? Math.max(minEx, Math.min(l.p.x - 14, minEx + 24)) : Math.min(minEx, Math.max(l.p.x + 14, minEx - 24));
        placedLeaders.push(l);
      }
    }
  }

  const stroke = compact ? 0.9 : 1.4;

  const drawStyle = (delay: number) =>
    animate
      ? { strokeDashoffset: 1, animation: `sketchdraw 0.55s ease-out ${delay}s forwards` }
      : undefined;
  const fadeStyle = (delay: number) =>
    animate ? { opacity: 0, animation: `sketchfade 0.4s ease-out ${delay}s forwards` } : undefined;
  const delayOf = (group: number) => (animate ? group * 0.22 : 0);

  return (
    <div ref={ref} className="pointer-events-none absolute inset-0">
      {size && (
        <svg width={size.w} height={size.h} className="absolute inset-0 overflow-visible">
          <defs>
            <filter id="sketchshadow" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="0" stdDeviation="0.9" floodColor="#000" floodOpacity="0.7" />
            </filter>
            <pattern id="chalkhatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="6" stroke="white" strokeWidth="0.8" strokeOpacity="0.6" />
            </pattern>
          </defs>
          <g filter="url(#sketchshadow)">
            {drawn.map((dr, i) => {
              if (!dr) return null;
              const delay = delayOf(i);
              return (
                <g key={i}>
                  {dr.paths.map((p, j) =>
                    p.hatch ? (
                      <path key={j} d={p.d} fill="url(#chalkhatch)" stroke="none" style={fadeStyle(delay + 0.3)} />
                    ) : p.dash ? (
                      <path
                        key={j}
                        d={p.d}
                        fill="none"
                        stroke="white"
                        strokeWidth={stroke}
                        strokeOpacity={p.faint ? 0.55 : 0.95}
                        strokeDasharray={p.dash}
                        strokeLinecap="round"
                        style={fadeStyle(delay)}
                      />
                    ) : (
                      <path
                        key={j}
                        d={p.d}
                        fill="none"
                        stroke="white"
                        strokeWidth={p.faint ? stroke * 0.7 : stroke}
                        strokeOpacity={p.faint ? 0.6 : 0.95}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        pathLength={1}
                        strokeDasharray={1}
                        style={drawStyle(delay + j * 0.06)}
                      />
                    ),
                  )}
                  {dr.dots.map((d, j) => (
                    <circle key={`d${j}`} cx={d.x} cy={d.y} r={compact ? 1.4 : 2.4} fill="white" style={fadeStyle(delay)} />
                  ))}
                  {dr.badge && (
                    <g style={fadeStyle(delay)}>
                      <circle
                        cx={dr.badge.x}
                        cy={dr.badge.y}
                        r={compact ? 3.5 : 8}
                        fill="rgba(0,0,0,0.35)"
                        stroke="white"
                        strokeWidth={compact ? 0.8 : 1.2}
                      />
                      {!compact && (
                        <text x={dr.badge.x} y={dr.badge.y + 3.5} textAnchor="middle" fontSize={10} fontWeight={600} fill="white">
                          {dr.badge.n}
                        </text>
                      )}
                    </g>
                  )}
                </g>
              );
            })}

            {/* 지시선 + 글 */}
            {placedLeaders.map((l, k) => {
              const delay = delayOf(l.group) + 0.25;
              const M = 8;
              const tailEnd = l.side === "l" ? M : size.w - M;
              const d = `M${f(l.p.x)},${f(l.p.y)} L${f(l.ex)},${f(l.ly)} L${f(tailEnd)},${f(l.ly)}`;
              return (
                <g key={`ld${k}`}>
                  {l.dash ? (
                    <path d={d} fill="none" stroke="white" strokeWidth={1} strokeDasharray="4 3" style={fadeStyle(delay)} />
                  ) : (
                    <path
                      d={d}
                      fill="none"
                      stroke="white"
                      strokeWidth={0.9}
                      strokeOpacity={0.9}
                      pathLength={1}
                      strokeDasharray={1}
                      style={drawStyle(delay)}
                    />
                  )}
                  <text
                    x={l.side === "l" ? M + 1 : size.w - M - 1}
                    y={l.ly - 4}
                    textAnchor={l.side === "l" ? "start" : "end"}
                    fontSize={FONT}
                    fontWeight={500}
                    fill="white"
                    style={fadeStyle(delay + 0.2)}
                  >
                    {l.text}
                  </text>
                </g>
              );
            })}

            {/* 흐름 이름 · 치수: 선을 따라 */}
            {!compact &&
              flowLabels.map((l, k) => {
                let ang = (l.ang * 180) / Math.PI;
                // 세로에 가까운 선은 글을 눕히지 않고 시작점 옆에 가로로
                if (Math.abs(Math.sin(l.ang)) > 0.5) {
                  const right = l.x < size.w / 2;
                  return (
                    <text
                      key={`fl${k}`}
                      x={l.x + (right ? 8 : -8)}
                      y={l.mid ? l.y + 4 : l.y + 10}
                      textAnchor={right ? "start" : "end"}
                      fontSize={FONT - 1}
                      fontWeight={500}
                      fill="white"
                      style={fadeStyle(delayOf(l.group) + 0.4)}
                    >
                      {l.text}
                    </text>
                  );
                }
                const flip = ang > 90 || ang < -90;
                if (flip) ang += 180;
                const nx = Math.cos(l.ang - Math.PI / 2) * 6;
                const ny = Math.sin(l.ang - Math.PI / 2) * 6;
                const ox = flip ? -nx : nx;
                const oy = flip ? -ny : ny;
                return (
                  <text
                    key={`fl${k}`}
                    transform={`translate(${f(l.x + ox)},${f(l.y + oy)}) rotate(${f(ang)})`}
                    textAnchor={l.mid ? "middle" : flip ? "end" : "start"}
                    fontSize={FONT - 1}
                    fontWeight={500}
                    fill="white"
                    style={fadeStyle(delayOf(l.group) + 0.4)}
                  >
                    {l.text}
                  </text>
                );
              })}
          </g>
        </svg>
      )}
    </div>
  );
}
