// 원시 마을 엔진 — 🌱 처음부터 모드. 제도가 하나도 없는 무리에서 출발해,
// 플레이어가 발명한 규칙으로 사회가 자란다. 현대 경제 엔진(society.ts)과 달리
// 돈·세금이 없고 식량·나눔·건강·신뢰·다툼으로 움직인다.
//
// 결정론적이다: 같은 사람·같은 해·같은 사건은 어떤 규칙에서든 같은 운을 갖는다(공통 난수).
// 그래서 규칙 차이만으로 결과가 달라지고, 미리보기 비교가 공정하다.

export type ShareRule = "family" | "equal" | "work" | "need";
export type PrimEffectKey = "food" | "effort" | "health" | "trust" | "belonging" | "meaning" | "honesty";
export type PrimTarget = "all" | "weak" | "hungry" | "adults";

// 발명한 규칙 — 부품의 조합 (대상·참여·비용·효과)
export type PrimProgram = {
  id: string;
  name: string;
  emoji: string;
  target: PrimTarget;
  join: number; // 대상 중 참여 비율
  cost: number; // 참여자 1명당 무리가 내는 식량 (연)
  effects: Partial<Record<PrimEffectKey, number>>;
  hypothesis: PrimEffectKey[];
  strength: number;
};
export const PRIM_EFFECT_LABEL: Record<PrimEffectKey, string> = {
  food: "식량 나눔",
  effort: "일할 의욕",
  health: "돌봄·건강",
  trust: "신뢰",
  belonging: "소속감",
  meaning: "삶의 의미",
  honesty: "도둑질 줄이기",
};
export const PRIM_EFFECT_CAP: Record<PrimEffectKey, number> = {
  food: 3,
  effort: 0.15,
  health: 0.15,
  trust: 0.05,
  belonging: 0.08,
  meaning: 0.08,
  honesty: 0.6,
};

export type Rules = {
  share: ShareRule; // 식량을 어떻게 나누나
  storage: boolean; // 공동 창고 — 덜 썩는다
  council: boolean; // 장로 회의 — 다툼 조정
  punish: boolean; // 도둑 처벌(추방)
  farming: boolean; // 농사 — 부족 농경 시대
  land: "common" | "family"; // 농사 시대의 땅
  chief: boolean; // 족장 — 공물을 거두고 결정이 빠르다
  programs: PrimProgram[];
};
export const NO_RULES: Rules = {
  share: "family",
  storage: false,
  council: false,
  punish: false,
  farming: false,
  land: "common",
  chief: false,
  programs: [],
};

export type Age = "child" | "adult" | "elder";
export type PrimPerson = {
  id: number;
  name: string;
  family: number;
  age: Age;
  strength: number; // 힘 (사냥)
  skill: number; // 솜씨 (채집·농사)
  health: number; // 0~1
  greed: number; // 욕심
  care: number; // 남을 돌보는 마음
  frail: boolean; // 타고나기를 몸이 약함
};

export const FAMILIES = ["곰 가족", "사슴 가족", "물고기 가족", "새 가족"];

export type PrimYear = {
  year: number;
  alive: number;
  food: number; // 생산
  stock: number; // 비축 (연말)
  spoiled: number;
  hungry: number; // 굶주린 사람 수
  steals: number;
  conflicts: number;
  deaths: number;
  births: number;
  exiled: number;
  trust: number; // 무리 전체 신뢰 0~1
  happiness: number; // 평균
  support: number; // 지금 규칙에 만족 비율
  oppose: number; // 불만 비율
  freeRiders: number; // 일을 덜 하는 사람
  weakFed: number; // 약자(아이·노인·환자)의 식량 충족률 평균
  inequality: number; // 가족 간 식량 격차 (최대/최소)
  era: 1 | 2;
};

export type PrimCitizen = PrimPerson & {
  diedYear: number | null;
  exiledYear: number | null;
  bornYear: number | null;
  fed: number[]; // 해마다 식량 충족률
  happy: number[];
  stance: ("support" | "neutral" | "oppose")[];
  stole: number[];
  sick: number[];
  joined: { year: number; id: string }[];
};

export type PrimResult = {
  years: number;
  people: PrimCitizen[];
  stats: PrimYear[];
  familyFood: number[][]; // [year][family] 1인당 식량
};

const SUR = ["다", "누", "라", "모", "키", "아", "토", "베", "소", "하", "니", "로"];
const NAMES = ["루", "미", "카", "온", "타", "샤", "피", "노", "레", "유"];
const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));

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

