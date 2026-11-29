import { NextResponse } from "next/server";
import { callLLM, pickProvider } from "@/lib/llm";
import { modelFor } from "@/lib/constants";
import { normalizeSocietySpec } from "@/lib/sim/society";

export const runtime = "nodejs";

// 출발할 사회 묘사 → 가상 사회 설정(SocietySpec). LLM은 여기서 한 번만
// 호출되고, 시민들의 행동은 클라이언트 규칙 엔진(lib/sim/society.ts)이 계산.
const SYSTEM = `너는 사회 설계 분석가다. 사용자가 글로 쓴 "출발할 사회"를 읽고, 규칙 기반 사회 시뮬레이션 게임의 시작 설정을 JSON으로 만든다. 플레이어는 이 사회의 지도자로 취임해 10년을 이끈다. 특정 이념을 편들지 말고, 그 사회의 제도와 사람들을 냉정하게 수치로 옮겨라.

시뮬레이션은 아래 12개 제도 수단만 이해한다. 모두 실제 단위다:
- taxRate: 소득세 평균 실효세율 % (0~50)
- topTax: 연소득 1억 초과분 추가세율 %p (0~40)
- basicIncome: 전 국민 기본소득, 월 만원 (0~200)
- minLiving: 최저생활 보장선, 월 만원 (0~200). 가처분소득이 이보다 낮으면 채워준다.
- unemployBenefit: 실업급여 소득대체율 % (0~90, 최대 2년)
- reskill: 직업 재훈련 예산, GDP 대비 % (0~3)
- aiTax: AI·자동화로 늘어난 기업 이익에 매기는 세율 % (0~60)
- pension: 연금, 은퇴 전 임금의 % (0~80)
- stateOwnership: 국유화율, 기업 이익 중 국가 몫 % (0~90)
- ration: 배급, 현금 대신 물건으로 주는 몫, 월 만원어치 (0~200)
- exitBarrier: 출국·이민 장벽 % (0~100, 높을수록 떠나기 어려움)
- marketFreedom: 시장 자유, 창업·가격·거래의 자유 % (0~100)
참고값 — 현재 한국: {"taxRate":18,"topTax":15,"basicIncome":0,"minLiving":75,"unemployBenefit":60,"reskill":0.1,"aiTax":0,"pension":40,"stateOwnership":0,"ration":0,"exitBarrier":50,"marketFreedom":70}
계획경제는 stateOwnership·ration·exitBarrier가 높고 marketFreedom이 낮다. 복지국가는 taxRate·minLiving·unemployBenefit이 높다.

규칙:
- baseline: 사용자가 묘사한 출발 사회의 제도. policy는 baseline과 똑같이 둔다(플레이어가 게임에서 바꾼다). 사용자가 이미 약속한 개혁이 있으면 그것만 policy에 반영하고 leverNotes에 이유를 적어라.
- classes: 이해관계가 다른 계층 3~5개. share 합계 1. income은 세전 연소득(만원, 한국 원화 기준으로 환산). capitalShare는 소득 중 사업·자본 비중. aiExposure는 일이 AI로 대체될 수 있는 정도 0~1. values는 그 계층이 중시하는 가치(wealth 부, equality 평등, freedom 자유, security 안정) 0~1. honesty, mobility(해외로 떠날 능력), entrepreneurship 0~1.
- shocks: 이 사회에 10년 안에 닥칠 바깥 충격 2~4개. kind는 "ai"(AI 자동화 물결) | "finance"(금융·경기 위기) | "supply"(흉작·제재·물자 충격) | "aging"(고령화 가속) 중 하나. year 1~10, power 1~3, name은 짧은 사건 이름, target은 누가 맞는지.
- agingRate: 해마다 일하는 사람 중 은퇴하는 비율 0~0.03 (젊은 사회 0.005, 고령 사회 0.015).
- policyName: 사회 이름(짧게). policySummary: 어떤 사회인지 한두 문장, 생활 언어로.
- 12개 수단으로 옮겨지지 않는 특징(예: 일당 독재, 종교 규율)은 억지로 옮기지 말고 policySummary 끝에 "시뮬레이션에 반영되지 않음: ..."이라고 적어라.

출력 형식:
{"policyName":"...","policySummary":"...","classes":[{"name":"...","share":0.35,"income":3600,"capitalShare":0.02,"aiExposure":0.7,"values":{"wealth":0.7,"equality":0.8,"freedom":0.4,"security":0.9},"honesty":0.75,"mobility":0.05,"entrepreneurship":0.1}],"baseline":{...},"policy":{...},"leverNotes":{},"shocks":[{"year":3,"kind":"finance","name":"...","target":"...","power":2}],"agingRate":0.01}`;

export async function POST(req: Request) {
  const choice = pickProvider(req.headers.get("x-user-gemini-key"));
  if ("error" in choice) {
    return NextResponse.json({ error: choice.error }, { status: 500 });
  }
  let idea = "";
  try {
    const body = (await req.json()) as { idea?: string };
    idea = body.idea?.trim() ?? "";
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!idea) {
    return NextResponse.json({ error: "idea required" }, { status: 400 });
  }

  try {
    const content = await callLLM({
      provider: choice.provider,
      apiKey: choice.apiKey,
      model: modelFor(choice.provider, "pro"),
      temperature: 0.3,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: `## 출발할 사회\n${idea}` },
      ],
    });
    const spec = normalizeSocietySpec(JSON.parse(content));
    return NextResponse.json({ spec });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
