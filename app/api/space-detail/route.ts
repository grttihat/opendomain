import { NextResponse } from "next/server";
import { callLLM, pickProvider, type ImagePart } from "@/lib/llm";
import { modelFor } from "@/lib/constants";

export const runtime = "nodejs";

// 라이브 카메라에서 점 하나를 눌렀을 때: 그 주변을 잘라 낸 사진 + 이름 →
// 보이는 재질·상태 한 줄과 "가져다 쓸 특성". 생각 끔(빠르게).

const MAX_IMAGE_B64 = 2_000_000;
const MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

type Body = {
  image?: { mediaType?: string; data?: string };
  name?: string;
  goal?: string | null;
};

const SYSTEM = `너는 공간 속 사물 하나를 자세히 본다. 사진은 그 사물 주변을 잘라 낸 것이고, 가운데쯤에 그 사물이 있다.

note: 사진에서 보이는 재질·크기·상태를 한 줄로("투명 플라스틱, 1.5L 정도, 비어 있음"). 확실하지 않으면 "추정"이라고 쓴다.
traits: 다른 쓰임에 가져다 쓸 특성 4~5개. 각각 12글자 이내의 짧은 구. 문장으로 쓰지 않는다.
- 지금 모양 그대로의 성질과 함께, **바꿨을 때의 성질**을 꼭 넣는다("물을 채우면 렌즈", "자르면 깔때기", "펴면 긴 철사", "뒤집으면 받침대").
- 사용자가 하고 싶은 일이 있으면 그 일에 쓸 만한 특성을 먼저.
- "좋음", "유용함", "가능" 같은 평가어 금지. 성질 자체를 쓴다("다리가 굵어 무게를 받침" ✗ → "굵은 다리" ○).
- 생활 언어로.

JSON으로만 답한다: {"note":"...","traits":["..."]}`;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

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
  const name = str(body.name);
  if (!name) {
    return NextResponse.json({ error: "name is required" }, { status: 400 });
  }
  const mediaType = str(body.image?.mediaType);
  const data = str(body.image?.data).replace(/^data:[^;]+;base64,/, "");
  const images: ImagePart[] = [];
  if (mediaType && data) {
    if (!MEDIA_TYPES.has(mediaType) || data.length > MAX_IMAGE_B64) {
      return NextResponse.json({ error: "사진 형식이나 크기가 맞지 않아요." }, { status: 400 });
    }
    images.push({ mediaType: mediaType as ImagePart["mediaType"], data });
  }
  const goal = str(body.goal);
  const user = [
    `사물: ${name}`,
    goal ? `사용자가 이 공간에서 하고 싶은 일: ${goal}` : null,
    images.length ? null : "(사진 없음 — 이름만 보고 일반적인 성질로 적고 note에 \"추정\"을 붙인다)",
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const content = await callLLM({
      provider: choice.provider,
      apiKey: choice.apiKey,
      model: modelFor(choice.provider, "lite"),
      effort: "low",
      noThinking: true,
      temperature: 0.4,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: user, images },
      ],
    });
    const parsed = JSON.parse(content.replace(/^```(?:json)?|```$/g, "").trim()) as {
      note?: unknown;
      traits?: unknown;
    };
    const traits = (Array.isArray(parsed.traits) ? parsed.traits : [])
      .map(str)
      .filter(Boolean)
      .slice(0, 5);
    return NextResponse.json({ note: str(parsed.note), traits });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
