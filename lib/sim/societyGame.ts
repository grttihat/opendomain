// 통치자 게임 규칙 — 플레이어는 어떤 사회에서든 취임해서, 충격이 오는 10년 동안
// 사회를 이끈다. 엔진(society.ts)은 그대로 두고, 여기서는 가치관·목표·패배·엔딩·
// 시민의 목소리만 정한다.

import {
  LEVER_META,
  type Shock,
  type Citizen,
  type Levers,
  type SocietyResult,
  type SocietySpec,
} from "./society";

export const GAME_YEARS = 10;
export const MOVES_PER_YEAR = 2;

// --- 승리 조건 — 서로 당기는 네 가치. 하나만 보면 숫자 맞추기가 된다 ----------
export type GoalKey = "legit" | "fiscal" | "inclusion" | "happiness" | "liberty" | "vitality";

// --- 가치관 — "좋은 사회란 무엇인가"에 대한 플레이어의 답이 세 번째 목표를 정한다 ---
export type ValueLens = "rawls" | "util" | "liberty";
export const VALUE_LENSES: { key: ValueLens; title: string; thinker: string; desc: string }[] = [
  {
    key: "rawls",
    title: "가장 약한 사람이 기준",
    thinker: "롤스",
    desc: "좋은 사회는 가장 어려운 사람의 삶이 나아지는 사회예요.",
  },
  {
    key: "util",
    title: "모두의 행복 총합",
    thinker: "벤담 · 밀",
    desc: "좋은 사회는 사람들의 행복을 모두 더했을 때 가장 큰 사회예요.",
  },
  {
    key: "liberty",
    title: "개인의 자유",
    thinker: "노직 · 하이에크",
    desc: "좋은 사회는 각자가 자기 삶을 스스로 고를 수 있는 사회예요.",
  },
];

// 자유 지수 0~1 — 시장·이동·소유·세금의 자유
export function freedomIndex(lv: Levers): number {
  return (
    0.35 * (lv.marketFreedom / 100) +
    0.2 * (1 - lv.exitBarrier / 100) +
    0.2 * (1 - lv.stateOwnership / 100) +
    0.25 * (1 - lv.taxRate / 50)
  );
}

export type GoalState = { key: GoalKey; label: string; rule: string; ok: boolean; now: string };

export type GameCtx = {
  spec: SocietySpec;
  lens: ValueLens;
  poorest: string; // 가장 어려운 계층 이름
  poorestStart: number; // 그 계층의 1년차(현재 사회) 평균 삶의 만족
  allStart: number; // 전체 평균 삶의 만족 (1년차, 현재 사회)
};

export function makeCtx(spec: SocietySpec, projection: SocietyResult, lens: ValueLens = "rawls"): GameCtx {
  const poorest = [...spec.classes].sort((a, b) => a.income - b.income)[0].name;
  const group = projection.citizens.filter((c) => c.cls === poorest);
  const poorestStart = group.reduce((s, c) => s + c.baseWellbeing[0], 0) / Math.max(1, group.length);
  const allStart = projection.baseline[0]?.wellbeing ?? 0;
  return { spec, lens, poorest, poorestStart, allStart };
}

const pct = (x: number, d = 0) => `${(x * 100).toFixed(d)}%`;

function classWellbeing(r: SocietyResult, cls: string, y: number): number {
  const stay = r.citizens.filter((c) => c.cls === cls && (c.emigratedYear === null || c.emigratedYear > y));
  return stay.reduce((s, c) => s + (c.wellbeing[y - 1] ?? 0), 0) / Math.max(1, stay.length);
}

