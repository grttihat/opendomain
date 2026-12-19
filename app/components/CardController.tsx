"use client";

import { useState } from "react";
import { principleKey, useIdea } from "../state/IdeaContext";
import { directionsForAxis, kBuiltinDirections } from "@/lib/directions";
import { AUTO_LENS, kBuiltinLenses, type SelectedLens } from "@/lib/lenses";
import { kBigCategories, type BigCategory } from "@/lib/constants";

type Tab = "direction" | "lens" | "result";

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

// 고른 카드 바로 아래에 펼쳐지는 분해 설정. 앱 하단 컨트롤러의 탭 셋
// (사고방향·렌즈·실행결과)과 옆으로 넘기는 칩을 카드 안으로 옮겼다.
// 탭은 이름 아래에 지금 고른 값을 보여 줘서 세 설정이 한눈에 보인다.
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
  } = useIdea();
  const [tab, setTab] = useState<Tab>("direction");
  const [memoDone, setMemoDone] = useState(false);
  const isAxis = name === "축 전체";
  const pk = principleKey(axis, name);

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

  const dirLabel =
    [...kBuiltinDirections, ...customDirections].find((d) => d.id === direction)
      ?.label ?? direction;
  const lensName = lens ? lens.discipline : "없음";
  const resultName = resultType ?? "인사이트";
  const parts = [dirLabel, lens ? lens.discipline : null, resultType].filter(
    (x): x is string => !!x,
  );
  const runLabel = `${parts.join(" · ")}${ro(parts[parts.length - 1])} 분해`;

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

  const runDecompose = () => {
    if (isAxis) {
      void runDecomposeFacet(axis, direction, lens, resultType);
    } else {
      markPrincipleExpanded(pk);
      void runDecomposeSubFacet(axis, name, text, direction, lens, resultType);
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

  const chip = (on: boolean) =>
    `h-[34px] shrink-0 whitespace-nowrap rounded-full px-3 text-[13px] transition-colors md:h-7 md:text-[12px] ${
      on
        ? "bg-white font-bold text-black"
        : "border border-white/15 text-text-secondary hover:text-text-primary"
    }`;

  const tabs: Array<{ key: Tab; label: string; value: string }> = [
    { key: "direction", label: "사고방향", value: dirLabel },
    { key: "lens", label: "렌즈", value: lensName },
    { key: "result", label: "실행결과", value: resultName },
  ];

  return (
    <div
      className="flex flex-col gap-2"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex flex-col gap-2 rounded-[14px] border border-white/10 bg-[#0f0f0f] p-1.5">
        <div className="grid grid-cols-3 gap-1">
          {tabs.map((t) => {
            const on = t.key === tab;
            return (
              <button
                key={t.key}
                type="button"
                aria-pressed={on}
                onClick={() => setTab(t.key)}
                className={`flex h-[46px] min-w-0 flex-col items-center justify-center gap-px rounded-[10px] border px-1 md:h-10 ${
                  on
                    ? "border-white/20 bg-[#262626]"
                    : "border-transparent hover:bg-white/[0.04]"
                }`}
              >
                <span className="text-[10.5px] text-text-muted md:text-[9.5px]">
                  {t.label}
                </span>
                <span
                  className={`max-w-full truncate text-[13px] md:text-[11px] ${
                    on ? "font-bold text-text-primary" : "text-text-secondary"
                  }`}
                >
                  {t.value}
                </span>
              </button>
            );
          })}
        </div>
        <div className="no-scrollbar -mr-1.5 flex gap-1.5 overflow-x-auto pb-0.5 pl-0.5 pr-1.5">
          {tab === "direction" &&
            directions.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setDirection(d.id)}
                className={chip(d.id === direction)}
              >
                {d.label}
              </button>
            ))}
          {tab === "lens" &&
            lenses.map((l) => (
              <button
                key={l.key}
                type="button"
                onClick={() => setLens(l.value)}
                className={chip(
                  (l.value?.discipline ?? null) === (lens?.discipline ?? null),
                )}
              >
                {l.label}
              </button>
            ))}
          {tab === "result" &&
            results.map((r) => (
              <button
                key={r ?? "insight"}
                type="button"
                onClick={() => setResult(r)}
                className={chip(r === resultType)}
              >
                {r ?? "인사이트"}
              </button>
            ))}
        </div>
      </div>
      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={runDecompose}
          disabled={decomposing}
          className="h-[42px] min-w-0 flex-1 truncate rounded-xl bg-white px-3 text-[13.5px] font-bold text-black disabled:opacity-50 md:h-9 md:text-[12px]"
        >
          {decomposing ? "쪼개는 중…" : runLabel}
        </button>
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
