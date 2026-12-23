import { NextResponse } from "next/server";
import { callLLM, pickProvider } from "@/lib/llm";
import { modelFor } from "@/lib/constants";

export const runtime = "nodejs";

// 공간 모드 해결책: 카메라로 찾은 것(사물·공간 조건)만으로
//  - 하고 싶은 일이 있으면 → 그 일을 해내는 방법 3개
//  - 없으면 → 이 공간으로 해 볼 만한 일 3개를 추천
//  - picks(작업대에서 고른 재료)가 있으면 → 그 재료를 모두 함께 쓰는 방법 3개
//    (사고확장기 작업대 결합과 같은 규칙: 조각을 나열하지 말고 맞물리게.
//    기존 /api/combine 은 Haiku 5.5에서 예시 주제로 새는 문제가 있어 따로 둔다.)
// 각 해결책은 실제로 쓰는 점(ref)을 돌려줘서 카메라 위에서 빛나게 한다.
// 텍스트만 보낸다(이미지 없음).

type InItem = { ref: string; name: string; note?: string; traits?: string[] };
type InCond = { ref: string; kind: string; detail: string };
type Pick = { ref: string; trait?: string };
// 추천 종류: 없으면 섞어서.
type Flavor = "invent" | "fix" | "play" | "space";
type Body = {
  goal?: string | null;
  flavor?: Flavor | null;
  picks?: Pick[];
  items?: InItem[];
  conds?: InCond[];
};

export type SpaceSolution = {
  title: string;
  summary: string;
  steps: string[];
  uses: string[];
  // 이 해결책의 핵심 조합 재료(2~3개) — "A + B" 로 보여 준다.
  core: string[];
  // 어떤 원리를 빌렸는지 한 줄("냄비 뚜껑의 둥근 금속면 → 소리를 모음")
  principle: string;
  buy: string[];
  caution: string;
};

const RULES = `규칙:
- "쓰는 것(uses)"에는 아래 목록에 있는 것만, 목록의 코드(s1, c2 …)로 적는다. 공간 조건(c…)도 활용했으면 넣는다.
- core: uses 중 이 해결책을 만드는 핵심 조합 재료 2~3개(사물 s… 위주).
- principle: 핵심 재료에서 빌린 원리를 한 줄로("페트병에 채운 물 → 햇빛을 퍼뜨리는 렌즈"). 재료 이름과 성질이 드러나게.
- 목록에 없는데 꼭 필요한 것은 buy에. 적을수록 좋다. 0개가 가장 좋다.
- 서로 다른 접근 3개. 같은 물건을 조금 바꾼 변형 3개가 아니라, 다른 재료 조합·다른 자리·다른 방식이어야 한다.
- steps: 손으로 바로 할 수 있는 구체 행동 3~5개. 각 30자 안팎. 물건 이름을 넣어 쓴다("접이식 테이블을 창턱 높이에 맞춰 붙인다").
- summary: 무엇을 어떻게 하는지 한 줄(40자 안팎).
- caution: 안전·고장·불편 위험 한 줄. 없으면 빈 문자열.
- 전기·불·무거운 것 매달기·화학약품 섞기는 위험하면 쓰지 말고, 쓰면 caution에 꼭 적는다.
- 절대 금지(아예 내지 않는다):
  · 뜨거워지는 것(난로, 스토브, 히터, 전등·램프 갓, 다리미) 가까이에 천·종이·이불·비닐·쿠션을 두거나 씌우는 것.
  · 물이나 젖은 것을 콘센트·멀티탭·전기 제품 위나 옆에 두는 것.
  · 전선을 자르거나 이어 붙이는 것.
- 생활 언어로. 전문 용어 금지.

JSON으로만 답한다:
{"solutions":[{"title":"...","summary":"...","principle":"...","core":["s1","s4"],"steps":["..."],"uses":["s1","s4","c2"],"buy":["..."],"caution":"..."}]}`;

const GOAL_SYSTEM = `너는 사용자가 지금 서 있는 공간에 실제로 있는 것만으로 하고 싶은 일을 해내는 방법을 찾는다. 새로 사지 않고, 있는 것을 다르게 쓰는 게 핵심이다(뒤집기, 펴기, 잘라 쓰기, 다른 자리로 옮기기, 둘을 합치기).
title: 해결책 이름(12자 안팎, 예: "창턱 확장 책상").

${RULES}`;

