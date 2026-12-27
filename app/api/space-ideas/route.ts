import { NextResponse } from "next/server";
import { callLLM, pickProvider } from "@/lib/llm";
import { modelFor } from "@/lib/constants";

export const runtime = "nodejs";

// 공간 모드 재료 카드: 장면 하나를 읽은 직후, 그 장면에서 찾은 것 중
// 아이디어 재료가 될 것 2~4개를 골라 "원리 → 아이디어"를 붙인다.
// 어디에 쓸지(적용할 곳)와 무엇이 필요한지(설치 조건)도 함께.
// 이름으로 주고받는다(코드는 가벼운 모델이 자주 헷갈림).

type Named = { ref: string; name: string };
type Body = {
  goal?: string | null;
  materials?: Named[]; // 이번 장면에서 찾은 물건
  others?: string[]; // 다른 장면에서 이미 찾은 물건 이름(짝으로 써도 됨)
  targets?: Named[]; // 적용할 곳(모든 장면)
  conds?: Named[]; // 설치 조건(모든 장면), name = "전기: 책상 밑 콘센트"
  done?: string[]; // 이미 카드를 만든 재료 이름
};

export type SpaceIdeaCard = {
  ref: string;
  principle: string;
  idea: string;
  where: { ref: string | null; text: string } | null;
  need: { refs: string[]; text: string } | null;
};

const SYSTEM = `너는 방 안 물건을 보고 "이건 이런 성질이라 이렇게 쓰면 되겠다"를 바로 떠올리는 생활 발명가다.

이번 화면에서 찾은 물건 중 아이디어 재료가 될 것 2~4개를 고르고, 각각:
- material: 그 물건 이름(목록 글자 그대로).
- principle: 그 물건의 어떤 성질이 쓸모가 되는지 한 줄 22자 안팎, 생활 언어("솜 사이 공기가 열을 가둬요", "구멍이 많아 바람은 통하고 빛은 걸러요").
- idea: 그 성질로 만들 것 28자 안팎, 실제로 되는 것("창 틈 앞에 세워 바람막이"). 다른 장면 물건과 짝지어도 된다.
- where: 어디에 쓰는지. "적용할 곳" 목록에 맞는 게 있으면 그 이름 그대로, 없으면 짧은 자리 말("창 쪽", "책상 밑"). 자리가 상관없으면 null.
- need: 설치·사용에 필요한 조건 18자 안팎("창틀 위 폭 10cm", "콘센트 1m 안"), "설치 조건" 목록에 맞는 게 있으면 그 이름들을 conds에. 필요 없으면 null.

규칙:
- 하고 싶은 일이 있으면 그 일에 답하는 재료와 아이디어만. 없으면 이 공간에서 쓸모 있는 것.
- 성질이 안 맞는 억지 아이디어 금지(얇은 망사로 바람 막기 X). 이미 카드를 만든 재료는 다시 고르지 않는다.
- 전문 용어 금지.

JSON으로만 답한다: {"cards":[{"material":"...","principle":"...","idea":"...","where":"..." 또는 null,"need":{"text":"...","conds":["..."]} 또는 null}]}`;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const named = (v: unknown, max: number): Named[] =>
  (Array.isArray(v) ? v : [])
    .map((x) => ({ ref: str((x as Named)?.ref), name: str((x as Named)?.name) }))
    .filter((x) => x.ref && x.name)
    .slice(0, max);

function finder(list: Named[]) {
  const m = new Map(list.map((x) => [x.name, x.ref]));
  return (v: unknown): string | null => {
    const n = str(v);
    if (!n) return null;
    if (m.has(n)) return m.get(n)!;
    for (const [k, r] of Array.from(m)) if (k.includes(n) || n.includes(k)) return r;
    return null;
  };
}

export async function POST(req: Request) {
  const choice = pickProvider(req.headers.get("x-user-gemini-key"));
  if ("error" in choice) return NextResponse.json({ error: choice.error }, { status: 500 });
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const materials = named(body.materials, 30);
  if (!materials.length) return NextResponse.json({ cards: [] });
  const targets = named(body.targets, 12);
  const conds = named(body.conds, 20);
  const others = (Array.isArray(body.others) ? body.others : []).map(str).filter(Boolean).slice(0, 30);
  const done = (Array.isArray(body.done) ? body.done : []).map(str).filter(Boolean).slice(0, 30);
  const goal = str(body.goal);

  const user = [
    goal ? `## 하고 싶은 일\n${goal}` : "## 하고 싶은 일\n(아직 없음)",
    `\n## 이번 화면에서 찾은 물건\n${materials.map((m) => `- ${m.name}`).join("\n")}`,
    others.length ? `\n## 다른 장면에서 찾은 물건(짝으로만)\n${others.join(", ")}` : "",
    targets.length ? `\n## 적용할 곳\n${targets.map((t) => `- ${t.name}`).join("\n")}` : "",
    conds.length ? `\n## 설치 조건\n${conds.map((c) => `- ${c.name}`).join("\n")}` : "",
    done.length ? `\n## 이미 카드를 만든 재료\n${done.join(", ")}` : "",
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
      temperature: 0.5,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: user },
      ],
    });
    const t = content.replace(/^```(?:json)?|```$/g, "").trim();
    const parsed = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)) as { cards?: unknown[] };
    const findMat = finder(materials);
    const findTarget = finder(targets);
    const findCond = finder(conds);
    const seen = new Set<string>();
    const cards: SpaceIdeaCard[] = [];
    for (const raw of Array.isArray(parsed.cards) ? parsed.cards : []) {
      const o = (raw ?? {}) as Record<string, unknown>;
      const ref = findMat(o.material);
      const idea = str(o.idea).slice(0, 48);
      if (!ref || !idea || seen.has(ref)) continue;
      seen.add(ref);
      const whereText = str(o.where).slice(0, 20);
      const needObj = (o.need ?? null) as Record<string, unknown> | null;
      const needText = needObj ? str(needObj.text).slice(0, 28) : "";
      const needRefs = needObj
        ? (Array.isArray(needObj.conds) ? needObj.conds : [])
            .map(findCond)
            .filter((r): r is string => Boolean(r))
            .slice(0, 3)
        : [];
      cards.push({
        ref,
        principle: str(o.principle).slice(0, 40),
        idea,
        where: whereText ? { ref: findTarget(whereText), text: whereText } : null,
        need: needText || needRefs.length ? { refs: needRefs, text: needText } : null,
      });
      if (cards.length >= 4) break;
    }
    return NextResponse.json({ cards });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
