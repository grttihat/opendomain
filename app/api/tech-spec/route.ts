import { NextResponse } from "next/server";
import { callLLM, pickProvider } from "@/lib/llm";
import { modelFor } from "@/lib/constants";
import { normalizeTech } from "@/lib/sim/tech";

export const runtime = "nodejs";

// 사용자가 쓴 기술 → 마을에 풀 수 있는 기술 설정. 이득만이 아니라 쓰지 않는 사람의
// 피해, 안 쓰기 어려운 압력, 데이터·권력 집중, 신뢰 손상을 함께 수치로 옮긴다.
const SYSTEM = `너는 기술 영향 평가자다. 사용자가 묘사한 기술이 사회에 퍼졌을 때 생길 일을, 사회 시뮬레이션이 이해하는 값으로 옮긴다. 기술을 미화하지도 악마화하지도 말고, 이득과 위험을 함께 냉정하게 따져라.

값:
- name: 기술 이름 (짧게). emoji: 하나. desc: 무엇이고 누구에게 좋고 누구에게 위험한지 두 문장, 쉬운 말로.
- price: 사용자 1인당 연 비용, 만원 (0~1000)
- appeal: 이 가치를 중시하는 사람이 끌리는 정도 0~1 — {"wealth":부, "equality":평등, "freedom":자유, "security":안정}
- productivity: 사용자의 생산성(벌이) 증가 0~0.3
- userJoy: 사용자가 느끼는 편리함·즐거움 0~0.06
- externality: 쓰지 않는 사람이 입는 피해(사생활 침해, 뒤처짐 등) 0~0.1
- pressure: 남들이 쓸수록 나도 안 쓰기 어려워지는 압력 0~1 (스마트폰처럼 필수가 되는 기술은 높게)
- dataPower: 데이터와 이익이 기업·정부 같은 소수에게 모이는 정도 0~1
- trustHit: 퍼질수록 사람들 사이 신뢰가 깎이는 정도 0~0.08
- hypothesis: 위 값 중 근거가 약한 가정인 항목의 키 목록

출력 형식:
{"name":"...","emoji":"👁️","desc":"...","price":120,"appeal":{"wealth":0.7,"freedom":0.6},"productivity":0.12,"userJoy":0.03,"externality":0.06,"pressure":0.7,"dataPower":0.7,"trustHit":0.05,"hypothesis":["externality"]}`;

export async function POST(req: Request) {
  const choice = pickProvider(req.headers.get("x-user-gemini-key"));
  if ("error" in choice) {
    return NextResponse.json({ error: choice.error }, { status: 500 });
  }
  let idea = "";
  try {
    idea = ((await req.json()) as { idea?: string }).idea?.trim() ?? "";
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!idea) return NextResponse.json({ error: "idea required" }, { status: 400 });
  try {
    const content = await callLLM({
      provider: choice.provider,
      apiKey: choice.apiKey,
      model: modelFor(choice.provider, "flash"),
      temperature: 0.3,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: `## 마을에 풀어 볼 기술\n${idea}` },
      ],
    });
    return NextResponse.json({ tech: normalizeTech(JSON.parse(content), idea.slice(0, 20)) });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
