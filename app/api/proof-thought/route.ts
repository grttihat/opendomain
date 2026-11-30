import { NextResponse } from "next/server";
import { callLLM, pickProvider } from "@/lib/llm";
import { modelFor } from "@/lib/constants";
import { normalizeThought } from "@/lib/proof/normalize";

export const runtime = "nodejs";

// 생각(발명품이든 제도든) → 증명 마을에서 시험할 수 있는 형태.
// 고치기(revise): 지금 생각 + 주민들이 망설인 이유 + 새 아이디어 → 다음 버전.
const SYSTEM = `너는 증명 마을의 번역가다. 사용자의 생각(제품·서비스·발명품·제도·규칙 무엇이든)을, 30명의 주민이 하루하루 반응하는 시뮬레이션에 넣을 수 있게 옮긴다. 생각을 미화하지 말고, 누가 좋아하고 누가 왜 망설일지 냉정하게 따져라.

주민들이 신경 쓰는 것(needs): money(돈 아끼기), time(시간), health(건강·위생), safety(안심), freedom(자유·사생활), belonging(관계), identity(나다움), growth(일·기회)

값:
- title(짧게), emoji(하나), summary(한 문장)
- mode: "try"(각자 써볼지 정하는 것: 제품·서비스) | "rule"(모두에게 적용되어 모임에서 받아들여져야 하는 것: 제도·법·규칙) | "place"(필요한 사람이 찾아가는 곳: 시설)
- gives: 채워 주는 need와 정도 0~1 (실제로 채우는 것만, 2~4개)
- asks: 대가나 위협이 되는 need와 정도 0~1 (사람들이 망설일 진짜 이유, 1~3개)
- price: 쓰는 사람(제도면 재원을 대는 사람)의 부담 0~1
- spread: 입소문 0~1
- harmOthers: 안 쓰는 사람도 입는 피해가 있으면 {"need":..., "amount":0~1, "text":"..."} 없으면 null
- sideEffect: 손해 보는 직업이 있으면 {"job":"직업 이름의 일부(예: 옷가게, 택시)", "amount":0~1, "text":"..."} 없으면 null
- voices: asks의 각 need마다 망설이는 주민의 속마음 한마디 (16자 이내, 구어체)
- praise: 써 보고 좋아하는 주민의 한마디 (16자 이내)
- assumptions: 근거가 약한 가정 1~3개
- rumors: 이 생각에 대해 나쁜 소문이 퍼질 때 전해질수록 과장되는 3단계 (각 16자 이내, 사실 → 부풀림 → 괴담 순. 예: "세탁이 좀 늦대" → "세탁을 제대로 안 한대" → "거기 옷에서 피부병 옮았대")

출력 형식:
{"title":"...","emoji":"👕","summary":"...","mode":"try","gives":{"money":0.7},"asks":{"health":0.5},"price":0.2,"spread":0.5,"harmOthers":null,"sideEffect":{"job":"옷가게","amount":0.8,"text":"..."},"voices":{"health":"남이 입던 건 찝찝해"},"praise":"면접 때 딱이었어","assumptions":["..."],"rumors":["...","...","..."]}`;

type Body = {
  idea?: string;
  revise?: { current: unknown; objections: string[]; newIdea: string } | null;
};

export async function POST(req: Request) {
  const choice = pickProvider(req.headers.get("x-user-gemini-key"));
  if ("error" in choice) return NextResponse.json({ error: choice.error }, { status: 500 });
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const user = body.revise
    ? `## 지금 생각 (마을에서 시험 중)\n${JSON.stringify(body.revise.current)}\n\n## 주민들이 망설인 이유\n${body.revise.objections.map((o) => `- ${o}`).join("\n")}\n\n## 고친 아이디어\n${body.revise.newIdea}\n\n고친 아이디어를 반영한 다음 버전을 같은 형식으로. 고친 부분이 실제로 해결하는 망설임만 줄여라.`
    : `## 마을에서 증명해 볼 생각\n${body.idea ?? ""}`;
  if (!body.revise && !body.idea?.trim()) return NextResponse.json({ error: "idea required" }, { status: 400 });
  try {
    const content = await callLLM({
      provider: choice.provider,
      apiKey: choice.apiKey,
      model: modelFor(choice.provider, "flash"),
      temperature: 0.3,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: user },
      ],
    });
    const prev = body.revise ? (body.revise.current as Parameters<typeof normalizeThought>[1]) : undefined;
    return NextResponse.json({ thought: normalizeThought(JSON.parse(content), prev) });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
