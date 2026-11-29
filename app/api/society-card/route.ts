import { NextResponse } from "next/server";
import { callLLM, pickProvider } from "@/lib/llm";
import { modelFor } from "@/lib/constants";
import { normalizeInventedCard } from "@/lib/sim/societyCrisis";
import { normalizePrimCard } from "@/lib/sim/primitiveGame";

// 🌱 처음부터(원시 마을)용 — 돈·세금이 없는 무리의 부품
const PRIM_SYSTEM = `너는 원시 공동체 규칙 번역가다. 사용자가 사고확장으로 발명한 규칙을, 20여 명의 수렵채집·초기 농경 무리를 움직이는 시뮬레이션 엔진의 "부품 조합"으로 정직하게 옮긴다. 이 마을에는 돈·세금·시장이 없다. 식량, 나눔, 건강, 신뢰, 다툼으로 움직인다.

## 부품: 규칙(program)
- target: 누구에게? "all"(모두) | "weak"(아이·노인·아픈 사람) | "hungry"(굶주린 사람) | "adults"(일하는 어른)
- join: 대상 중 따르는/참여하는 비율 0.05~0.95
- cost: 참여자 1명당 무리가 내놓는 식량 (연, 0~3)
- effects: 참여자에게 생기는 변화 (메커니즘이 실제로 건드리는 것만)
  - food: 받는 식량 (연, 0~3)
  - effort: 일할 의욕 (-0.15~0.15)
  - health: 돌봄·건강 회복 (0~0.15)
  - trust: 무리의 신뢰에 보태는 정도 (0~0.05)
  - belonging: 소속감 (0~0.08)
  - meaning: 삶의 의미 (0~0.08)
  - honesty: 도둑질이 줄어드는 정도 (0~0.6)
- hypothesis: effects 중 크기가 확인되지 않은 것의 키 목록 (대부분 해당). 정직하게.

## tier
- 1: 부품으로 표현됨, 가정 없음 / 2: 표현되지만 효과 크기가 가정 / 3: 이 부품들로 표현할 수 없음(program 비움, unmodeled에 무엇이 필요한지)

## 그 밖에
- title: 규칙 이름 (10자 이내, 쉬운 말). emoji: 마을에 세울 것 하나. desc: 무엇을 하고 무엇을 감수하는지 한두 문장.
- unmodeled: 옮기지 못한 효과 한 문장 (없으면 빈 문자열).

출력 형식:
{"title":"...","emoji":"🧺","desc":"...","tier":2,"program":{"target":"weak","join":0.8,"cost":1,"effects":{"food":1.5,"belonging":0.03},"hypothesis":["belonging"]},"unmodeled":""}`;

export const runtime = "nodejs";