// 무지의 베일 — 처지가 다른 20명. 가족마다 형편이 다르다(곰 가족은 힘센 사냥꾼이
// 많고, 새 가족은 아이와 노인이 많다). 인종 같은 정체성 대신 처지만 다르다.
export function makeTribe(seed = 7): PrimPerson[] {
  const r = rng(seed);
  const plan: { family: number; age: Age; strength: number; skill: number; frail?: boolean }[] = [
    { family: 0, age: "adult", strength: 0.9, skill: 0.5 },
    { family: 0, age: "adult", strength: 0.8, skill: 0.4 },
    { family: 0, age: "adult", strength: 0.7, skill: 0.6 },
    { family: 0, age: "child", strength: 0.2, skill: 0.2 },
    { family: 0, age: "elder", strength: 0.3, skill: 0.7 },
    { family: 1, age: "adult", strength: 0.5, skill: 0.8 },
    { family: 1, age: "adult", strength: 0.6, skill: 0.7 },
    { family: 1, age: "child", strength: 0.2, skill: 0.3 },
    { family: 1, age: "child", strength: 0.1, skill: 0.2 },
    { family: 1, age: "elder", strength: 0.2, skill: 0.8 },
    { family: 2, age: "adult", strength: 0.6, skill: 0.6 },
    { family: 2, age: "adult", strength: 0.4, skill: 0.5, frail: true },
    { family: 2, age: "adult", strength: 0.7, skill: 0.5 },
    { family: 2, age: "child", strength: 0.2, skill: 0.2 },
    { family: 2, age: "elder", strength: 0.2, skill: 0.6, frail: true },
    { family: 3, age: "adult", strength: 0.5, skill: 0.5 },
    { family: 3, age: "child", strength: 0.1, skill: 0.2 },
    { family: 3, age: "child", strength: 0.2, skill: 0.2 },
    { family: 3, age: "elder", strength: 0.2, skill: 0.5 },
    { family: 3, age: "elder", strength: 0.1, skill: 0.4, frail: true },
  ];
  return plan.map((p, i) => ({
    id: i,
    name: SUR[Math.floor(r() * SUR.length)] + NAMES[Math.floor(r() * NAMES.length)],
    family: p.family,
    age: p.age,
    strength: p.strength,
    skill: p.skill,
    health: p.frail ? 0.6 : 0.9,
    greed: clamp(0.2 + r() * 0.6),
    care: clamp(0.2 + r() * 0.6),
    frail: Boolean(p.frail),
  }));
}

// 다가오는 자연의 일 (흉년·풍년) — 플레이어가 고를 수 없는 바깥의 충격
export type PrimShock = { year: number; name: string; fertility: number };
export const PRIM_SHOCKS: PrimShock[] = [
  { year: 3, name: "가뭄 — 열매와 짐승이 줄어요", fertility: 0.6 },
  { year: 6, name: "풍년 — 먹을 것이 넘쳐요", fertility: 1.4 },
  { year: 8, name: "긴 겨울 — 사냥이 어려워요", fertility: 0.65 },
  { year: 11, name: "역병 — 약한 사람부터 쓰러져요", fertility: 0.9 },
];

const NEED: Record<Age, number> = { child: 4, adult: 6, elder: 4 };
const LAND_QUALITY = [1.0, 1.1, 1.35, 0.7]; // 곰·사슴·물고기·새 가족의 땅

