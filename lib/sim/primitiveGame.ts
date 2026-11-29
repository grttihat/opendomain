// 🌱 처음부터 — 원시 마을 게임 규칙. 엔진(primitive.ts) 위에 위기·규칙 카드·목표·
// 사회 이름을 얹는다. 카드는 "규칙"이다: 나누는 방식, 창고, 회의, 처벌, 농사, 땅, 족장.

import {
  FAMILIES,
  NO_RULES,
  PRIM_EFFECT_CAP,
  PRIM_SHOCKS,
  type PrimEffectKey,
  type PrimProgram,
  type PrimResult,
  type PrimTarget,
  type Rules,
} from "./primitive";
import type { ValueLens } from "./societyGame";

export const PRIM_YEARS = 12;

// --- 규칙 카드 ---------------------------------------------------------------------
export type RuleCard = {
  id: string;
  emoji: string;
  title: string;
  desc: string;
  apply: (r: Rules) => Rules;
  kind: "rule" | "invented";
  unmodeled?: string;
};

const R = (id: string, emoji: string, title: string, desc: string, apply: (r: Rules) => Rules): RuleCard => ({
  id,
  emoji,
  title,
  desc,
  apply,
  kind: "rule",
});

export const RULE_CARDS: Record<string, RuleCard> = {
  shareFamily: R("shareFamily", "🏠", "가족끼리만 나누기", "각 가족이 잡은 건 그 가족이 먹어요. 약한 가족은 굶을 수 있어요.", (r) => ({ ...r, share: "family" })),
  shareEqual: R("shareEqual", "⚖️", "모두 똑같이 나누기", "모은 걸 모두 똑같이 나눠요. 덜 일하는 사람이 생길 수 있어요.", (r) => ({ ...r, share: "equal" })),
  shareWork: R("shareWork", "💪", "일한 만큼 나누기", "많이 잡은 사람이 많이 가져요. 일할 의욕은 오르지만 약한 사람이 힘들어요.", (r) => ({ ...r, share: "work" })),
  shareNeed: R("shareNeed", "🤲", "필요한 만큼 나누기", "아이·노인·아픈 사람 몫을 먼저 채우고 나머지를 나눠요. 흉년엔 일하는 어른이 굶을 수 있어요.", (r) => ({ ...r, share: "need" })),
  storage: R("storage", "🏚️", "공동 창고 짓기", "남는 식량을 함께 저장해 덜 썩게 해요. 흉년을 버틸 힘이 생겨요.", (r) => ({ ...r, storage: true })),
  council: R("council", "🔥", "장로 회의 열기", "모닥불 곁에서 다툼을 조정해요. 신뢰가 쌓이고 다툼이 줄어요.", (r) => ({ ...r, council: true })),
  punish: R("punish", "⛓️", "도둑은 내쫓는다", "도둑질이 줄지만, 쫓겨나는 사람이 생기고 마을이 엄해져요.", (r) => ({ ...r, punish: true })),
  unpunish: R("unpunish", "🕊️", "처벌 규칙 없애기", "다시 너그러운 마을로. 도둑질이 늘 수 있어요.", (r) => ({ ...r, punish: false })),
  farming: R("farming", "🌾", "농사 시작하기", "씨앗을 심어 땅에서 식량을 얻어요. 날씨를 덜 타지만, 땅을 누가 가질지라는 새 문제가 생겨요.", (r) => ({ ...r, farming: true })),
  landFamily: R("landFamily", "🚧", "땅을 가족마다 나누기", "내 땅이면 더 열심히 가꿔요. 하지만 땅의 질이 달라 가족 사이 격차가 커져요.", (r) => ({ ...r, land: "family" })),
  landCommon: R("landCommon", "🌳", "땅은 모두의 것", "함께 쓰는 땅. 격차는 없지만 욕심 많은 사람이 덜 가꿀 수 있어요.", (r) => ({ ...r, land: "common" })),
  chief: R("chief", "👑", "족장 세우기", "한 사람이 결정을 맡아 빠르게 움직여요. 대신 족장이 식량의 일부를 가져가고 사람들의 자유가 줄어요.", (r) => ({ ...r, chief: true })),
  unchief: R("unchief", "🪶", "족장 없애기", "모두가 함께 정해요. 공물이 사라지지만 결정이 느려져요.", (r) => ({ ...r, chief: false })),
  hold: R("hold", "⏸️", "그대로 두기", "규칙을 바꾸지 않아요.", (r) => r),
};

