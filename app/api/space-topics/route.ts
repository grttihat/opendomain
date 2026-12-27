import { NextResponse } from "next/server";
import { callLLM, pickProvider } from "@/lib/llm";
import { modelFor } from "@/lib/constants";

export const runtime = "nodejs";

// 공간 모드, 주제 없이 둘러볼 때: 지금까지 찾은 물건·공간 조건에서
// "이 공간에서 풀 만한 불편"을 주제 후보 2~3개로 뽑는다. 후보마다
// 근거가 된 단서 한 줄. 쓸 만한 물건은 주제를 고른 뒤 해결 조건(space-needs)에서 맞춘다.

type InItem = { ref: string; name: string };
type InCond = { ref: string; kind: string; detail: string };
type Body = { items?: InItem[]; conds?: InCond[] };

export type SpaceTopic = { goal: string; clue: string };

const SYSTEM = `너는 남의 방을 둘러보고 "여기 이게 불편하겠다"를 잘 짚는 생활 해결사다. 찾은 물건과 공간 조건을 보고, 이 공간 사람이 실제로 겪을 만한 불편이나 하고 싶어 할 일을 주제 후보로 낸다.

각 후보:
- goal: 풀고 싶은 일, 생활 언어 16자 안팎("창 쪽 찬 바람 막기", "책상 밑 전선 정리", "침대 옆 어두운 구석 밝히기").
- clue: 그렇게 본 근거, 목록에 있는 것에서 20자 안팎("창 아래 틈 · 얇은 커튼").

규칙:
- 목록에 근거가 있는 것만. 지어내지 않는다.
- 서로 다른 불편 2~3개, 그럴듯한 순서로.
- 전문 용어 금지.

JSON으로만 답한다: {"topics":[{"goal":"...","clue":"..."}]}`;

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
  const items = (Array.isArray(body.items) ? body.items : []).filter((x) => str(x?.ref) && str(x?.name)).slice(0, 60);
  const conds = (Array.isArray(body.conds) ? body.conds : []).filter((c) => str(c?.kind) && str(c?.detail)).slice(0, 16);
  if (items.length + conds.length < 3) {
    return NextResponse.json({ error: "아직 찾은 게 적어요." }, { status: 400 });
  }
  const lines = ["## 찾은 물건", ...Array.from(new Set(items.map((it) => str(it.name)))).map((n) => `- ${n}`)];
  lines.push("\n## 공간 조건");
  lines.push(conds.length ? conds.map((c) => `- ${str(c.kind)}: ${str(c.detail)}`).join("\n") : "(없음)");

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
    const t = content.replace(/^```(?:json)?|```$/g, "").trim();
    const parsed = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)) as { topics?: unknown[] };
    const topics: SpaceTopic[] = (Array.isArray(parsed.topics) ? parsed.topics : [])
      .map((raw) => {
        const o = (raw ?? {}) as Record<string, unknown>;
        return { goal: str(o.goal).slice(0, 24), clue: str(o.clue).slice(0, 32) };
      })
      .filter((x) => x.goal)
      .slice(0, 3);
    if (!topics.length) throw new Error("주제를 못 찾았어요");
    return NextResponse.json({ topics });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
