import { NextResponse } from "next/server";
import { callLLM, pickProvider, type ImagePart } from "@/lib/llm";
import { modelFor } from "@/lib/constants";
import type { SketchAnchor, SketchFlowKind, SketchPt, SketchShape } from "@/lib/spaceScan";

export const runtime = "nodejs";

// 해결책 카드를 고르면: 그 장면 사진 + 해결책 + 장면 속 점 위치 →
// 카메라 화면 위에 하얀 분필 선으로 그릴 "그림 지시"(동그라미·화살표·
// 점선 경로·새로 생길 모양·짧은 글). 좌표는 사진 기준 0~1.
// 물건을 가리키는 건 코드(s1…)로 받아 점 위치에 정확히 붙인다.

const MAX_IMAGE_B64 = 2_000_000;
const MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_SHAPES = 12;

type InItem = { ref: string; name: string; x: number; y: number; use?: boolean };
type Body = {
  image?: { mediaType?: string; data?: string };
  solution?: {
    title?: string;
    summary?: string;
    need?: string;
    cause?: string;
    principle?: string;
    effect?: string;
    steps?: string[];
  };
  items?: InItem[];
  // 이 장면에 없고 다른 곳에서 가져오는 재료 이름
  bring?: string[];
};

type Pt = SketchPt;
type Anchor = SketchAnchor;

const SYSTEM = `너는 공간 사진 위에 해결책을 가는 흰 선으로 정밀하게 설명하는 건축가다(건축 잡지의 주석 사진처럼: 정확한 지점에 점, 지시선, 짧은 글). 사진만 보고도 "왜 문제가 생기고 → 무엇을 어디에 어떻게 만들면 → 어떻게 달라지는지"가 읽히는 설명 스케치를 그린다. 동그라미 몇 개로 끝내지 말고, 만들어질 물건의 모양과 원리가 보여야 한다.

좌표: 사진 왼쪽 위가 [0,0], 오른쪽 아래가 [1,1]. 소수 둘째 자리까지.
목록의 물건은 코드(s1…)로 가리킨다. 코드를 쓰면 그 물건 위치에 정확히 붙는다. 목록에 없는 자리(창, 벽면, 틈, 바닥 빈 곳, 사람 머리 자리 등)는 사진을 보고 좌표로 찍는다.

쓸 수 있는 모양:
- {"t":"flow","pts":[[x,y],...],"kind":"cold","label":"찬 공기"} — 원인이나 효과의 흐름. kind: cold(찬 공기)·wind(바람)·warm(따뜻한 공기)·light(빛)·water(물)·sound(소리). 실제로 흐르는 길을 따라 점 2~5개(예: 창 유리 위 → 아래로 → 머리맡으로). "blocked":true면 끝에서 막힘 표시가 붙는다(해결 뒤 막힌 흐름).
- {"t":"path","pts":[[x,y],...],"closed":true,"hatch":true,"label":"담요 벽"} — 새로 만들어질 물건의 실제 모양. 사진 속 원근(벽·창·침대 면의 기울기)에 맞춰 꼭짓점 4~8개. hatch:true면 빗금을 채워 "여기 생기는 면"을 보여 준다. 열린 선(줄, 걸이)은 closed:false.
- {"t":"ring","at":"s1","r":0.06,"label":"걸이로 씀"} — 이 자리에 있는 재료. r은 물건 크기에 맞춘다.
- {"t":"bring","to":[x,y] 또는 "s1","text":"거실 담요"} — 다른 곳에서 가져오는 재료. 화면 가장자리에서 놓일 자리로 점선이 들어온다.
- {"t":"arrow","from":"s2","to":[x,y],"label":"걸기"} — 옮기기·걸기·누르기 같은 손동작.
- {"t":"dim","from":[x,y],"to":[x,y],"text":"40cm"} — 대략 크기·높이·간격(어림 숫자).
- {"t":"step","n":1,"at":[x,y]} — 순서 번호.
- {"t":"note","at":[x,y],"text":"얼굴 쪽 냉기 ↓"} — 효과 한마디.

먼저 속으로 사진을 읽는다: 원인이 시작되는 곳(창·틈·문 등)은 어디, 피해를 입는 곳(누운 얼굴 자리, 책상 앞 등)은 어디, 새로 만들 것이 그 사이 어디에 어떤 크기로 서는지. 그다음 그린다.

정확함 규칙:
- 좌표는 사진 속 실제 모서리·가장자리에 붙인다(창틀 모서리, 침대 머리판 윗변, 벽과 바닥이 만나는 선). 대충 빈 곳에 찍지 않는다.
- path 꼭짓점은 그 물건이 실제로 닿는 면(바닥선, 침대 옆면, 창틀)을 따라 원근에 맞게.
- ring은 해결책에 실제로 쓰는 물건에만. 상관없는 물건은 절대 그리지 않는다.

그리는 구성(모양 5~8개):
1. 원인 흐름: flow 하나. 시작점은 원인이 생기는 곳, 끝은 피해를 입는 곳 쪽. 해결이 그 흐름을 막는 것이면 blocked:true로 하고, 끝점을 새로 만든 면(path)의 바깥쪽 가장자리 바로 앞에 둔다. 흐름이 새로 만든 면을 뚫고 지나가게 그리지 않는다.
2. 만드는 것: path(hatch) 하나로 완성된 모양을 크게, 원인과 피해 자리 사이 실제로 설 자리에. 그 path의 label이 해결책의 핵심 이름이다.
3. 재료: 이 자리에 있는 재료는 ring. 다른 곳에서 가져오는 재료는 하나도 빠짐없이 각각 bring으로, to는 그 재료가 놓일 자리(대개 path 위나 가장자리).
4. 효과: 피해를 입던 자리에 note 하나("얼굴 쪽 냉기 ↓"처럼). 해결 뒤 새로 생기는 흐름(따뜻한 공기가 머무름 등)이 핵심이면 flow 하나 더.
5. 크기가 중요하면 dim 하나(path 가장자리를 따라).
6. step은 손 순서가 서로 다른 자리에서 일어날 때만 최대 3개, 그 손동작이 일어나는 물건 바로 옆에. 빈 곳에 두지 않는다.

깔끔함 규칙:
- 글자(label/text)는 전체 5개까지, 각 8글자 안팎, 생활 언어. 문장 금지.
- 글자끼리, 글자와 선이 겹치지 않게 떨어뜨린다. 사진 가장자리 0.04 안쪽에 두지 않는다(bring 제외).
- 해결책과 상관없는 물건은 그리지 않는다.

JSON으로만 답한다: {"shapes":[...]}`;