// 하고 싶은 일이 없을 때: 공간 배치가 아니라 "주변 물건으로 하는 발명".
// 아폴로 13 필터, 모저 램프(페트병 전구), 항아리 냉장고처럼 물건을 원리로
// 쪼개 뜻밖에 조합한다.
const FLAVOR_RULE: Record<Flavor | "mix", string> = {
  mix: `- 세 아이디어는 서로 다른 종류에서 하나씩 고른다: ① 만들어 쓰는 도구·장치 ② 생활 문제 해결(빛·온도·물·소리·냄새·고장 난 것 대신하기 등) ③ 놀이·선물·실험.
- 가구를 옮기거나 자리·코너를 꾸미는 공간 배치 아이디어는 넣지 않는다.`,
  invent: `- 세 아이디어 모두 "만들어 쓰는 도구·장치"다. 물건을 자르고 잇고 채우고 감아서 새 물건이 생겨야 한다(거치대, 깔때기, 확성기, 물 주는 장치, 렌즈 등).
- 가구 배치·자리 꾸미기는 넣지 않는다.`,
  fix: `- 세 아이디어 모두 "생활 문제 해결"이다. 이 공간에서 생길 만한 불편(어두움, 더위·추위, 건조함, 소음, 냄새, 정리 안 됨, 고장 난 물건 대신)을 하나씩 골라 있는 것으로 해결한다.
- 가구를 옮기기만 하는 해결은 넣지 않는다.`,
  play: `- 세 아이디어 모두 "놀이·선물·실험"이다. 아이·친구·반려동물과 노는 것, 손으로 만들어 주는 선물, 원리를 눈으로 보는 작은 실험 등.`,
  space: `- 세 아이디어 모두 "공간 꾸미기·활용"이다. 있는 것을 다르게 놓거나 합쳐서 새 자리·코너를 만든다.`,
};

const suggestSystem = (flavor: Flavor | null) => `너는 발명가다. 사용자가 지금 서 있는 공간의 물건들을 원리(재질, 모양, 성질, 바꿨을 때의 성질 — 자르면, 펴면, 뒤집으면, 물을 채우면, 겹치면)로 쪼갠 뒤, 2~3개를 뜻밖에 조합해 새로운 쓸모를 만든다. 사용자는 아직 하고 싶은 일을 정하지 않았다.
본보기: 아폴로 13 승무원은 비닐봉지·테이프·책 표지로 이산화탄소 필터 어댑터를 만들었다. 모저 램프는 페트병에 물을 채워 지붕에 꽂아 낮의 실내 전등이 됐다. 항아리 냉장고는 젖은 모래의 증발로 채소를 시원하게 했다.
- 아이디어마다 목록에서 서로 다른 것 2~3개를 핵심 재료로 쓴다. 평소엔 같이 쓰지 않던 것끼리일수록 좋다.
${FLAVOR_RULE[flavor ?? "mix"]}
- 실제로 이 물건들로 오늘 만들어 볼 수 있어야 한다. 뜬구름 잡는 콘셉트 금지.
- title: 만들어지는 것(14자 안팎, 예: "페트병 햇빛 전등", "냄비 뚜껑 확성기").
- summary: "A와 B를 ~해서 ~한다" 꼴로 조합이 드러나게 한 줄.

${RULES}`;

