"use client";

import { useEffect, useMemo, useRef, useState } from "react";

// 가상검증 2D 마을 — 외부 엔진 없이 canvas 픽셀아트.
// 계층/고객층마다 동네 하나, 가운데 건물(가게 또는 시청). 시뮬 결과를
// 재생만 하며, 사람의 상태·이동·말풍선은 호출 측이 넘긴 함수로 정한다.
// 그래서 가상시장(주차·구매)과 가상사회(년차·지지/이민) 모두에 쓴다.

const T = 16; // 타일 px (월드 좌표)
const COLS = 18;
const ROWS = 26;
const W = COLS * T;
const H = ROWS * T;
const ROAD_X = 8 * T + T; // 세로 도로 중심
const ROAD_Y = 12 * T + T; // 가로 도로 중심
const SHOP = { x: 10 * T, y: 8 * T, w: 5 * T, h: 4 * T };
const DOOR = { x: SHOP.x + SHOP.w / 2, y: ROAD_Y };
const SAMPLE = 60;
const TICK_MS = 2600;

export type VillagePerson = { id: number; segment: string };
export type VillageStatus = {
  icon: string | null; // 머리 위 아이콘 (모양으로도 구분되게)
  iconColor?: string;
  faded?: boolean; // 반투명 (모름 등)
  bag?: boolean; // 쇼핑백
  gone?: boolean; // 마을을 떠남 (이민 등)
};
export type VillageEvent = { tick: number; personId: number; bubble: string };
// 동네 연출 (가상사회 게임): 어두워짐(실업), 피켓(파업·시위), 표지판(사건)
export type ZoneMood = {
  dark?: number;
  picket?: boolean;
  sign?: string;
  signColor?: string;
  marker?: string; // 동네 위에 떠 있는 큰 아이콘 (예: 🔴 위기) — 탭 유도
  highlight?: boolean; // 테두리가 맥박치듯 빛남
  tint?: string; // 동네 전체 색칠 (보기 모드·미리보기)
};

// 제도를 눈에 보이게 — 레버 하나하나가 마을의 사물이 된다
export type CivicView = {
  buildings: { emoji: string; level: number }[]; // 공공시설 구역 (level 0~3, 0이면 빈 터)
  flows: { from: number | "center" | "factory"; to: number | "center"; color: string; amount: number }[]; // 동전 흐름 0~1
  wall?: number; // 출구 성벽 높이 0~1
  flags?: number; // 국유화 깃발 0~1
  stalls?: number; // 길가 가판대 0~1
  net?: { zone: number; level: number } | null; // 최저 보장 그물
};
// 시청 오른쪽 빈 블록 (3×4칸) — 공공시설 구역
const CIVIC = { x: 15 * T, y: 8 * T, w: 3 * T, h: 4 * T };
// 가운데 건물 연출: 금고(0~1), 공공시설 축소, 축제
export type CenterMood = { treasury?: number; closed?: boolean; festival?: boolean; notice?: string };
export type VillageLegend = { icon: string; color: string; label: string; n: number };

type Rect = { x: number; y: number; w: number; h: number };

// 동네 영역 (타일 단위). 그룹 수에 맞춰 앞에서부터 사용.
function zonesFor(n: number): Rect[] {
  const r = (c0: number, r0: number, c1: number, r1: number): Rect => ({
    x: c0 * T,
    y: r0 * T,
    w: (c1 - c0 + 1) * T,
    h: (r1 - r0 + 1) * T,
  });
  if (n <= 4) {
    return [r(0, 0, 7, 11), r(10, 0, 17, 7), r(0, 14, 7, 25), r(10, 14, 17, 25)];
  }
  return [
    r(0, 0, 7, 11),
    r(10, 0, 17, 7),
    r(0, 14, 7, 25),
    r(10, 14, 17, 19),
    r(10, 20, 17, 25),
  ];
}

// 인구가 많은 그룹부터 넓은 동네에 배정. 남는 동네는 공원.
function assignZones(segments: string[], people: VillagePerson[]) {
  const zones = zonesFor(segments.length);
  const byArea = zones
    .map((z, i) => ({ z, i }))
    .sort((a, b) => b.z.w * b.z.h - a.z.w * a.z.h || a.i - b.i);
  const counts = segments.map((s) => people.filter((p) => p.segment === s).length);
  const bySize = segments
    .map((_, i) => i)
    .sort((a, b) => counts[b] - counts[a] || a - b);
  const segZones: Rect[] = new Array(segments.length);
  bySize.forEach((segIdx, rank) => {
    segZones[segIdx] = byArea[rank].z;
  });
  const used = new Set(segZones);
  return { segZones, parks: zones.filter((z) => !used.has(z)) };
}

// 그룹 정체성 색 (지붕·셔츠). 이름 표지판이 함께 있어 색만으로 구분하지 않는다.
const SEG_COLORS = ["#d9644a", "#4a86d9", "#e0b13a", "#8a5ad6", "#3fae8a"];

type Mode = "wander" | "toCenter" | "atCenter" | "home" | "leaving" | "gone";
type Agent = {
  person: VillagePerson;
  zone: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  path: { x: number; y: number }[];
  mode: Mode;
  wait: number;
  hair: string;
  bubble: { text: string; until: number } | null;
  step: number;
};

