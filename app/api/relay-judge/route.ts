import { NextResponse } from "next/server";
import { callLLM, pickProvider } from "@/lib/llm";
import { modelFor } from "@/lib/constants";

export const runtime = "nodejs";

// 릴레이 심사위원. 막힌 곳 하나에 대해
// - contribute: 새 생각(+그 아래 쌓인 생각들)로 그 막힌 곳이 얼마나 풀렸는지
// - rebut: 어떤 생각에 대한 반박이 맞는지
// 를 냉정하게 판정한다. 점수를 후하게 주면 도전이 시시해진다.

const CONTRIBUTE = `너는 발명 릴레이의 엄격한 심사위원이다. 여러 사람이 하나의 목표(발명품)를 성립시키려고 "막힌 곳"마다 아이디어를 이어 붙인다. 너는 막힌 곳 하나에 대해, 새 아이디어가 (아래에 쌓인 이전 아이디어들과 합쳐서) 그 막힌 곳을 얼마나 풀었는지 level 0~1로 매긴다.

level 기준:
- 0.0~0.15: 막힌 곳과 무관하거나, 바람만 있고 방법이 없음 ("잘 만들면 된다")
- 0.2~0.4: 방향은 맞지만 작동 원리가 흐릿함
- 0.45~0.65: 작동 원리가 구체적이지만, 핵심 문제(비용·안전·실제 사용 등)가 하나 이상 남음
- 0.7~0.85: 원리 + 현실 근거(기존 제품·부품·수치·사례)가 있어 실현 가능성이 높음. 남은 건 세부 조정
- 0.9~1.0: 이미 존재하는 기술로 입증되어 사실상 해결됨 (드물게만)

규칙:
- 이전 아이디어 위에 쌓았다면, 이전 아이디어가 남긴 문제를 실제로 해결했을 때만 이전보다 높게 준다. 아무것도 더하지 않으면 이전과 같거나 낮게.
- 이미 인정된 반박이 지적한 문제를 이 아이디어가 해결하지 않으면 0.6을 넘기지 마라.
- 근거 없는 수치나 과장은 깎아라. 문장이 길다고 점수를 주지 마라.
- reason: 왜 그 점수인지 한두 문장 (40자 이내 권장)
- remains: 다음 사람이 풀어야 할 남은 문제 한 문장 (없으면 "")

어떤 입력이든 반드시 JSON 하나로만 답한다. 정보가 부족하거나 엉뚱해도 사과하거나 되묻지 말고 낮은 level로 판정하고, 그 이유를 reason에 적어라.

출력: {"level":0.55,"reason":"...","remains":"..."}`;

const REBUT = `너는 발명 릴레이의 엄격한 심사위원이다. 누군가 어떤 아이디어에 반박을 올렸다. 반박이 그 아이디어의 실제 허점(물리적으로 안 됨, 비용 근거 틀림, 안전 문제 간과, 이미 실패한 사례 등)을 정확히 짚으면 upheld=true. 트집, 취향, 막힌 곳과 무관한 지적, 근거 없는 주장이면 false.

penalty(upheld일 때만): 그 허점이 아이디어 점수를 얼마나 깎는지 0.05~0.5. 치명적이면 크게.
reason: 판정 이유 한두 문장 (40자 이내 권장)

어떤 입력이든 반드시 JSON 하나로만 답한다. 사과하거나 되묻지 말고 판정하라.

출력: {"upheld":true,"penalty":0.2,"reason":"..."}`;

type Chain = { idea: string; level: number; remains?: string }[];
type Body =
  | {
      kind: "contribute";
      goal: string;
      barrier: { title: string; question: string };
      chain: Chain; // 쌓은 바탕(뿌리 → 바로 위)
      rebuttals: string[]; // 그 바탕에 대해 인정된 반박
      idea: string;
    }
  | {
      kind: "rebut";
      goal: string;
      barrier: { title: string; question: string };
      idea: string;
      rebuttal: string;
    };

const clamp = (n: unknown, lo: number, hi: number) => {
  const x = Number(n);
  return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : lo;
};

export async function POST(req: Request) {
  const choice = pickProvider(req.headers.get("x-user-gemini-key"));
  if ("error" in choice) return NextResponse.json({ error: choice.error }, { status: 500 });
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body?.idea?.trim()) return NextResponse.json({ error: "idea required" }, { status: 400 });

  const head = `## 목표\n${body.goal}\n\n## 막힌 곳\n${body.barrier.title} — ${body.barrier.question}\n\n`;
  let system: string;
  let user: string;
  if (body.kind === "rebut") {
    if (!body.rebuttal?.trim()) return NextResponse.json({ error: "rebuttal required" }, { status: 400 });
    system = REBUT;
    user = `${head}## 아이디어\n${body.idea.slice(0, 1200)}\n\n## 반박\n${body.rebuttal.slice(0, 600)}`;
  } else {
    system = CONTRIBUTE;
    const chain = (body.chain ?? []).slice(-6);
    user =
      head +
      (chain.length
        ? `## 이 아이디어가 쌓은 바탕 (먼저 나온 순서)\n${chain
            .map((c, i) => `${i + 1}. [${Math.round(c.level * 100)}%] ${c.idea.slice(0, 500)}${c.remains ? ` (남은 문제: ${c.remains})` : ""}`)
            .join("\n")}\n\n`
        : "## 쌓은 바탕\n없음 (처음 시도)\n\n") +
      (body.rebuttals?.length ? `## 바탕에 대해 인정된 반박\n${body.rebuttals.slice(0, 6).map((r) => `- ${r.slice(0, 300)}`).join("\n")}\n\n` : "") +
      `## 새 아이디어\n${body.idea.slice(0, 1200)}`;
  }

  try {
    const ask = () =>
      callLLM({
        provider: choice.provider,
        apiKey: choice.apiKey,
        model: modelFor(choice.provider, "flash"),
        temperature: 0.2,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      });
    const parse = (s: string): Record<string, unknown> | null => {
      try {
        return JSON.parse(s) as Record<string, unknown>;
      } catch {
        const m = s.match(/\{[\s\S]*\}/);
        try {
          return m ? (JSON.parse(m[0]) as Record<string, unknown>) : null;
        } catch {
          return null;
        }
      }
    };
    // 가끔 판정 대신 말로 답하면 한 번 더 묻고, 그래도 안 되면 가장 낮게 판정한다
    const raw =
      parse(await ask()) ??
      parse(await ask()) ??
      (body.kind === "rebut"
        ? { upheld: false, penalty: 0, reason: "판정할 근거를 찾지 못했어요" }
        : { level: 0.05, reason: "막힌 곳을 푸는 방법이 보이지 않아요", remains: "작동 원리를 구체적으로" });
    if (body.kind === "rebut") {
      const upheld = Boolean(raw.upheld);
      return NextResponse.json({
        upheld,
        penalty: upheld ? clamp(raw.penalty, 0.05, 0.5) : 0,
        reason: String(raw.reason ?? "").slice(0, 200),
      });
    }
    return NextResponse.json({
      level: clamp(raw.level, 0, 1),
      reason: String(raw.reason ?? "").slice(0, 200),
      remains: String(raw.remains ?? "").slice(0, 200),
    });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
