import { NextResponse } from "next/server";
import { callLLM, pickProvider } from "@/lib/llm";
import { modelFor } from "@/lib/constants";
import { axisCardsPrompt } from "@/lib/axisCards";
import { kBuiltinDirections } from "@/lib/directions";
import type {
  Block,
  Element,
  Hidden,
  Inference,
  PartLite,
  ResultCard,
  RoundResponse,
} from "@/lib/invent";

export const runtime = "nodejs";

// 발명 작업대 엔진. action:
//  - infer: 문제 문장 하나에서 하던 방법·고질 여부·하던 동사·가장 큰 약점·지킬 기능을 추론(묻지 않는다)
//  - round: 한 판. mode "ai"면 AI가 점선 블록 하나만 바꿔 다음 판을, "user"면 사용자가 바꾼
//    블록 그대로 결과를 다시 내고 사용자 블록에는 반박·발전 메모만 붙인다.
//  - chip: 사용자가 적은 말을 부품 칩으로(입력 → 출력 채우기)
//  - zoom: 블록을 요소로 쪼개고 요소마다 바꿀 후보

const str = (v: unknown, max = 400) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const strList = (v: unknown, max: number, len = 200) =>
  (Array.isArray(v) ? v : []).map((x) => str(x, len)).filter(Boolean).slice(0, max);

const DIRECTIONS = kBuiltinDirections.filter((d) => !d.retired);
const dirLabel = (id: string) => DIRECTIONS.find((d) => d.id === id)?.label ?? "원리";

const DIRECTION_RULE: Record<string, string> = {
  principle: "카드마다 이 조합이 어떤 원리로 문제를 푸는지 드러나는 아이디어.",
  problems: "카드마다 이 조합이 실제로 어디서 막히는지(문제 분해). 막히는 지점과 이유.",
  counter: "카드마다 이 조합의 약점이나 모순 하나(반박). 왜 실패할 수 있는지 구체적으로.",
  emotion: "카드마다 이 조합을 쓰는 사람의 마음(덜어 주는 것, 남는 불안).",
  question: "카드마다 이 조합이 던지는 열린 질문 하나와 그 질문이 왜 중요한지.",
  elements: "카드마다 이 조합을 이루는 재료·부품과 각자가 맡는 일.",
  analog: "카드마다 같은 구조로 작동하는 다른 분야의 메커니즘을 빌려 온 아이디어.",
  parallel: "카드마다 역사 속 비슷한 발명이 같은 문제를 어떻게 풀었는지에서 빌린 아이디어.",
};

const COMMON = `너는 발명 작업대의 엔진이다. 사용자와 함께 발명한다. 생활 언어로 쓰고 전문 용어·축 이름은 카드 문장에 쓰지 않는다.

질문 규칙:
- 사용자에게 묻는 건 예외다. 물을 게 없으면 묻지 않는다.
- 물어도 되는 건 "보면 바로 답할 수 있는 현장 사실"뿐이다(공간·물건·상태. 예: "창문이 바깥으로 열리나요?").
- 취향·선호를 묻는 설문, 문제의 전제를 뒤집는 질문("생수 대신 수돗물은?"), 문장·알게 된 것에 이미 있는 것은 묻지 않는다.
- 답에 따라 고를 부품이 실제로 갈릴 때만 묻는다. 갈리지 않으면 더 그럴듯한 쪽으로 정하고 진행한다.
- 문제가 요구하는 것은 고정 조건이다. 그걸 벗어나는 발상은 묻지 말고 버린다.`;

