import { NextResponse } from "next/server";
import { callLLM, pickProvider, type ImagePart } from "@/lib/llm";
import { modelFor } from "@/lib/constants";

export const runtime = "nodejs";

// 공간 모드 "해결 조건": 재료보다 먼저, 이 문제가 풀리려면 어떤 원리로
// 무엇이 만족돼야 하는지를 세운다. 일반 사용자가 알아듣는 생활 과학으로.
//  - mode "conditions": 문제(+고칠 곳 사진) → 해결 방향 3~4개, 각각 왜 되나 ·
//    만족 조건 · 재료 예(부가) · 화면에서 찾은 것 중 맞는 것
//  - mode "expand": 조건 하나 → 같은 원리를 쓴 다른 분야에서 빌린 관점 3개(사고확장)
//  - mode "match": 조건들 + 새로 찾은 물건 → 조건별로 맞는 물건

type InItem = { ref: string; name: string; note?: string };
type InCond = { ref: string; kind: string; detail: string };
type Condition = {
  id: string;
  name: string;
  science: string;
  criteria: string[];
  materials: string[];
  found: string[];
};
type Body = {
  mode?: "conditions" | "expand" | "match";
  goal?: string | null;
  items?: InItem[];
  conds?: InCond[];
  targetImage?: { mediaType?: string; data?: string } | null;
  condition?: { name?: string; science?: string; criteria?: string[] };
  conditions?: Array<{ id?: string; name?: string; criteria?: string[] }>;
};

const MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_IMAGE_B64 = 4_000_000;

const PLAIN = `말투: 중학생도 알아듣는 생활 과학. 전문 용어(대류, 복사, 단열재, 열전도율, 마찰계수 등)를 쓰지 말고, 누구나 겪어 본 경험으로 설명한다("따뜻한 공기는 위로, 찬 공기는 아래로 흘러요", "패딩이 따뜻한 건 솜 사이에 갇힌 공기 덕분이에요").`;

const CONDITIONS_SYSTEM = `너는 생활 문제를 과학 원리로 푸는 선생님이다. 재료를 고르기 전에, 이 문제가 풀리려면 "무엇이 어떻게 되어야 하는지"를 먼저 세운다.

순서(속으로): 문제의 원인을 짚는다 → 그 원인을 끊거나 피하는 서로 다른 방향을 떠올린다 → 실제로 효과가 큰 것 3~4개를 고른다.

각 방향(condition):
- name: 해결 방향 이름, 생활 언어 12자 안팎("찬 바람 길 막기", "공기를 가둬 감싸기", "찬 유리와 얼굴 사이 가리기").
- science: 왜 그렇게 하면 풀리는지 한 줄(45자 안팎), 경험으로 아는 말로.
- criteria: 이 방향이 제대로 되려면 만족해야 할 조건 2~3개, 각 20자 안팎, 눈으로 확인할 수 있게("바람이 안 비치는 촘촘한 면", "머리맡을 다 덮는 크기", "틈 없이 바닥까지 닿기").
- materials: 이 조건을 만족하는 흔한 물건 예 2~3개(부가 정보, 짧게).
- found: 아래 "찾은 물건" 중 criteria를 실제로 만족하는 것의 코드(s…). 성질이 안 맞으면(구멍 숭숭한 망사는 바람을 못 막음) 넣지 않는다. 없으면 [].

${PLAIN}
- 서로 다른 원리여야 한다(같은 방향의 변형 금지). 효과 큰 순서로.

JSON으로만 답한다:
{"conditions":[{"name":"...","science":"...","criteria":["..."],"materials":["..."],"found":["s2"]}]}`;

const EXPAND_SYSTEM = `너는 생각을 넓혀 주는 발명가다. 사용자가 고른 해결 방향(원리)을 다른 분야에서 이미 쓰고 있는 사례에서 빌려 와, 이 문제를 새롭게 푸는 관점 3개를 낸다.

각 관점:
- field: 빌려 오는 분야나 사례 10자 안팎("이글루", "펭귄 무리", "캠핑 침낭", "온실", "이중창", "한옥 문풍지" 등 — 동물·자연·옛 생활·다른 산업 골고루).
- borrow: 그 사례가 이 원리를 쓰는 방식 25자 안팎.
- idea: 그 방식을 이 문제에 옮긴 구체 아이디어 40자 안팎. 실제로 작동해야 한다.

${PLAIN}
- 셋은 서로 다른 분야. 뻔한 것 하나, 의외인 것 둘.

JSON으로만 답한다: {"angles":[{"field":"...","borrow":"...","idea":"..."}]}`;

const MATCH_SYSTEM = `해결 조건 목록과 찾은 물건 목록이 있다. 각 조건(id)마다 그 조건을 실제로 만족하는 물건 코드(s…)를 최대 3개 고른다. 성질이 안 맞으면 넣지 않는다(구멍 숭숭한 망사는 바람을 못 막고, 얇은 비닐은 볕을 못 막는다).
JSON으로만 답한다: {"found":{"c1":["s2"],"c2":[]}}`;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const strList = (v: unknown, max: number, len = 40) =>
  (Array.isArray(v) ? v : []).map(str).filter(Boolean).slice(0, max).map((s) => s.slice(0, len));