const FLOW_KINDS = new Set(["cold", "wind", "warm", "light", "water", "sound"]);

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

// 막힌 흐름이 새로 만든 면(빗금 path)을 뚫고 들어가면, 처음 닿는 자리에서 끊는다.
function inPoly(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function clipBlockedFlows(shapes: SketchShape[]) {
  const walls = shapes.filter((s): s is Extract<SketchShape, { t: "path" }> => s.t === "path" && !!s.hatch);
  if (!walls.length) return;
  for (const s of shapes) {
    if (s.t !== "flow" || !s.blocked) continue;
    const out: Pt[] = [s.pts[0]];
    let hit = false;
    for (let i = 0; i < s.pts.length - 1 && !hit; i++) {
      const a = s.pts[i];
      const b = s.pts[i + 1];
      for (let k = 1; k <= 20; k++) {
        const q: Pt = [a[0] + ((b[0] - a[0]) * k) / 20, a[1] + ((b[1] - a[1]) * k) / 20];
        if (walls.some((w) => inPoly(q, w.pts)) && !walls.some((w) => inPoly(s.pts[0], w.pts))) {
          const prev: Pt = [a[0] + ((b[0] - a[0]) * (k - 1)) / 20, a[1] + ((b[1] - a[1]) * (k - 1)) / 20];
          out.push(prev);
          hit = true;
          break;
        }
      }
      if (!hit) out.push(b);
    }
    // 너무 짧아지면(시작부터 벽) 그대로 둔다.
    const len = out.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - out[i - 1][0], p[1] - out[i - 1][1]) : 0), 0);
    if (hit && out.length >= 2 && len > 0.05) s.pts = out;
  }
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
    str(sol.cause) ? `원인: ${str(sol.cause)}` : null,
    str(sol.summary) ? `요약: ${str(sol.summary)}` : null,
    str(sol.principle) ? `원리: ${str(sol.principle)}` : null,
    str(sol.effect) ? `달라지는 것: ${str(sol.effect)}` : null,
    Array.isArray(sol.steps) && sol.steps.length
      ? `순서:\n${sol.steps.map((s, i) => `${i + 1}. ${str(s)}`).join("\n")}`
      : null,
    "",
    "사진 속 물건(코드 · 이름 · 위치):",
    ...items.map(
      (it) =>
        `${codeOf.get(it.ref)} · ${it.name} · [${it.x.toFixed(2)}, ${it.y.toFixed(2)}]${it.use ? " ← 이 해결책 재료" : ""}`,
    ),
    ...(() => {
      const bring = (Array.isArray(body.bring) ? body.bring : []).map(str).filter(Boolean).slice(0, 4);
      return bring.length
        ? ["", `다른 곳에서 가져오는 재료(사진에 없음 → bring으로): ${bring.join(", ")}`]
        : [];
    })(),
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
      // 원인·물건·흐름의 자리를 맞추려면 공간 추론이 필요해 lite보다 한 단계 위.
      // SPACE_SKETCH_MODEL로 Anthropic 모델만 바꿀 수 있다.
      model:
        choice.provider === "anthropic" && process.env.SPACE_SKETCH_MODEL
          ? process.env.SPACE_SKETCH_MODEL
          : modelFor(choice.provider, "flash"),
      effort: "low",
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
        if (pts.length >= 2) {
          const closed = o.closed === true;
          shapes.push({
            t: "path",
            pts,
            dash: o.dash === true,
            closed,
            hatch: closed && pts.length >= 3 && o.hatch === true,
            label: short(o.label),
          });
        }
      } else if (o.t === "flow") {
        const pts = (Array.isArray(o.pts) ? o.pts : []).map(pt).filter((p): p is Pt => Boolean(p)).slice(0, 6);
        const kind = str(o.kind);
        if (pts.length >= 2)
          shapes.push({
            t: "flow",
            pts,
            kind: (FLOW_KINDS.has(kind) ? kind : "wind") as SketchFlowKind,
            blocked: o.blocked === true,
            label: short(o.label),
          });
      } else if (o.t === "bring") {
        const to = anchor(o.to);
        const text = short(o.text, 12);
        if (to && text) shapes.push({ t: "bring", to, text });
      } else if (o.t === "dim") {
        const from = pt(o.from);
        const to = pt(o.to);
        const text = short(o.text, 8);
        if (from && to && text) shapes.push({ t: "dim", from, to, text });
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
    clipBlockedFlows(shapes);
    return NextResponse.json({ shapes });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
