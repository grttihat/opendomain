import { NextResponse } from "next/server";
import { callLLM, pickProvider } from "@/lib/llm";
import {
  verifySystemPrompt,
  verifyUserPrompt,
  type VerifyReport,
  type Feasibility,
  type RequirementPart,
  type RequirementTier,
  kRequirementTiers,
} from "@/lib/verify";
import { modelFor, type BigCategory } from "@/lib/constants";
import { lensPromptFragment, type SelectedLens } from "@/lib/lenses";

export const runtime = "nodejs";

type Body = {
  parentAxis?: string;
  parentPrinciple?: string;
  rootTopic?: string;
  bigCategory?: BigCategory;
  lens?: SelectedLens | null;
  userContext?: string;
};

const asStringArray = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.filter((s): s is string => typeof s === "string").map((s) => s.trim()).filter(Boolean)
    : [];

function parseVerifyReport(content: string): VerifyReport {
  const parsed = JSON.parse(content) as {
    target?: string;
    baselineProduct?: string;
    baselineLimitation?: string;
    requirements?: Array<{
      id?: string;
      tier?: string;
      name?: string;
      description?: string;
      needs?: unknown;
      provides?: unknown;
      // Backwards-tolerant: accept inputs/outputs from older model outputs.
      inputs?: unknown;
      outputs?: unknown;
      feasibility?: string;
      rationale?: string;
      substituteDirections?: unknown;
      conflictingNeed?: string;
      resolvedGoal?: string;
      recommendedDomain?: string;
      recommendedSolution?: string;
    }>;
    edges?: Array<{ fromId?: string; toId?: string; token?: string }>;
    danglingNeeds?: Array<{ requirementId?: string; token?: string }>;
    // Backwards-tolerant alias.
    danglingInputs?: Array<{ requirementId?: string; token?: string }>;
  };

  const allowedFeasibility = new Set<Feasibility>([
    "feasible",
    "infeasible",
    "unknown",
  ]);
  const allowedTier = new Set<RequirementTier>(kRequirementTiers);

  const requirements: RequirementPart[] = (parsed.requirements ?? [])
    .map((r, idx) => {
      const feasibility: Feasibility = allowedFeasibility.has(
        r?.feasibility as Feasibility,
      )
        ? (r?.feasibility as Feasibility)
        : "unknown";
      const tier: RequirementTier = allowedTier.has(r?.tier as RequirementTier)
        ? (r?.tier as RequirementTier)
        : "결합";
      const subs = asStringArray(r?.substituteDirections);
      const needs = asStringArray(r?.needs);
      const provides = asStringArray(r?.provides);
      const conflicting = (r?.conflictingNeed ?? "").trim();
      const resolved = (r?.resolvedGoal ?? "").trim();
      const recDomain = (r?.recommendedDomain ?? "").trim();
      const recSolution = (r?.recommendedSolution ?? "").trim();
      return {
        id:
          (r?.id ?? String.fromCharCode(65 + idx)).trim() ||
          String.fromCharCode(65 + idx),
        tier,
        name: (r?.name ?? "").trim(),
        description: (r?.description ?? "").trim(),
        needs: needs.length ? needs : asStringArray(r?.inputs),
        provides: provides.length ? provides : asStringArray(r?.outputs),
        feasibility,
        rationale: (r?.rationale ?? "").trim(),
        substituteDirections:
          feasibility === "infeasible" && subs.length ? subs : undefined,
        conflictingNeed:
          feasibility === "infeasible" && conflicting ? conflicting : undefined,
        resolvedGoal:
          feasibility === "infeasible" && resolved ? resolved : undefined,
        recommendedDomain: recDomain || undefined,
        recommendedSolution: recSolution || undefined,
      };
    })
    .filter((r) => r.name && r.description);

  const validIds = new Set(requirements.map((r) => r.id));

  const edges = (parsed.edges ?? [])
    .map((e) => ({
      fromId: (e?.fromId ?? "").trim(),
      toId: (e?.toId ?? "").trim(),
      token: (e?.token ?? "").trim(),
    }))
    .filter((e) => e.fromId && e.toId && e.token)
    .filter((e) => validIds.has(e.fromId) && validIds.has(e.toId));

  const rawDangling = parsed.danglingNeeds ?? parsed.danglingInputs ?? [];
  const danglingNeeds = rawDangling
    .map((d) => ({
      requirementId: (d?.requirementId ?? "").trim(),
      token: (d?.token ?? "").trim(),
    }))
    .filter((d) => d.requirementId && d.token)
    .filter((d) => validIds.has(d.requirementId));

  const baselineProduct = (parsed.baselineProduct ?? "").trim();
  const baselineLimitation = (parsed.baselineLimitation ?? "").trim();

  return {
    target: (parsed.target ?? "").trim(),
    baselineProduct: baselineProduct || undefined,
    baselineLimitation: baselineLimitation || undefined,
    requirements,
    edges,
    danglingNeeds,
  };
}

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

  const parentAxis = body.parentAxis?.trim();
  const parentPrinciple = body.parentPrinciple?.trim();
  if (!parentAxis || !parentPrinciple) {
    return NextResponse.json(
      { error: "parentAxis and parentPrinciple are required" },
      { status: 400 },
    );
  }

  const lensFrag = lensPromptFragment(body.lens ?? null);
  const system = `${verifySystemPrompt()}${lensFrag ? `\n\n${lensFrag}` : ""}`;
  const user = verifyUserPrompt(
    parentAxis,
    parentPrinciple,
    body.rootTopic,
    body.userContext,
  );

  try {
    const content = await callLLM({
      provider: choice.provider,
      apiKey: choice.apiKey,
      model: modelFor(choice.provider, "flash"),
      fewShotKey: "verify-facet",
      temperature: 0.5,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    });
    const report = parseVerifyReport(content);
    return NextResponse.json({ report });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