function rngFrom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- 정적 지도 (오프스크린에 한 번만 그림) -----------------------------------
function drawMap(
  segNames: string[],
  center: "shop" | "hall",
  segZones: Rect[],
  parks: Rect[],
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  const rand = rngFrom(7);
  // 잔디
  for (let r = 0; r < ROWS; r++) {
    for (let col = 0; col < COLS; col++) {
      g.fillStyle = (r + col) % 2 === 0 ? "#5aa543" : "#62ad4a";
      g.fillRect(col * T, r * T, T, T);
      if (rand() < 0.25) {
        g.fillStyle = "#4e9639";
        g.fillRect(col * T + Math.floor(rand() * 12), r * T + Math.floor(rand() * 12), 2, 3);
      }
    }
  }
  // 도로
  const road = (x: number, y: number, w: number, h: number) => {
    g.fillStyle = "#d8b878";
    g.fillRect(x, y, w, h);
    g.fillStyle = "#c9a866";
    for (let i = 0; i < (w * h) / 40; i++) {
      g.fillRect(x + Math.floor(rand() * w), y + Math.floor(rand() * h), 2, 1);
    }
  };
  road(8 * T, 0, 2 * T, H);
  road(0, 12 * T, W, 2 * T);
  // 건물 앞 광장
  road(SHOP.x - T, SHOP.y + SHOP.h - T, SHOP.w + 2 * T, T);

  const s = SHOP;
  if (center === "shop") {
    g.fillStyle = "#f2e6c9";
    g.fillRect(s.x, s.y + 1.5 * T, s.w, s.h - 1.5 * T);
    // 줄무늬 차양
    for (let i = 0; i < s.w / 8; i++) {
      g.fillStyle = i % 2 === 0 ? "#e0453a" : "#ffffff";
      g.fillRect(s.x + i * 8, s.y + T, 8, 10);
    }
    g.fillStyle = "#7a4a2a";
    g.fillRect(s.x - 2, s.y, s.w + 4, T);
    g.fillStyle = "#8fd3ff";
    g.fillRect(s.x + 6, s.y + 2.4 * T, 20, 14);
    g.fillRect(s.x + s.w - 26, s.y + 2.4 * T, 20, 14);
  } else {
    // 시청: 돌 건물 + 기둥 + 삼각 지붕 + 깃발
    g.fillStyle = "#e9e4da";
    g.fillRect(s.x, s.y + 1.2 * T, s.w, s.h - 1.2 * T);
    g.fillStyle = "#b9b2a5";
    for (let i = 0; i < s.h / 4; i++) g.fillRect(s.x, s.y + 1.2 * T + i * 6, s.w, 1);
    g.fillStyle = "#8c867b";
    for (let k = 0; k < 6; k++) g.fillRect(s.x + k * 2, s.y + 1.2 * T - k * 3, s.w - k * 4, 3);
    g.fillStyle = "#ffffff";
    for (let k = 0; k < 4; k++) g.fillRect(s.x + 8 + k * 18, s.y + 1.8 * T, 5, s.h - 2.2 * T);
    g.fillStyle = "#6b3e22";
    g.fillRect(s.x + s.w / 2 - 1, s.y - 10, 2, 12);
    g.fillStyle = "#4a86d9";
    g.fillRect(s.x + s.w / 2 + 1, s.y - 10, 9, 6);
  }
  g.fillStyle = "#6b3e22";
  g.fillRect(DOOR.x - 7, s.y + s.h - 22, 14, 22);

  // 동네: 집 2채 + 나무 + 꽃
  segNames.forEach((_, i) => {
    const z = segZones[i];
    const color = SEG_COLORS[i % SEG_COLORS.length];
    const house = (hx: number, hy: number) => {
      g.fillStyle = "#f5ead2";
      g.fillRect(hx + 2, hy + 18, 44, 26);
      g.fillStyle = color;
      for (let k = 0; k < 6; k++) g.fillRect(hx + k * 2, hy + 18 - k * 3, 48 - k * 4, 3);
      g.fillStyle = "rgba(0,0,0,0.18)";
      g.fillRect(hx, hy + 18, 48, 2);
      g.fillStyle = "#6b3e22";
      g.fillRect(hx + 20, hy + 32, 9, 12);
      g.fillStyle = "#8fd3ff";
      g.fillRect(hx + 7, hy + 25, 8, 7);
      g.fillRect(hx + 33, hy + 25, 8, 7);
    };
    house(z.x + 6, z.y + 4);
    if (z.w >= 7 * T) house(z.x + z.w - 54, z.y + 4);
    for (let k = 0; k < 3; k++) {
      const tx = z.x + 8 + Math.floor(rand() * (z.w - 24));
      const ty = z.y + 3.5 * T + Math.floor(rand() * Math.max(8, z.h - 5 * T));
      g.fillStyle = "#6b3e22";
      g.fillRect(tx + 5, ty + 10, 4, 6);
      g.fillStyle = "#2f7a32";
      g.fillRect(tx, ty, 14, 11);
      g.fillStyle = "#3d9440";
      g.fillRect(tx + 2, ty - 3, 10, 6);
    }
    for (let k = 0; k < 6; k++) {
      g.fillStyle = ["#ffd84a", "#ff8fb1", "#ffffff"][k % 3];
      g.fillRect(z.x + 4 + Math.floor(rand() * (z.w - 8)), z.y + 3 * T + Math.floor(rand() * (z.h - 3.5 * T)), 2, 2);
    }
  });
  // 빈 동네는 공원(연못 + 나무)으로
  parks.forEach((z) => {
    const px = z.x + z.w / 2 - 36;
    const py = z.y + z.h / 2 - 24;
    g.fillStyle = "#3f86c9";
    g.fillRect(px + 6, py, 60, 48);
    g.fillRect(px, py + 6, 72, 36);
    g.fillStyle = "#5aa0dd";
    g.fillRect(px + 14, py + 10, 18, 4);
    g.fillRect(px + 40, py + 28, 14, 3);
    for (let k = 0; k < 6; k++) {
      const tx = z.x + 6 + Math.floor(rand() * (z.w - 20));
      const ty = k % 2 === 0 ? z.y + 6 + Math.floor(rand() * 20) : z.y + z.h - 30 + Math.floor(rand() * 12);
      g.fillStyle = "#6b3e22";
      g.fillRect(tx + 5, ty + 10, 4, 6);
      g.fillStyle = "#2f7a32";
      g.fillRect(tx, ty, 14, 11);
      g.fillStyle = "#3d9440";
      g.fillRect(tx + 2, ty - 3, 10, 6);
    }
  });
  return c;
}