const INFER_SYSTEM = `${COMMON}

사용자가 적은 문제 문장 하나에서 아래를 추론한다. 사용자에게 묻지 않는다.
- 문장에 없는 대상·상황·장소를 지어내지 않는다(예: "머리 감겨주는 기계"를 "누운 환자"로 좁히지 않는다). 하던 방법만 상식으로 채운다.
- 문장에 든 말(경량형, 혼자, 너무 힘들다, 매년 등)은 반드시 반영한다. 특히 약점은 문장의 말에서 읽는다.
- topic: 문제를 짧은 명사구로(16자 안팎). 원문의 말을 최대한 그대로 쓴다.
- core: topic 안에 그대로 들어 있는 핵심 말 하나(부분 문자열).
- target: 이 문제를 겪는 사람(10자 안팎).
- tried: 지금까지 하던 방법 1~3개. 문장에 적힌 것 우선. "경량형 ○○"처럼 기존 물건의 약점을 고치는 요청이면 기존 물건·방식들이 하던 방법이다.
- chronic: 하던 방법이 둘 이상이거나, 오래 쓰인 기존 방식들이 같은 약점을 계속 가진 문제면 true.
- verbs: 하던 방법들의 공통 동사 1~2개("막는다", "들고 나른다", "물을 흘려보내고 받는다").
- weakness: 가장 견디기 힘든 약점 한 줄. 문장에서 읽는다("경량형" → 무게와 크기, "너무 힘들다" → 무게).
- keep: 해결해도 반드시 남아야 하는 핵심 기능 1~3개. 문제의 동사가 실제로 하는 일을 빠짐없이(머리 감기 → 두피 문지르기, 헹구기 / 생수 올리기 → 5층까지 옮기기). 이걸 지우면 문제를 지운 것이다.
- weakWord: 원문에서 약점을 드러내는 말(원문의 부분 문자열). "경량형", "너무 힘들다"처럼 약점이 드러나는 말이 있으면 반드시 채운다. 정말 없을 때만 "".
- keepWord: 원문에서 지킬 기능을 드러내는 말(원문의 부분 문자열, 없으면 "").

예) "소음 적은 믹서기" → topic "소음 적은 믹서기", tried ["일반 믹서기","방음 커버 씌우기"], chronic true(기존 방식들이 같은 약점), verbs ["칼날을 빠르게 돌린다"], weakness "돌릴 때 소리가 크다", keep ["재료 갈기"], weakWord "소음 적은", keepWord "믹서기".
   "경량형 ○○", "접이식 ○○", "소음 적은 ○○", "혼자 쓰는 ○○"처럼 수식어가 붙은 물건 요청은 그 수식어가 곧 기존 물건의 약점이다.

JSON으로만: {"topic":"","core":"","target":"","tried":[""],"chronic":false,"verbs":[""],"weakness":"","keep":[""],"weakWord":"","keepWord":""}`;

const ROUND_SYSTEM = `${COMMON}

## 엔진 순서 (속으로 한다)
1. 약점: 지금 결과(없으면 하던 방법)를 반박해 약점을 모은다.
2. 원인 묶기: 약점 여러 개를 원인 한 문장으로.
3. 중립 언어: 분야 단어를 빼서 아래 축 카드의 증상과 맞출 수 있게.
4. 축 찾기: 증상이 맞는 축 카드 하나. 고질 문제이고 하던 동사를 아직 안 뒤집었으면 [동사] 카드부터. 이미 뒤집은 축(이력)은 되돌리지 않고, 새 약점은 안 쓴 다른 축으로.
5. 대가: 뒤집은 값의 대가를 따져 본다. 대가가 너무 크면(예: 6kg씩 12번 왕복) 그 축은 버린다. 관찰 질문은 답을 모르고 답에 따라 부품이 갈릴 때만.
6. 실물 예시: 그 축의 사례·예시에서, 또는 같은 구조를 가진 다른 실물에서 부품을 고른다. 구조가 맞는 게 먼저, 분야 거리는 동점일 때만. 사례에서는 겉모양이 아니라 동사를 빌린다.
7. 뻔함 검사: 결과의 동사가 사용자가 하던 동사와 같으면 버리고 다시. 유지 부담(한 번/가끔/매일)도 본다. 가장 큰 약점이 "일이 크다"면 매일 손 가는 해결은 탈락.
7.5 자기 반박: 결과를 보여 주기 전에 스스로 반박한다.
   - 핵심 기능 보존: 지킬 기능을 지운 해결은 해결이 아니라 문제 삭제다(예: 문지르기를 없앤 머리 감기 기계).
   - 물리 실현성: 알려진 실패에 대 본다(예: 실리콘 밀착은 머리카락 위에서 샌다, 6박스를 배낭으로 나르면 왕복이 폭증한다).
   - AI가 만든 후보가 걸리면 숨기고(hidden) 그 반박을 짧은 고정 조건(fixed, 8자 안팎)으로 남긴다. 이미 있는 고정 조건은 반드시 지킨다.
8. 다음 판: 새 약점은 다른 축으로.

## 공동작업 규칙
- 블록 state가 mine(사용자가 놓음)인 것은 절대 바꾸지 않는다. AI가 바꿀 수 있는 건 state가 auto인 블록뿐이다.
- 사용자 블록이 든 카드는 숨기지 않는다. 대신 그 카드에 memos를 붙인다: con(가장 큰 약점 한 줄), grow(그 약점을 살려 사용자 아이디어를 발전시키는 방향 한 줄. 축 카드를 써서).

## 카드 쓰기
- 카드 3개. 서로 다른 접근. 첫 카드는 지금 블록 전체를 맞물려 쓴 대표 발명.
- title: 20자 안팎 이름. desc: 무엇을 어떻게 하는지 2문장(70~110자). from: 빌린 사례 한 줄("치과 석션: 뿌리는 곳 바로 옆에서 회수"). upkeep: "한 번" | "가끔" | "매일".
- 실행결과가 "오늘 해볼 실험"이면 카드는 그 발명을 오늘 집에 있는 것으로 시험하는 방법(무엇을 하고 무엇을 확인하는지).

## 축 카드
${axisCardsPrompt()}`;