const PICKS_SYSTEM = `너는 사용자가 지금 서 있는 공간에서 직접 고른 재료 몇 개를 **모두 함께** 써서 무언가를 해내는 방법을 만든다.
- 고른 재료는 "## 고른 재료"에 있다. 세 해결책 모두 고른 재료를 **하나도 빠짐없이** uses에 넣고, 단계 안에서 실제로 쓴다.
- 재료를 나열만 하지 말고, 서로 맞물려 하나의 작동 방식이 되게 한다(하나가 다른 하나를 받치고, 가리고, 담고, 이어 주는 식).
- 재료에 특성이 붙어 있으면(예: "접으면 얇은 판") 그 특성을 살린다.
- 하고 싶은 일이 있으면 그 일을 위해, 없으면 이 재료 조합으로 생길 만한 쓸모 있는 일을 고른다. 이때 가구 배치에만 머물지 말고, 재료를 원리로 쪼개 도구·장치·생활 문제 해결·놀이로도 생각한다.
- 필요하면 목록의 다른 것도 더 쓸 수 있다.
title: 12자 안팎 이름.

${RULES}`;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const strList = (v: unknown, max: number) =>
  (Array.isArray(v) ? v : []).map(str).filter(Boolean).slice(0, max);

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
  const conds = (Array.isArray(body.conds) ? body.conds : [])
    .filter((x) => str(x?.ref) && str(x?.detail))
    .slice(0, 20);
  if (items.length < 2) {
    return NextResponse.json(
      { error: "찾은 것이 두 개 이상 있어야 해결책을 만들 수 있어요." },
      { status: 400 },
    );
  }

  // 프롬프트에는 짧은 코드(s1, c1)로, 응답에서 원래 ref로 되돌린다.
  const codeToRef = new Map<string, string>();
  const lines: string[] = ["## 이 공간에 있는 것"];
  items.forEach((it, i) => {
    const code = `s${i + 1}`;
    codeToRef.set(code, it.ref);
    const traits = strList(it.traits, 6);
    lines.push(
      `- ${code} ${str(it.name)}${str(it.note) ? ` (${str(it.note)})` : ""}${
        traits.length ? ` — ${traits.join(", ")}` : ""
      }`,
    );
  });
  if (conds.length) {
    lines.push("\n## 공간 조건");
    conds.forEach((c, i) => {
      const code = `c${i + 1}`;
      codeToRef.set(code, c.ref);
      lines.push(`- ${code} ${str(c.kind)}: ${str(c.detail)}`);
    });
  }
  const picks = (Array.isArray(body.picks) ? body.picks : []).filter((p) => str(p?.ref)).slice(0, 6);
  const refToCode = new Map(Array.from(codeToRef.entries()).map(([c, r]) => [r, c]));
  if (picks.length) {
    lines.push("\n## 고른 재료 (모두 함께 쓴다)");
    for (const p of picks) {
      const code = refToCode.get(str(p.ref));
      if (!code) continue;
      lines.push(`- ${code}${str(p.trait) ? ` — 특성: ${str(p.trait)}` : ""}`);
    }
  }
  const goal = str(body.goal);
  const flavor: Flavor | null = (["invent", "fix", "play", "space"] as const).includes(
    body.flavor as Flavor,
  )
    ? (body.flavor as Flavor)
    : null;
  lines.push(goal ? `\n## 사용자가 하고 싶은 일\n${goal}` : "\n## 사용자가 하고 싶은 일\n(아직 없음)");

  try {
    const content = await callLLM({
      provider: choice.provider,
      apiKey: choice.apiKey,
      model: modelFor(choice.provider, "flash"),
      effort: "medium",
      temperature: 0.7,
      messages: [
        {
          role: "system",
          content: picks.length ? PICKS_SYSTEM : goal ? GOAL_SYSTEM : suggestSystem(flavor),
        },
        { role: "user", content: lines.join("\n") },
      ],
    });
    const parsed = JSON.parse(content.replace(/^```(?:json)?|```$/g, "").trim()) as {
      solutions?: unknown;
    };
    const solutions: SpaceSolution[] = (Array.isArray(parsed.solutions) ? parsed.solutions : [])
      .map((raw) => {
        const o = (raw ?? {}) as Record<string, unknown>;
        return {
          title: str(o.title),
          summary: str(o.summary),
          steps: strList(o.steps, 6),
          uses: strList(o.uses, 12)
            .map((c) => codeToRef.get(c.toLowerCase()))
            .filter((r): r is string => Boolean(r)),
          core: strList(o.core, 3)
            .map((c) => codeToRef.get(c.toLowerCase()))
            .filter((r): r is string => Boolean(r)),
          principle: str(o.principle),
          buy: strList(o.buy, 5),
          caution: str(o.caution),
        };
      })
      .filter((s) => s.title && s.uses.length > 0)
      .slice(0, 3);
    if (solutions.length === 0) throw new Error("해결책을 만들지 못했어요. 다시 눌러 주세요.");
    return NextResponse.json({ solutions, mode: picks.length ? "picks" : goal ? "goal" : "suggest" });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
