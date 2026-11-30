// 기술을 마을에 풀어 보기 — "모두가 위험하다 해도 누군가는 만든다." 그래서 묻는 것은
// "만들지 말자"가 아니라 "퍼지면 사회가 어떻게 변하고, 무엇으로 막을 수 있나"다.
//
// 기술은 사용자에게 주는 것(생산성·편리함)뿐 아니라 쓰지 않는 사람에게 생기는 일
// (외부효과), 남들이 쓸수록 안 쓰기 어려워지는 압력, 데이터·이익이 소수에게 모이는
// 권력, 신뢰의 손상을 함께 가진다. 정책은 이 값들을 바꾼다.

import type { ValueKey } from "./society";

export type TechSpec = {
  id: string;
  name: string;
  emoji: string;
  desc: string;
  price: number; // 사용자 1인당 연 비용 (만원)
  appeal: Partial<Record<ValueKey, number>>; // 이 가치를 중시하는 사람이 끌리는 정도 0~1
  productivity: number; // 사용자 생산성(임금) 증가 0~0.3
  userJoy: number; // 사용자 삶의 만족 + (편리함) 0~0.06
  externality: number; // 쓰지 않는 사람이 입는 피해 × 보급률 0~0.1
  pressure: number; // 남들이 쓸수록 나도 써야 하는 압력 0~1
  dataPower: number; // 데이터·이익이 소수에게 모이는 정도 0~1 (감시·권력)
  trustHit: number; // 보급률만큼 사회 전체의 신뢰가 깎이는 정도 0~0.08
  hypothesis: string[]; // 크기가 가정인 항목 (예: "externality")
};

export type TechPolicy = {
  ban: boolean; // 금지 — 퍼지는 속도가 크게 줄지만 단속 비용, 몰래 쓰는 사람
  indicator: boolean; // 녹화·작동 표시 의무 — 피해 절반, 끌림 조금 줄어듦
  freeZone: boolean; // 기술 없는 구역 — 피해와 생산성 이득이 함께 줄어듦
  dataOwnership: boolean; // 데이터는 개인 소유 — 권력 집중 크게 줄어듦, 값이 조금 오름
  subsidy: boolean; // 보급 지원 — 값의 절반을 금고가 냄
};
export const NO_TECH_POLICY: TechPolicy = {
  ban: false,
  indicator: false,
  freeZone: false,
  dataOwnership: false,
  subsidy: false,
};

export type TechState = { spec: TechSpec; introduced: number; policy: TechPolicy };

// 정책을 반영한 실제 값
export function effectiveTech(t: TechState) {
  const s = t.spec;
  const p = t.policy;
  return {
    appealMul: (p.indicator ? 0.9 : 1) * (p.ban ? 0.15 : 1),
    price: s.price * (p.dataOwnership ? 1.15 : 1) * (p.subsidy ? 0.5 : 1),
    subsidyPer: p.subsidy ? s.price * (p.dataOwnership ? 1.15 : 1) * 0.5 : 0,
    productivity: s.productivity * (p.freeZone ? 0.85 : 1),
    userJoy: s.userJoy,
    externality: s.externality * (p.indicator ? 0.5 : 1) * (p.freeZone ? 0.6 : 1),
    pressure: s.pressure * (p.ban ? 0.3 : 1),
    dataPower: s.dataPower * (p.dataOwnership ? 0.3 : 1),
    trustHit: s.trustHit * (p.indicator ? 0.7 : 1),
    enforcement: p.ban ? 0.002 : 0, // 단속 비용 (총생산 대비)
  };
}

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export function normalizeTech(raw: unknown, fallbackName: string): TechSpec {
  const r = (raw ?? {}) as Record<string, unknown>;
  const ap = (r.appeal ?? {}) as Record<string, unknown>;
  const appeal: Partial<Record<ValueKey, number>> = {};
  for (const k of ["wealth", "equality", "freedom", "security"] as ValueKey[]) {
    const v = Number(ap[k]);
    if (Number.isFinite(v)) appeal[k] = clamp(v, 0, 1);
  }
  const n = (k: string, lo: number, hi: number, d: number) => clamp(Number.isFinite(Number(r[k])) ? Number(r[k]) : d, lo, hi);
  return {
    id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    name: String(r.name ?? fallbackName).slice(0, 20),
    emoji: String(r.emoji ?? "🔮").slice(0, 4) || "🔮",
    desc: String(r.desc ?? ""),
    price: n("price", 0, 1000, 100),
    appeal,
    productivity: n("productivity", 0, 0.3, 0.05),
    userJoy: n("userJoy", 0, 0.06, 0.02),
    externality: n("externality", 0, 0.1, 0.02),
    pressure: n("pressure", 0, 1, 0.3),
    dataPower: n("dataPower", 0, 1, 0.3),
    trustHit: n("trustHit", 0, 0.08, 0.01),
    hypothesis: Array.isArray(r.hypothesis) ? r.hypothesis.map(String).slice(0, 8) : [],
  };
}

// 바로 시험해 볼 수 있는 기술들 (LLM 없이)
export const TECH_PRESETS: TechSpec[] = [
  {
    id: "lens",
    name: "스마트 녹화 렌즈",
    emoji: "👁️",
    desc: "눈으로 본 모든 것을 녹화하고 다시 볼 수 있는 콘택트렌즈. 업무와 기억엔 강력하지만, 주변 사람은 동의 없이 기록돼요.",
    price: 120,
    appeal: { wealth: 0.7, freedom: 0.6, security: 0.3 },
    productivity: 0.12,
    userJoy: 0.03,
    externality: 0.06,
    pressure: 0.7,
    dataPower: 0.7,
    trustHit: 0.05,
    hypothesis: ["externality", "trustHit", "pressure"],
  },
  {
    id: "companion",
    name: "AI 동반자",
    emoji: "🤖",
    desc: "늘 곁에서 대화해 주는 AI. 외로움은 줄지만 사람끼리의 관계가 줄고, 대화 기록이 회사에 쌓여요.",
    price: 60,
    appeal: { security: 0.8, equality: 0.3 },
    productivity: 0.02,
    userJoy: 0.05,
    externality: 0.02,
    pressure: 0.3,
    dataPower: 0.6,
    trustHit: 0.02,
    hypothesis: ["userJoy", "trustHit"],
  },
  {
    id: "gene",
    name: "맞춤 유전자 편집",
    emoji: "🧬",
    desc: "아이의 유전자를 골라 질병을 막고 능력을 높여요. 할 수 있는 집과 없는 집의 차이가 대물림돼요.",
    price: 800,
    appeal: { wealth: 0.8, security: 0.6 },
    productivity: 0.15,
    userJoy: 0.02,
    externality: 0.04,
    pressure: 0.5,
    dataPower: 0.3,
    trustHit: 0.03,
    hypothesis: ["productivity", "externality"],
  },
];

export const TECH_FX_LABEL: Record<string, string> = {
  productivity: "생산성",
  userJoy: "편리함",
  externality: "쓰지 않는 사람의 피해",
  pressure: "안 쓰기 어려운 압력",
  dataPower: "데이터·권력 집중",
  trustHit: "신뢰 손상",
};