const ROUND_JSON = `JSON으로만 답한다:
{"trace":{"weakness":"반박에서 나온 가장 큰 약점","cause":"원인 한 문장","neutral":"중립 언어 한 문장","axis":"축 카드 id","flip":"A → B","case":"빌린 사례 한 줄","cost":"대가 한 줄","check":"자기 반박 결과 한 줄"},
 "hidden":[{"title":"숨긴 후보 이름","reason":"걸린 이유","fixed":"고정 조건"}],
 "change":{"block":"바꾼 블록 id 또는 null","name":"새 이름","domain":"분야","io":"입력 → 출력","reason":"바꾼 이유 한 줄(생활 언어)"},
 "newParts":[{"name":"","domain":"","io":"입력 → 출력"}],
 "cards":[{"title":"","desc":"","from":"","upkeep":"한 번","memos":[{"kind":"con","text":""},{"kind":"grow","text":""}]}],
 "alts":{"부품 블록 id":[{"name":"","domain":"","io":""}]},
 "question":null,
 "done":false}
- question을 낼 때는 {"text":"관찰 질문","yes":"예면 무엇을 고르는지","no":"아니오면 무엇을 고르는지","factYes":"예일 때 알게 된 것","factNo":"아니오일 때 알게 된 것"}. 이때 cards는 [] 로 두고 change도 null.
- alts: 부품 블록마다 같은 필요를 다른 분야에서 채우는 대안 3개.
- hidden은 숨긴 게 없으면 [].`;

type Body = {
  action?: string;
  problem?: string;
  inference?: Partial<Inference>;
  blocks?: Partial<Block>[];
  direction?: string;
  output?: string;
  known?: string[];
  history?: string[];
  lastCards?: Partial<ResultCard>[];
  mode?: "ai" | "user";
  changed?: { block?: string; from?: string; to?: string } | null;
  text?: string;
  block?: Partial<Block>;
  // action "next" (홈 트리 카드 레시피)
  card?: { title?: string; text?: string };
  blocksP?: Record<string, { label?: string; auto?: boolean }>;
  options?: Record<string, unknown>;
  lastResults?: unknown;
};

function parseJson(content: string): Record<string, unknown> {
  return JSON.parse(content.replace(/^```(?:json)?|```$/g, "").trim()) as Record<string, unknown>;
}

function partLite(v: unknown): PartLite | null {
  const o = (v ?? {}) as Record<string, unknown>;
  const name = str(o.name, 40);
  if (!name) return null;
  return { name, domain: str(o.domain, 20), io: str(o.io, 120) };
}

function inferenceText(inf: Partial<Inference> | undefined): string {
  if (!inf) return "";
  return [
    `- 하던 방법: ${strList(inf.tried, 4).join(" · ") || "(없음)"}`,
    `- 고질 문제: ${inf.chronic ? "예 → 하던 동사부터 뒤집기" : "아니오"}`,
    `- 하던 동사: ${strList(inf.verbs, 3).join(" · ")}`,
    `- 가장 큰 약점: ${str(inf.weakness)}`,
    `- 지킬 기능(지우면 문제 삭제): ${strList(inf.keep, 4).join(" · ")}`,
  ].join("\n");
}

