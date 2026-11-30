// 증명 마을 — 이름 있는 30명이 하루 단위로 산다. 플레이어는 마을 안의 한 사람(아바타)으로
// 생각을 놓고, 건네고, 부탁하고, 모임을 연다.
//
// 발명품과 제도를 구분하지 않는다. 모든 것은 "생각"이고, 작동 방식만 다르다:
//   try   — 써보는 것 (공유옷, 렌즈): 각자 쓸지 정한다
//   rule  — 모두에게 적용되는 것 (기본소득, 녹화 금지): 모임에서 받아들여져야 시행된다
//   place — 찾아가는 곳 (직업학교, 중재소): 필요한 사람이 드나든다
//
// 증명의 세 질문: ① 받아들여지나(대화·모임) ② 작동하나(평행 마을 비교) ③ 퍼지면(빨리 감기).
// 상태 기계는 결정론적이다. 같은 시드 + 같은 행동 기록이면 같은 마을이 나온다 — 그래서
// 생각만 뺀 행동 기록으로 다시 돌리면 그게 곧 "안 했다면"의 평행 마을이다.

export type NeedKey = "money" | "time" | "health" | "safety" | "freedom" | "belonging" | "identity" | "growth";
export const NEED_LABEL: Record<NeedKey, string> = {
  money: "돈 아끼기",
  time: "시간",
  health: "건강·위생",
  safety: "안심",
  freedom: "자유·사생활",
  belonging: "관계",
  identity: "나다움",
  growth: "일·기회",
};
const NEEDS: NeedKey[] = ["money", "time", "health", "safety", "freedom", "belonging", "identity", "growth"];

export type ThoughtMode = "try" | "rule" | "place";
export type Thought = {
  id: string;
  version: number;
  title: string;
  emoji: string;
  summary: string;
  mode: ThoughtMode;
  gives: Partial<Record<NeedKey, number>>; // 채워 주는 것 0~1
  asks: Partial<Record<NeedKey, number>>; // 대가·위협 0~1
  price: number; // 쓰는 사람의 부담 0~1 (살림에서)
  spread: number; // 입소문 0~1
  harmOthers: { need: NeedKey; amount: number; text: string } | null; // 안 쓰는 사람이 입는 피해
  sideEffect: { job: string; amount: number; text: string } | null; // 손해 보는 사람들 (직업 이름 일부)
  voices: Partial<Record<NeedKey, string>>; // 망설이는 이유별 속마음
  praise: string; // 쓰는 사람의 한마디
  assumptions: string[]; // 근거가 약한 가정
};

export type Traits = { frugal: number; curious: number; wary: number; social: number; proud: number; caring: number };
export type Person = {
  id: number;
  name: string;
  age: number;
  job: string;
  hood: number;
  traits: Traits;
  needs: Record<NeedKey, number>; // 중요도 0~1
  living: number;
  trust: number;
  freedom: number;
  health: number;
  mood: number;
  affinity: number; // 나(아바타)와의 사이 0~100
  friends: number[];
  aware: boolean; // 생각을 알고 있나
  using: boolean;
  usedSince: number | null;
  quit: number | null;
  refusedFor: NeedKey | "price" | null; // 거절한 가장 큰 이유
  opinion: number; // 제도에 대한 마음 -1~1
  unemployed: boolean;
};

export type Action =
  | { day: number; kind: "place"; thought: string; hood: number | null }
  | { day: number; kind: "give"; thought: string; target: number }
  | { day: number; kind: "spread"; thought: string; target: number }
  | { day: number; kind: "invite"; thought: string; target: number }
  | { day: number; kind: "meeting"; thought: string }
  | { day: number; kind: "listen"; target: number };

export type Town = {
  day: number;
  seed: number;
  rng: number;
  people: Person[];
  thought: Thought | null; // 이 마을에서 시험 중인 생각 (지금은 하나)
  placed: { hood: number | null; day: number } | null;
  enacted: boolean; // rule: 시행 중
  log: string[]; // 그날 일어난 일 (화면용)
};

export const HOODS = ["시장 골목", "공장 마을", "언덕 주택가", "강변 다세대"];
export const DAYS_PER_MONTH = 30;
export const dayLabel = (d: number) => {
  if (d <= 0) return "첫날";
  const y = Math.floor((d - 1) / 360) + 1;
  const m = Math.floor(((d - 1) % 360) / 30) + 1;
  const dd = ((d - 1) % 30) + 1;
  return `${y}년 ${m}월 ${dd}일`;
};

