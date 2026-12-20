import { NextResponse } from "next/server";
import { callLLM, pickProvider } from "@/lib/llm";
import { modelFor } from "@/lib/constants";

export const runtime = "nodejs";

// 칩 하나에서 "가져다 쓸 특성"을 뽑는다. 축별 원리 문장으로 다시 쪼개지
// 않고, 사용자가 골라 조합 재료로 쓸 짧은 특성 이름만 낸다.
//   레몬 → 신맛 / 짜면 즙이 나옴 / 껍질 향 / 자르면 단면이 보임 …
type Body = {
  chipText?: string;
  category?: string | null;
  topicText?: string | null;
};

const SYSTEM = `너는 아이디어 재료 사전이다. 사람이 고른 "칩"(사물·심리·산업/문화·개념 등) 하나에서 **다른 아이디어에 가져다 쓸 수 있는 특성**을 뽑는다.

규칙:
- 특성은 4~6개. 각 특성은 2~10글자의 짧은 명사구나 짧은 서술("신맛", "짜면 즙이 나옴", "언제 나올지 모르는 긴장").
- 그 칩만의 구체적인 성질·작동·감각·쓰임을 고른다. "좋음", "유용함" 같은 평가어, 추상어 금지.
- 서로 겹치지 않게, 감각·움직임·구조·사람의 반응처럼 다른 면에서 고른다.
- 축 이름·번호·설명 문장을 붙이지 마라.
- desc는 칩을 한 줄(20자 안팎)로 설명한다.

JSON으로만 답한다: {"desc": "...", "traits": ["...", "..."]}`;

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
  const chipText = body.chipText?.trim();
  if (!chipText) {
    return NextResponse.json({ error: "chipText is required" }, { status: 400 });
  }
  const user = [
    `칩: ${chipText}`,
    body.category ? `분야: ${body.category}` : null,
    body.topicText ? `(참고) 사용자가 지금 생각 중인 주제: ${body.topicText} — 특성은 칩 자체의 것으로 뽑되, 이 주제에 가져다 쓸 만한 것을 먼저.` : null,
  ]
    .filter(Boolean)
    .join("\n");
  try {
    const content = await callLLM({
      provider: choice.provider,
      apiKey: choice.apiKey,
      model: modelFor(choice.provider, "lite"),
      temperature: 0.6,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: user },
      ],
    });
    const parsed = JSON.parse(content.replace(/^```(?:json)?|```$/g, "").trim()) as {
      desc?: unknown;
      traits?: unknown;
    };
    const traits = Array.isArray(parsed.traits)
      ? parsed.traits
          .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
          .map((t) => t.trim())
          .slice(0, 6)
      : [];
    if (traits.length === 0) throw new Error("특성을 만들지 못했어요");
    return NextResponse.json({
      desc: typeof parsed.desc === "string" ? parsed.desc.trim() : "",
      traits,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