const wanderArea = (z: Rect): Rect => ({
  x: z.x + 6,
  y: z.y + 3.5 * T,
  w: Math.max(8, z.w - 12),
  h: Math.max(8, z.h - 4 * T),
});

export default function Village2D({
  people,
  segments,
  ticks,
  tickUnit,
  centerName,
  center,
  statusAt,
  visitsAt,
  events,
  legend,
  priorityIds,
  footnote,
  onPick,
  live = false,
  zoneMood,
  centerMood,
  fill = false,
  tint = null,
  onZoneTap,
  centerMarker = null,
  civic = null,
  avatar = false,
  placing = false,
  links = null,
  seekers = null,
}: {
  people: VillagePerson[];
  segments: string[];
  ticks: number;
  tickUnit: string; // "주차" | "년차"
  centerName: string;
  center: "shop" | "hall";
  statusAt: (id: number, tick: number) => VillageStatus;
  visitsAt: (id: number, tick: number) => boolean; // 이 틱에 가운데 건물로 감
  events: VillageEvent[];
  legend: (tick: number) => VillageLegend[];
  priorityIds: number[]; // 표본에 먼저 넣을 사람 (사건 주인공)
  footnote?: string;
  onPick: (id: number) => void;
  live?: boolean; // 게임: 결과가 한 해씩 늘어날 때 처음부터 다시 재생하지 않고 최신 해로
  zoneMood?: (segIndex: number, tick: number) => ZoneMood;
  centerMood?: (tick: number) => CenterMood;
  fill?: boolean; // 게임 전체화면: 부모 크기에 맞춰 그리고, 재생 컨트롤·범례를 숨긴다
  tint?: string | null; // 계절 색감 (rgba)
  onZoneTap?: (segIndex: number | "center" | "civic") => void;
  centerMarker?: string | null; // 시청 위 아이콘 (나라 전체 위기)
  civic?: CivicView | null;
  avatar?: boolean; // 증명 마을: 나(아바타)가 걸어 다닌다 — 땅을 누르면 걷고, 사람을 누르면 걸어가서 말을 건다
  placing?: boolean; // 생각을 놓는 중이면 탭은 동네·광장을 고르는 데 쓴다
  links?: { from: number; to: number; good: boolean }[] | null; // 오늘 오간 소문 — 사람과 사람 사이 선
  seekers?: number[] | null; // 나를 찾아오는 사람들 — 아바타 쪽으로 걸어온다
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [tick, setTick] = useState(1);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const tickRef = useRef(tick);
  const playingRef = useRef(playing);
  const speedRef = useRef(speed);
  const statusRef = useRef(statusAt);
  tickRef.current = tick;
  playingRef.current = playing;
  speedRef.current = speed;
  statusRef.current = statusAt;
  const zoneMoodRef = useRef(zoneMood);
  const centerMoodRef = useRef(centerMood);
  zoneMoodRef.current = zoneMood;
  centerMoodRef.current = centerMood;
  const liveRef = useRef(live);
  liveRef.current = live;
  const ticksRef = useRef(ticks);
  ticksRef.current = ticks;
  const tintRef = useRef(tint);
  tintRef.current = tint;
  const centerMarkerRef = useRef(centerMarker);
  centerMarkerRef.current = centerMarker;
  const offsetRef = useRef({ x: 0, y: 0 });
  const civicRef = useRef(civic);
  civicRef.current = civic;
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const linksRef = useRef(links);
  linksRef.current = links;
  const seekersRef = useRef(seekers);
  seekersRef.current = seekers;
  // 아바타 — 광장 앞에서 시작
  const meRef = useRef({ x: DOOR.x, y: DOOR.y + 10, tx: DOOR.x, ty: DOOR.y + 10, step: 0, pick: null as number | null, ring: 0 });

  // 표본: 사건 주인공을 먼저 넣고, 나머지는 그룹 비율대로.
  const sample = useMemo(() => {
    const byId = new Map(people.map((p) => [p.id, p]));
    const picked = new Map<number, VillagePerson>();
    for (const id of priorityIds) {
      if (picked.size >= SAMPLE / 2) break;
      const p = byId.get(id);
      if (p) picked.set(id, p);
    }
    const rand = rngFrom(11);
    for (const seg of segments) {
      const group = people.filter((p) => p.segment === seg);
      const quota = Math.round((group.length / Math.max(1, people.length)) * SAMPLE);
      const shuffled = [...group].sort(() => rand() - 0.5);
      let have = Array.from(picked.values()).filter((p) => p.segment === seg).length;
      for (const p of shuffled) {
        if (have >= quota) break;
        if (!picked.has(p.id)) {
          picked.set(p.id, p);
          have++;
        }
      }
    }
    return Array.from(picked.values());
  }, [people, segments, priorityIds]);

  const layout = useMemo(() => assignZones(segments, people), [segments, people]);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const agentsRef = useRef<Agent[]>([]);
  const mapRef = useRef<HTMLCanvasElement | null>(null);
  const scaleRef = useRef(1);

  // 에이전트 초기화 (결과가 바뀔 때마다)
  useEffect(() => {
    mapRef.current = drawMap(segments, center, layout.segZones, layout.parks);
    const zones = layout.segZones;
    const rand = rngFrom(3);
    const hairs = ["#2b1d14", "#4a2e1a", "#1c1c1c", "#7a4a2a", "#c8a165"];
    agentsRef.current = sample.map((person) => {
      const zi = Math.max(0, segments.indexOf(person.segment));
      const a = wanderArea(zones[zi]);
      const x = a.x + rand() * a.w;
      const y = a.y + rand() * a.h;
      return {
        person,
        zone: zi,
        x,
        y,
        tx: x,
        ty: y,
        path: [],
        mode: "wander" as Mode,
        wait: rand() * 1500,
        hair: hairs[Math.floor(rand() * hairs.length)],
        bubble: null,
        step: 0,
      };
    });
    if (liveRef.current) {
      setTick(Math.max(1, ticksRef.current));
      setPlaying(false);
    } else {
      setTick(1);
      setPlaying(true);
    }
  }, [sample, segments, center, layout]);

  // 게임: 한 해가 지나면 그 해로 넘어간다 (이동·이주·시위는 틱 변화로 연출됨)
  useEffect(() => {
    if (!live) return;
    setPlaying(false);
    setTick(Math.max(1, ticks));
  }, [live, ticks]);

  // 틱이 바뀌면: 방문할 사람은 가운데 건물로, 떠날 사람은 마을 밖으로,
  // 그 틱 사건은 말풍선.
  useEffect(() => {
    const now = performance.now();
    const bubbles = new Map<number, string>();
    // 말풍선은 틱당 최대 4개 — 화면이 말풍선으로 덮이지 않게
    for (const e of events) {
      if (e.tick === tick && bubbles.size < 4) bubbles.set(e.personId, e.bubble);
    }
    const zones = layoutRef.current.segZones;
    for (const ag of agentsRef.current) {
      const b = bubbles.get(ag.person.id);
      if (b) ag.bubble = { text: b, until: now + 2400 };
      const st = statusAt(ag.person.id, tick);
      if (st.gone) {
        if (ag.mode !== "leaving" && ag.mode !== "gone") {
          ag.mode = "leaving";
          ag.path = [
            { x: ROAD_X, y: ag.y },
            { x: ROAD_X, y: H + 24 },
          ];
        }
        continue;
      }
      if (ag.mode === "gone" || ag.mode === "leaving") {
        // 슬라이더로 과거로 돌아가면 다시 마을에 나타난다
        const a = wanderArea(zones[ag.zone]);
        ag.x = a.x + Math.random() * a.w;
        ag.y = a.y + Math.random() * a.h;
        ag.tx = ag.x;
        ag.ty = ag.y;
        ag.path = [];
        ag.mode = "wander";
      }
      if (visitsAt(ag.person.id, tick) && ag.mode === "wander") {
        ag.mode = "toCenter";
        ag.path = [
          { x: ROAD_X, y: ag.y },
          { x: ROAD_X, y: DOOR.y },
          { x: DOOR.x + (Math.random() * 2 - 1) * 24, y: DOOR.y + (Math.random() * 2 - 1) * 6 },
        ];
      }
    }
  }, [tick, events, statusAt, visitsAt, segments.length]);

  // 재생 타이머
  useEffect(() => {
    if (!playing || live) return;
    const id = window.setInterval(() => {
      setTick((t) => {
        if (t >= ticks) {
          setPlaying(false);
          return t;
        }
        return t + 1;
      });
    }, TICK_MS / speed);
    return () => window.clearInterval(id);
  }, [playing, speed, ticks, live]);

  // 렌더 루프
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext("2d")!;
    let raf = 0;
    let last = performance.now();
    const zones = layoutRef.current.segZones;

    const resize = () => {
      const cssW = wrap.clientWidth;
      const dpr = window.devicePixelRatio || 1;
      if (fill) {
        // 화면을 꽉 채우되 지도는 잘리지 않게(contain), 남는 곳은 잔디색
        const cssH = wrap.clientHeight || cssW * (H / W);
        const scale = Math.min(cssW / W, cssH / H);
        scaleRef.current = scale;
        offsetRef.current = { x: (cssW - W * scale) / 2, y: (cssH - H * scale) / 2 };
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
        return;
      }
      const scale = cssW / W;
      scaleRef.current = scale;
      offsetRef.current = { x: 0, y: 0 };
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${H * scale}px`;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(H * scale * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    const frame = (now: number) => {
      const dt = Math.min(64, now - last) * speedRef.current;
      last = now;
      const tk = tickRef.current;
      // 게임(live)에선 해를 넘기는 재생은 멈춰 있어도 사람들은 늘 걸어 다닌다
      const moving = playingRef.current || liveRef.current;
      const rand = Math.random;

      // 이동
      for (const ag of agentsRef.current) {
        if (ag.mode === "gone") continue;
        const sp = 0.028 * dt; // px/ms
        if (ag.mode === "toCenter" || ag.mode === "home" || ag.mode === "leaving") {
          const p = ag.path[0];
          if (!p) {
            if (ag.mode === "toCenter") {
              ag.mode = "atCenter";
              ag.wait = 1400;
            } else if (ag.mode === "leaving") {
              ag.mode = "gone";
            } else {
              ag.mode = "wander";
            }
          } else {
            const dx = p.x - ag.x;
            const dy = p.y - ag.y;
            const d = Math.hypot(dx, dy);
            if (d < sp) {
              ag.x = p.x;
              ag.y = p.y;
              ag.path.shift();
            } else {
              ag.x += (dx / d) * sp;
              ag.y += (dy / d) * sp;
              ag.step += dt;
            }
          }
        } else if (ag.mode === "atCenter") {
          ag.wait -= dt;
          if (ag.wait <= 0) {
            const a = wanderArea(zones[ag.zone]);
            const hy = a.y + rand() * a.h;
            ag.mode = "home";
            ag.path = [
              { x: ROAD_X, y: DOOR.y },
              { x: ROAD_X, y: hy },
              { x: a.x + rand() * a.w, y: hy },
            ];
          }
        } else if (moving) {
          const d = Math.hypot(ag.tx - ag.x, ag.ty - ag.y);
          if (d < 1) {
            ag.wait -= dt;
            if (ag.wait <= 0) {
              const a = wanderArea(zones[ag.zone]);
              ag.tx = a.x + rand() * a.w;
              ag.ty = a.y + rand() * a.h;
              ag.wait = 600 + rand() * 1800;
            }
          } else {
            const m = Math.min(sp * 0.6, d);
            ag.x += ((ag.tx - ag.x) / d) * m;
            ag.y += ((ag.ty - ag.y) / d) * m;
            ag.step += dt;
          }
        }
      }

      // 그리기
      const scale = scaleRef.current;
      const dpr = window.devicePixelRatio || 1;
      const off = offsetRef.current;
      if (fill) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = "#3f6b34";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.setTransform(scale * dpr, 0, 0, scale * dpr, off.x * dpr, off.y * dpr);
      ctx.imageSmoothingEnabled = false;
      if (mapRef.current) ctx.drawImage(mapRef.current, 0, 0);

      // 가운데 건물 간판
      ctx.fillStyle = "#3b2414";
      ctx.fillRect(SHOP.x + 6, SHOP.y + 2, SHOP.w - 12, 11);
      ctx.fillStyle = "#ffe9b0";
      ctx.font = "bold 7px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const label = centerName.length > 9 ? centerName.slice(0, 9) + "…" : centerName;
      ctx.fillText(label, SHOP.x + SHOP.w / 2, SHOP.y + 8);

      // 동네 연출 — 어두워짐(실업)과 사건 표지판
      const zm = zoneMoodRef.current;
      if (zm) {
        segments.forEach((_, i) => {
          const z = zones[i];
          const m = zm(i, tk);
          if (m.dark && m.dark > 0) {
            ctx.fillStyle = `rgba(8,10,28,${Math.min(0.6, m.dark * 0.6)})`;
            ctx.fillRect(z.x, z.y, z.w, z.h);
          }
          if (m.highlight) {
            const a = 0.35 + 0.35 * Math.sin(now / 220);
            ctx.strokeStyle = `rgba(255,90,90,${a})`;
            ctx.lineWidth = 2;
            ctx.strokeRect(z.x + 2, z.y + 2, z.w - 4, z.h - 4);
          }
          if (m.sign) {
            ctx.font = "bold 7px sans-serif";
            const tw = ctx.measureText(m.sign).width + 10;
            const sx = z.x + z.w / 2;
            const sy = z.y + 3 * T + 15;
            ctx.fillStyle = m.signColor ?? "#e0453a";
            ctx.fillRect(sx - tw / 2, sy - 6, tw, 12);
            ctx.fillStyle = "#ffffff";
            ctx.fillText(m.sign, sx, sy);
          }
        });
      }
      // 가운데 건물 — 금고 막대, 공공시설 축소, 축제
      const cm = centerMoodRef.current?.(tk);
      if (cm) {
        if (cm.treasury !== undefined) {
          const bw = SHOP.w - 12;
          const fill = Math.max(0, Math.min(1, cm.treasury));
          ctx.fillStyle = "rgba(20,14,8,0.85)";
          ctx.fillRect(SHOP.x + 6, SHOP.y - 9, bw, 6);
          ctx.fillStyle = fill < 0.3 ? "#e0453a" : fill < 0.6 ? "#f0b43a" : "#f6d365";
          ctx.fillRect(SHOP.x + 7, SHOP.y - 8, (bw - 2) * fill, 4);
        }
        const notice = cm.notice ?? (cm.closed ? "공공시설 축소" : null);
        if (notice) {
          ctx.font = "bold 6.5px sans-serif";
          const nw = ctx.measureText(notice).width + 8;
          ctx.fillStyle = "#e0453a";
          ctx.fillRect(SHOP.x + SHOP.w / 2 - nw / 2, SHOP.y + SHOP.h - 30, nw, 10);
          ctx.fillStyle = "#ffffff";
          ctx.fillText(notice, SHOP.x + SHOP.w / 2, SHOP.y + SHOP.h - 25);
        }
        if (cm.festival) {
          const colors = ["#ff5a5a", "#ffd84b", "#4be08a", "#8fd3ff", "#ff9bd6"];
          for (let k = 0; k < 24; k++) {
            ctx.fillStyle = colors[k % colors.length];
            const fx = DOOR.x - 50 + ((k * 37 + now / 30) % 100);
            const fy = DOOR.y - 20 + ((k * 53 + now / 18) % 40);
            ctx.fillRect(fx, fy, 2, 2);
          }
        }
      }

      // 동네 색칠 (보기 모드·미리보기)
      if (zm) {
        segments.forEach((_, i) => {
          const t = zm(i, tk).tint;
          if (!t) return;
          const z = zones[i];
          ctx.fillStyle = t;
          ctx.fillRect(z.x, z.y, z.w, z.h);
        });
      }

      // 제도의 모습 — 공공시설·동전 흐름·성벽·깃발·가판대·그물
      const cv = civicRef.current;
      if (cv) {
        // 길가 가판대 (시장 자유)
        const nStall = Math.round((cv.stalls ?? 0) * 8);
        for (let k = 0; k < nStall; k++) {
          const sx = (k % 2 === 0 ? 1 : 10.3) * T + Math.floor(k / 2) * 1.6 * T;
          const sy = ROAD_Y - T - 6;
          ctx.fillStyle = "#c9a36b";
          ctx.fillRect(sx, sy + 3, 10, 5);
          ctx.fillStyle = k % 3 === 0 ? "#e0453a" : k % 3 === 1 ? "#3a7bd5" : "#f0b43a";
          ctx.fillRect(sx - 1, sy, 12, 3);
        }
        // 최저 보장 그물 — 가장 어려운 동네 바닥
        if (cv.net && cv.net.level > 0) {
          const z = zones[cv.net.zone];
          if (z) {
            ctx.strokeStyle = `rgba(140,200,255,${0.25 + 0.2 * cv.net.level})`;
            ctx.lineWidth = 1;
            const gap = 14 - cv.net.level * 3;
            ctx.beginPath();
            for (let gx = z.x; gx <= z.x + z.w; gx += gap) {
              ctx.moveTo(gx, z.y + z.h - 10);
              ctx.lineTo(gx + 8, z.y + z.h - 2);
              ctx.moveTo(gx + 8, z.y + z.h - 10);
              ctx.lineTo(gx, z.y + z.h - 2);
            }
            ctx.stroke();
          }
        }
        // 공공시설 구역
        ctx.fillStyle = "rgba(60,50,40,0.35)";
        ctx.fillRect(CIVIC.x + 2, CIVIC.y + 2, CIVIC.w - 4, CIVIC.h - 4);
        cv.buildings.forEach((b, k) => {
          const cx = CIVIC.x + 8 + (k % 3) * 16;
          const cy = CIVIC.y + 12 + Math.floor(k / 3) * 18;
          if (b.level <= 0) {
            ctx.fillStyle = "rgba(255,255,255,0.12)";
            ctx.fillRect(cx - 5, cy - 4, 10, 8);
            return;
          }
          ctx.font = `${8 + b.level * 2}px sans-serif`;
          ctx.fillText(b.emoji, cx, cy);
          for (let d = 0; d < 3; d++) {
            ctx.fillStyle = d < b.level ? "#ffd84b" : "rgba(255,255,255,0.25)";
            ctx.fillRect(cx - 5 + d * 4, cy + 8, 3, 2);
          }
        });
        // 출구 성벽
        if (cv.wall && cv.wall > 0.05) {
          const wh = 4 + cv.wall * 22;
          ctx.fillStyle = "#7b7166";
          ctx.fillRect(ROAD_X - T - 2, H - wh, 2 * T + 4, wh);
          ctx.fillStyle = "#5d554c";
          for (let bx = ROAD_X - T - 2; bx < ROAD_X + T + 2; bx += 6) ctx.fillRect(bx, H - wh, 3, 3);
        }
        // 동전 흐름 — 동네·공장 → 시청(세금), 시청 → 동네(지원)
        const doorPt = { x: DOOR.x, y: DOOR.y - 2 };
        const zonePt = (zi: number) => {
          const z = zones[zi];
          return z ? { x: z.x + z.w / 2, y: z.y + z.h / 2 } : doorPt;
        };
        const factoryPt = { x: CIVIC.x + CIVIC.w / 2, y: CIVIC.y + CIVIC.h - 6 };
        const pathOf = (a: { x: number; y: number }, b: { x: number; y: number }) => [
          a,
          { x: ROAD_X, y: a.y },
          { x: ROAD_X, y: b.y },
          b,
        ];
        const along = (pts: { x: number; y: number }[], t: number) => {
          const segs = pts.slice(1).map((q, i) => Math.hypot(q.x - pts[i].x, q.y - pts[i].y));
          const total = segs.reduce((a, b) => a + b, 0) || 1;
          let d = t * total;
          for (let i = 0; i < segs.length; i++) {
            if (d <= segs[i] || i === segs.length - 1) {
              const r = segs[i] ? Math.min(1, d / segs[i]) : 0;
              return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * r, y: pts[i].y + (pts[i + 1].y - pts[i].y) * r };
            }
            d -= segs[i];
          }
          return pts[pts.length - 1];
        };
        for (const f of cv.flows) {
          const n = Math.round(Math.min(1, f.amount) * 5);
          if (n <= 0) continue;
          const a = f.from === "center" ? doorPt : f.from === "factory" ? factoryPt : zonePt(f.from);
          const b = f.to === "center" ? doorPt : zonePt(f.to);
          const pts = f.from === "factory" ? [a, { x: a.x, y: doorPt.y }, b] : pathOf(a, b);
          for (let k = 0; k < n; k++) {
            const t = (now / 2600 + k / n) % 1;
            const q = along(pts, t);
            ctx.fillStyle = f.color;
            ctx.fillRect(q.x - 1.5, q.y - 1.5, 3, 3);
          }
        }
      }

      // 동네·시청 위 큰 아이콘 (위기) — 살짝 떠오르내리며 탭을 유도
      if (zm) {
        segments.forEach((_, i) => {
          const m = zm(i, tk);
          if (!m.marker) return;
          const z = zones[i];
          const bobY = Math.sin(now / 300 + i) * 2;
          ctx.font = "14px sans-serif";
          ctx.fillText(m.marker, z.x + z.w / 2, z.y + z.h / 2 + bobY);
        });
      }
      if (centerMarkerRef.current) {
        ctx.font = "14px sans-serif";
        ctx.fillText(centerMarkerRef.current, SHOP.x + SHOP.w / 2, SHOP.y - 18 + Math.sin(now / 300) * 2);
      }

      // 동네 표지판
      segments.forEach((name, i) => {
        const z = zones[i];
        const text = name.length > 8 ? name.slice(0, 8) + "…" : name;
        ctx.font = "bold 6.5px sans-serif";
        const tw = ctx.measureText(text).width + 8;
        const sx = z.x + z.w / 2;
        const sy = z.y + 3 * T + 2;
        ctx.fillStyle = "rgba(40,24,12,0.85)";
        ctx.fillRect(sx - tw / 2, sy - 5, tw, 10);
        ctx.fillStyle = SEG_COLORS[i % SEG_COLORS.length];
        ctx.fillRect(sx - tw / 2, sy - 5, 3, 10);
        ctx.fillStyle = "#fff6e0";
        ctx.fillText(text, sx + 1, sy);
        const fl = civicRef.current?.flags ?? 0;
        if (fl > 0.15) {
          const fx = sx + tw / 2 + 2;
          ctx.fillStyle = "#6b4a2a";
          ctx.fillRect(fx, sy - 10, 1, 14);
          ctx.fillStyle = "#d8322b";
          ctx.fillRect(fx + 1, sy - 10, 4 + fl * 6, 3 + fl * 3);
        }
      });

      // 사람 (y 정렬로 앞뒤)
      const sorted = agentsRef.current
        .filter((a) => a.mode !== "gone")
        .sort((a, b) => a.y - b.y);
      for (const ag of sorted) {
        const st = statusRef.current(ag.person.id, tk);
        const x = Math.round(ag.x);
        const y = Math.round(ag.y);
        const bob = Math.floor(ag.step / 160) % 2;
        ctx.globalAlpha = st.faded ? 0.55 : 1;
        ctx.fillStyle = "rgba(0,0,0,0.25)";
        ctx.fillRect(x - 3, y + 1, 7, 2);
        ctx.fillStyle = "#2d2d4a";
        ctx.fillRect(x - 2, y - 3, 2, 3 + (bob ? 0 : -1));
        ctx.fillRect(x + 1, y - 3, 2, 3 + (bob ? -1 : 0));
        ctx.fillStyle = SEG_COLORS[ag.zone % SEG_COLORS.length];
        ctx.fillRect(x - 3, y - 8, 7, 5);
        ctx.fillStyle = "#f6c9a0";
        ctx.fillRect(x - 2, y - 13, 5, 5);
        ctx.fillStyle = ag.hair;
        ctx.fillRect(x - 2, y - 14, 5, 2);
        if (st.bag) {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(x + 4, y - 7, 3, 4);
          ctx.fillStyle = "#e0453a";
          ctx.fillRect(x + 4, y - 7, 3, 1);
        }
        ctx.globalAlpha = 1;
        // 파업·시위 피켓
        if (zm && ag.mode !== "leaving" && zm(ag.zone, tk).picket && ag.person.id % 3 === 0) {
          ctx.fillStyle = "#8a6a4a";
          ctx.fillRect(x + 5, y - 17, 1, 11);
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(x + 2, y - 22, 8, 6);
          ctx.fillStyle = "#e0453a";
          ctx.fillRect(x + 3, y - 20, 6, 1);
        }
        if (st.icon) {
          ctx.fillStyle = st.iconColor ?? "#ffffff";
          ctx.font = "bold 7px sans-serif";
          ctx.fillText(st.icon, x + 0.5, y - 19);
        }
      }

      // 소문 — 사람과 사람 사이를 오가는 점선 (초록 좋은 소문, 빨강 나쁜 소문)
      const lk = linksRef.current;
      if (lk && lk.length) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.lineDashOffset = -now / 60;
        for (const l of lk) {
          const a = agentsRef.current.find((g) => g.person.id === l.from);
          const b = agentsRef.current.find((g) => g.person.id === l.to);
          if (!a || !b || a.mode === "gone" || b.mode === "gone") continue;
          ctx.strokeStyle = l.good ? "rgba(75,224,138,0.8)" : "rgba(255,90,90,0.8)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y - 8);
          ctx.lineTo(b.x, b.y - 8);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 나 (아바타)
      if (avatar) {
        const me = meRef.current;
        // 나를 찾아오는 사람들은 내 쪽으로 걸어온다
        for (const id of seekersRef.current ?? []) {
          const ag = agentsRef.current.find((g) => g.person.id === id);
          if (!ag || ag.mode === "gone" || ag.mode === "leaving") continue;
          const d2 = Math.hypot(me.x - 10 - ag.x, me.y - ag.y);
          if (d2 > 6) {
            ag.tx = me.x - 10;
            ag.ty = me.y;
            ag.wait = 0;
          } else ag.wait = 2000;
        }
        const d = Math.hypot(me.tx - me.x, me.ty - me.y);
        const sp = 0.06 * dt;
        if (d > 1) {
          const m = Math.min(sp, d);
          me.x += ((me.tx - me.x) / d) * m;
          me.y += ((me.ty - me.y) / d) * m;
          me.step += dt;
        }
        // 말 걸려는 사람에게 닿으면 대화를 연다
        if (me.pick !== null) {
          const ag = agentsRef.current.find((a) => a.person.id === me.pick);
          if (ag) {
            me.tx = ag.x + 8;
            me.ty = ag.y;
            ag.wait = 3000; // 기다려 준다
            if (Math.hypot(ag.x + 8 - me.x, ag.y - me.y) < 4) {
              const id = me.pick;
              me.pick = null;
              onPickRef.current(id);
            }
          } else me.pick = null;
        }
        const x = Math.round(me.x);
        const y = Math.round(me.y);
        const bob = Math.floor(me.step / 140) % 2;
        if (me.ring > 0) {
          me.ring -= dt;
          ctx.strokeStyle = `rgba(255,216,75,${Math.max(0, me.ring / 600)})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(me.tx, me.ty, 6 + (600 - me.ring) / 60, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = "rgba(0,0,0,0.3)";
        ctx.fillRect(x - 4, y + 1, 9, 2);
        ctx.fillStyle = "#2d2d4a";
        ctx.fillRect(x - 2, y - 3, 2, 3 + (bob ? 0 : -1));
        ctx.fillRect(x + 1, y - 3, 2, 3 + (bob ? -1 : 0));
        ctx.fillStyle = "#ffd84b";
        ctx.fillRect(x - 3, y - 9, 7, 6);
        ctx.fillStyle = "#f6c9a0";
        ctx.fillRect(x - 2, y - 14, 5, 5);
        ctx.fillStyle = "#1c1c1c";
        ctx.fillRect(x - 2, y - 15, 5, 2);
        ctx.fillStyle = "#ffd84b";
        ctx.font = "bold 7px sans-serif";
        ctx.fillText("나", x + 0.5, y - 20);
      }

      // 계절 색감
      if (tintRef.current) {
        ctx.fillStyle = tintRef.current;
        ctx.fillRect(0, 0, W, H);
      }

      // 말풍선 (맨 위에)
      for (const ag of agentsRef.current) {
        if (!ag.bubble || ag.mode === "gone") continue;
        if (now > ag.bubble.until) {
          ag.bubble = null;
          continue;
        }
        ctx.font = "bold 6.5px sans-serif";
        const tw = ctx.measureText(ag.bubble.text).width + 8;
        const bx = Math.min(W - tw - 2, Math.max(2, ag.x - tw / 2));
        const by = ag.y - 34;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(bx, by, tw, 11);
        ctx.fillRect(ag.x - 1, by + 11, 3, 3);
        ctx.fillStyle = "#1a1a1a";
        ctx.fillText(ag.bubble.text, bx + tw / 2, by + 5.5);
      }

      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [segments, centerName, layout, fill, avatar]);

  const onTap = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const scale = scaleRef.current;
    const off = offsetRef.current;
    const wx = (e.clientX - rect.left - off.x) / scale;
    const wy = (e.clientY - rect.top - off.y) / scale;
    let best: Agent | null = null;
    let bestD = 14;
    for (const ag of agentsRef.current) {
      if (ag.mode === "gone") continue;
      const d = Math.hypot(ag.x - wx, ag.y - 6 - wy);
      if (d < bestD) {
        bestD = d;
        best = ag;
      }
    }
    if (avatar && !placing) {
      const me = meRef.current;
      if (best) {
        me.pick = best.person.id; // 걸어가서 말을 건다
        return;
      }
      me.pick = null;
      me.tx = Math.max(4, Math.min(W - 4, wx));
      me.ty = Math.max(16, Math.min(H - 4, wy));
      me.ring = 600;
      return;
    }
    if (best && !placing) {
      onPick(best.person.id);
      return;
    }
    if (!onZoneTap) return;
    if (civicRef.current && wx >= CIVIC.x && wx <= CIVIC.x + CIVIC.w && wy >= CIVIC.y && wy <= CIVIC.y + CIVIC.h) {
      onZoneTap("civic");
      return;
    }
    if (wx >= SHOP.x && wx <= SHOP.x + SHOP.w && wy >= SHOP.y - 24 && wy <= SHOP.y + SHOP.h) {
      onZoneTap("center");
      return;
    }
    const zi = layout.segZones.findIndex((z) => z && wx >= z.x && wx <= z.x + z.w && wy >= z.y && wy <= z.y + z.h);
    if (zi >= 0) onZoneTap(zi);
  };

  const legendRows = useMemo(() => legend(tick), [legend, tick]);

  if (fill) {
    return (
      <div ref={wrapRef} className="absolute inset-0 overflow-hidden">
        <canvas
          ref={canvasRef}
          onPointerUp={onTap}
          className="block touch-manipulation"
          style={{ imageRendering: "pixelated" }}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div ref={wrapRef} className="w-full overflow-hidden rounded-2xl">
        <canvas
          ref={canvasRef}
          onPointerUp={onTap}
          className="block touch-manipulation"
          style={{ imageRendering: "pixelated" }}
        />
      </div>

      {/* 재생 컨트롤 */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (!playing && tick >= ticks) setTick(1);
            setPlaying((p) => !p);
          }}
          aria-label={playing ? "일시정지" : "재생"}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.12] text-text-primary hover:bg-white/[0.2]"
        >
          {playing ? (
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
              <rect x="6" y="5" width="4" height="14" rx="1" />
              <rect x="14" y="5" width="4" height="14" rx="1" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
              <path d="M7 5l12 7-12 7z" />
            </svg>
          )}
        </button>
        <span className="w-12 shrink-0 text-[13px] text-text-primary">
          {tick}
          {tickUnit}
        </span>
        <input
          type="range"
          min={1}
          max={ticks}
          step={1}
          value={tick}
          onChange={(e) => {
            setPlaying(false);
            setTick(Number(e.target.value));
          }}
          className="min-w-0 flex-1 accent-white"
          aria-label={tickUnit}
        />
        <button
          type="button"
          onClick={() => setSpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))}
          className="shrink-0 rounded-full bg-white/[0.08] px-3 py-1.5 text-[12px] text-text-secondary hover:bg-white/[0.16]"
        >
          {speed}x
        </button>
      </div>

      {/* 범례 — 전체 인구 기준 */}
      <div
        className="grid gap-1 text-center text-[11px]"
        style={{ gridTemplateColumns: `repeat(${legendRows.length}, minmax(0, 1fr))` }}
      >
        {legendRows.map((l) => (
          <div key={l.label} className="flex flex-col rounded-xl bg-white/[0.04] py-1.5">
            <span className="text-[13px] font-bold" style={{ color: l.color }}>
              {l.icon}
            </span>
            <span className="text-text-secondary">{l.label}</span>
            <span className="text-text-primary">{l.n}명</span>
          </div>
        ))}
      </div>
      <p className="px-1 text-[11px] text-text-muted">
        마을엔 전체 {people.length}명 중 대표 {sample.length}명만 보여요. 주민을 탭하면 이유를 볼 수 있어요.
        {footnote ? ` ${footnote}` : ""}
      </p>
    </div>
  );
}
