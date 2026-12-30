"use client";

import { Fragment, useState } from "react";
import { principleKey, useIdea } from "../state/IdeaContext";
import { directionsForAxis, kBuiltinDirections } from "@/lib/directions";
import { AUTO_LENS, kBuiltinLenses, type SelectedLens } from "@/lib/lenses";
import { kBigCategories, type BigCategory } from "@/lib/constants";
import { apiPath } from "@/lib/apiPath";

// 받침 있는 말 뒤엔 "으로", 없거나 ㄹ 받침이면 "로".
export function ro(word: string): string {
  const ch = word.charCodeAt(word.length - 1) - 0xac00;
  if (ch < 0 || ch > 11171) return "로";
  const jong = ch % 28;
  return jong === 0 || jong === 8 ? "로" : "으로";
}

function has<T extends object>(o: T, k: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, k);
}

type BlockKey = "direction" | "lens" | "result";

// 블록 주인: 없으면 자동(점선, AI만 바꿈) · mine = 사용자가 고름(실선, AI가 안 바꿈)
// · ai = AI가 바꿈(AI 몫 그대로). 분해 실행이 facet 설정을 매번 써넣기 때문에
// "누가 골랐나"는 따로 기억한다.
const OWNER_KEY = "p-row-owner-v1";
type Owner = "mine" | "ai";
function readOwners(): Record<string, Owner> {
  try {
    return JSON.parse(localStorage.getItem(OWNER_KEY) ?? "{}") as Record<string, Owner>;
  } catch {
    return {};
  }
}
function writeOwner(k: string, v: Owner) {
  try {
    const o = readOwners();
    o[k] = v;
    localStorage.setItem(OWNER_KEY, JSON.stringify(o));
  } catch {}
}

