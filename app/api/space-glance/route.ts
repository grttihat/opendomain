import { NextResponse } from "next/server";
import { callLLM, pickProvider, type ImagePart } from "@/lib/llm";
import { modelFor } from "@/lib/constants";

export const runtime = "nodejs";

// 공간 모드 훑어보기: 사용자가 카메라를 움직이는 동안 작은 화면 한 장을
// 1~2초마다 보내, "여기 멈출 만한가"만 짧게 묻는다. 장면으로 남기지 않는다.
//  - material: 아이디어 재료가 될 만한 물건이 보임
//  - problem: 고칠 만한 불편의 단서(틈, 어두운 구석, 엉킨 전선…)가 보임
//  - box: 그 구간(0~1), hint: 화면에 띄울 짧은 말

const MAX_IMAGE_B64 = 600_000;
const MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

type Body = { image?: { mediaType?: string; data?: string }; goal?: string | null; seen?: string[] };

const SYSTEM = `너는 카메라를 들고 방을 둘러보는 사람 옆에서 "여기 멈춰 봐"를 외치는 조수다. 화면 한 장을 보고 멈출 가치가 있는지만 빨리 판단한다.

- material: 손으로 뭔가 만들거나 고치는 데 쓸 만한 물건(천, 끈, 판, 통, 집게, 상자, 가구 면 등)이 뚜렷하게 보이면 true. 휑한 벽·천장·바닥만, 흐릿한 화면, 사람만 보이면 false.
- problem: 이 자리 사람이 겪을 만한 불편의 단서(창 틈, 어두운 구석, 엉킨 전선, 넘치는 짐, 볕이 강한 창, 젖은 자리 등)가 보이면 true.
- box: 가장 볼 만한 구간 [x0,y0,x1,y1](왼쪽 위 0,0 ~ 오른쪽 아래 1,1). 둘 다 false면 null.
- hint: 그 구간을 가리키는 생활 언어 10자 안팎("책상 위 물건들", "창 아래 틈").
하고 싶은 일이 있으면 그 일에 쓸 만한 것 위주로 판단한다. 이미 본 것만 보이면 둘 다 false.

JSON으로만 답한다: {"material":true,"problem":false,"box":[0.2,0.3,0.7,0.8],"hint":"..."}`;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const unit = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : null);

export async function POST(req: Request) {
  const choice = pickProvider(req.headers.get("x-user-gemini-key"));
  if ("error" in choice) return NextResponse.json({ error: choice.error }, { status: 500 });
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const mediaType = str(body.image?.mediaType);
  const data = str(body.image?.data).replace(/^data:[^;]+;base64,/, "");
  if (!MEDIA_TYPES.has(mediaType) || !data) return NextResponse.json({ error: "화면이 필요해요." }, { status: 400 });
  if (data.length > MAX_IMAGE_B64) return NextResponse.json({ error: "화면이 너무 커요." }, { status: 413 });
  const goal = str(body.goal);
  const seen = (Array.isArray(body.seen) ? body.seen : []).map(str).filter(Boolean).slice(0, 30);
  const user = [
    goal ? `하고 싶은 일: ${goal}` : "하고 싶은 일: 아직 없음",
    seen.length ? `이미 본 것: ${seen.join(", ")}` : "",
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
      temperature: 0.1,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: user, images: [{ mediaType: mediaType as ImagePart["mediaType"], data }] },
      ],
    });
    const t = content.replace(/^```(?:json)?|```$/g, "").trim();
    const o = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)) as Record<string, unknown>;
    const material = o.material === true;
    const problem = o.problem === true;
    let box: [number, number, number, number] | null = null;
    if (Array.isArray(o.box) && o.box.length === 4) {
      const b = o.box.map(unit);
      if (b.every((v) => v !== null)) {
        const [x0, y0, x1, y1] = b as number[];
        if (x1 - x0 > 0.05 && y1 - y0 > 0.05) box = [x0, y0, x1, y1];
      }
    }
    return NextResponse.json({ material, problem, box: material || problem ? box : null, hint: str(o.hint).slice(0, 16) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