// 지금 규칙에서 고를 수 있는 카드 (이미 있는 규칙은 빼고, 시대에 맞는 것만)
export function availableCards(r: Rules, year: number): RuleCard[] {
  const c = RULE_CARDS;
  const out: RuleCard[] = [];
  const shares: [string, Rules["share"]][] = [
    ["shareFamily", "family"],
    ["shareEqual", "equal"],
    ["shareWork", "work"],
    ["shareNeed", "need"],
  ];
  for (const [id, v] of shares) if (r.share !== v) out.push(c[id]);
  if (!r.storage) out.push(c.storage);
  if (!r.council) out.push(c.council);
  out.push(r.punish ? c.unpunish : c.punish);
  if (!r.farming && r.storage && year >= 3) out.push(c.farming);
  if (r.farming) out.push(r.land === "common" ? c.landFamily : c.landCommon);
  if (r.farming || year >= 5) out.push(r.chief ? c.unchief : c.chief);
  out.push(c.hold);
  return out;
}

// --- 위기 ---------------------------------------------------------------------------
export type PrimCrisis = {
  key: string;
  family: number | null; // 동네(가족) — null이면 마을 전체
  level: "warn" | "erupt" | "good";
  title: string;
  cause: string;
  options: string[]; // 대응 카드 id
};

const pct = (x: number) => `${Math.round(x * 100)}%`;

// 해마다 기록은 태어난 다음 해부터 쌓인다 — y년차 값을 꺼내는 도우미
export const fedAt = (p: { fed: number[]; bornYear: number | null }, y: number) => p.fed[y - 1 - (p.bornYear ?? 0)];
export const happyAt = (p: { happy: number[]; bornYear: number | null }, y: number) => p.happy[y - 1 - (p.bornYear ?? 0)];
export const stanceAtY = (p: { stance: string[]; bornYear: number | null }, y: number) => p.stance[y - 1 - (p.bornYear ?? 0)];

export function detectPrim(r: PrimResult, y: number, rules: Rules): PrimCrisis[] {
  const S = r.stats[y - 1];
  if (!S) return [];
  const out: PrimCrisis[] = [];
  const alive = r.people.filter((p) => (p.diedYear === null || p.diedYear > y) && (p.exiledYear === null || p.exiledYear > y) && (p.bornYear ?? 0) <= y);
  // 가족별 굶주림
  FAMILIES.forEach((name, f) => {
    const mem = alive.filter((p) => p.family === f && p.fed.length >= y - (p.bornYear ?? 0));
    if (mem.length === 0) return;
    const hungry = mem.filter((p) => (fedAt(p, y) ?? 1) < 0.8).length / mem.length;
    if (hungry >= 0.5)
      out.push({ key: `hunger:${f}`, family: f, level: "erupt", title: `${name} — 굶주림`, cause: `가족의 ${pct(hungry)}가 배를 곯아요`, options: ["shareNeed", "storage", "shareEqual"] });
    else if (hungry >= 0.3)
      out.push({ key: `hunger:${f}`, family: f, level: "warn", title: `${name} — 배고픔`, cause: `가족의 ${pct(hungry)}가 배고파요`, options: [] });
  });
  if (S.steals >= 3)
    out.push({ key: "steal", family: null, level: "erupt", title: "도둑질", cause: `올해 ${S.steals}번 — 배고픈 사람이 남의 것을 가져가요`, options: ["punish", "council", "shareNeed"] });
  else if (S.steals >= 1)
    out.push({ key: "steal", family: null, level: "warn", title: "도둑질", cause: `올해 ${S.steals}번`, options: [] });
  if (S.conflicts >= 4)
    out.push({ key: "fight", family: null, level: "erupt", title: "다툼", cause: `올해 ${S.conflicts}번 — 몫을 두고 싸워요`, options: ["council", "chief", "shareEqual"] });
  if (S.freeRiders >= 3)
    out.push({
      key: "lazy",
      family: null,
      level: "erupt",
      title: rules.farming && rules.land === "common" ? "공유지의 비극" : "덜 일하는 사람들",
      cause: `어른 ${S.freeRiders}명이 일을 덜 해요 — ${rules.farming && rules.land === "common" ? "모두의 밭은 아무도 가꾸지 않아요" : "어차피 똑같이 받으니까"}`,
      options: rules.farming && rules.land === "common" ? ["landFamily", "council", "hold"] : ["shareWork", "council", "hold"],
    });
  if (!rules.storage && S.spoiled >= 12)
    out.push({ key: "spoil", family: null, level: "warn", title: "썩는 식량", cause: `남은 식량 ${Math.round(S.spoiled)}만큼이 썩었어요`, options: [] });
  if (S.inequality >= 1.5)
    out.push({ key: "gap", family: null, level: S.inequality >= 1.9 ? "erupt" : "warn", title: "가족 사이 격차", cause: `가장 잘 먹는 가족이 가장 못 먹는 가족의 ${S.inequality.toFixed(1)}배`, options: ["shareNeed", "landCommon", "council"].filter((id) => id !== "landCommon" || rules.farming) });
  if (S.oppose >= 0.4)
    out.push({ key: "unrest", family: null, level: "erupt", title: "무리의 불만", cause: `${pct(S.oppose)}가 지금 규칙에 불만이에요`, options: rules.chief ? ["unchief", "council", "hold"] : ["council", "shareNeed", "hold"] });
  if (S.births >= 2) out.push({ key: "birth", family: null, level: "good", title: "아기들이 태어났어요", cause: `올해 ${S.births}명`, options: [] });
  if (S.trust >= 0.8) out.push({ key: "trust", family: null, level: "good", title: "서로를 믿는 마을", cause: `신뢰 ${pct(S.trust)}`, options: [] });
  return out;
}

