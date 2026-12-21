import { NextResponse } from "next/server";
import { callLLM, pickProvider, type ImagePart } from "@/lib/llm";
import { modelFor } from "@/lib/constants";
import {
  CONDITION_KINDS,
  type SpaceCard,
  type SpaceCondition,
  type SpaceItem,
  type SpaceUnknown,
} from "@/lib/spaceScan";

export const runtime = "nodejs";

// 공간 훑기 → 공간 카드. 장면 사진 여러 장을 한 번만 읽어서, 이후 솔루션
// 대화는 이 카드(텍스트)만으로 하게 한다. 이미지는 저장하지 않는다.
//   입력: 장면 1~6장 + (선택) 사용자가 이 공간에서 하고 싶은 일
//   출력: 있는 것(사물·특성) / 공간 조건(빛·전기·물·넓이…) / 모르는 것

const MAX_IMAGES = 6;
// Anthropic per-image limit is 5MB of base64; keep a little headroom.
const MAX_IMAGE_B64 = 4_800_000;
const MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

type Body = {
  images?: { mediaType?: string; data?: string }[];
  goal?: string | null;
  // 카메라로 훑을 땐 장면을 한 장씩 보낸다. 앞 장면에서 이미 찾은 이름을
  // 넘기면 같은 사물에 같은 이름을 쓰게 해서 합치기 쉬워진다.
  known?: string[];
};


const SYSTEM = `너는 공간을 읽어 "재료 창고 목록"을 만드는 조수다. 사람이 한 공간을 여러 장면으로 찍어 보냈다. 이 공간에서 무언가를 해내려 할 때 쓸 수 있는 자원을 빠짐없이, 사실대로 적는다.

자원은 두 종류다.
1. 있는 것(items): 손으로 쓸 수 있는 사물. 가구·용기·도구·천·끈·전자기기·포장재·버려질 물건까지.
2. 공간 조건(conditions): 사물이 아닌 공간 자체의 자원. 종류는 ${CONDITION_KINDS.join(" / ")} 중에서 고른다.
   예: "넓이·바닥 — 침대 옆 빈 바닥이 대략 한 사람 누울 만큼", "빛 — 오른쪽 창으로 해가 듦", "전기 — 책상 아래 멀티탭, 빈 구멍 2개".

items 규칙:
- name: 생활 언어로 짧게 ("페트병", "철제 옷걸이", "접이식 의자"). 같은 것이 여럿이면 "머그컵 3개"처럼 개수를 쓴다.
- where.frame: 그 사물이 가장 잘 보이는 장면 번호(0부터). where.x, where.y: 그 장면 안 대략의 중심 위치(0~1, 왼쪽 위가 0,0).
- note: 보이는 재질·크기·상태를 한 줄로("투명 플라스틱, 1.5L, 비어 있음"). 사진으로 확실하지 않으면 "추정"이라고 쓴다.
- traits: 다른 쓰임에 가져다 쓸 특성 3~5개. 2~12글자. 모양 그대로의 성질뿐 아니라 **바꿨을 때의 성질**을 꼭 넣는다("물을 채우면 렌즈", "자르면 깔때기", "펴면 긴 철사").
- 붙박이 면도 사물로 적는다: 창턱, 벽 선반, 라디에이터 위, 계단 턱처럼 물건을 올리거나 기댈 수 있는 면.
- 확실히 보이는 것만 적는다. 있을 법한데 안 보이는 것은 적지 않는다.

unknowns 규칙:
- 사진만으로 알 수 없지만 해결책에 중요할 것을 1~4개. 각각 question과 ask를 단다.
- ask가 "tell"이면 사람이 말로 답할 수 있는 것("선반 높이가 대략 어느 정도예요?"), "show"면 다시 비춰 봐야 아는 것("싱크대 쪽을 비춰 주세요").

summary: 이 공간이 어떤 곳인지 한 줄(25자 안팎).

지켜야 할 것:
- 사람이 찍혀 있어도 사람은 묘사하지 않는다. 화면·서류·사진 속 글자 내용, 주소·이름 같은 개인정보는 적지 않는다.
- 전문 용어 대신 생활 언어로 쓴다.
- items는 최대 25개, conditions는 최대 10개.

JSON으로만 답한다:
{"summary":"...","items":[{"name":"...","where":{"frame":0,"x":0.5,"y":0.5},"note":"...","traits":["..."]}],"conditions":[{"kind":"빛","detail":"...","frame":0}],"unknowns":[{"question":"...","ask":"tell"}]}`;