const clamp = (x: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, x));
// 공통 난수 — 같은 사람·같은 날·같은 일에는 어느 마을에서든 같은 운. 평행 마을 비교가 공정해진다
function luck(t: Town, i: number, k: number) {
  let h = Math.imul(t.seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(i + 1, 0xc2b2ae35) ^ Math.imul(t.day * 31 + k, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function rand(t: Town) {
  t.rng = (t.rng + 0x6d2b79f5) >>> 0;
  let x = t.rng;
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
}

// --- 30명 ---------------------------------------------------------------------------
// [이름, 나이, 직업, 동네, 절약·호기심·경계·사교·자존심·돌봄, 살림]
type Seed = [string, number, string, number, [number, number, number, number, number, number], number];
const SEEDS: Seed[] = [
  ["박순자", 64, "국밥집 사장", 0, [0.7, 0.2, 0.6, 0.7, 0.4, 0.8], 50],
  ["박민호", 36, "국밥집 둘째", 0, [0.5, 0.6, 0.3, 0.6, 0.5, 0.5], 45],
  ["이정희", 52, "옷가게 사장", 0, [0.6, 0.3, 0.5, 0.6, 0.6, 0.5], 50],
  ["이도윤", 24, "면접 준비생", 0, [0.9, 0.7, 0.3, 0.5, 0.5, 0.4], 20],
  ["최강수", 47, "철물점", 0, [0.6, 0.4, 0.4, 0.4, 0.6, 0.3], 55],
  ["최유나", 16, "고등학생", 0, [0.6, 0.9, 0.3, 0.8, 0.8, 0.5], 35],
  ["한미경", 41, "미용실", 0, [0.4, 0.7, 0.4, 0.8, 0.8, 0.6], 50],
  ["김철수", 50, "공장 반장", 1, [0.5, 0.4, 0.3, 0.5, 0.7, 0.3], 55],
  ["김지우", 26, "포장 라인", 1, [0.7, 0.7, 0.4, 0.6, 0.5, 0.5], 30],
  ["정대호", 44, "용접공", 1, [0.7, 0.3, 0.7, 0.4, 0.5, 0.7], 35],
  ["정소율", 9, "초등학생", 1, [0.3, 0.9, 0.2, 0.8, 0.4, 0.6], 30],
  ["윤성민", 33, "지게차 기사", 1, [0.6, 0.5, 0.5, 0.5, 0.5, 0.4], 30],
  ["윤하은", 31, "공장 경리", 1, [0.6, 0.4, 0.9, 0.4, 0.6, 0.8], 40],
  ["오태식", 58, "경비원", 1, [0.8, 0.1, 0.8, 0.3, 0.4, 0.6], 20],
  ["오미래", 22, "물류 계약직", 1, [0.8, 0.8, 0.3, 0.7, 0.5, 0.5], 15],
  ["서지원", 39, "개발자", 2, [0.3, 0.9, 0.2, 0.5, 0.6, 0.4], 80],
  ["서은우", 7, "초등학생", 2, [0.2, 0.9, 0.2, 0.7, 0.4, 0.6], 75],
  ["강현우", 45, "변호사", 2, [0.3, 0.4, 0.7, 0.5, 0.9, 0.4], 90],
  ["강민지", 42, "의사", 2, [0.3, 0.4, 0.7, 0.5, 0.7, 0.9], 90],
  ["임재현", 35, "투자자", 2, [0.2, 0.8, 0.1, 0.6, 0.9, 0.2], 95],
  ["신다은", 30, "디자이너", 2, [0.4, 0.9, 0.5, 0.7, 0.9, 0.5], 70],
  ["조영호", 61, "대학 교수", 2, [0.4, 0.4, 0.9, 0.4, 0.6, 0.7], 75],
  ["황말순", 79, "은퇴", 3, [0.9, 0.1, 0.5, 0.5, 0.3, 0.8], 20],
  ["황준호", 28, "취업 준비", 3, [0.9, 0.6, 0.4, 0.4, 0.6, 0.6], 15],
  ["문영자", 74, "폐지 줍기", 3, [0.9, 0.2, 0.4, 0.4, 0.3, 0.7], 8],
  ["배수아", 24, "카페 알바", 3, [0.8, 0.8, 0.5, 0.8, 0.7, 0.6], 20],
  ["배건우", 6, "유치원생", 3, [0.2, 0.9, 0.1, 0.8, 0.3, 0.5], 20],
  ["노시우", 32, "택시 기사", 3, [0.7, 0.4, 0.5, 0.6, 0.5, 0.5], 30],
  ["류채원", 27, "간호조무사", 3, [0.7, 0.5, 0.6, 0.6, 0.5, 0.9], 30],
  ["진동수", 69, "경비 은퇴", 3, [0.8, 0.2, 0.8, 0.3, 0.5, 0.5], 15],
];

function needsOf(age: number, t: Traits, living: number): Record<NeedKey, number> {
  const kid = age < 13;
  const old = age >= 65;
  const v = (x: number) => Math.max(0.05, Math.min(1, x));
  return {
    money: v(0.3 + 0.5 * t.frugal + (living < 30 ? 0.2 : 0) - (kid ? 0.3 : 0)),
    time: v(0.4 + (age >= 25 && age < 60 ? 0.3 : 0) - (old ? 0.2 : 0)),
    health: v(0.4 + (old ? 0.4 : 0) + 0.2 * t.wary),
    safety: v(0.3 + 0.4 * t.wary + (old ? 0.2 : 0)),
    freedom: v(0.3 + 0.5 * t.wary),
    belonging: v(0.3 + 0.5 * t.social + (old ? 0.2 : 0)),
    identity: v(0.2 + 0.6 * t.proud + (age >= 13 && age < 35 ? 0.2 : 0)),
    growth: v((age >= 18 && age < 60 ? 0.5 : 0.1) + (living < 30 ? 0.3 : 0)),
  };
}

export function makeTown(seed = 11): Town {
  const t: Town = { day: 0, seed, rng: seed >>> 0, people: [], thought: null, placed: null, enacted: false, log: [] };
  t.people = SEEDS.map(([name, age, job, hood, [frugal, curious, wary, social, proud, caring], living], id) => {
    const traits = { frugal, curious, wary, social, proud, caring };
    return {
      id,
      name,
      age,
      job,
      hood,
      traits,
      needs: needsOf(age, traits, living),
      living,
      trust: 60,
      freedom: 75,
      health: age >= 70 ? 60 : 80,
      mood: 60,
      affinity: 40,
      friends: [],
      aware: false,
      using: false,
      usedSince: null,
      quit: null,
      refusedFor: null,
      opinion: 0,
      unemployed: job.includes("준비") || job === "은퇴",
    };
  });
  for (const p of t.people) {
    const same = t.people.filter((q) => q.hood === p.hood && q.id !== p.id);
    const other = t.people.filter((q) => q.hood !== p.hood);
    p.friends = Array.from(new Set([same[Math.floor(rand(t) * same.length)].id, same[Math.floor(rand(t) * same.length)].id, other[Math.floor(rand(t) * other.length)].id]));
  }
  return t;
}

// --- 생각에 대한 한 사람의 마음 ----------------------------------------------------------
export function appraise(p: Person, th: Thought) {
  let gain = 0;
  let cost = 0;
  let worst: { key: NeedKey | "price"; v: number } = { key: "price", v: 0 };
  // 돈과 일자리는 형편이 어려울수록 값지다 (한계효용)
  const scarcity = 1.4 - p.living / 100;
  for (const n of NEEDS) {
    gain += (th.gives[n] ?? 0) * p.needs[n] * (n === "money" || n === "growth" ? scarcity : 1);
    const c = (th.asks[n] ?? 0) * p.needs[n];
    cost += c;
    if (c > worst.v) worst = { key: n, v: c };
  }
  // 써보는 것은 가난할수록 값이 무겁고, 모두에게 적용되는 제도는 재원(세금)을 더 내는 형편 나은 사람에게 무겁다
  const priceBurden =
    th.mode === "rule"
      ? th.price * (0.2 + (p.living / 100) * 1.2) * (0.5 + p.traits.frugal)
      : th.price * (1.2 - p.living / 100) * (0.5 + p.traits.frugal);
  if (priceBurden > worst.v) worst = { key: "price", v: priceBurden };
  return { score: gain - cost - priceBurden, reason: worst.key };
}

export function voiceFor(th: Thought, key: NeedKey | "price"): string {
  if (key === "price") return "좋긴 한데 그 돈이면…";
  return th.voices[key] ?? `${NEED_LABEL[key]}이(가) 마음에 걸려`;
}

// 생각이 없을 때도 사람들은 저마다 걱정이 있다 — 첫 관찰거리
export function concernOf(p: Person): { need: NeedKey; text: string } {
  if (p.unemployed && p.age >= 18 && p.age < 65) return { need: "growth", text: "일자리가 안 구해져" };
  if (p.living < 25) return { need: "money", text: "이번 달도 빠듯해" };
  if (p.health < 45) return { need: "health", text: "몸이 예전 같지 않아" };
  if (p.trust < 40) return { need: "belonging", text: "요즘 이웃이 낯설어" };
  if (p.freedom < 45) return { need: "freedom", text: "누가 날 보는 것 같아" };
  if (p.age >= 65) return { need: "belonging", text: "말동무가 있으면 좋겠어" };
  if (p.age < 13) return { need: "belonging", text: "같이 놀 친구가 없어" };
  if (p.needs.time > 0.6) return { need: "time", text: "하루가 너무 짧아" };
  return { need: "identity", text: "그럭저럭 지내" };
}

// --- 하루 ---------------------------------------------------------------------------
export function stepDay(prev: Town, actions: Action[]): Town {
  const t: Town = structuredClone(prev);
  t.day += 1;
  t.log = [];
  const th = t.thought;
  const ps = t.people;

  // 1) 오늘의 행동
  for (const a of actions) {
    if (a.kind === "listen") {
      const p = ps[a.target];
      p.affinity = clamp(p.affinity + 12);
      continue;
    }
    if (!th || a.thought !== th.id) continue;
    if (a.kind === "place") {
      t.placed = { hood: a.hood, day: t.day };
      for (const p of ps) if (a.hood === null || p.hood === a.hood) p.aware = true;
      t.log.push(`${th.emoji} ${th.title}이(가) ${a.hood === null ? "광장" : HOODS[a.hood]}에 생겼어요`);
    } else if (a.kind === "give") {
      const p = ps[a.target];
      p.aware = true;
      const { score, reason } = appraise(p, th);
      const boost = 0.12 * (p.affinity / 100);
      if (th.mode === "rule") {
        p.opinion = Math.max(-1, Math.min(1, p.opinion + score + boost));
      } else if (score + boost > 0.05) {
        p.using = true;
        p.usedSince = t.day;
        p.refusedFor = null;
        p.affinity = clamp(p.affinity + 5);
        t.log.push(`🙂 ${p.name}: "${th.praise}"`);
      } else {
        p.refusedFor = reason;
        t.log.push(`🙅 ${p.name}: "${voiceFor(th, reason)}"`);
      }
    } else if (a.kind === "spread") {
      const p = ps[a.target];
      for (const f of p.friends) ps[f].aware = true;
      p.affinity = clamp(p.affinity - 3);
      t.log.push(`📣 ${p.name}이(가) 친구들에게 ${th.title} 이야기를 했어요`);
    } else if (a.kind === "invite") {
      const p = ps[a.target];
      p.aware = true;
      p.opinion = Math.max(-1, Math.min(1, p.opinion + 0.08 * (p.affinity / 50)));
    } else if (a.kind === "meeting") {
      for (const p of ps) {
        p.aware = true;
        const ap = appraise(p, th);
        p.opinion = Math.max(-1, Math.min(1, ap.score + p.opinion * 0.5));
        p.refusedFor = p.opinion < -0.05 ? ap.reason : null;
      }
      const adults = ps.filter((p) => p.age >= 18);
      const yes = adults.filter((p) => p.opinion > 0.05).length;
      const no = adults.filter((p) => p.opinion < -0.05).length;
      if (yes > adults.length / 2) {
        t.enacted = true;
        t.log.push(`🏛️ 광장 모임: 찬성 ${yes} · 반대 ${no} — ${th.title} 시행!`);
      } else {
        t.log.push(`🏛️ 광장 모임: 찬성 ${yes} · 반대 ${no} — 받아들여지지 않았어요`);
      }
    }
  }

  // 2) 입소문과 스스로 써보기 (try·place)
  if (th && t.placed && th.mode !== "rule") {
    for (const p of ps) {
      if (!p.aware) {
        const usingFriends = p.friends.filter((f) => ps[f].using).length;
        if (usingFriends > 0 && luck(t, p.id, 1) < 0.02 * usingFriends * (0.5 + th.spread)) p.aware = true;
        continue;
      }
      if (p.using || p.age < 10) continue;
      if (t.day % 7 !== p.id % 7) continue; // 일주일에 한 번쯤 고민한다
      const { score, reason } = appraise(p, th);
      const social = 0.06 * p.friends.filter((f) => ps[f].using).length;
      if (score + social > 0.08 && luck(t, p.id, 2) < 0.35 + 0.3 * p.traits.curious) {
        p.using = true;
        p.usedSince = t.day;
        p.refusedFor = null;
      } else if (p.refusedFor === null) p.refusedFor = reason;
    }
    // 써 보고 그만두기 — 기대만 못하면
    for (const p of ps) {
      if (!p.using || p.usedSince === null || t.day - p.usedSince !== 21) continue;
      const { score } = appraise(p, th);
      if (score < 0.02 && luck(t, p.id, 3) < 0.6) {
        p.using = false;
        p.quit = t.day;
        p.refusedFor = appraise(p, th).reason;
        t.log.push(`↩️ ${p.name}이(가) ${th.title}을(를) 그만뒀어요 — "${voiceFor(th, p.refusedFor)}"`);
      }
    }
  }

  // 3) 하루의 삶 — 생각의 효과, 그리고 원래 있던 걱정
  const users = ps.filter((p) => p.using);
  const rate = users.length / ps.length;
  for (const p of ps) {
    const applies = th && (p.using || (th.mode === "rule" && t.enacted));
    if (applies && th) {
      p.living = clamp(p.living + 0.06 * ((th.gives.money ?? 0) + (th.gives.growth ?? 0)) - 0.04 * th.price);
      p.health = clamp(p.health + 0.05 * (th.gives.health ?? 0) - 0.04 * (th.asks.health ?? 0));
      p.freedom = clamp(p.freedom + 0.05 * (th.gives.freedom ?? 0) - 0.06 * (th.asks.freedom ?? 0));
      p.trust = clamp(p.trust + 0.04 * ((th.gives.belonging ?? 0) + (th.gives.safety ?? 0)) - 0.03 * (th.asks.belonging ?? 0));
      p.mood = clamp(p.mood + 0.05 * ((th.gives.time ?? 0) + (th.gives.identity ?? 0)) - 0.04 * (th.asks.identity ?? 0));
      if (p.unemployed && (th.gives.growth ?? 0) > 0.4 && luck(t, p.id, 4) < 0.004 * (th.gives.growth ?? 0)) {
        p.unemployed = false;
        t.log.push(`💼 ${p.name}이(가) 일자리를 구했어요`);
      }
    } else if (th && th.harmOthers && rate > 0.05) {
      const h = th.harmOthers;
      const dim = h.need === "freedom" ? "freedom" : h.need === "money" || h.need === "growth" ? "living" : h.need === "health" ? "health" : "trust";
      p[dim] = clamp(p[dim] - 0.08 * h.amount * rate * (0.5 + p.needs[h.need]));
    }
    if (th && th.sideEffect && t.placed && p.job.includes(th.sideEffect.job) && rate > 0.1) {
      p.living = clamp(p.living - 0.05 * th.sideEffect.amount);
    }
    // 원래 삶의 흐름
    p.living = clamp(p.living + (p.unemployed ? -0.04 : 0.02));
    p.health = clamp(p.health + (p.living < 15 ? -0.03 : 0.01) - (p.age >= 70 ? 0.01 : 0));
    p.mood = clamp(p.mood + 0.02 * ((p.living - 40) / 40 + (p.trust - 50) / 50 + (p.freedom - 50) / 50 + (p.health - 50) / 50));
    if (!p.unemployed && p.age >= 18 && p.age < 65 && luck(t, p.id, 5) < 0.0004) {
      p.unemployed = true;
      t.log.push(`📦 ${p.name}이(가) 일자리를 잃었어요`);
    }
    if (p.unemployed && luck(t, p.id, 6) < 0.0015) p.unemployed = false;
    p.affinity = clamp(p.affinity - 0.02); // 자주 보지 않으면 멀어진다
    p.needs = needsOf(p.age, p.traits, p.living);
  }
  return t;
}

// 행동 기록으로 처음부터 다시 — 평행 마을과 저장 불러오기에 쓴다
export type Version = { day: number; thought: Thought }; // 이 날부터 이 판의 생각
export function replay(seedTown: Town, actions: Action[], days: number, versions: Version[] = []): Town {
  let t = seedTown;
  for (let d = 1; d <= days; d++) {
    const v = versions.filter((x) => x.day <= d).at(-1);
    if (v && t.thought !== null && t.thought.version !== v.thought.version) t = { ...t, thought: v.thought };
    t = stepDay(t, actions.filter((a) => a.day === d));
  }
  return t;
}

// --- 증명 노트 ----------------------------------------------------------------------
export type Dims = { living: number; trust: number; freedom: number; health: number; mood: number };
export const dims = (ps: Person[]): Dims => {
  const n = Math.max(1, ps.length);
  const avg = (k: keyof Dims) => ps.reduce((a, p) => a + p[k], 0) / n;
  return { living: avg("living"), trust: avg("trust"), freedom: avg("freedom"), health: avg("health"), mood: avg("mood") };
};

export type ProofNote = {
  thought: Thought;
  days: number;
  effort: number; // 내가 직접 한 행동 수
  accepted: string; // ① 받아들여지나
  users: Person[];
  refusals: { key: NeedKey | "price"; voice: string; count: number; who: string[] }[];
  worksFor: string[]; // ② 작동한다 — 누구에게
  notFor: string[];
  vsParallel: { all: Dims; users: Dims }; // 평행 마을 대비 차이
  sideHit: { name: string; job: string; drop: number }[]; // ③ 부작용
  assumptions: string[];
};

export function proofNote(t: Town, parallel: Town, actions: Action[]): ProofNote | null {
  const th = t.thought;
  if (!th) return null;
  const users = t.people.filter((p) => p.using || (th.mode === "rule" && t.enacted));
  const refMap = new Map<string, { key: NeedKey | "price"; voice: string; count: number; who: string[] }>();
  for (const p of t.people) {
    if (p.using || !p.refusedFor) continue;
    const k = p.refusedFor;
    const e = refMap.get(k) ?? { key: k, voice: voiceFor(th, k), count: 0, who: [] };
    e.count++;
    e.who.push(p.name);
    refMap.set(k, e);
  }
  const diff = (a: Dims, b: Dims): Dims => ({
    living: a.living - b.living,
    trust: a.trust - b.trust,
    freedom: a.freedom - b.freedom,
    health: a.health - b.health,
    mood: a.mood - b.mood,
  });
  const ids = new Set(users.map((u) => u.id));
  const uNow = dims(t.people.filter((p) => ids.has(p.id)));
  const uPar = dims(parallel.people.filter((p) => ids.has(p.id)));
  // 누구에게 작동했나 — 직업으로 묶어 평행 마을보다 나아진 사람들
  const better = t.people.filter((p) => {
    const q = parallel.people[p.id];
    return p.mood + p.living + p.health + p.trust + p.freedom > q.mood + q.living + q.health + q.trust + q.freedom + 2;
  });
  const worse = t.people.filter((p) => {
    const q = parallel.people[p.id];
    return p.mood + p.living + p.health + p.trust + p.freedom < q.mood + q.living + q.health + q.trust + q.freedom - 2;
  });
  const side = t.people
    .map((p) => ({ name: p.name, job: p.job, drop: parallel.people[p.id].living - p.living }))
    .filter((x) => x.drop > 1.5)
    .sort((a, b) => b.drop - a.drop)
    .slice(0, 4);
  const adults = t.people.filter((p) => p.age >= 18);
  const accepted =
    th.mode === "rule"
      ? t.enacted
        ? `모임에서 받아들여져 시행 중 (찬성 ${adults.filter((p) => p.opinion > 0.05).length}명)`
        : `아직 받아들여지지 않았어요 (찬성 ${adults.filter((p) => p.opinion > 0.05).length} · 반대 ${adults.filter((p) => p.opinion < -0.05).length})`
      : `${t.people.length}명 중 ${users.length}명이 쓰고 있어요 (그만둔 사람 ${t.people.filter((p) => p.quit !== null && !p.using).length}명)`;
  return {
    thought: th,
    days: t.day,
    effort: actions.filter((a) => a.kind !== "listen").length,
    accepted,
    users,
    refusals: Array.from(refMap.values()).sort((a, b) => b.count - a.count),
    worksFor: better.slice(0, 6).map((p) => `${p.name}(${p.job})`),
    notFor: worse.slice(0, 6).map((p) => `${p.name}(${p.job})`),
    vsParallel: { all: diff(dims(t.people), dims(parallel.people)), users: diff(uNow, uPar) },
    sideHit: side,
    assumptions: th.assumptions,
  };
}

// 생각만 빼고 다시 돌린 평행 마을
export function parallelTown(seedTown: Town, actions: Action[], days: number): Town {
  const base = structuredClone(seedTown);
  base.thought = null;
  return replay(base, actions.filter((a) => a.kind === "listen"), days);
}