const SEVERITY = ["hunger", "unrest", "steal", "fight", "lazy", "gap"];
export function topPrimCrisis(list: PrimCrisis[]): PrimCrisis | null {
  const e = list.filter((c) => c.level === "erupt");
  e.sort((a, b) => SEVERITY.indexOf(a.key.split(":")[0]) - SEVERITY.indexOf(b.key.split(":")[0]));
  return e[0] ?? null;
}

// --- 목표 -----------------------------------------------------------------------------
export type PrimGoal = { key: string; label: string; rule: string; ok: boolean; now: string };

// 자유 지수 — 처벌·족장·강제된 평등이 많을수록 낮다
export function primFreedom(r: Rules): number {
  return Math.max(0, 1 - (r.punish ? 0.25 : 0) - (r.chief ? 0.35 : 0) - (r.share === "equal" ? 0.1 : 0) - (r.share === "need" ? 0.05 : 0));
}

export function primGoals(res: PrimResult, lens: ValueLens, rules: Rules): PrimGoal[] {
  const y = res.years;
  const S = res.stats[y - 1];
  const start = 22; // 처음 20명에서 늘어나야 한다
  const happy0 = res.stats[0]?.happiness ?? 0.5;
  const third: PrimGoal =
    lens === "util"
      ? { key: "happy", label: "모두의 행복", rule: "평균 행복이 첫해보다 높음", ok: S.happiness >= happy0, now: `${Math.round(happy0 * 100)} → ${Math.round(S.happiness * 100)}` }
      : lens === "liberty"
        ? { key: "free", label: "자유로운 삶", rule: "자유 지수 60 이상 (처벌·족장·강제가 적을수록)", ok: primFreedom(rules) >= 0.6, now: `${Math.round(primFreedom(rules) * 100)}` }
        : { key: "weak", label: "약자도 배부르게", rule: "아이·노인·약한 사람의 식량 90% 이상", ok: S.weakFed >= 0.9, now: pct(S.weakFed) };
  return [
    { key: "alive", label: "번성", rule: `사람 수가 ${start}명 이상 (처음 20명)`, ok: S.alive >= start, now: `${S.alive}명` },
    { key: "bond", label: "결속", rule: "불만 50% 미만", ok: S.oppose < 0.5, now: `불만 ${pct(S.oppose)}` },
    third,
    { key: "plenty", label: "넉넉함", rule: "창고에 1인당 1.5 이상 비축", ok: S.stock >= S.alive * 1.5, now: `비축 ${Math.round(S.stock)}` },
  ];
}

