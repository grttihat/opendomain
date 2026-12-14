import { NextResponse } from "next/server";
import { formatUserContext } from "@/lib/tuner";
import { callLLM, parseCombinedIdeasJson, pickProvider } from "@/lib/llm";
import { combineSystemPrompt } from "@/lib/prompts";
import { chipKindLabel, modelFor, type ChipKind } from "@/lib/constants";
import type { SelectedLens } from "@/lib/lenses";

export const runtime = "nodejs";

type Facet = { axis: string; principle: string };

type Body = {
  topicText?: string;
  topicFacets?: Facet[];
  chipKind?: ChipKind | null;
  chipText?: string | null;
  chipFacets?: Facet[];
  chipCategory?: string | null;
  chipReason?: string | null;
  lens?: SelectedLens | null;
  directionLabel?: string | null;
  resultType?: string | null;
  userContext?: string | null;
  // 작업대 조각 — 있으면 주제 facet/칩 대신 이 조각들을 모두 결합한다.
  pieces?: { label: string; name: string; text: string }[];
};

export async function POST(req: Request) {
  const userGeminiKey = req.headers.get("x-user-gemini-key");
  const choice = pickProvider(userGeminiKey);
  if ("error" in choice) {
    return NextResponse.json({ error: choice.error }, { status: 500 });
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const topicText = body.topicText?.trim();
  const topicFacets = body.topicFacets ?? [];
  const chipFacets = body.chipFacets ?? [];
  if (!topicText) {
    return NextResponse.json({ error: "topicText required" }, { status: 400 });
  }
  const pieces = (body.pieces ?? []).filter((p) => p?.name?.trim());
  if (
    pieces.length < 2 &&
    topicFacets.length === 0 &&
    chipFacets.length === 0 &&
    !body.chipText
  ) {
    return NextResponse.json(
      { error: "at least one topic facet or chip is required" },
      { status: 400 },
    );
  }

  const lines: string[] = [];
  lines.push(`## 주제\n- ${topicText}`);
  if (pieces.length >= 2) {
    lines.push(`\n## 작업대 조각 (${pieces.length}개 — 모두 결합)`);
    for (const p of pieces) {
      lines.push(`- [${p.label}] **${p.name}**${p.text?.trim() ? `: ${p.text.trim()}` : ""}`);
    }
    lines.push(
      `5가지 후보 각각이 위 조각을 **모두** 함께 써야 한다. 어느 하나만 쓰거나 나열만 하지 말고, 조각들이 맞물려 하나의 작동 방식이 되게 하라.`,
    );
  } else if (topicFacets.length > 0) {
    lines.push(`\n## 주제 분해 축 (선택된 원리)`);
    for (const f of topicFacets) {
      lines.push(`- **${f.axis}**: ${f.principle}`);
    }
    lines.push(`위 원리를 5가지 후보 각각 안에서 서로 다른 방식으로 작동시켜라.`);
  }
  if (body.chipText) {
    const kindLabel = body.chipKind
      ? chipKindLabel[body.chipKind]
      : body.chipCategory ?? "";
    lines.push(`\n## 칩 — ${kindLabel} · ${body.chipText}`);
    if (body.chipReason) lines.push(`- 이유: ${body.chipReason}`);
    if (chipFacets.length > 0) {
      lines.push(`\n### 칩 분해 축 (선택된 원리)`);
      for (const f of chipFacets) {
        lines.push(`- **${f.axis}**: ${f.principle}`);
      }
      lines.push(`위 축 원리를 5가지 후보 각각에 서로 다른 각도로 이식하라.`);
    } else {
      lines.push(`이 칩의 핵심 메커니즘을 5가지 후보 각각에 서로 다른 각도로 이식하라.`);
    }
  }

  if (body.lens) {
    const scholar = body.lens.scholar ? ` · ${body.lens.scholar}` : "";
    lines.push(`\n## 적용 렌즈\n- ${body.lens.discipline}${scholar}`);
  }

  if (body.directionLabel?.trim()) {
    lines.push(`\n## 사고 방향\n- ${body.directionLabel.trim()} — 5가지 후보 모두 이 방향의 사고로 만든다.`);
  }
  if (body.resultType?.trim()) {
    lines.push(`\n## 실행 결과 형태\n- ${body.resultType.trim()} — 5가지 후보 모두 이 형태의 결과물(무엇을 만들지)로 쓴다.`);
  }

  if (body.userContext?.trim()) {
    lines.push(`\n${formatUserContext(body.userContext)}`);
  }

  lines.push(`\n## 출력\n반드시 "ideas" 배열에 5개의 짧은 후보를 담아라.`);

  const system = combineSystemPrompt(body.lens);
  const user = lines.join("\n");

  try {
    const content = await callLLM({
      provider: choice.provider,
      apiKey: choice.apiKey,
      model: modelFor(choice.provider, "flash"),
      fewShotKey: "combine",
      temperature: 0.8,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    });
    const ideas = parseCombinedIdeasJson(content);
    return NextResponse.json({ ideas });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
