import { NextResponse } from "next/server";
import { callLLM, pickProvider, type ImagePart } from "@/lib/llm";
import { modelFor } from "@/lib/constants";
import { CONDITION_KINDS, type Spot } from "@/lib/spaceScan";

export const runtime = "nodejs";

// 라이브 카메라: 사용자가 화면을 톡 → 그 장면 한 장 → 화면 위에 찍을 점들.
// 이름과 위치만 받는다(생각 끔). 재질·쓰임새는 점을 누를 때
// /api/space-detail 에서. 측정: 첫 응답까지 3~5초(이전 전체 방식 25~38초).

const MAX_IMAGE_B64 = 4_800_000;
const MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

type Body = {
  image?: { mediaType?: string; data?: string };
  goal?: string | null;
  known?: string[];
};

const SYSTEM = `너는 카메라 화면 속 공간을 보고, 쓸 수 있는 것 위에 점을 찍는다. 사용자는 이 공간의 자원으로 무언가를 해내려 한다.

찍을 것은 두 종류다.
1. items: 손으로 쓸 수 있는 사물과 붙박이 면. 가구·용기·도구·천·끈·전자기기·포장재, 그리고 창턱·벽 선반·라디에이터 위처럼 물건을 올리거나 기댈 수 있는 면까지.
   {"name":"생활 언어로 짧게","x":0~1,"y":0~1}
2. conds: 사물이 아닌 공간 조건. kind는 ${CONDITION_KINDS.join(" / ")} 중 하나.
   {"kind":"빛","detail":"한 줄","x":0~1,"y":0~1}  — 조건이 보이는 곳(창, 콘센트, 빈 바닥 등)에 찍는다.

규칙:
- x,y는 그 대상 중심의 화면 위치. 왼쪽 위가 0,0, 오른쪽 아래가 1,1. 정확히 그 물체 위에 찍는다.
- items는 화면에 보이는 쓸 만한 것을 빠짐없이 10~20개. 사용자가 하려는 일에 중요한 것을 먼저 쓰되, 당장 관련 없어 보여도 쓸 수 있는 건 다 적는다.
- conds는 0~4개.
- 같은 것이 여럿이면 "머그컵 3개"처럼 하나로 적는다.
- 확실히 보이는 것만. 사람은 찍지 않고, 화면·서류 속 글자 내용은 적지 않는다.

JSON으로만 답한다: {"items":[...],"conds":[...]}`;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const unit = (n: unknown) =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : null;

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
  const mediaType = str(body.image?.mediaType);
  const data = str(body.image?.data).replace(/^data:[^;]+;base64,/, "");
  if (!MEDIA_TYPES.has(mediaType) || !data) {
    return NextResponse.json({ error: "장면 사진이 필요해요." }, { status: 400 });
  }
  if (data.length > MAX_IMAGE_B64) {
    return NextResponse.json({ error: "사진이 너무 커요." }, { status: 413 });
  }
  const image: ImagePart = { mediaType: mediaType as ImagePart["mediaType"], data };

  const goal = str(body.goal);
  const known = (Array.isArray(body.known) ? body.known : [])
    .map(str)
    .filter(Boolean)
    .slice(0, 40);
  const user = [
    goal
      ? `사용자가 이 공간에서 하고 싶은 일: ${goal}`
      : "사용자가 하고 싶은 일은 아직 정하지 않았다. 고르게 찍어라.",
    known.length
      ? `같은 공간에서 이미 찾은 것: ${known.join(", ")}\n이 화면에도 보이면 같은 이름을 쓴다.`
      : null,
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
      temperature: 0.2,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: user, images: [image] },
      ],
    });
    const parsed = JSON.parse(content.replace(/^```(?:json)?|```$/g, "").trim()) as {
      items?: unknown;
      conds?: unknown;
    };
    const spots: Spot[] = [];
    (Array.isArray(parsed.items) ? parsed.items : []).forEach((raw, i) => {
      const o = (raw ?? {}) as Record<string, unknown>;
      const name = str(o.name);
      const x = unit(o.x);
      const y = unit(o.y);
      if (name && x !== null && y !== null) spots.push({ id: `i${i}`, kind: "item", name, x, y });
    });
    (Array.isArray(parsed.conds) ? parsed.conds : []).forEach((raw, i) => {
      const o = (raw ?? {}) as Record<string, unknown>;
      const kind = str(o.kind);
      const detail = str(o.detail);
      const x = unit(o.x);
      const y = unit(o.y);
      if (detail && x !== null && y !== null) {
        spots.push({
          id: `c${i}`,
          kind: "cond",
          name: CONDITION_KINDS.includes(kind) ? kind : "기타",
          detail,
          x,
          y,
        });
      }
    });
    return NextResponse.json({ spots: spots.slice(0, 26) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
