import { NextResponse } from "next/server";
import { callLLM, pickProvider, type ImagePart } from "@/lib/llm";
import { modelFor } from "@/lib/constants";
import type { SketchAnchor, SketchPt, SketchShape } from "@/lib/spaceScan";

export const runtime = "nodejs";

// 해결책 카드를 고르면: 그 장면 사진 + 해결책 + 장면 속 점 위치 →
// 카메라 화면 위에 하얀 분필 선으로 그릴 "그림 지시"(동그라미·화살표·
// 점선 경로·새로 생길 모양·짧은 글). 좌표는 사진 기준 0~1.
// 물건을 가리키는 건 코드(s1…)로 받아 점 위치에 정확히 붙인다.

const MAX_IMAGE_B64 = 2_000_000;
const MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_SHAPES = 9;

type InItem = { ref: string; name: string; x: number; y: number; use?: boolean };
type Body = {
  image?: { mediaType?: string; data?: string };
  solution?: { title?: string; summary?: string; need?: string; steps?: string[] };
  items?: InItem[];
};

type Pt = SketchPt;
type Anchor = SketchAnchor;

const SYSTEM = `너는 공간 사진 위에 아이디어를 하얀 분필로 스케치하는 디자이너다. 건축가가 사진 위에 손으로 주석을 다는 것처럼, 이 해결책이 "이 자리에서 어떻게 생기는지"를 한눈에 보이게 그린다.

좌표: 사진 왼쪽 위가 [0,0], 오른쪽 아래가 [1,1]. 소수 둘째 자리까지.
목록의 물건은 코드(s1…)로 가리킨다. 코드를 쓰면 그 물건 위치에 정확히 붙는다. 목록에 없는 자리(벽면, 창 위, 바닥 빈 곳 등)는 사진을 보고 좌표로 찍는다.

쓸 수 있는 모양:
- {"t":"ring","at":"s1","label":"케이블 고리"} — 쓰는 물건을 손그림 동그라미로. r(반지름, 0.03~0.15)로 크기를 사진 속 물건 크기에 맞춘다.
- {"t":"arrow","from":"s2","to":"s1","label":"걸기"} — 옮기기·연결·흐름(빛, 바람, 물, 소리의 방향). dash:true면 움직임.
- {"t":"path","pts":[[x,y],...],"closed":true,"label":"종이 가리개"} — 새로 생길 것의 윤곽. 사진 속 원근(벽·창·책상 면의 기울기)에 맞춰 꼭짓점을 찍는다. 열린 선은 closed:false. dash:true면 아직 없는 것/임시.
- {"t":"note","at":[x,y],"text":"햇빛 ↓ 30%"} — 효과나 치수를 짧게.
- {"t":"step","n":1,"at":"s2"} — 순서 번호. 단계가 일어나는 자리에.

규칙 — 깔끔함이 제일 중요하다. 한눈에 읽혀야 한다.
- 모양 4~7개. 핵심 재료는 ring(재료가 서로 가까우면 가장 중요한 2개만). 완성된 모습은 path로 하나.
- 글자(label/text)는 전체에서 4개까지만. 10글자 이내, 생활 언어, 문장 금지. ring에 이미 물건 이름이 보이면 label은 이름 대신 "하는 일"을 쓴다("고리로 씀").
- step은 단계가 서로 떨어진 자리에서 일어날 때만, 최대 3개. ring과 같은 물건이면 넣지 않는다.
- 글자끼리 겹치지 않게 서로 떨어뜨린다. 사진 가장자리(0.03 안쪽)에 붙이지 않는다.
- 해결책과 상관없는 물건은 그리지 않는다.

JSON으로만 답한다: {"shapes":[...]}`;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const pt = (v: unknown): Pt | null => {
  if (!Array.isArray(v) || v.length < 2) return null;
  const x = num(v[0]);
  const y = num(v[1]);
  return x === null || y === null ? null : [clamp01(x), clamp01(y)];
};
const short = (v: unknown, n = 14) => str(v).slice(0, n) || undefined;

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
  const mediaType = str(body.image?.mediaType);
  const data = str(body.image?.data).replace(/^data:[^;]+;base64,/, "");
  if (!MEDIA_TYPES.has(mediaType) || !data || data.length > MAX_IMAGE_B64) {
    return NextResponse.json({ error: "사진 형식이나 크기가 맞지 않아요." }, { status: 400 });
  }
  const sol = body.solution ?? {};
  const title = str(sol.title);
  if (!title) {
    return NextResponse.json({ error: "solution is required" }, { status: 400 });
  }
  const items = (Array.isArray(body.items) ? body.items : [])
    .filter((it) => str(it?.ref) && str(it?.name) && num(it.x) !== null && num(it.y) !== null)
    .slice(0, 40);
  // ref ↔ 짧은 코드
  const codeOf = new Map<string, string>();
  const refOf = new Map<string, string>();
  items.forEach((it, i) => {
    const code = `s${i + 1}`;
    codeOf.set(it.ref, code);
    refOf.set(code, it.ref);
  });

  const user = [
    `해결책: ${title}`,
    str(sol.need) ? `이럴 때: ${str(sol.need)}` : null,
    str(sol.summary) ? `요약: ${str(sol.summary)}` : null,
    Array.isArray(sol.steps) && sol.steps.length
      ? `순서:\n${sol.steps.map((s, i) => `${i + 1}. ${str(s)}`).join("\n")}`
      : null,
    "",
    "사진 속 물건(코드 · 이름 · 위치):",
    ...items.map(
      (it) =>
        `${codeOf.get(it.ref)} · ${it.name} · [${it.x.toFixed(2)}, ${it.y.toFixed(2)}]${it.use ? " ← 이 해결책 재료" : ""}`,
    ),
  ]
    .filter((x) => x !== null)
    .join("\n");

  const anchor = (v: unknown): Anchor | null => {
    if (typeof v === "string") return refOf.get(v.trim()) ?? null;
    return pt(v);
  };

  try {
    const content = await callLLM({
      provider: choice.provider,
      apiKey: choice.apiKey,
      model: modelFor(choice.provider, "lite"),
      effort: "low",
      noThinking: true,
      temperature: 0.4,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: user, images: [{ mediaType: mediaType as ImagePart["mediaType"], data }] },
      ],
    });
    const json = content.replace(/^```(?:json)?|```$/g, "").trim();
    const parsed = JSON.parse(json.slice(json.indexOf("{"), json.lastIndexOf("}") + 1)) as {
      shapes?: unknown[];
    };
    const shapes: SketchShape[] = [];
    for (const raw of Array.isArray(parsed.shapes) ? parsed.shapes : []) {
      if (!raw || typeof raw !== "object") continue;
      const o = raw as Record<string, unknown>;
      if (o.t === "ring") {
        const at = anchor(o.at);
        const r = num(o.r);
        if (at) shapes.push({ t: "ring", at, r: r ? Math.min(0.2, Math.max(0.02, r)) : undefined, label: short(o.label) });
      } else if (o.t === "arrow") {
        const from = anchor(o.from);
        const to = anchor(o.to);
        if (from && to) shapes.push({ t: "arrow", from, to, label: short(o.label), dash: o.dash === true });
      } else if (o.t === "path") {
        const pts = (Array.isArray(o.pts) ? o.pts : []).map(pt).filter((p): p is Pt => Boolean(p)).slice(0, 12);
        if (pts.length >= 2)
          shapes.push({ t: "path", pts, dash: o.dash === true, closed: o.closed === true, label: short(o.label) });
      } else if (o.t === "note") {
        const at = pt(o.at);
        const text = short(o.text, 16);
        if (at && text) shapes.push({ t: "note", at, text });
      } else if (o.t === "step") {
        const at = anchor(o.at);
        const n = num(o.n);
        if (at && n) shapes.push({ t: "step", n: Math.round(n), at });
      }
      if (shapes.length >= MAX_SHAPES) break;
    }
    if (!shapes.length) throw new Error("그림을 못 만들었어요");
    return NextResponse.json({ shapes });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
