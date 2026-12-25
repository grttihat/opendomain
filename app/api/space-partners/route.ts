import { NextResponse } from "next/server";
import { callLLM, pickProvider } from "@/lib/llm";
import { modelFor } from "@/lib/constants";

export const runtime = "nodejs";

// 공간 모드 조합: 사용자가 작업대에 하나를 먼저 올리면, 찾은 것 중에서
// 그것과 성질이 맞물려 쓸모 있는 것을 만들 짝을 3~4개 추천한다.
// 텍스트만 보낸다. 짝마다 "왜 맞물리는지"와 "만들어질 것" 미리보기 한 줄.

type InItem = { ref: string; name: string; note?: string; traits?: string[] };
type Body = {
  anchor?: { ref?: string; trait?: string };
  items?: InItem[];
  goal?: string | null;
};

export type SpacePartner = { ref: string; why: string; idea: string };

const SYSTEM = `너는 손재주 좋은 생활 해결사다. 사용자가 고른 물건 하나(기준)에 맞물릴 짝을 같은 공간의 물건 중에서 고른다.

좋은 짝의 조건:
- 기준과 짝의 성질(재질, 모양, 무게, 구멍, 탄성, 투명함, 길이 등)이 서로를 받치고, 감싸고, 잇고, 누르고, 채워서 둘이 합쳐야만 되는 쓸모가 생긴다.
- 그 쓸모는 이 공간 사람에게 실제로 필요한 것(하고 싶은 일이 있으면 그 일에 답하는 것)이다.
- "옆에 두기", "같이 정리하기"처럼 맞물리지 않는 짝은 탈락. 성질이 안 맞는데 이름만 그럴듯한 짝도 탈락.
- 서로 다른 쓸모가 나오게 3~4개. 좋은 순서로.

각 짝:
- code: 목록의 코드(s…). 기준 자신은 고르지 않는다.
- why: 두 물건의 어떤 성질이 맞물리는지 18자 안팎("무거운 바닥 + 가벼운 천 → 버팀").
- idea: 둘로 만들어질 것 12자 안팎("바람막이 가림막").

JSON으로만 답한다: {"partners":[{"code":"s3","why":"...","idea":"..."}]}`;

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
  const items = (Array.isArray(body.items) ? body.items : [])
    .filter((x) => str(x?.ref) && str(x?.name))
    .slice(0, 60);
  const anchorRef = str(body.anchor?.ref);
  const anchorIdx = items.findIndex((it) => it.ref === anchorRef);
  if (anchorIdx < 0 || items.length < 2) {
    return NextResponse.json({ error: "짝을 찾을 물건이 부족해요." }, { status: 400 });
  }

  const codeToRef = new Map<string, string>();
  const lines: string[] = ["## 이 공간에 있는 것"];
  items.forEach((it, i) => {
    const code = `s${i + 1}`;
    codeToRef.set(code, it.ref);
    const traits = (Array.isArray(it.traits) ? it.traits : []).map(str).filter(Boolean).slice(0, 5);
    lines.push(
      `- ${code} ${str(it.name)}${str(it.note) ? ` (${str(it.note)})` : ""}${traits.length ? ` — ${traits.join(", ")}` : ""}`,
    );
  });
  const anchorCode = `s${anchorIdx + 1}`;
  const trait = str(body.anchor?.trait);
  lines.push(`\n## 기준\n${anchorCode} ${str(items[anchorIdx].name)}${trait ? ` — 이 특성으로: ${trait}` : ""}`);
  const goal = str(body.goal);
  lines.push(goal ? `\n## 하고 싶은 일\n${goal}` : "\n## 하고 싶은 일\n(아직 없음)");

  try {
    const content = await callLLM({
      provider: choice.provider,
      apiKey: choice.apiKey,
      model: modelFor(choice.provider, "lite"),
      effort: "low",
      noThinking: true,
      temperature: 0.5,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: lines.join("\n") },
      ],
    });
    const json = content.replace(/^```(?:json)?|```$/g, "").trim();
    const parsed = JSON.parse(json.slice(json.indexOf("{"), json.lastIndexOf("}") + 1)) as {
      partners?: unknown[];
    };
    const seen = new Set<string>([anchorRef]);
    const partners: SpacePartner[] = [];
    for (const raw of Array.isArray(parsed.partners) ? parsed.partners : []) {
      const o = (raw ?? {}) as Record<string, unknown>;
      const ref = codeToRef.get(str(o.code).toLowerCase());
      if (!ref || seen.has(ref)) continue;
      seen.add(ref);
      partners.push({ ref, why: str(o.why).slice(0, 30), idea: str(o.idea).slice(0, 20) });
      if (partners.length >= 4) break;
    }
    if (!partners.length) throw new Error("짝을 찾지 못했어요");
    return NextResponse.json({ partners });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