export function primDefeat(res: PrimResult): { title: string; text: string } | null {
  const y = res.years;
  const S = res.stats[y - 1];
  const prev = res.stats[y - 2];
  if (S.alive < 8) return { title: "무리가 흩어졌어요", text: `남은 사람이 ${S.alive}명뿐이에요. 무리는 더 이상 함께 살 수 없어요.` };
  if (y >= 3 && prev && S.oppose > 0.6 && prev.oppose > 0.6)
    return { title: "무리가 갈라섰어요", text: `2년 연속 절반 넘는 사람이 규칙에 불만이었어요. 몇 가족이 떠나 새 무리를 만들었어요.` };
  return null;
}

// --- 이 무리는 어떤 사회와 닮았나 -------------------------------------------------------
export function describePrim(r: Rules): string {
  const parts: string[] = [];
  if (r.farming) parts.push(r.land === "family" ? "가문 농경 사회" : "공유지 농경 마을");
  else parts.push("수렵채집 무리");
  if (r.chief) parts.push("족장 사회");
  else if (r.council) parts.push("장로 공동체");
  if (r.share === "equal" || r.share === "need") parts.push(r.share === "need" ? "필요에 따른 나눔" : "평등한 나눔");
  else if (r.share === "work") parts.push("일한 만큼의 나눔");
  if (r.punish) parts.push("법이 있는 마을");
  if (r.programs.length > 0) parts.push(`발명한 규칙 ${r.programs.length}개`);
  return parts.join(" · ");
}

export function nextPrimShock(y: number) {
  return PRIM_SHOCKS.find((s) => s.year === y) ?? null;
}

// --- 발명한 규칙 (사고확장 → 부품) -----------------------------------------------------
export type PrimInventedData = {
  title: string;
  emoji: string;
  desc: string;
  program: Omit<PrimProgram, "id" | "name" | "emoji" | "strength"> | null;
  tier: 1 | 2 | 3;
  strength: number;
  unmodeled: string;
};

export function normalizePrimCard(raw: unknown, source: string): PrimInventedData {
  const r = (raw ?? {}) as Record<string, unknown>;
  const TARGETS: PrimTarget[] = ["all", "weak", "hungry", "adults"];
  const rp = r.program as Record<string, unknown> | undefined;
  let program: PrimInventedData["program"] = null;
  if (rp && typeof rp === "object") {
    const ef = (rp.effects ?? {}) as Record<string, unknown>;
    const effects: Partial<Record<PrimEffectKey, number>> = {};
    for (const k of Object.keys(PRIM_EFFECT_CAP) as PrimEffectKey[]) {
      const v = Number(ef[k]);
      if (Number.isFinite(v) && v !== 0) effects[k] = Math.max(-PRIM_EFFECT_CAP[k], Math.min(PRIM_EFFECT_CAP[k], v));
    }
    if (Object.keys(effects).length > 0) {
      program = {
        target: TARGETS.includes(rp.target as PrimTarget) ? (rp.target as PrimTarget) : "all",
        join: Math.max(0.05, Math.min(0.95, Number(rp.join) || 0.4)),
        cost: Math.max(0, Math.min(3, Number(rp.cost) || 0)),
        effects,
        hypothesis: (Array.isArray(rp.hypothesis) ? rp.hypothesis : []).filter((k): k is PrimEffectKey =>
          Object.prototype.hasOwnProperty.call(effects, String(k)),
        ),
      };
    }
  }
  const tier: 1 | 2 | 3 = !program || Number(r.tier) === 3 ? 3 : program.hypothesis.length > 0 ? 2 : 1;
  return {
    title: String(r.title ?? source).slice(0, 20) || "발명한 규칙",
    emoji: String(r.emoji ?? "🧪").slice(0, 4) || "🧪",
    desc: String(r.desc ?? ""),
    program,
    tier,
    strength: 1,
    unmodeled: String(r.unmodeled ?? ""),
  };
}

export function primCardFromInvented(d: PrimInventedData, i: number): RuleCard {
  const pid = `pinv${i}`;
  return {
    id: `pinv:${i}`,
    emoji: d.emoji,
    title: d.title,
    desc: d.desc,
    kind: "invented",
    unmodeled: d.unmodeled || undefined,
    apply: (r) =>
      d.program && !r.programs.some((p) => p.id === pid)
        ? { ...r, programs: [...r.programs, { ...d.program, id: pid, name: d.title, emoji: d.emoji, strength: d.strength }] }
        : r,
  };
}

export { NO_RULES };
