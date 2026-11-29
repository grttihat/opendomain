// 시작 사회 — 미리 만든 사회는 LLM을 기다리지 않고 바로 시작한다. 어느 체제에서
// 출발하든 같은 엔진·같은 사고확장기로 "좋은 사회로 가는 길"을 찾는다.
// 실존 국가를 그대로 옮긴 게 아니라, 각 체제의 전형을 단순화한 가상 사회다.

import { DEFAULT_AI_SHOCKS, KOREA_BASELINE, normalizeSocietySpec, type SocietySpec } from "./society";

export type Scenario = {
  id: string;
  emoji: string;
  title: string;
  blurb: string; // 어떤 사회인지 (생활 언어)
  threat: string; // 무엇이 다가오는지
  spec: SocietySpec;
};

const v = (wealth: number, equality: number, freedom: number, security: number) => ({
  wealth,
  equality,
  freedom,
  security,
});

export const SCENARIOS: Scenario[] = [
  {
    id: "korea2027",
    emoji: "🏙️",
    title: "2027 한국",
    blurb: "시장경제에 복지는 얇은 편. 사무직이 많고, 청년과 노년의 일자리가 불안해요.",
    threat: "AI 물결: 콜센터 → 사무 AI → 자율주행 물류",
    spec: normalizeSocietySpec({
      policyName: "2027 한국",
      policySummary: "시장경제와 얇은 복지. AI 자동화가 사무직부터 흔들기 시작한 사회.",
      classes: [
        { name: "고소득 전문직·자본가", share: 0.08, income: 15000, capitalShare: 0.5, aiExposure: 0.2, values: v(0.8, 0.2, 0.9, 0.4), honesty: 0.65, mobility: 0.6, entrepreneurship: 0.4 },
        { name: "사무·관리직", share: 0.22, income: 4500, capitalShare: 0.05, aiExposure: 0.75, values: v(0.6, 0.5, 0.5, 0.8), honesty: 0.75, mobility: 0.15, entrepreneurship: 0.12 },
        { name: "서비스·생산직", share: 0.38, income: 2700, capitalShare: 0.02, aiExposure: 0.35, values: v(0.7, 0.8, 0.3, 0.9), honesty: 0.75, mobility: 0.03, entrepreneurship: 0.08 },
        { name: "청년·불안정 노동", share: 0.2, income: 900, capitalShare: 0, aiExposure: 0.3, values: v(0.6, 0.8, 0.3, 0.9), honesty: 0.8, mobility: 0.02, entrepreneurship: 0.05 },
        { name: "자영업·플랫폼 사업자", share: 0.12, income: 6000, capitalShare: 0.4, aiExposure: 0.1, values: v(0.8, 0.3, 0.9, 0.4), honesty: 0.7, mobility: 0.4, entrepreneurship: 0.5 },
      ],
      baseline: KOREA_BASELINE,
      policy: KOREA_BASELINE,
      shocks: DEFAULT_AI_SHOCKS,
      agingRate: 0,
    }),
  },
  {
    id: "planned",
    emoji: "🏭",
    title: "계획경제 국가",
    blurb: "기업 대부분이 국가 소유이고, 생필품은 배급으로 받아요. 나라 밖으로 나가기 어려워요.",
    threat: "흉작과 외부 제재로 물자가 모자라고, 암시장과 개혁 요구가 커져요",
    spec: normalizeSocietySpec({
      policyName: "계획경제 국가",
      policySummary: "국유 기업과 배급, 통제된 시장과 국경. 모두가 비슷하게 살지만 물자가 늘 빠듯한 사회.",
      classes: [
        { name: "당 간부·관료", share: 0.05, income: 6000, capitalShare: 0.15, aiExposure: 0.1, values: v(0.6, 0.3, 0.3, 0.9), honesty: 0.5, mobility: 0.3, entrepreneurship: 0.1 },
        { name: "국영기업 노동자", share: 0.45, income: 2000, capitalShare: 0, aiExposure: 0.3, values: v(0.6, 0.8, 0.3, 0.9), honesty: 0.75, mobility: 0.05, entrepreneurship: 0.05 },
        { name: "집단농장 농민", share: 0.28, income: 1300, capitalShare: 0, aiExposure: 0.1, values: v(0.7, 0.7, 0.4, 0.9), honesty: 0.8, mobility: 0.02, entrepreneurship: 0.05 },
        { name: "지식인·기술자", share: 0.14, income: 3000, capitalShare: 0.02, aiExposure: 0.3, values: v(0.5, 0.5, 0.9, 0.5), honesty: 0.75, mobility: 0.4, entrepreneurship: 0.2 },
        { name: "장마당 상인", share: 0.08, income: 2500, capitalShare: 0.5, aiExposure: 0.05, values: v(0.9, 0.3, 0.8, 0.4), honesty: 0.35, mobility: 0.3, entrepreneurship: 0.6 },
      ],
      baseline: {
        taxRate: 15,
        topTax: 0,
        basicIncome: 0,
        minLiving: 0,
        unemployBenefit: 30,
        reskill: 0.5,
        aiTax: 0,
        stateOwnership: 80,
        ration: 60,
        exitBarrier: 95,
        marketFreedom: 15,
        pension: 40,
      },
      shocks: [
        { year: 2, kind: "supply", name: "흉작", target: "곡물·생필품", power: 2 },
        { year: 5, kind: "supply", name: "외부 제재", target: "연료·부품", power: 2 },
        { year: 8, kind: "finance", name: "외화 고갈", target: "수입·국영기업", power: 2 },
      ],
      agingRate: 0.005,
    }),
  },
  {
    id: "nordic",
    emoji: "🏔️",
    title: "북유럽 복지국가",
    blurb: "세금이 높은 대신 실업·의료·교육이 두터워요. 사람들은 국가를 믿는 편이에요.",
    threat: "고령화가 빨라지고 일하는 사람이 줄어 금고가 압박받아요",
    spec: normalizeSocietySpec({
      policyName: "북유럽 복지국가",
      policySummary: "높은 세금과 두터운 안전망, 높은 신뢰. 고령화로 일하는 사람이 줄어드는 사회.",
      classes: [
        { name: "전문직", share: 0.15, income: 9000, capitalShare: 0.2, aiExposure: 0.3, values: v(0.6, 0.5, 0.7, 0.6), honesty: 0.85, mobility: 0.5, entrepreneurship: 0.3 },
        { name: "사무·공공 부문", share: 0.3, income: 5500, capitalShare: 0.03, aiExposure: 0.6, values: v(0.5, 0.7, 0.5, 0.8), honesty: 0.9, mobility: 0.15, entrepreneurship: 0.1 },
        { name: "서비스·돌봄", share: 0.3, income: 4200, capitalShare: 0.01, aiExposure: 0.2, values: v(0.6, 0.8, 0.4, 0.9), honesty: 0.9, mobility: 0.05, entrepreneurship: 0.08 },
        { name: "은퇴 세대", share: 0.15, income: 2500, capitalShare: 0.3, aiExposure: 0, values: v(0.4, 0.6, 0.3, 0.95), honesty: 0.9, mobility: 0.02, entrepreneurship: 0.01 },
        { name: "청년·이민자", share: 0.1, income: 2800, capitalShare: 0, aiExposure: 0.4, values: v(0.7, 0.6, 0.6, 0.7), honesty: 0.8, mobility: 0.3, entrepreneurship: 0.25 },
      ],
      baseline: {
        taxRate: 35,
        topTax: 20,
        basicIncome: 0,
        minLiving: 110,
        unemployBenefit: 80,
        reskill: 0.8,
        aiTax: 0,
        stateOwnership: 5,
        ration: 0,
        exitBarrier: 30,
        marketFreedom: 75,
        pension: 60,
      },
      shocks: [
        { year: 3, kind: "aging", name: "베이비붐 세대 은퇴", target: "사무·돌봄 인력", power: 2 },
        { year: 5, kind: "finance", name: "유럽 경기 침체", target: "수출 기업", power: 1 },
        { year: 7, kind: "aging", name: "초고령 사회 진입", target: "연금·의료", power: 3 },
      ],
      agingRate: 0.012,
    }),
  },
  {
    id: "freemarket",
    emoji: "🗽",
    title: "시장 자유 국가",
    blurb: "세금이 낮고 창업이 활발하지만, 복지는 얇고 빈부 격차가 커요.",
    threat: "금융 위기와 빠른 AI 자동화가 중산층을 흔들어요",
    spec: normalizeSocietySpec({
      policyName: "시장 자유 국가",
      policySummary: "낮은 세금, 활발한 창업, 얇은 안전망. 부는 크지만 격차도 큰 사회.",
      classes: [
        { name: "억만장자·투자자", share: 0.03, income: 60000, capitalShare: 0.85, aiExposure: 0.05, values: v(0.9, 0.1, 0.95, 0.3), honesty: 0.6, mobility: 0.8, entrepreneurship: 0.5 },
        { name: "기술 전문직", share: 0.17, income: 12000, capitalShare: 0.2, aiExposure: 0.35, values: v(0.8, 0.3, 0.9, 0.4), honesty: 0.75, mobility: 0.5, entrepreneurship: 0.4 },
        { name: "중산층 직장인", share: 0.35, income: 5000, capitalShare: 0.05, aiExposure: 0.6, values: v(0.7, 0.5, 0.6, 0.7), honesty: 0.8, mobility: 0.1, entrepreneurship: 0.15 },
        { name: "서비스 노동자", share: 0.3, income: 2500, capitalShare: 0, aiExposure: 0.4, values: v(0.7, 0.7, 0.4, 0.9), honesty: 0.75, mobility: 0.03, entrepreneurship: 0.1 },
        { name: "빈곤층", share: 0.15, income: 800, capitalShare: 0, aiExposure: 0.3, values: v(0.6, 0.8, 0.3, 0.95), honesty: 0.7, mobility: 0.01, entrepreneurship: 0.05 },
      ],
      baseline: {
        taxRate: 12,
        topTax: 5,
        basicIncome: 0,
        minLiving: 30,
        unemployBenefit: 30,
        reskill: 0.05,
        aiTax: 0,
        stateOwnership: 0,
        ration: 0,
        exitBarrier: 20,
        marketFreedom: 90,
        pension: 30,
      },
      shocks: [
        { year: 3, kind: "ai", name: "AI 사무 자동화", target: "중산층 사무직", power: 2 },
        { year: 5, kind: "finance", name: "금융 위기", target: "주식·부동산", power: 3 },
        { year: 8, kind: "ai", name: "AI 서비스 자동화", target: "매장·배달·상담", power: 3 },
      ],
      agingRate: 0.005,
    }),
  },
];