// 사고확장기에서 발명한 해법 → 통치 게임 카드. 엔진이 아는 부품(제도의 대상·참여·
// 비용·효과, 나라 전체 레버)의 조합으로만 옮기고, 검증 안 된 효과는 가정으로,
// 표현할 수 없는 것은 tier 3으로 남긴다. 그래야 마법 카드가 나오지 않는다.
const SYSTEM = `너는 제도 번역가다. 사용자가 사고확장으로 발명한 해법을, 사회 시뮬레이션 엔진이 실행할 수 있는 "부품 조합"으로 정직하게 옮긴다. 엔진은 시민 수백 명이 각자 처지와 가치관으로 움직이는 규칙 기반 시뮬레이션이다.

## 부품 1: 제도(program) — 새로 생기는 서비스·시설·규칙
- target: 누구에게? "all" | "employed"(일하는 사람) | "unemployed"(실직자) | "aiRisk"(AI 대체 위험이 큰 사람) | "poor"(가난한 사람) | "retired"(은퇴자)
- join: 대상 중 참여하는 비율 0.05~0.9 (자발적 참여면 낮게, 자동 적용이면 높게)
- joinValue: 이 가치를 중시하는 사람일수록 더 참여 — "wealth" | "equality" | "freedom" | "security" (없으면 생략)
- costPer: 참여자 1인당 연 비용, 만원 (금고에서 나감. 공짜인 제도는 없다)
- effects: 참여자에게 생기는 변화 (해법의 메커니즘이 실제로 건드리는 것만)
  - income: 참여자에게 주는 돈, 연 만원 (0~600)
  - reemploy: 실직 참여자의 재취업 확률 증가 (0~0.3)
  - effort: 일하는 강도 증가 (-0.1~0.1)
  - startup: 창업 확률 증가 배수 (0~1)
  - stay: 나라에 머물고 싶은 마음 (0~0.05)
  - honesty: 탈세 감소 (0~0.5)
  - belonging: 소속감, 함께한다는 느낌 (0~0.06)
  - meaning: 삶의 의미, 쓸모 있다는 느낌 (0~0.06)
- hypothesis: effects 중 실제 연구로 크기가 확인되지 않은 것의 키 목록. 대부분의 새 아이디어는 여기에 해당한다. 정직하게 표시하라.

## 부품 2: 레버(deltas) — 나라 전체 제도의 변화 (필요할 때만, 최대 2개)
taxRate(%p), topTax(%p), basicIncome(월 만원), minLiving(월 만원), unemployBenefit(%p), reskill(GDP %p), aiTax(%p), pension(%p), stateOwnership(%p), ration(월 만원), exitBarrier(%p), marketFreedom(%p)
재원이 필요한 해법이면 그 재원도 레버로 드러내라(예: aiTax +5).

## tier
- 1: 엔진이 아는 부품만으로 표현됨 (hypothesis 없음)
- 2: 부품으로 표현되지만 효과 크기가 가정임 (hypothesis 있음)
- 3: 이 부품들로는 표현할 수 없음 (예: 의사결정 방식, 문화, 기술 자체). program과 deltas를 비우고 unmodeled에 무엇이 필요한지 적어라. 억지로 끼워 맞추지 마라.

## 그 밖에
- title: 카드 이름 (12자 이내, 생활 언어). emoji: 마을에 세울 건물 이모지 하나. desc: 무엇을 하고 무엇을 감수하는지 한두 문장, 전문 용어 없이.
- unmodeled: 부품으로 옮기지 못한 효과 한 문장 (없으면 빈 문자열).

출력 형식:
{"title":"...","emoji":"🏋️","desc":"...","tier":2,"program":{"target":"aiRisk","join":0.4,"joinValue":"security","costPer":300,"effects":{"reemploy":0.2,"belonging":0.02},"hypothesis":["reemploy"]},"deltas":{"aiTax":5},"unmodeled":"..."}`;

type Body = {
  engine?: "society" | "primitive";
  idea?: { title?: string; summary?: string };
  crisis?: string | null;
  problem?: string | null;
};

export async function POST(req: Request) {
  const choice = pickProvider(req.headers.get("x-user-gemini-key"));
  if ("error" in choice) {
    return NextResponse.json({ error: choice.error }, { status: 500 });
  }
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const title = body.idea?.title?.trim() ?? "";
  const summary = body.idea?.summary?.trim() ?? "";
  if (!title && !summary) {
    return NextResponse.json({ error: "idea required" }, { status: 400 });
  }

  const user = [
    body.crisis ? `## 이 해법이 풀려는 위기\n${body.crisis}` : "",
    body.problem ? `## 문제 상황\n${body.problem}` : "",
    `## 발명한 해법\n${title}\n${summary}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  try {
    const content = await callLLM({
      provider: choice.provider,
      apiKey: choice.apiKey,
      model: modelFor(choice.provider, "flash"),
      temperature: 0.2,
      messages: [
        { role: "system", content: body.engine === "primitive" ? PRIM_SYSTEM : SYSTEM },
        { role: "user", content: user },
      ],
    });
    const parsed = JSON.parse(content);
    const card = body.engine === "primitive" ? normalizePrimCard(parsed, title) : normalizeInventedCard(parsed, title);
    return NextResponse.json({ card });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