// P줄: 고른 카드 아래 = 이 카드의 레시피. 주제 + 렌즈 + 사고방향 + 실행결과 블록.
// 블록을 누르면 그 칩 줄만 열리고, 칩을 고르면 곧바로 다음 판을 쪼갠다.
// 점선은 자동(AI가 채움), 실선은 내가 고른 것. "AI가 다음 판"은 점선 블록 하나만 바꾼다.
export default function CardController({
  axis,
  name,
  text,
  title,
  pieceLabel,
}: {
  axis: string;
  // "축 전체"면 축 카드, 아니면 세부 카드(경로 "a>b")
  name: string;
  text: string;
  title: string;
  pieceLabel: string;
}) {
  const {
    customDirections,
    customLenses,
    customResultTypes,
    topicDirectionId,
    selectedLens,
    topicResultType,
    facetDirection,
    facetLens,
    facetResultType,
    setFacetDirection,
    setFacetLens,
    setFacetResultType,
    principleDirection,
    principleLens,
    principleResultType,
    setPrincipleDirection,
    setPrincipleLens,
    setPrincipleResultType,
    principleVerifyLens,
    runDecomposeFacet,
    runDecomposeSubFacet,
    runVerifyFacet,
    markPrincipleExpanded,
    facetStatus,
    subFacetDerivedStatus,
    verifyDerivedStatus,
    workbench,
    toggleWorkbenchPiece,
    addMemo,
    axisFacetGens,
    subFacetDerived,
    decomposition,
    apiHeaders,
  } = useIdea();
  const [sel, setSel] = useState<BlockKey | null>(null);
  const [memoDone, setMemoDone] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [owners, setOwners] = useState<Record<string, Owner>>(() => readOwners());
  const isAxis = name === "축 전체";
  const pk = principleKey(axis, name);
  const ownerOf = (k: BlockKey): Owner | undefined => owners[`${pk}::${k}`];
  const setOwner = (k: BlockKey, v: Owner) => {
    writeOwner(`${pk}::${k}`, v);
    setOwners((o) => ({ ...o, [`${pk}::${k}`]: v }));
  };

  const direction = isAxis
    ? facetDirection[axis] ?? topicDirectionId
    : principleDirection[pk] ?? facetDirection[axis] ?? topicDirectionId;
  const lens: SelectedLens | null = isAxis
    ? has(facetLens, axis)
      ? facetLens[axis]
      : selectedLens ?? null
    : has(principleLens, pk)
      ? principleLens[pk]
      : has(facetLens, axis)
        ? facetLens[axis]
        : selectedLens ?? null;
  const resultType: BigCategory | null = isAxis
    ? has(facetResultType, axis)
      ? facetResultType[axis]
      : topicResultType ?? null
    : has(principleResultType, pk)
      ? principleResultType[pk]
      : has(facetResultType, axis)
        ? facetResultType[axis]
        : topicResultType ?? null;

  const setDirection = (id: string) =>
    isAxis ? setFacetDirection(axis, id) : setPrincipleDirection(pk, id);
  const setLens = (l: SelectedLens | null) =>
    isAxis ? setFacetLens(axis, l) : setPrincipleLens(pk, l);
  const setResult = (rt: BigCategory | null) =>
    isAxis ? setFacetResultType(axis, rt) : setPrincipleResultType(pk, rt);

  const allDirections = [...kBuiltinDirections, ...customDirections];
  const dirLabel = allDirections.find((d) => d.id === direction)?.label ?? direction;
  const lensName = lens ? lens.discipline : "없음";
  const resultName = resultType ?? "인사이트";

  const gens = isAxis ? axisFacetGens[axis] ?? [] : subFacetDerived[pk] ?? [];
  const round = gens.length;

  const decomposing = isAxis
    ? facetStatus[axis] === "loading"
    : Object.entries(subFacetDerivedStatus).some(
        ([k, s]) => s === "loading" && k.startsWith(`${pk}::`),
      );
  const proving = Object.entries(verifyDerivedStatus).some(
    ([k, s]) => s === "loading" && k.startsWith(`${pk}::`),
  );

  const pieceId = `facet::${axis}::${name}`;
  const onBench = workbench.some((p) => p.id === pieceId);
  const benchFull = !onBench && workbench.length >= 5;

  const runWith = (d: string, l: SelectedLens | null, r: BigCategory | null) => {
    if (isAxis) {
      void runDecomposeFacet(axis, d, l, r);
    } else {
      markPrincipleExpanded(pk);
      void runDecomposeSubFacet(axis, name, text, d, l, r);
    }
  };
  const runProof = () => {
    if (!isAxis) markPrincipleExpanded(pk);
    void runVerifyFacet(axis, name, text, principleVerifyLens[pk] ?? null);
  };

  const directions = directionsForAxis("decompose", customDirections);
  const lenses: Array<{ key: string; label: string; value: SelectedLens | null }> = [
    { key: "none", label: "없음", value: null },
    { key: "auto", label: "자동", value: AUTO_LENS },
    ...customLenses.map((l) => ({
      key: `c-${l.discipline}`,
      label: l.discipline,
      value: { discipline: l.discipline, scholar: null, isCustom: true },
    })),
    ...kBuiltinLenses.map((l) => ({
      key: `b-${l.discipline}`,
      label: l.discipline,
      value: { discipline: l.discipline, scholar: null },
    })),
  ];
  const results: Array<BigCategory | null> = [
    null,
    ...kBigCategories,
    ...(customResultTypes as BigCategory[]),
  ];

  // 칩 고르기 = 그 블록은 내 것(실선)이 되고, 이미 판이 있으면 곧바로 다음 판.
  const pick = (k: BlockKey, d: string, l: SelectedLens | null, r: BigCategory | null) => {
    setOwner(k, "mine");
    setSel(null);
    setAiNote(null);
    if (round > 0) runWith(d, l, r);
  };

  const aiNext = async () => {
    setSel(null);
    setAiBusy(true);
    setAiNote(null);
    try {
      const last = gens[gens.length - 1];
      const res = await fetch(apiPath("/api/invent"), {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          action: "next",
          problem: decomposition?.topicText ?? title,
          card: { title, text },
          blocksP: {
            direction: { label: dirLabel, auto: ownerOf("direction") !== "mine" },
            lens: { label: lensName, auto: ownerOf("lens") !== "mine" },
            result: { label: resultName, auto: ownerOf("result") !== "mine" },
          },
          options: {
            directions: directions.map((d) => d.label),
            lenses: lenses.map((l) => l.label),
            results: results.map((r) => r ?? "인사이트"),
          },
          lastResults: last ? Object.entries(last.subFacets) : [],
        }),
      });
      const j = (await res.json()) as { block?: BlockKey | null; value?: string; reason?: string; error?: string };
      if (!res.ok || j.error) throw new Error(j.error || `오류(${res.status})`);
      if (!j.block || !j.value) {
        setAiNote(j.reason || "바꿀 블록을 찾지 못했어요.");
        return;
      }
      let d = direction;
      let l = lens;
      let r = resultType;
      let from = "";
      if (j.block === "direction") {
        const found = directions.find((x) => x.label === j.value);
        if (!found) return;
        from = `사고방향만 ${dirLabel} → ${found.label}`;
        d = found.id;
        setDirection(d);
      } else if (j.block === "lens") {
        const found = lenses.find((x) => x.label === j.value);
        if (!found) return;
        from = `렌즈만 ${lensName} → ${found.label}`;
        l = found.value;
        setLens(l);
      } else {
        const found = results.find((x) => (x ?? "인사이트") === j.value);
        if (found === undefined) return;
        from = `실행결과만 ${resultName} → ${found ?? "인사이트"}`;
        r = found;
        setResult(r);
      }
      setOwner(j.block, "ai");
      setAiNote(`${from} · AI가 바꿈${j.reason ? ` · ${j.reason}` : ""}`);
      runWith(d, l, r);
    } catch (e) {
      setAiNote(e instanceof Error ? e.message : String(e));
    } finally {
      setAiBusy(false);
    }
  };

  const chip = (on: boolean) =>
    `h-9 shrink-0 whitespace-nowrap rounded-full border px-3 text-[13px] transition-colors md:h-7 md:text-[12px] ${
      on
        ? "border-white bg-white/15 font-bold text-white"
        : "border-white/20 text-[#c8c8c8] hover:text-white"
    }`;

  const blocks: Array<{ key: BlockKey; label: string; value: string }> = [
    { key: "lens", label: "렌즈", value: lensName },
    { key: "direction", label: "사고방향", value: dirLabel },
    { key: "result", label: "실행결과", value: resultName },
  ];

  return (
    <div className="flex flex-col gap-2" onClick={(e) => e.stopPropagation()}>
      <div className="flex flex-col gap-2.5 rounded-[14px] border border-white/10 bg-[#0f0f0f] p-3">
        <div className="flex items-start gap-2 text-[12px] leading-[18px] text-[#8f8f8f] md:text-[11px]">
          <span className="min-w-0 flex-1">“{title}” 에서 꺼낸 블록</span>
          {round > 0 && <span className="shrink-0">{round}판</span>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex min-h-[44px] max-w-full flex-col items-start rounded-xl border border-white/15 bg-[#222222] px-3 py-1.5 md:min-h-0">
            <span className="text-[10.5px] text-[#8f8f8f]">주제</span>
            <span className="text-[13px] text-[#e8e8e8] md:text-[11.5px]">{title}</span>
          </div>
          {blocks.map((b) => {
            const owner = ownerOf(b.key);
            const on = sel === b.key;
            const isLens = b.key === "lens";
            const tone =
              owner === "mine"
                ? isLens
                  ? "border-indigo-400 bg-indigo-400/15"
                  : "border-white bg-[#1a1a1a]"
                : owner === "ai"
                  ? isLens
                    ? "border-indigo-400/70 bg-indigo-400/10"
                    : "border-white/60 bg-[#1a1a1a]"
                  : "border-dashed border-white/30 bg-transparent";
            const how = owner === "mine" ? "" : owner === "ai" ? " · AI가 바꿈" : " · 자동";
            return (
              <Fragment key={b.key}>
                <span aria-hidden className="text-[15px] text-[#6b6b6b]">
                  +
                </span>
                <button
                  type="button"
                  aria-expanded={on}
                  onClick={() => setSel(on ? null : b.key)}
                  className={`inline-flex min-h-[44px] max-w-full flex-col items-start rounded-xl border px-3 py-1.5 text-left md:min-h-0 ${tone} ${
                    on ? (isLens ? "ring-2 ring-indigo-400" : "ring-2 ring-white") : ""
                  }`}
                >
                  <span className={`text-[10.5px] ${owner ? (isLens ? "text-indigo-300" : "text-[#a0a0a0]") : "text-[#8f8f8f]"}`}>
                    {b.label}
                    {how}
                  </span>
                  <span
                    className={`text-[13px] md:text-[11.5px] ${
                      owner === "mine" ? "font-bold" : ""
                    } ${owner ? (isLens ? "text-indigo-50" : "text-[#e8e8e8]") : "text-[#c8c8c8]"}`}
                  >
                    {b.value}
                  </span>
                </button>
              </Fragment>
            );
          })}
        </div>
        {sel ? (
          <div className="flex flex-col gap-1.5 border-t border-white/[0.08] pt-2.5">
            <div className="text-[12px] text-[#8f8f8f] md:text-[11px]">
              {sel === "direction" ? "사고방향" : sel === "lens" ? "렌즈" : "실행결과"}
              {round > 0 ? " · 고르면 바로 다음 판" : ""}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {sel === "direction" &&
                directions.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      setDirection(d.id);
                      pick("direction", d.id, lens, resultType);
                    }}
                    className={chip(d.id === direction)}
                  >
                    {d.label}
                  </button>
                ))}
              {sel === "lens" &&
                lenses.map((l) => (
                  <button
                    key={l.key}
                    type="button"
                    onClick={() => {
                      setLens(l.value);
                      pick("lens", direction, l.value, resultType);
                    }}
                    className={chip((l.value?.discipline ?? null) === (lens?.discipline ?? null))}
                  >
                    {l.label}
                  </button>
                ))}
              {sel === "result" &&
                results.map((r) => (
                  <button
                    key={r ?? "insight"}
                    type="button"
                    onClick={() => {
                      setResult(r);
                      pick("result", direction, lens, r);
                    }}
                    className={chip(r === resultType)}
                  >
                    {r ?? "인사이트"}
                  </button>
                ))}
            </div>
          </div>
        ) : (
          <div className="text-[12px] leading-[18px] text-[#8f8f8f] md:text-[11px]">
            블록을 누르면 그 칩 줄 · 점선은 자동(AI만 바꿈) · 실선은 내가 고른 것(AI가 안 바꿈)
          </div>
        )}
        {aiNote && <div className="text-[12px] leading-[18px] text-[#e8e8e8] md:text-[11px]">{aiNote}</div>}
      </div>
      <div className="flex gap-1.5">
        {round === 0 ? (
          <button
            type="button"
            onClick={() => runWith(direction, lens, resultType)}
            disabled={decomposing}
            className="h-[42px] min-w-0 flex-1 truncate rounded-xl bg-white px-3 text-[13.5px] font-bold text-black disabled:opacity-50 md:h-9 md:text-[12px]"
          >
            {decomposing ? "쪼개는 중…" : "더 쪼개기"}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void aiNext()}
            disabled={decomposing || aiBusy}
            className="h-[42px] min-w-0 flex-1 truncate rounded-xl bg-white px-3 text-[13.5px] font-bold text-black disabled:opacity-50 md:h-9 md:text-[12px]"
          >
            {aiBusy ? "AI가 반박하는 중…" : decomposing ? "쪼개는 중…" : "AI가 다음 판"}
          </button>
        )}
        <button
          type="button"
          onClick={runProof}
          disabled={proving}
          className="h-[42px] shrink-0 rounded-xl border border-white/20 px-3.5 text-[13.5px] text-text-primary disabled:opacity-50 md:h-9 md:text-[12px]"
        >
          {proving ? "증명 중…" : "증명"}
        </button>
        <button
          type="button"
          disabled={benchFull}
          title={benchFull ? "작업대는 5개까지예요" : undefined}
          onClick={() =>
            toggleWorkbenchPiece({
              id: pieceId,
              kind: "facet",
              label: pieceLabel,
              name: title,
              text,
              anchor: { axis, name, text },
            })
          }
          className={`h-[42px] shrink-0 rounded-xl px-3 text-[13.5px] disabled:opacity-40 md:h-9 md:text-[12px] ${
            onBench
              ? "bg-white/[0.16] text-text-primary"
              : "border border-white/20 text-text-primary"
          }`}
        >
          {onBench ? "작업대 ✓" : "작업대에"}
        </button>
      </div>
      <button
        type="button"
        onClick={() => {
          addMemo(`${title} — ${text}`);
          setMemoDone(true);
        }}
        className="self-start px-1 text-[12px] text-text-muted hover:text-text-primary md:text-[11px]"
      >
        {memoDone ? "메모에 남겼어요" : "이 카드 메모로 남기기"}
      </button>
    </div>
  );
}
