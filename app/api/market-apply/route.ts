import { NextResponse } from "next/server";
import { callLLM, pickProvider } from "@/lib/llm";
import { modelFor } from "@/lib/constants";

export const runtime = "nodejs";

// 사고확장기에서 나온 해법 → 제품 변화. 엔진이 아는 것(니즈별 충족도, 가격,
// 작동 신뢰도)으로만 옮기고, 옮겨지지 않는 효과는 unmodeled로 남긴다.
// 결과는 클라이언트가 같은 seed로 다시 시뮬레이션해 말풍선이 어떻게 바뀌는지 본다.
const SYSTEM = `너는 제품 개선 번역가다. 고객 니즈 시뮬레이션의 제품 설정과, 사용자가 사고확장으로 발명한 해법을 받는다. 해법을 적용하면 제품이 어떻게 바뀌는지 정직하게 수치로 옮긴다.

바꿀 수 있는 것:
- benefits: 니즈별 충족도의 변화량 (-0.5~+0.5). 해법의 메커니즘이 실제로 건드리는 니즈만, 최대 3개.
- priceMul: 가격 배수 (0.3~2). 해법이 비용을 늘리면 1보다 크게, 대상을 좁히거나 공공 지원이 붙으면 작게.
- reliabilityDelta: 약속한 효과를 실제로 낼 확률의 변화 (-0.3~+0.3). 검증 안 된 운영이 늘면 낮게.
- name: 바뀐 제품 이름 (짧게).
- summary: 무엇이 바뀌었는지 한 문장, 생활 언어로.
- unmodeled: 시뮬레이션이 표현하지 못하는 효과 한 문장 (없으면 빈 문자열).

규칙: 과장하지 마라. 좋아지는 니즈가 있으면 대가(가격, 신뢰도, 다른 니즈)도 함께 따져라.

출력 형식:
{"name":"...","summary":"...","benefits":{"hygiene":0.3},"priceMul":0.8,"reliabilityDelta":0,"unmodeled":"..."}`;

type Body = {
  product?: { name?: string; summary?: string; price?: number; benefits?: Record<string, number> };
  needs?: { key: string; label: string }[];
  idea?: { title?: string; summary?: string };
  focus?: string | null; // 이 해법이 풀려던 니즈 카드
};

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
  const needs = Array.isArray(body.needs) ? body.needs : [];
  if (!body.idea?.title && !body.idea?.summary) {
    return NextResponse.json({ error: "idea required" }, { status: 400 });
  }

  const user = [
    `## 지금 제품\n${body.product?.name ?? ""} — ${body.product?.summary ?? ""}\n가격 ${body.product?.price ?? 0}원`,
    `## 니즈별 지금 충족도\n${needs.map((n) => `- ${n.key} (${n.label}): ${body.product?.benefits?.[n.key] ?? 0}`).join("\n")}`,
    body.focus ? `## 풀려던 니즈\n${body.focus}` : "",
    `## 발명한 해법\n${body.idea?.title ?? ""}\n${body.idea?.summary ?? ""}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  try {
    const content = await callLLM({
      provider: choice.provider,
      apiKey: choice.apiKey,
      model: modelFor(choice.provider, "flash"),
      temperature: 0.2,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: user },
      ],
    });
    const raw = JSON.parse(content) as {
      name?: unknown;
      summary?: unknown;
      benefits?: Record<string, unknown>;
      priceMul?: unknown;
      reliabilityDelta?: unknown;
      unmodeled?: unknown;
    };
    const keys = new Set(needs.map((n) => n.key));
    const deltas = Object.entries(raw.benefits ?? {})
      .filter(([k, v]) => keys.has(k) && Number.isFinite(Number(v)) && Number(v) !== 0)
      .map(([k, v]) => [k, Math.max(-0.5, Math.min(0.5, Number(v)))] as const)
      .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
      .slice(0, 3);
    const num = (v: unknown, d: number) => (Number.isFinite(Number(v)) ? Number(v) : d);
    return NextResponse.json({
      change: {
        name: String(raw.name ?? body.idea?.title ?? "개선안").slice(0, 30),
        summary: String(raw.summary ?? ""),
        benefits: Object.fromEntries(deltas),
        priceMul: Math.max(0.3, Math.min(2, num(raw.priceMul, 1))),
        reliabilityDelta: Math.max(-0.3, Math.min(0.3, num(raw.reliabilityDelta, 0))),
        unmodeled: String(raw.unmodeled ?? ""),
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
