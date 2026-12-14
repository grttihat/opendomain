"use client";

import { Fragment, useEffect, useState } from "react";
import { useIdea } from "../state/IdeaContext";
import { kBuiltinDirections } from "@/lib/directions";
import { kBigCategories, type BigCategory } from "@/lib/constants";
import type { TopMode } from "./TopBar";

// 작업대 — 보드 카드의 + 나 서랍(조합)에서 올린 조각을 모아 두고 한 번에
// 붙인다. 조각이 있거나 조합 모드일 때만 하단 컨트롤러 위에 뜬다.
export default function WorkbenchBar({
  mode,
  onOpenDrawer,
  onRun,
}: {
  mode: TopMode | null;
  onOpenDrawer: () => void;
  // 붙이기를 누른 뒤 — 결과가 보이도록 서랍을 닫는 등.
  onRun?: () => void;
}) {
  const {
    workbench,
    removeWorkbenchPiece,
    clearWorkbench,
    workbenchOpts,
    setWorkbenchOpts,
    runWorkbenchCombine,
    combineStatus,
    customResultTypes,
  } = useIdea();
  const [optsOpen, setOptsOpen] = useState(false);
  // 붙인 뒤엔 결과가 가려지지 않게 한 줄로 접는다. 조각이 바뀌면 다시 편다.
  const [compact, setCompact] = useState(false);
  const benchKey = workbench.map((p) => p.id).join("|");
  useEffect(() => setCompact(false), [benchKey]);

  if (workbench.length === 0 && mode !== "chip") return null;

  const busy = combineStatus === "loading";
  const canRun = workbench.length >= 2 && !busy;
  const run = () => {
    setOptsOpen(false);
    setCompact(true);
    onRun?.();
    void runWorkbenchCombine();
  };

  if (compact && workbench.length > 0) {
    return (
      <div className="mx-auto w-full px-3 md:max-w-[560px] md:px-0">
        <div className="flex items-center gap-2 rounded-full border border-white/10 bg-[#141414] py-1.5 pl-4 pr-1.5">
          <button
            type="button"
            onClick={() => setCompact(false)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
            aria-label="작업대 펼치기"
          >
            <span className="shrink-0 text-[13px] font-semibold text-text-primary md:text-[12px]">
              작업대 {workbench.length}
            </span>
            <span className="truncate text-[12px] text-text-muted md:text-[11px]">
              {workbench.map((p) => p.name).join(" + ")}
            </span>
          </button>
          <button
            type="button"
            disabled={!canRun}
            onClick={run}
            className="h-9 shrink-0 rounded-full bg-white px-4 text-[13px] font-semibold text-black disabled:opacity-30 md:h-8 md:text-[12px]"
          >
            {busy ? "붙이는 중…" : "다시 붙이기"}
          </button>
        </div>
      </div>
    );
  }
  const optsLabel =
    [workbenchOpts.directionLabel, workbenchOpts.resultType]
      .filter(Boolean)
      .join(" · ") || "기본";
  const directions = kBuiltinDirections.filter((d) => !d.retired);
  const results = [...kBigCategories, ...customResultTypes] as BigCategory[];

  const PILL =
    "shrink-0 rounded-full px-3 py-1.5 text-[13px] transition-colors md:py-1 md:text-[11px]";
  const pillTone = (on: boolean) =>
    on
      ? "bg-white/[0.2] text-text-primary"
      : "bg-black text-text-muted hover:bg-white/[0.1] hover:text-text-primary";

  return (
    <div className="mx-auto w-full px-3 md:max-w-[560px] md:px-0">
      <div className="flex flex-col gap-2 rounded-[22px] border border-white/10 bg-[#141414] p-3">
        <div className="flex items-center gap-1.5">
          <span className="text-[14px] font-semibold text-text-primary md:text-[12px]">
            작업대
          </span>
          <span className="text-[12px] text-text-muted md:text-[11px]">
            {workbench.length}
          </span>
          <span className="flex-1" />
          {workbench.length > 0 && (
            <button
              type="button"
              onClick={clearWorkbench}
              className="rounded-full px-2 py-1 text-[12px] text-text-muted hover:text-text-primary md:text-[11px]"
            >
              비우기
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {workbench.map((p, i) => (
            <Fragment key={p.id}>
              {i > 0 && (
                <span aria-hidden className="text-[14px] text-text-muted">
                  +
                </span>
              )}
              <span className="inline-flex max-w-full items-center gap-1 rounded-xl border border-white/10 bg-white/[0.06] py-1 pl-2.5 pr-1">
                <span className="flex min-w-0 flex-col">
                  <span className="text-[10.5px] text-text-muted md:text-[9.5px]">
                    {p.label}
                  </span>
                  <span
                    className="max-w-[180px] truncate text-[13px] text-text-primary md:text-[11px]"
                    title={p.text || p.name}
                  >
                    {p.name}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => removeWorkbenchPiece(p.id)}
                  aria-label={`${p.name} 작업대에서 빼기`}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-text-muted hover:bg-white/10 hover:text-text-primary"
                >
                  <svg viewBox="0 0 24 24" fill="none" className="h-3 w-3" aria-hidden>
                    <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                </button>
              </span>
            </Fragment>
          ))}
          {mode !== "chip" && workbench.length < 5 && (
            <button
              type="button"
              onClick={onOpenDrawer}
              className="rounded-xl border border-dashed border-white/20 px-3 py-2 text-[12px] text-text-secondary hover:text-text-primary md:py-1.5 md:text-[11px]"
            >
              + 조각 더하기
            </button>
          )}
        </div>

        {workbench.length < 2 && (
          <p className="text-[12px] text-text-muted md:text-[11px]">
            {workbench.length === 0
              ? "카드의 + 나 아래 칩으로 조각을 올려요. 2개부터 붙일 수 있어요."
              : "하나 더 올리면 붙일 수 있어요."}
          </p>
        )}

        {optsOpen && (
          <div className="flex flex-col gap-1.5 rounded-xl bg-black/40 p-2">
            <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap">
              <span className="w-12 shrink-0 text-[11px] text-text-muted">사고방향</span>
              <button
                type="button"
                onClick={() => setWorkbenchOpts({ ...workbenchOpts, directionLabel: null })}
                className={`${PILL} ${pillTone(!workbenchOpts.directionLabel)}`}
              >
                기본
              </button>
              {directions.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setWorkbenchOpts({ ...workbenchOpts, directionLabel: d.label })}
                  className={`${PILL} ${pillTone(workbenchOpts.directionLabel === d.label)}`}
                >
                  {d.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap">
              <span className="w-12 shrink-0 text-[11px] text-text-muted">결과물</span>
              <button
                type="button"
                onClick={() => setWorkbenchOpts({ ...workbenchOpts, resultType: null })}
                className={`${PILL} ${pillTone(!workbenchOpts.resultType)}`}
              >
                아무거나
              </button>
              {results.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setWorkbenchOpts({ ...workbenchOpts, resultType: r })}
                  className={`${PILL} ${pillTone(workbenchOpts.resultType === r)}`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            disabled={!canRun}
            onClick={run}
            className="h-11 flex-1 rounded-full bg-white text-[15px] font-semibold text-black transition-opacity disabled:opacity-30 md:h-9 md:text-[13px]"
          >
            {busy ? "붙이는 중…" : "붙이기"}
          </button>
          <button
            type="button"
            onClick={() => setOptsOpen((v) => !v)}
            aria-expanded={optsOpen}
            aria-label="어떻게 붙일지 고르기"
            className="h-11 max-w-[45%] shrink-0 truncate rounded-full border border-white/20 px-4 text-[13px] text-text-secondary hover:text-text-primary md:h-9 md:text-[12px]"
          >
            {optsLabel} {optsOpen ? "▴" : "▾"}
          </button>
        </div>
      </div>
    </div>
  );
}