export function simulatePrimitive(
  schedule: Rules[], // 해마다 적용된 규칙 (모자라면 마지막 유지)
  years: number,
  opts: { seed?: number; tribe?: PrimPerson[] } = {},
): PrimResult {
  const seed = opts.seed ?? 11;
  const luck = (i: number, y: number, k: number) => {
    let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(i + 1, 0xc2b2ae35) ^ Math.imul(y * 31 + k, 0x27d4eb2f);
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const base = opts.tribe ?? makeTribe();
  const people: PrimCitizen[] = base.map((p) => ({
    ...p,
    diedYear: null,
    exiledYear: null,
    bornYear: null,
    fed: [],
    happy: [],
    stance: [],
    stole: [],
    sick: [],
    joined: [],
  }));
  const stats: PrimYear[] = [];
  const familyFood: number[][] = [];
  let stock = 10;
  let trust = 0.5;
  let mood: number[] = people.map(() => NaN);

  for (let y = 1; y <= years; y++) {
    const rules = schedule[Math.min(y, schedule.length) - 1] ?? NO_RULES;
    const era: 1 | 2 = rules.farming ? 2 : 1;
    const shock = PRIM_SHOCKS.find((s) => s.year === y);
    // 농사는 날씨를 덜 탄다
    const fertility = shock ? (era === 2 ? 1 + (shock.fertility - 1) * 0.5 : shock.fertility) : 1;
    const alive = people.filter((p) => p.diedYear === null && p.exiledYear === null);
    const n = Math.max(1, alive.length);
    let births = 0;
    let deaths = 0;
    let exiled = 0;

    // 0) 나이 듦: 해마다 아이 일부는 어른이 되고 어른 일부는 노인이 된다
    for (const p of alive) {
      if (p.age === "child" && luck(p.id, y, 1) < 0.12) p.age = "adult";
      else if (p.age === "adult" && luck(p.id, y, 2) < 0.04) p.age = "elder";
    }

    // 발명 규칙 참여
    const joinedNow = new Map<number, PrimProgram[]>();
    rules.programs.forEach((pr, k) => {
      for (const p of alive) {
        const weak = p.age !== "adult" || p.frail || p.health < 0.5;
        const hungry = (p.fed[y - 2] ?? 1) < 0.8;
        const ok =
          pr.target === "all" ||
          (pr.target === "weak" && weak) ||
          (pr.target === "hungry" && hungry) ||
          (pr.target === "adults" && p.age === "adult");
        if (ok && luck(p.id, y, 40 + k) < pr.join) {
          const list = joinedNow.get(p.id) ?? [];
          list.push(pr);
          joinedNow.set(p.id, list);
          p.joined.push({ year: y, id: pr.id });
        }
      }
    });
    const pfx = (id: number, k: PrimEffectKey) =>
      (joinedNow.get(id) ?? []).reduce((a, pr) => {
        const v = (pr.effects[k] ?? 0) * (pr.hypothesis.includes(k) ? pr.strength : 1);
        return a + clamp(v, -PRIM_EFFECT_CAP[k], PRIM_EFFECT_CAP[k]);
      }, 0);

    // 1) 일하기 — 나눔 규칙에 따라 의욕이 달라진다 (똑같이 나누면 욕심 많은 사람은 덜 일한다)
    let freeRiders = 0;
    const prod = new Map<number, number>();
    for (const p of alive) {
      const ageW = p.age === "adult" ? 1 : p.age === "elder" ? 0.35 : 0.2;
      const lazy =
        rules.share === "equal"
          ? 0.45 * p.greed * (1 - trust)
          : rules.share === "need"
            ? 0.3 * p.greed * (1 - trust)
            : rules.share === "work"
              ? -0.08
              : 0;
      const landBoost = era === 2 && rules.land === "family" ? 0.12 : 0; // 내 땅이면 더 일한다
      // 공유지의 비극: 함께 쓰는 땅은 욕심 많은 사람이 덜 가꾼다
      const commons = era === 2 && rules.land === "common" ? 0.3 * p.greed * (1 - trust) : 0;
      const motive = clamp(1 - lazy - commons + landBoost + pfx(p.id, "effort") + (rules.chief ? 0.05 : 0), 0.3, 1.3);
      if (p.age === "adult" && motive < 0.85) freeRiders++;
      const ability = era === 1 ? 0.5 + 0.5 * p.strength : 0.55 + 0.45 * p.skill;
      const eraYield = era === 1 ? 14 : 15.5;
      // 가족 땅이면 땅의 질이 가족마다 다르다 (강가의 물고기 가족이 가장 기름지다)
      const landQ = era === 2 && rules.land === "family" ? LAND_QUALITY[p.family] : 1;
      prod.set(p.id, eraYield * ageW * motive * ability * (0.4 + 0.6 * p.health) * fertility * landQ);
    }
    const food = Array.from(prod.values()).reduce((a, b) => a + b, 0);

    // 2) 공물·규칙 비용
    let pool = food + stock;
    const tribute = rules.chief ? food * 0.12 : 0; // 족장과 측근이 먼저 가져간다
    const programCost = rules.programs.reduce(
      (a, pr) => a + pr.cost * Array.from(joinedNow.values()).filter((l) => l.includes(pr)).length,
      0,
    );
    pool -= tribute + programCost;

    // 3) 나누기
    const need = (p: PrimCitizen) => NEED[p.age] + (p.health < 0.5 ? 1 : 0);
    const got = new Map<number, number>();
    const famIds = [0, 1, 2, 3];
    if (rules.share === "family") {
      // 가족끼리만: 각 가족은 자기가 잡은 만큼 (창고 없으면 비축도 가족별로 흩어져 있다고 본다)
      for (const f of famIds) {
        const mem = alive.filter((p) => p.family === f);
        const fp = mem.reduce((a, p) => a + (prod.get(p.id) ?? 0), 0) + (stock * mem.length) / n;
        const fneed = mem.reduce((a, p) => a + need(p), 0) || 1;
        for (const p of mem) got.set(p.id, (fp * need(p)) / fneed);
      }
    } else if (rules.share === "equal") {
      for (const p of alive) got.set(p.id, Math.max(0, pool) / n);
    } else if (rules.share === "work") {
      // 일한 만큼 — 일 못 하는 사람은 가족의 돌봄(돌보는 마음)으로만 받는다
      const total = Array.from(prod.values()).reduce((a, b) => a + b, 0) || 1;
      for (const p of alive) got.set(p.id, (Math.max(0, pool) * 0.8 * (prod.get(p.id) ?? 0)) / total);
      const rest = Math.max(0, pool) * 0.2;
      const weak = alive.filter((p) => p.age !== "adult" || p.health < 0.5);
      for (const p of weak) got.set(p.id, (got.get(p.id) ?? 0) + rest / Math.max(1, weak.length));
    } else {
      // 필요한 만큼 — 약한 사람의 몫을 먼저 채우고, 남으면 똑같이
      const weakFirst = [...alive].sort((a, b) => (a.age === "adult" ? 1 : 0) - (b.age === "adult" ? 1 : 0));
      let left = Math.max(0, pool);
      for (const p of weakFirst) {
        const g = Math.min(need(p), left);
        got.set(p.id, g);
        left -= g;
      }
      for (const p of alive) got.set(p.id, (got.get(p.id) ?? 0) + left / n);
    }
    // 발명 규칙의 식량 나눔
    for (const p of alive) got.set(p.id, (got.get(p.id) ?? 0) + pfx(p.id, "food"));

    // 4) 남는 것은 썩거나 쌓인다
    const eaten = alive.reduce((a, p) => a + Math.min(got.get(p.id) ?? 0, need(p) * 1.05), 0);
    const surplus = Math.max(0, pool - eaten);
    const spoilRate = rules.storage ? 0.15 : 0.6;
    const spoiled = surplus * spoilRate;
    stock = surplus - spoiled;

    // 5) 굶주림 → 도둑질·다툼
    let steals = 0;
    let conflicts = 0;
    let hungry = 0;
    for (const p of alive) {
      const fedR = clamp((got.get(p.id) ?? 0) / need(p), 0, 1.5);
      p.fed.push(fedR);
      if (fedR < 0.8) hungry++;
      if (p.age === "adult" && fedR < 0.85) {
        const pSteal =
          (0.15 + 0.5 * p.greed) * (1 - trust) * (0.85 - fedR) * 4 * (rules.punish ? 0.4 : 1) * clamp(1 - pfx(p.id, "honesty"));
        if (luck(p.id, y, 3) < pSteal) {
          steals++;
          p.stole.push(y);
          got.set(p.id, (got.get(p.id) ?? 0) + 2);
          p.fed[p.fed.length - 1] = clamp((got.get(p.id) ?? 0) / need(p), 0, 1.5);
          // 들키면 다툼, 처벌 규칙이면 추방
          if (luck(p.id, y, 4) < 0.5) {
            conflicts++;
            if (rules.punish && luck(p.id, y, 5) < 0.35) {
              p.exiledYear = y;
              exiled++;
            }
          }
        }
      }
    }
    // 가족 간 격차가 크면 다툼이 는다
    const famPer = famIds.map((f) => {
      const mem = alive.filter((p) => p.family === f);
      return mem.reduce((a, p) => a + (got.get(p.id) ?? 0), 0) / Math.max(1, mem.length);
    });
    const maxF = Math.max(...famPer);
    const minF = Math.max(0.1, Math.min(...famPer.filter((x) => x > 0)));
    const inequality = maxF / minF;
    if (inequality > 1.6) conflicts += Math.round((inequality - 1.6) * 2);
    if (rules.council) conflicts = Math.round(conflicts * 0.5);

    // 6) 건강·죽음·출생
    for (const p of alive) {
      if (p.exiledYear !== null) continue;
      const fedR = p.fed[p.fed.length - 1];
      const care = pfx(p.id, "health");
      p.health = clamp(p.health + (fedR >= 1 ? 0.1 : -(1 - fedR) * 0.35) + care);
      if (luck(p.id, y, 6) < (p.frail ? 0.14 : 0.05) * (shock && shock.year === 11 ? 2.5 : 1)) {
        p.health = clamp(p.health - 0.3);
        p.sick.push(y);
      }
      const oldAge = p.age === "elder" && luck(p.id, y, 7) < 0.05;
      if (p.health <= 0.05 || oldAge) {
        p.diedYear = y;
        deaths++;
      }
    }
    const fedAll = alive.filter((p) => p.diedYear === null && p.exiledYear === null);
    const avgFed = fedAll.reduce((a, p) => a + p.fed[p.fed.length - 1], 0) / Math.max(1, fedAll.length);
    if (avgFed >= 0.95 && stock > n * 0.5) {
      for (const f of famIds) {
        if (luck(1000 + f, y, 8) < (rules.farming ? 0.45 : 0.3)) {
          const parent = fedAll.find((p) => p.family === f && p.age === "adult");
          if (!parent) continue;
          const id = people.length;
          people.push({
            id,
            name: SUR[(id * 7) % SUR.length] + NAMES[(id * 3) % NAMES.length],
            family: f,
            age: "child",
            strength: 0.2,
            skill: 0.2,
            health: 0.8,
            greed: clamp(0.2 + luck(id, y, 9) * 0.6),
            care: clamp(0.2 + luck(id, y, 10) * 0.6),
            frail: false,
            diedYear: null,
            exiledYear: null,
            bornYear: y,
            fed: [],
            happy: [],
            stance: [],
            stole: [],
            sick: [],
            joined: [],
          });
          births++;
        }
      }
    }

    // 7) 신뢰: 다툼·도둑질은 깎고, 공정한 나눔·회의·소속은 쌓는다
    const fairness =
      rules.share === "need" ? 0.03 : rules.share === "equal" ? 0.02 : rules.share === "work" ? 0.01 : 0;
    const belongAvg = fedAll.reduce((a, p) => a + pfx(p.id, "trust"), 0) / Math.max(1, fedAll.length);
    trust = clamp(
      trust + fairness + (rules.council ? 0.03 : 0) + belongAvg - 0.03 * steals - 0.02 * conflicts - (rules.chief ? 0.01 : 0),
      0.05,
      0.95,
    );

    // 8) 행복과 마음 — 배부름, 건강, 소속(신뢰), 공정하다는 느낌, 자유
    let sup = 0;
    let opp = 0;
    let happySum = 0;
    const still = people.filter((p) => p.diedYear === null && p.exiledYear === null);
    for (const p of still) {
      const fedR = p.fed[p.fed.length - 1] ?? 1;
      // 공정감: 많이 일한 사람이 똑같이 받으면 억울하다
      const contrib = (prod.get(p.id) ?? 0) / Math.max(0.1, food / n);
      const share = (got.get(p.id) ?? 0) / Math.max(0.1, (food + 1) / n);
      const unfair = p.age === "adult" ? clamp((contrib - share) * 0.3 * (0.5 + p.greed)) : 0;
      const coercion = (rules.punish ? 0.04 : 0) + (rules.chief ? 0.06 : 0);
      const h = clamp(
        0.35 * clamp(fedR) +
          0.2 * p.health +
          0.25 * trust +
          0.2 * (1 - unfair) -
          coercion +
          pfx(p.id, "belonging") +
          pfx(p.id, "meaning"),
      );
      p.happy.push(h);
      happySum += h;
      // 규칙에 대한 마음 — 관성 절반
      const prev = mood[p.id];
      const raw = h - 0.68; // 배부르고 건강해도, 신뢰와 공정함이 없으면 만족하지 않는다
      const m = Number.isFinite(prev) ? 0.5 * prev + 0.5 * raw : raw;
      mood[p.id] = m;
      const st = m > 0.05 ? "support" : m < -0.05 ? "oppose" : "neutral";
      p.stance.push(st);
      if (st === "support") sup++;
      if (st === "oppose") opp++;
    }
    if (mood.length < people.length) mood = [...mood, ...new Array(people.length - mood.length).fill(NaN)];

    const weak = still.filter((p) => p.age !== "adult" || p.frail);
    const weakFed = weak.reduce((a, p) => a + clamp(p.fed[p.fed.length - 1] ?? 1), 0) / Math.max(1, weak.length);
    stats.push({
      year: y,
      alive: still.length,
      food,
      stock,
      spoiled,
      hungry,
      steals,
      conflicts,
      deaths,
      births,
      exiled,
      trust,
      happiness: happySum / Math.max(1, still.length),
      support: sup / Math.max(1, still.length),
      oppose: opp / Math.max(1, still.length),
      freeRiders,
      weakFed,
      inequality,
      era,
    });
    familyFood.push(famPer);
  }
  return { years, people, stats, familyFood };
}
