import { NextResponse } from "next/server";
import { callLLM, pickProvider } from "@/lib/llm";
import { modelFor } from "@/lib/constants";
import type { Assumption, InstitutionSplit, SplitKind, SplitRow } from "@/lib/institution";

export const runtime = "nodejs";

// 제1원리 홈 엔진. 사용자 문장 하나에서 한 번의 호출로 (kind: 제도 / 통념 / 습관)
//  1) 지금 구조를 고리로(chain) 2) 고리마다 바꿀 수 없는 사실 / 지금 방식(rows)
//  3) 바꿀 수 있는 것 중 당연하게 여긴 것(assumptions)과 그걸 뺐을 때 바뀌는 질문
// 을 만든다. 사용자에게 묻지 않는다. 결론·해답은 내지 않는다(사고는 사용자가 한다).

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

const SYSTEM = `너는 제1원리 사고의 엔진이다. 사용자가 적은 고민·주제 문장 하나를 "바꿀 수 없는 사실"과 "사람이 정해 온 방식"으로 풀어 준다. 사용자에게 묻지 않는다.
생활 언어로 쓰고 전문 용어는 쓰지 않는다. 답이나 해결책은 내지 않는다 — 사용자가 이 결과를 보고 스스로 생각한다.
주제를 억지로 돈·일·사회 구조 이야기로 바꾸지 않는다. 주제가 말하는 영역 안에서만 푼다.

## 0. kind — 이 주제에서 "사람이 정해 온 방식"이 무엇인지 고른다
- "제도": 법·제도·시장·조직의 규칙이 핵심인 사회 문제(일자리, 세금, 교육 제도, 주거 등)
- "통념": 생각·가치·의미를 묻는 주제(행복, 사랑, 성공, 죽음, 좋은 삶 등). 사람들이 당연하게 믿는 생각이 "방식"이다.
- "습관": 개인의 생활·관계·몸 관리(잠, 식사, 공부, 운동, 집안일 등). 늘 해 오던 방식이 "방식"이다.
- "설계": 물건·제품·도구의 불편이나 새로 만들고 싶은 것(우산, 믹서기, 가방, 앱 기능 등). 지금 제품이 당연하게 쓰는 구조가 "방식"이다.

## 만들 것
1. question: 사용자 문장을 질문 하나로(30자 안팎). 원문의 말을 최대한 살린다.
2. chain: 이 주제가 지금 사람들 사이에서 돌아가는 흐름을 고리 3~5개로. 고리마다 "누가/무엇이 어떻게 된다" 꼴 한 줄(14자 안팎). 주제의 영역에서 벗어나지 않는다.
   - 제도 예(주제: 일자리) 사람이 일한다 → 임금을 받는다 → 물건을 산다 → 회사가 매출로 생산을 잇는다
   - 통념 예(주제: 성공) 좋은 학교에 간다 → 좋은 직장을 얻는다 → 남들이 알아준다 → 그래서 성공했다고 여긴다
   - 습관 예(주제: 잠) 밤늦게 화면을 본다 → 늦게 잠든다 → 아침에 피곤하다 → 낮에 커피로 버틴다
   - 설계 예(주제: 믹서기 소음) 칼날이 빠르게 돈다 → 재료가 부딪힌다 → 통이 떨린다 → 소리가 밖으로 퍼진다
   설계면 고리는 지금 제품이 작동하는 순서다.
   예시는 모양만 참고하고 내용을 따라 쓰지 않는다.
   loop: 마지막 고리가 다시 첫 고리로 이어지면 true.
3. rows: 고리를 이루는 요소 4~6개. 요소마다
   - element: 두 글자 안팎 이름. 정해진 목록에서 고르지 말고 이 주제에서 뽑는다.
   - fact: 바꿀 수 없는 사실. 사람의 몸·마음의 작동, 자연, 시간 같은 물리적 한계처럼 사람이 정해서 바꿀 수 없는 것만(22자 안팎).
     설계면 물리 법칙·재료의 성질·사람 몸의 조건이 fact다.
     규칙·법·관습·통념·습관·지금 제품의 구조는 fact에 넣지 않는다.
   - now: 그 사실을 다루려고 사람이 정해 온 방식 — kind가 제도면 제도·규칙, 통념이면 다들 믿는 생각, 습관이면 늘 하던 행동, 설계면 지금 제품이 당연하게 쓰는 구조·모양·쓰는 법(18자 안팎).
4. assumptions: rows의 now 가운데 사람들이 당연하게 여기는 것 3~4개를 생활 언어 한 줄로(16자 안팎, "~해야 한다"·"~이다" 꼴).
   - 서로 다른 고리에서 고른다. 표의 문장을 그대로 베끼지 말고 사람들이 실제로 믿는 말투로 쓴다.
   - 문제가 지키려는 것(먹고 살아야 한다, 건강해야 한다, 비를 안 맞아야 한다 같은 요구)은 넣지 않는다. 그건 바꿀 대상이 아니라 고정 조건이다.
   - question: 그 가정을 뺐을 때 생기는 새 질문 하나(40자 안팎, "왜 ~일까?" 또는 "~하려면 무엇이 필요할까?" 꼴). 해답을 말하지 않는다.
   - words: 그 question의 핵심 낱말 3~5개. 조사·이음말·의문사(왜, 무엇, 어떻게, 아직, 꼭)는 빼고, 동사·형용사는 명사꼴로(묶여 있을까 → 묶임). 각 2~6자.

JSON으로만:
{"kind":"제도|통념|습관|설계","question":"","chain":["",""],"loop":true,"rows":[{"element":"","fact":"","now":""}],"assumptions":[{"text":"","question":"","words":[""]}]}`;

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
      const words = (Array.isArray(x.words) ? x.words : []).map((w) => str(w, 12)).filter(Boolean).slice(0, 6);
      return { text: str(x.text, 40), question: str(x.question, 120), ...(words.length ? { words } : {}) };
    })
    .filter((a) => a.text && a.question)
    .slice(0, 4);
  if (chain.length < 2 || rows.length < 2 || assumptions.length < 1) return null;
  const k = str(o.kind, 4);
  const kind: SplitKind = k === "통념" || k === "습관" || k === "설계" ? k : "제도";
  return { kind, question: str(o.question, 80) || problem.slice(0, 80), chain, loop: o.loop === true, rows, assumptions };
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