const clamp01 = (n: unknown) =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.5;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function normalize(raw: unknown, frameCount: number): SpaceCard {
  const p = (raw ?? {}) as Record<string, unknown>;
  const frameOf = (f: unknown) =>
    typeof f === "number" && Number.isInteger(f) && f >= 0 && f < frameCount ? f : 0;

  const items: SpaceItem[] = (Array.isArray(p.items) ? p.items : [])
    .map((it, i) => {
      const o = (it ?? {}) as Record<string, unknown>;
      const w = (o.where ?? {}) as Record<string, unknown>;
      return {
        id: `s${i}`,
        name: str(o.name),
        where: { frame: frameOf(w.frame), x: clamp01(w.x), y: clamp01(w.y) },
        note: str(o.note),
        traits: (Array.isArray(o.traits) ? o.traits : [])
          .map(str)
          .filter(Boolean)
          .slice(0, 5),
      };
    })
    .filter((it) => it.name)
    .slice(0, 25);

  const conditions: SpaceCondition[] = (Array.isArray(p.conditions) ? p.conditions : [])
    .map((c) => {
      const o = (c ?? {}) as Record<string, unknown>;
      return {
        kind: CONDITION_KINDS.includes(str(o.kind)) ? str(o.kind) : "기타",
        detail: str(o.detail),
        frame: typeof o.frame === "number" ? frameOf(o.frame) : null,
      };
    })
    .filter((c) => c.detail)
    .slice(0, 10);

  const unknowns: SpaceUnknown[] = (Array.isArray(p.unknowns) ? p.unknowns : [])
    .map((u) => {
      const o = (u ?? {}) as Record<string, unknown>;
      return {
        question: str(o.question),
        ask: o.ask === "show" ? ("show" as const) : ("tell" as const),
      };
    })
    .filter((u) => u.question)
    .slice(0, 4);

  return { summary: str(p.summary), items, conditions, unknowns };
}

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

  const rawImages = Array.isArray(body.images) ? body.images : [];
  if (rawImages.length === 0) {
    return NextResponse.json({ error: "장면 사진이 한 장 이상 필요해요." }, { status: 400 });
  }
  if (rawImages.length > MAX_IMAGES) {
    return NextResponse.json(
      { error: `장면은 최대 ${MAX_IMAGES}장까지 보낼 수 있어요.` },
      { status: 400 },
    );
  }
  const images: ImagePart[] = [];
  for (const img of rawImages) {
    const mediaType = str(img?.mediaType);
    // Accept either bare base64 or a data URL.
    const data = str(img?.data).replace(/^data:[^;]+;base64,/, "");
    if (!MEDIA_TYPES.has(mediaType) || !data) {
      return NextResponse.json(
        { error: "사진은 JPEG·PNG·WebP의 base64여야 해요." },
        { status: 400 },
      );
    }
    if (data.length > MAX_IMAGE_B64) {
      return NextResponse.json(
        { error: "사진 한 장이 너무 커요. 줄여서 다시 보내 주세요." },
        { status: 413 },
      );
    }
    images.push({ mediaType: mediaType as ImagePart["mediaType"], data });
  }

  const goal = str(body.goal);
  const known = (Array.isArray(body.known) ? body.known : [])
    .map(str)
    .filter(Boolean)
    .slice(0, 40);
  const user = [
    `장면 ${images.length}장 (번호 0~${images.length - 1}, 보낸 순서대로).`,
    goal
      ? `사용자가 이 공간에서 하고 싶은 일: ${goal}\n이 일에 쓸 만한 자원을 먼저, 더 자세히 적되, 다른 자원도 빠뜨리지 마라. unknowns는 이 일을 해내는 데 필요한 것 위주로.`
      : "아직 하고 싶은 일은 정해지지 않았다. 어떤 일에도 쓸 수 있게 고르게 적어라.",
    known.length
      ? `같은 공간의 앞 장면에서 이미 찾은 것: ${known.join(", ")}\n이 장면에도 보이면 위 이름을 그대로 쓰고, 이 장면에서 새로 보이는 것을 빠짐없이 적어라.`
      : null,
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const content = await callLLM({
      provider: choice.provider,
      apiKey: choice.apiKey,
      model: modelFor(choice.provider, "lite"),
      effort: "medium",
      temperature: 0.3,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: user, images },
      ],
    });
    const parsed = JSON.parse(content.replace(/^```(?:json)?|```$/g, "").trim());
    const card = normalize(parsed, images.length);
    if (card.items.length === 0 && card.conditions.length === 0) {
      throw new Error("공간에서 쓸 만한 것을 찾지 못했어요. 더 밝게, 넓게 비춰 주세요.");
    }
    return NextResponse.json(card);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