export function evalGoals(r: SocietyResult, ctx: GameCtx, lv?: Levers): GoalState[] {
  const y = r.years;
  const P = r.policy[y - 1];
  const B = r.baseline[y - 1];
  const poorNow = classWellbeing(r, ctx.poorest, y);
  const fi = freedomIndex(lv ?? ctx.spec.baseline);
  const third: GoalState =
    ctx.lens === "util"
      ? {
          key: "happiness",
          label: "모두의 행복",
          rule: "평균 삶의 만족이 취임 때보다 높음",
          ok: P.wellbeing >= ctx.allStart,
          now: `만족 ${Math.round(ctx.allStart * 100)} → ${Math.round(P.wellbeing * 100)}`,
        }
      : ctx.lens === "liberty"
        ? {
            key: "liberty",
            label: "자유로운 삶",
            rule: "자유 지수 60 이상 (시장·이동·소유·세금)",
            ok: fi >= 0.6,
            now: `자유 ${Math.round(fi * 100)}`,
          }
        : {
            key: "inclusion",
            label: "아무도 버려지지 않음",
            rule: `${ctx.poorest}의 삶이 취임 때보다 나음`,
            ok: poorNow >= ctx.poorestStart,
            now: `만족 ${Math.round(ctx.poorestStart * 100)} → ${Math.round(poorNow * 100)}`,
          };
  return [
    {
      key: "legit",
      label: "재선",
      rule: "지지율 50% 이상",
      ok: P.support >= 0.5,
      now: `지지 ${pct(P.support)}`,
    },
    {
      key: "fiscal",
      label: "지속 가능",
      rule: "재정 적자 GDP 3% 이내",
      ok: P.fiscalBalance >= -0.03,
      now: `재정 ${P.fiscalBalance >= 0 ? "+" : ""}${pct(P.fiscalBalance, 1)}`,
    },
    third,
    {
      key: "vitality",
      label: "활력",
      rule: "1인당 생산이 '아무것도 안 했을 때'보다 높음",
      ok: P.gdpPerCapita >= B.gdpPerCapita,
      now: `${P.gdpPerCapita >= B.gdpPerCapita ? "+" : ""}${((P.gdpPerCapita / B.gdpPerCapita - 1) * 100).toFixed(1)}%`,
    },
  ];
}

// --- 패배 -------------------------------------------------------------------
export type Defeat = { title: string; text: string } | null;

// 선거는 4·8년차 (10년차는 "재선" 목표로 판정). 선거 사이엔 극단적인 반대가
// 2년 이어질 때만 정권이 무너진다 — 지지율이 바닥이어도 선거 전에 회복할 시간이 있다.
export const ELECTION_YEARS = [4, 8];
export const nextElection = (y: number) => ELECTION_YEARS.find((e) => e >= y) ?? GAME_YEARS;

export function checkDefeat(r: SocietyResult): Defeat {
  const y = r.years;
  const P = r.policy[y - 1];
  const prev = r.policy[y - 2];
  if (ELECTION_YEARS.includes(y) && P.oppose > 0.5) {
    return { title: "선거 패배", text: `${y}년차 선거에서 반대 ${pct(P.oppose)}. 시민들이 다른 길을 골랐습니다.` };
  }
  if (prev && P.oppose > 0.65 && prev.oppose > 0.65) {
    return { title: "정권 붕괴", text: `반대가 2년 연속 3분의 2를 넘었어요(${pct(prev.oppose)} → ${pct(P.oppose)}). 선거를 기다리지 못하고 정부가 무너졌습니다.` };
  }
  if (P.fiscalBalance < -0.1) {
    return { title: "재정 위기", text: `재정 적자가 GDP의 ${pct(-P.fiscalBalance, 1)}에 이르렀어요. 국채 금리가 치솟고, 약속한 지원을 더는 이어갈 수 없습니다.` };
  }
  return null;
}

// --- 엔딩 이름 ----------------------------------------------------------------
export function endingTitle(goals: GoalState[]): { title: string; text: string } {
  const miss = goals.filter((g) => !g.ok).map((g) => g.key);
  if (miss.length === 0) return { title: "모두가 바라던 사회", text: "네 가지 목표를 모두 지켰어요. 이 경로는 유토피아 조건의 후보입니다." };
  if (miss.length === 1) {
    const t: Record<GoalKey, { title: string; text: string }> = {
      legit: { title: "옳았지만 외면받은 개혁", text: "사회는 버텼지만 시민의 마음을 얻지 못했어요." },
      fiscal: { title: "빚으로 산 평화", text: "모두가 버텼지만, 청구서는 다음 세대에게 갔어요." },
      inclusion: { title: "부유하지만 분열된 나라", text: "나라는 잘 굴러가지만 가장 약한 사람들이 뒤처졌어요." },
      happiness: { title: "숫자만 좋은 나라", text: "나라는 버텼지만 사람들의 삶은 예전보다 즐겁지 않아요." },
      liberty: { title: "안전한 새장", text: "모두가 보살핌을 받지만, 스스로 고를 수 있는 건 많지 않아요." },
      vitality: { title: "따뜻하지만 느린 나라", text: "아무도 버려지지 않았지만 경제의 활력은 잃었어요." },
    };
    return t[miss[0]];
  }
  if (miss.length === 4) return { title: "무너진 약속", text: "어느 목표도 지키지 못했어요. 무엇이 엇갈렸는지 경로를 되짚어 보세요." };
  return { title: "버텨낸 10년", text: `네 목표 중 ${4 - miss.length}개를 지켰어요.` };
}