const parseJson = (content: string) => {
  const t = content.replace(/^```(?:json)?|```$/g, "").trim();
  return JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)) as Record<string, unknown>;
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
  const mode = body.mode ?? "conditions";
  const goal = str(body.goal);
  const items = (Array.isArray(body.items) ? body.items : [])
    .filter((x) => str(x?.ref) && str(x?.name))
    .slice(0, 60);
  const codeToRef = new Map<string, string>();
  const itemLines = items.map((it, i) => {
    const code = `s${i + 1}`;
    codeToRef.set(code, it.ref);
    return `- ${code} ${str(it.name)}${str(it.note) ? ` (${str(it.note)})` : ""}`;
  });
  const toRefs = (v: unknown) =>
    strList(v, 3)
      .map((c) => codeToRef.get(c.toLowerCase()))
      .filter((r): r is string => Boolean(r));

  const call = (system: string, user: string, image?: { mediaType: ImagePart["mediaType"]; data: string } | null) =>
    callLLM({
      provider: choice.provider,
      apiKey: choice.apiKey,
      model: modelFor(choice.provider, mode === "match" ? "lite" : "flash"),
      effort: "low",
      ...(mode === "match" ? { noThinking: true } : {}),
      temperature: mode === "expand" ? 0.8 : 0.4,
      messages: [
        { role: "system", content: system },
        image ? { role: "user", content: user, images: [image] } : { role: "user", content: user },
      ],
    });

  try {
    if (mode === "expand") {
      const c = body.condition ?? {};
      if (!str(c.name)) return NextResponse.json({ error: "condition is required" }, { status: 400 });
      const user = [
        goal ? `## 풀고 싶은 문제\n${goal}` : "",
        `## 해결 방향\n${str(c.name)} — ${str(c.science)}`,
        strList(c.criteria, 3).length ? `조건: ${strList(c.criteria, 3).join(" / ")}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      const parsed = parseJson(await call(EXPAND_SYSTEM, user));
      const angles = (Array.isArray(parsed.angles) ? parsed.angles : [])
        .map((raw) => {
          const o = (raw ?? {}) as Record<string, unknown>;
          return { field: str(o.field).slice(0, 16), borrow: str(o.borrow).slice(0, 40), idea: str(o.idea).slice(0, 70) };
        })
        .filter((a) => a.field && a.idea)
        .slice(0, 3);
      if (!angles.length) throw new Error("관점을 못 찾았어요");
      return NextResponse.json({ angles });
    }

    if (mode === "match") {
      const list = (Array.isArray(body.conditions) ? body.conditions : []).filter((c) => str(c?.id) && str(c?.name));
      if (!list.length || !items.length) return NextResponse.json({ found: {} });
      const user = [
        "## 해결 조건",
        ...list.map((c) => `- ${str(c.id)} ${str(c.name)}: ${strList(c.criteria, 3).join(" / ")}`),
        "\n## 찾은 물건",
        ...itemLines,
      ].join("\n");
      const parsed = parseJson(await call(MATCH_SYSTEM, user));
      const raw = (parsed.found ?? {}) as Record<string, unknown>;
      const found: Record<string, string[]> = {};
      for (const c of list) found[str(c.id)] = toRefs(raw[str(c.id)]);
      return NextResponse.json({ found });
    }

    // conditions
    if (!goal) {
      return NextResponse.json({ error: "하고 싶은 일(풀고 싶은 문제)을 먼저 정해 주세요." }, { status: 400 });
    }
    const conds = (Array.isArray(body.conds) ? body.conds : []).filter((c) => str(c?.kind) && str(c?.detail)).slice(0, 10);
    const tMedia = str(body.targetImage?.mediaType);
    const tData = str(body.targetImage?.data).replace(/^data:[^;]+;base64,/, "");
    const image =
      MEDIA_TYPES.has(tMedia) && tData && tData.length <= MAX_IMAGE_B64
        ? { mediaType: tMedia as ImagePart["mediaType"], data: tData }
        : null;
    const user = [
      `## 풀고 싶은 문제\n${goal}`,
      conds.length ? `\n## 그 자리 조건\n${conds.map((c) => `- ${str(c.kind)}: ${str(c.detail)}`).join("\n")}` : "",
      image ? "\n(첨부 사진은 문제가 일어나는 자리다. 원인 단서를 읽는 데 쓴다.)" : "",
      itemLines.length ? `\n## 찾은 물건 (found 판단용)\n${itemLines.join("\n")}` : "\n## 찾은 물건\n(아직 없음)",
    ].join("\n");
    const parsed = parseJson(await call(CONDITIONS_SYSTEM, user, image));
    const conditions: Condition[] = (Array.isArray(parsed.conditions) ? parsed.conditions : [])
      .map((raw, i) => {
        const o = (raw ?? {}) as Record<string, unknown>;
        return {
          id: `c${i + 1}`,
          name: str(o.name).slice(0, 20),
          science: str(o.science).slice(0, 80),
          criteria: strList(o.criteria, 3),
          materials: strList(o.materials, 3, 16),
          found: toRefs(o.found),
        };
      })
      .filter((c) => c.name && c.science)
      .slice(0, 4);
    if (!conditions.length) throw new Error("해결 조건을 세우지 못했어요. 다시 눌러 주세요.");
    return NextResponse.json({ conditions });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