function blocksText(blocks: Partial<Block>[]): string {
  return blocks
    .map((b) => {
      const kind = str(b.kind, 10);
      const label =
        kind === "topic" ? "주제" : kind === "target" ? "대상" : kind === "fix" ? "고정 조건" : kind === "part" ? "부품" : kind === "dir" ? "사고방향" : "실행결과";
      const extra = kind === "part" ? ` (${str(b.domain, 20) || "분야 미정"} · ${str(b.io, 120) || "입력 → 출력 미정"})` : "";
      return `- ${str(b.id, 12)} [${label} · state=${str(b.state, 8)}] ${str(b.name, 60)}${extra}`;
    })
    .join("\n");
}

async function run(choice: { provider: "gemini" | "anthropic"; apiKey: string }, system: string, user: string, effort: "low" | "medium" | "high") {
  return callLLM({
    provider: choice.provider,
    apiKey: choice.apiKey,
    model:
      choice.provider === "anthropic" && process.env.INVENT_MODEL
        ? process.env.INVENT_MODEL
        : modelFor(choice.provider, "flash"),
    effort: (process.env.INVENT_EFFORT as "low" | "medium" | "high" | undefined) ?? effort,
    temperature: 0.7,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  });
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
  const problem = str(body.problem, 300);
  if (!problem) return NextResponse.json({ error: "문제를 적어 주세요." }, { status: 400 });

  try {
    if (body.action === "infer") {
      const raw = await run(choice, INFER_SYSTEM, `## 문제 문장\n${problem}`, "medium");
      if (process.env.INVENT_DEBUG) console.log("[invent infer]", raw);
      const o = parseJson(raw);
      // 원문 강조용 말: 그대로 들어 있지 않으면 원문에 있는 가장 긴 낱말로.
      const inProblem = (v: unknown) => {
        const w = str(v, 30).replace(/[.,!?]+$/, "");
        if (!w) return "";
        if (problem.includes(w)) return w;
        return w.split(/\s+/).filter((t) => t.length >= 2 && problem.includes(t)).sort((a, b) => b.length - a.length)[0] ?? "";
      };
      const topic = str(o.topic, 40) || problem.slice(0, 20);
      const core = str(o.core, 20);
      const inference: Inference = {
        topic,
        core: core && topic.includes(core) ? core : "",
        target: str(o.target, 30),
        tried: strList(o.tried, 3, 60),
        chronic: o.chronic === true,
        verbs: strList(o.verbs, 2, 40),
        weakness: str(o.weakness, 80),
        keep: strList(o.keep, 3, 30),
        weakWord: inProblem(o.weakWord),
        keepWord: inProblem(o.keepWord),
      };
      return NextResponse.json({ inference });
    }

    if (body.action === "next") {
      // 홈 facet 트리의 카드 레시피에서 "AI가 다음 판": 점선(자동) 블록 하나만 골라 바꾼다.
      const b = body.card ?? {};
      const bp = body.blocksP ?? {};
      const opts = body.options ?? {};
      const autoKeys = (["direction", "lens", "result"] as const).filter((k) => bp[k]?.auto);
      if (!autoKeys.length) return NextResponse.json({ block: null, value: "", reason: "점선 블록이 없어요. 내가 고른 블록은 AI가 바꾸지 않아요." });
      const lastResults = (Array.isArray(body.lastResults) ? body.lastResults : [])
        .slice(0, 6)
        .map((r) => (Array.isArray(r) ? `- ${str(r[0], 60)} — ${str(r[1], 200)}` : ""))
        .filter(Boolean)
        .join("\n");
      const label: Record<string, string> = { direction: "사고방향", lens: "렌즈", result: "실행결과" };
      const o = parseJson(
        await run(
          choice,
          `${COMMON}

사용자가 사고확장 트리의 카드 하나를 블록(사고방향 + 렌즈 + 실행결과)으로 쪼개 보고 있다. AI가 다음 판을 넘긴다.
1. 지금 결과를 반박해 가장 큰 약점 하나를 찾는다(뻔하다, 서로 비슷하다, 카드 주제에서 벗어났다, 실행할 수 없다, 깊이가 없다 등).
2. 그 약점을 가장 잘 고치는 블록 하나만 바꾼다. 바꿀 수 있는 블록: ${autoKeys.map((k) => label[k]).join(", ")} (사용자가 고른 블록은 절대 바꾸지 않는다).
   - 결과가 그럴듯하기만 하고 약점을 안 봤으면 사고방향을 "반박/모순"으로.
   - 결과가 뻔하거나 서로 비슷하면 다른 결의 렌즈나 "유사 메커니즘"·"역사 평행"으로.
   - 생각은 충분히 깊어졌는데 손에 잡히지 않으면 실행결과를 구체적인 것으로.
3. 고르는 값은 아래 목록에 있는 것 그대로. 지금 값과 달라야 한다.
JSON으로만: {"weakness":"가장 큰 약점 한 줄","block":"direction|lens|result","value":"목록의 값","reason":"바꾼 이유 한 줄(생활 언어, 40자 안팎)"}`,
          [
            `## 주제\n${problem}`,
            `## 카드\n${str(b.title, 60)} — ${str(b.text, 300)}`,
            `## 지금 블록\n- 사고방향: ${str(bp.direction?.label, 30)}${bp.direction?.auto ? " (자동)" : " (사용자가 고름)"}\n- 렌즈: ${str(bp.lens?.label, 30)}${bp.lens?.auto ? " (자동)" : " (사용자가 고름)"}\n- 실행결과: ${str(bp.result?.label, 30)}${bp.result?.auto ? " (자동)" : " (사용자가 고름)"}`,
            `## 고를 수 있는 값\n- 사고방향: ${strList(opts.directions, 20, 30).join(", ")}\n- 렌즈: ${strList(opts.lenses, 40, 30).join(", ")}\n- 실행결과: ${strList(opts.results, 20, 30).join(", ")}`,
            lastResults ? `## 지금 결과(반박할 대상)\n${lastResults}` : "## 지금 결과\n(아직 없음)",
          ].join("\n\n"),
          "low",
        ),
      );
      const block = str(o.block, 12);
      const value = str(o.value, 30);
      const listOf: Record<string, string[]> = {
        direction: strList(opts.directions, 20, 30),
        lens: strList(opts.lenses, 40, 30),
        result: strList(opts.results, 20, 30),
      };
      const ok = (autoKeys as readonly string[]).includes(block) && listOf[block]?.includes(value) && value !== str(bp[block]?.label, 30);
      return NextResponse.json(
        ok
          ? { block, value, reason: str(o.reason, 120), weakness: str(o.weakness, 140) }
          : { block: null, value: "", reason: "바꿀 만한 블록을 찾지 못했어요. 블록을 직접 골라 보세요.", weakness: str(o.weakness, 140) },
      );
    }

    if (body.action === "chip") {
      const text = str(body.text, 40);
      if (!text) return NextResponse.json({ error: "칩으로 만들 말을 적어 주세요." }, { status: 400 });
      const o = parseJson(
        await run(
          choice,
          `${COMMON}\n\n사용자가 발명 작업대에 자기 칩을 넣었다. 그 칩을 부품으로 다룬다. 이 문제 안에서 그 칩이 맡을 일을 "입력 → 출력" 한 줄(30자 안팎)로 쓴다. 사용자의 말(name)은 바꾸지 않는다.\nJSON으로만: {"name":"","domain":"분야(6자 안팎)","io":"입력 → 출력"}`,
          `## 문제\n${problem}\n\n## 지금 블록\n${blocksText(Array.isArray(body.blocks) ? body.blocks.slice(0, 16) : [])}\n\n## 사용자가 넣은 칩\n${text}`,
          "low",
        ),
      );
      return NextResponse.json({ part: { name: text, domain: str(o.domain, 20), io: str(o.io, 120) } });
    }

    if (body.action === "zoom") {
      const b = body.block ?? {};
      const o = parseJson(
        await run(
          choice,
          `${COMMON}\n\n사용자가 블록 하나를 요소로 쪼개려 한다. 그 블록을 이루는 요소 3~5개로 나누고, 요소마다 지금 모습(now)과 바꿔 볼 후보 3개(alts, 각 12자 안팎, 서로 다른 방식)를 낸다. 문제의 고정 조건과 지킬 기능은 지킨다.\nJSON으로만: {"elements":[{"name":"","now":"","alts":["","",""]}]}`,
          `## 문제\n${problem}\n\n${inferenceText(body.inference)}\n\n## 지금 블록\n${blocksText(Array.isArray(body.blocks) ? body.blocks.slice(0, 16) : [])}\n\n## 쪼갤 블록\n${str(b.name, 60)} (${str(b.io, 120)})`,
          "low",
        ),
      );
      const elements: Element[] = (Array.isArray(o.elements) ? o.elements : [])
        .map((raw) => {
          const e = (raw ?? {}) as Record<string, unknown>;
          return { name: str(e.name, 20), now: str(e.now, 30), alts: strList(e.alts, 3, 24) };
        })
        .filter((e) => e.name && e.alts.length)
        .slice(0, 5);
      if (!elements.length) throw new Error("요소로 쪼개지 못했어요. 다시 눌러 주세요.");
      return NextResponse.json({ elements });
    }

    // round
    const blocks = (Array.isArray(body.blocks) ? body.blocks : []).slice(0, 16);
    const mode = body.mode === "user" ? "user" : "ai";
    const direction = DIRECTIONS.some((d) => d.id === body.direction) ? (body.direction as string) : "principle";
    const output = body.output === "test" ? "test" : "idea";
    const parts = blocks.filter((b) => b.kind === "part");
    const lastCards = (Array.isArray(body.lastCards) ? body.lastCards : []).slice(0, 3);
    const known = strList(body.known, 10, 80);
    const history = strList(body.history, 12, 60);
    const fixed = blocks.filter((b) => b.kind === "fix").map((b) => str(b.name, 30));

    const task: string[] = [];
    if (mode === "ai" && parts.length === 0) {
      task.push(
        "## 이번 판에 할 일\n첫 판이다. 하던 방법을 반박해 약점을 모으고(1~3), 축 카드를 골라(4~6) 서로 다른 일을 맡는 부품 2개를 newParts로 고른다. 두 부품은 블록 p1, p2가 된다(alts 키도 p1, p2). change는 null. 그 두 부품과 블록 전체로 카드 3개를 쓴다.",
      );
    } else if (mode === "ai") {
      task.push(
        `## 이번 판에 할 일\nAI가 다음 판을 넘긴다. 지금 결과를 반박해(1~3) 축을 고르고(4~6), state=auto인 블록 하나만 바꾼다(change). 바꿀 블록은 부품(p…)이거나 사고방향(dir) 또는 실행결과(out)다.
- 아이디어만 있고 약점을 아직 안 봤으면 사고방향을 "반박/모순"으로 바꾸는 것도 한 판이다(change.block="dir", name="반박/모순").
- 반박을 해도 큰 약점이 없으면 실행결과를 "오늘 해볼 실험"으로 바꾸고(change.block="out") done=true.
- 부품을 바꾸면 name·domain·io를 채운다. 사고방향을 바꾸면 name은 다음 중 하나: ${DIRECTIONS.map((d) => d.label).join(", ")}.
- 바꿀 auto 블록이 하나도 없으면 change는 null로 두고, 사용자 블록 그대로 카드와 memos를 낸다.`,
      );
    } else {
      task.push(
        `## 이번 판에 할 일\n사용자가 블록을 바꿨다${body.changed ? `(${str(body.changed.block, 12)}: ${str(body.changed.from, 60)} → ${str(body.changed.to, 60)})` : ""}. 블록은 하나도 바꾸지 않는다(change는 null). 지금 블록 그대로 카드 3개를 쓰고, 사용자 블록(state=mine)이 든 카드에는 memos(con, grow)를 붙인다. 7.5 자기 반박에 걸려도 숨기지 말고 con 메모로 알린다. 질문은 내지 않는다.`,
      );
    }

    const user = [
      `## 문제\n${problem}`,
      `## 0단계 추론\n${inferenceText(body.inference)}`,
      `## 지금 블록\n${blocksText(blocks)}`,
      `## 사고방향: ${dirLabel(direction)} — ${DIRECTION_RULE[direction] ?? ""}`,
      `## 실행결과: ${output === "test" ? "오늘 해볼 실험" : "아이디어"}`,
      fixed.length ? `## 고정 조건(반드시 지킨다)\n${fixed.map((f) => `- ${f}`).join("\n")}` : "",
      known.length ? `## 알게 된 것(관찰 답)\n${known.map((k) => `- ${k}`).join("\n")}` : "",
      history.length ? `## 이미 뒤집은 축(되돌리지 않음)\n${history.map((h) => `- ${h}`).join("\n")}` : "",
      lastCards.length
        ? `## 지금 결과(반박할 대상)\n${lastCards.map((c, i) => `${i + 1}. ${str(c.title, 60)} — ${str(c.desc, 200)}`).join("\n")}`
        : "",
      task.join("\n"),
      ROUND_JSON,
    ]
      .filter(Boolean)
      .join("\n\n");

    const o = parseJson(await run(choice, ROUND_SYSTEM, user, "medium"));
    const tr = (o.trace ?? {}) as Record<string, unknown>;
    const ch = (o.change ?? null) as Record<string, unknown> | null;
    const blockIds = new Set(blocks.map((b) => str(b.id, 12)));
    const autoIds = new Set(blocks.filter((b) => b.state === "auto" || b.state === "ai").map((b) => str(b.id, 12)));
    let change: RoundResponse["change"] = null;
    if (mode === "ai" && ch && str(ch.name, 40)) {
      const target = str(ch.block, 12);
      // 사용자 블록은 절대 바꾸지 않는다.
      if (target && blockIds.has(target) && autoIds.has(target)) {
        change = {
          block: target,
          name: str(ch.name, 40),
          domain: str(ch.domain, 20),
          io: str(ch.io, 120),
          reason: str(ch.reason, 120),
        };
      }
    }
    const q = (o.question ?? null) as Record<string, unknown> | null;
    const question =
      mode === "ai" && q && str(q.text, 120)
        ? {
            text: str(q.text, 120),
            yes: str(q.yes, 120),
            no: str(q.no, 120),
            factYes: str(q.factYes, 80) || `${str(q.text, 60)} → 예`,
            factNo: str(q.factNo, 80) || `${str(q.text, 60)} → 아니오`,
          }
        : null;
    const cards: ResultCard[] = (Array.isArray(o.cards) ? o.cards : [])
      .map((raw) => {
        const c = (raw ?? {}) as Record<string, unknown>;
        const memos = (Array.isArray(c.memos) ? c.memos : [])
          .map((m) => {
            const mm = (m ?? {}) as Record<string, unknown>;
            const kind: "con" | "grow" = mm.kind === "grow" ? "grow" : "con";
            return { kind, text: str(mm.text, 200) };
          })
          .filter((m) => m.text)
          .slice(0, 2);
        return {
          title: str(c.title, 50),
          desc: str(c.desc, 260),
          from: str(c.from, 120),
          upkeep: str(c.upkeep, 6),
          memos,
        };
      })
      .filter((c) => c.title)
      .slice(0, 3);
    if (!question && cards.length === 0) throw new Error("결과를 만들지 못했어요. 다시 눌러 주세요.");
    const hidden: Hidden[] = (Array.isArray(o.hidden) ? o.hidden : [])
      .map((raw) => {
        const h = (raw ?? {}) as Record<string, unknown>;
        return { title: str(h.title, 50), reason: str(h.reason, 140), fixed: str(h.fixed, 20) };
      })
      .filter((h) => h.title && mode === "ai")
      .slice(0, 2);
    const newParts =
      mode === "ai" && parts.length === 0
        ? (Array.isArray(o.newParts) ? o.newParts : []).map(partLite).filter((p): p is PartLite => Boolean(p)).slice(0, 2)
        : [];
    const altsRaw = (o.alts ?? {}) as Record<string, unknown>;
    const alts: Record<string, PartLite[]> = {};
    for (const [k, v] of Object.entries(altsRaw)) {
      const list = (Array.isArray(v) ? v : []).map(partLite).filter((p): p is PartLite => Boolean(p)).slice(0, 4);
      if (list.length) alts[str(k, 12)] = list;
    }
    const res: RoundResponse = {
      trace: {
        weakness: str(tr.weakness, 140),
        cause: str(tr.cause, 140),
        neutral: str(tr.neutral, 140),
        axis: str(tr.axis, 30),
        flip: str(tr.flip, 60),
        caseText: str(tr.case, 140),
        cost: str(tr.cost, 120),
        check: str(tr.check, 140),
      },
      hidden,
      change,
      newParts,
      cards: question ? [] : cards,
      alts,
      question,
      done: o.done === true,
    };
    return NextResponse.json(res);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