// --- 레버 이동 규칙 ------------------------------------------------------------
export function movedKeys(prev: Levers, draft: Levers): (keyof Levers)[] {
  return LEVER_META.map((m) => m.key).filter((k) => Math.abs(prev[k] - draft[k]) > 1e-6);
}

// --- 다가오는 충격 --------------------------------------------------------------
export function upcomingShock(spec: SocietySpec, y: number): Shock | null {
  return spec.shocks.find((s) => s.year === y) ?? null;
}

// --- "나" -------------------------------------------------------------------
// 그 계층에서 소득이 가운데인 사람을 "나"로 삼는다 (id는 seed로 고정이라 매 턴 같은 사람).
export function pickMe(r: SocietyResult, cls: string): number {
  const group = r.citizens.filter((c) => c.cls === cls).sort((a, b) => a.income[0] - b.income[0]);
  return group[Math.floor(group.length / 2)]?.id ?? 0;
}

export const riskLabel = (x: number) => (x >= 0.6 ? "높음" : x >= 0.3 ? "보통" : "낮음");

const man = (n: number) => `${Math.round(n).toLocaleString()}만원`;

// 그해 그 시민이 겪은 일을 한두 문장으로. 엔진이 기록한 사실만 쓴다.
export function voice(c: Citizen, y: number): string {
  if (c.emigratedYear !== null && c.emigratedYear <= y) {
    return c.emigratedYear === y ? "더는 못 버티겠어요. 이 나라를 떠나기로 했어요." : "(이미 이 나라를 떠났어요)";
  }
  const monthly = (c.income[y - 1] ?? 0) / 12;
  const lastMonthly = (c.income[y - 2] ?? c.income[y - 1] ?? 0) / 12;
  let life: string;
  if (c.aiDisplacedYears.includes(y)) {
    life = "회사가 제 일을 AI로 바꿨어요. 하루아침에 자리가 없어졌어요.";
  } else if (c.reemployedYears.includes(y)) {
    life = "다시 일자리를 구했어요. 예전만큼 벌진 못하지만요.";
  } else if (c.unemployedYears.includes(y)) {
    const run = c.unemployedYears.filter((t) => t <= y).length;
    life = `일을 못 구한 지 ${run}년째예요.`;
  } else if (c.foundedYears.includes(y)) {
    life = "큰맘 먹고 내 가게를 차렸어요.";
  } else if (monthly > lastMonthly * 1.05) {
    life = "살림이 조금 나아졌어요.";
  } else if (monthly < lastMonthly * 0.95) {
    life = "갈수록 빠듯해요.";
  } else {
    life = "그럭저럭 지내요.";
  }
  const st = c.stance[y - 1];
  const view =
    st === "support" ? "지금 정부 방향은 괜찮은 것 같아요." : st === "oppose" ? "이 정부, 솔직히 실망이에요." : "";
  return `${life} 한 달에 손에 쥐는 돈은 ${man(monthly)}. ${view}`.trim();
}

// 공약 문장에서 "시뮬레이션에 반영되지 않음" 부분을 떼어낸다.
export function splitSummary(summary: string): { main: string; missing: string | null } {
  const m = summary.match(/시뮬레이션에\s*반영되지\s*않음\s*[:：]\s*/);
  if (!m || m.index === undefined) return { main: summary, missing: null };
  return { main: summary.slice(0, m.index).trim(), missing: summary.slice(m.index + m[0].length).trim() };
}
