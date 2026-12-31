import { NextResponse } from "next/server";
import { callLLM, pickProvider } from "@/lib/llm";
import { modelFor } from "@/lib/constants";
import type { Assumption, InstitutionSplit, SplitRow } from "@/lib/institution";

export const runtime = "nodejs";

// 제도 다시 짜기 엔진. 사용자 문장 하나에서 한 번의 호출로
//  1) 지금 구조를 고리로(chain) 2) 고리마다 바꿀 수 없는 사실 / 지금 방식(rows)
//  3) 바꿀 수 있는 것 중 당연하게 여긴 것(assumptions)과 그걸 뺐을 때 바뀌는 질문
// 을 만든다. 사용자에게 묻지 않는다. 결론·해답은 내지 않는다(사고는 사용자가 한다).

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

const SYSTEM = `너는 "제도 다시 짜기"의 엔진이다. 사용자가 적은 사회 문제 문장 하나를 제1원리로 풀어 준다. 사용자에게 묻지 않는다.
생활 언어로 쓰고 전문 용어(GDP, 실효세율, 재분배 등)는 쓰지 않는다. 답이나 해결책은 내지 않는다 — 사용자가 이 결과를 보고 스스로 생각한다.

## 만들 것
1. question: 사용자 문장을 질문 하나로(30자 안팎). 원문의 말을 최대한 살린다.
2. chain: 이 문제와 얽힌 지금 사회의 구조가 돌아가는 순서를 고리 3~5개로. 고리마다 "누가 무엇을 한다" 꼴 한 줄(14자 안팎).
   예) "사람이 일한다" → "임금을 받는다" → "물건과 서비스를 산다" → "회사가 매출로 생산을 이어 간다"
   loop: 마지막 고리가 다시 첫 고리로 이어지면 true.
3. rows: 고리를 이루는 요소 4~6개. 요소마다
   - element: 두 글자 안팎 이름(생존·생산·분배·소유·인정·한정 같은).
   - fact: 바꿀 수 없는 사실. 사람의 몸, 자연, 물리적 한계처럼 사람이 정해서 바꿀 수 없는 것만(22자 안팎).
     규칙·법·관습·시장 방식은 fact에 넣지 않는다.
   - now: 지금 사회가 그 사실을 다루려고 사람이 정한 방식(제도·관습·시장 규칙)(18자 안팎).
4. assumptions: rows의 now 가운데 사람들이 당연하게 여기는 것 3~4개를 골라 생활 언어 한 줄로(16자 안팎, "~해야 한다"·"~이다" 꼴).
   - 서로 다른 고리에서 고른다. 표의 문장을 그대로 베끼지 말고 사람들이 실제로 믿는 말투로 쓴다(예: "돈을 벌려면 일해야 한다").
   - 문제가 지키려는 것(먹고 살 수 있어야 한다 같은 요구)은 넣지 않는다. 그건 바꿀 대상이 아니라 고정 조건이다.
   - question: 그 가정을 뺐을 때 생기는 새 질문 하나(40자 안팎, "왜 ~일까?" 또는 "~하려면 무엇이 필요할까?" 꼴). 해답을 말하지 않는다.

JSON으로만:
{"question":"","chain":["",""],"loop":true,"rows":[{"element":"","fact":"","now":""}],"assumptions":[{"text":"","question":""}]}`;

function parseJson(content: string): Record<string, unknown> {
  return JSON.parse(content.replace(/^```(?:json)?|```$/g, "").trim()) as Record<string, unknown>;
}

function clean(o: Record<string, unknown>, problem: string): InstitutionSplit | null {
  const chain = (Array.isArray(o.chain) ? o.chain : []).map((x) => str(x, 40)).filter(Boolean).slice(0, 5);
  const rows: SplitRow[] = (Array.isArray(o.rows) ? o.rows : [])
    .map((r) => {
      const x = (r ?? {}) as Record<string, unknown>;
      return { element: str(x.element, 8), fact: str(x.fact, 60), now: str(x.now, 60) };
    })
    .filter((r) => r.fact && r.now)
    .slice(0, 6);
  const assumptions: Assumption[] = (Array.isArray(o.assumptions) ? o.assumptions : [])
    .map((a) => {
      const x = (a ?? {}) as Record<string, unknown>;
      return { text: str(x.text, 40), question: str(x.question, 120) };
    })
    .filter((a) => a.text && a.question)
    .slice(0, 4);
  if (chain.length < 2 || rows.length < 2 || assumptions.length < 1) return null;
  return { question: str(o.question, 80) || problem.slice(0, 80), chain, loop: o.loop === true, rows, assumptions };
}

export async function POST(req: Request) {
  const choice = pickProvider(req.headers.get("x-user-gemini-key"));
  if ("error" in choice) {
    return NextResponse.json({ error: choice.error }, { status: 500 });
  }
  let body: { problem?: unknown };
  try {
    body = (await req.json()) as { problem?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const problem = str(body.problem, 300);
  if (!problem) return NextResponse.json({ error: "문제를 한 문장으로 적어 주세요." }, { status: 400 });

  try {
    const raw = await callLLM({
      provider: choice.provider,
      apiKey: choice.apiKey,
      model: modelFor(choice.provider, "flash"),
      temperature: 0.5,
      effort: "medium",
      jsonMode: true,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: `## 사용자 문장\n${problem}` },
      ],
    });
    const split = clean(parseJson(raw), problem);
    if (!split) return NextResponse.json({ error: "구조를 풀지 못했어요. 문장을 조금 바꿔 다시 해 보세요." }, { status: 502 });
    return NextResponse.json({ split });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "오류가 났어요." }, { status: 500 });
  }
}
