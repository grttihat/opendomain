"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  principleKey,
  useIdea,
  type WorkbenchPiece,
} from "../state/IdeaContext";
import { useBenchUi } from "../state/BoardNav";
import { kBuiltinDirections } from "@/lib/directions";
import {
  chipKindLabel,
  kBigCategories,
  kIndustryPool,
  kObjectPool,
  kPsychologyPool,
  type BigCategory,
  type ChipKind,
} from "@/lib/constants";
import { chipSearchModeLabel, type ChipSearchMode } from "@/lib/prompts";
import type { TopMode } from "./TopBar";

type DrawerTab = "memo" | "domain" | "similar" | "search";
type LibCat = ChipKind | "mine";

const POOL: Record<ChipKind, string[]> = {
  industry: kIndustryPool,
  psychology: kPsychologyPool,
  object: kObjectPool,
};

const PILL =
  "h-[34px] shrink-0 whitespace-nowrap rounded-full px-3 text-[13px] transition-colors md:h-7 md:text-[12px]";
const pillTone = (on: boolean) =>
  on
    ? "bg-white font-bold text-black"
    : "border border-white/15 text-text-secondary hover:text-text-primary";

function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="h-3.5 w-3.5" aria-hidden>
      <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

// 작업대 — 카드에서 "작업대에"로 올리거나 서랍(메모·도메인·유사칩·검색)에서
// 더한 조각을 모아 둔다. 붙이기는 고른 조각만 한다. 하나만 고르면 그 조각을
// 분해·증명할 수 있다.
export default function WorkbenchBar({
  onRun,
}: {
  mode?: TopMode | null;
  onOpenDrawer?: () => void;
  onRun?: () => void;
}) {
  const {
    workbench,
    removeWorkbenchPiece,
    clearWorkbench,
    toggleWorkbenchPiece,
    workbenchOpts,
    setWorkbenchOpts,
    runWorkbenchCombine,
    combineStatus,
    customResultTypes,
    memos,
    userChips,
    chipRecommendations,
    chipStatus,
    runRecommendChips,
    chipSearchQuery,
    setChipSearchQuery,
    chipSearchMode,
    setChipSearchMode,
    chipSearchResults,
    chipSearchStatus,
    runChipSearch,
    chipDecompositions,
    chipDecompStatus,
    runDecomposeChip,
    topicDirectionId,
    selectedLens,
    topicResultType,
    topicPurposeId,
    selectedPrinciple,
    selectPrinciple,
    toggleAxis,
    selectedAxes,
    markPrincipleExpanded,
    runDecomposeFacet,
    runDecomposeSubFacet,
    runVerifyFacet,
    commitPending,
    pendingTopic,
    decomposition,
    setPrincipleControllerMode,
    setTopicMode,
  } = useIdea();
  const { drawerTick } = useBenchUi();

  // 고른 조각. 새로 올라온 조각은 자동으로 골라 둔다(빼고 싶으면 다시 누른다).
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const knownRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const known = knownRef.current;
    knownRef.current = new Set(workbench.map((p) => p.id));
    setPicked((prev) => {
      const next = new Set<string>();
      for (const p of workbench) {
        if (prev.has(p.id) || !known.has(p.id)) next.add(p.id);
      }
      return next;
    });
  }, [workbench]);

  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [optsOpen, setOptsOpen] = useState(false);
  const [tab, setTab] = useState<DrawerTab>("memo");
  const [libCat, setLibCat] = useState<LibCat>("psychology");
  const [chip, setChip] = useState<{ kind: ChipKind | null; text: string; category?: string } | null>(null);

  // 바깥(입력창의 조합 버튼)에서 서랍 열기.
  useEffect(() => {
    if (drawerTick === 0) return;
    setCollapsed(false);
    setDrawerOpen(true);
    setTab("domain");
  }, [drawerTick]);
  // 조각이 바뀌면 다시 편다.
  const benchKey = workbench.map((p) => p.id).join("|");
  useEffect(() => {
    if (workbench.length > 0) setCollapsed(false);
  }, [benchKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const chosen = workbench.filter((p) => picked.has(p.id));
  const busy = combineStatus === "loading";
  const single = chosen.length === 1 ? chosen[0] : null;

  // 유사칩 기준 — 작업대에서 하나 고른 보드 카드, 없으면 지금 고른 카드.
  const similarBase = single?.anchor ?? selectedPrinciple ?? null;
  const similarPk = similarBase ? principleKey(similarBase.axis, similarBase.name) : null;
  useEffect(() => {
    if (!drawerOpen || tab !== "similar" || !similarBase || !similarPk) return;
    if (chipRecommendations[similarPk] || chipStatus[similarPk] === "loading") return;
    void runRecommendChips(similarBase.axis, similarBase.name, similarBase.text);
  }, [drawerOpen, tab, similarPk]); // eslint-disable-line react-hooks/exhaustive-deps

  const recentMemos = useMemo(
    () => [...memos].sort((a, b) => b.createdAt - a.createdAt).slice(0, 20),
    [memos],
  );

  if (workbench.length === 0 && !drawerOpen) return null;

  const onBench = (id: string) => workbench.some((p) => p.id === id);
  const full = workbench.length >= 5;
  const add = (p: WorkbenchPiece) => {
    if (onBench(p.id) || !full) toggleWorkbenchPiece(p);
  };
  const togglePick = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const run = () => {
    if (chosen.length < 2 || busy) return;
    setOptsOpen(false);
    setDrawerOpen(false);
    setCollapsed(true);
    onRun?.();
    void runWorkbenchCombine(chosen, workbenchOpts);
  };

  // 하나만 고른 조각 → 분해 / 증명. 보드 위 자리가 있는 조각만 된다.
  const isPendingIdea =
    !!single?.anchor && single.anchor.axis === "주제" && !decomposition && !!pendingTopic;
  const canActOnSingle = !!single?.anchor;
  const decomposeSingle = () => {
    const a = single?.anchor;
    if (!a) return;
    if (isPendingIdea) {
      void commitPending(topicPurposeId, "decompose");
    } else if (a.name === "축 전체") {
      if (!selectedAxes.has(a.axis)) toggleAxis(a.axis);
      selectPrinciple({ ...a });
      void runDecomposeFacet(a.axis);
    } else {
      markPrincipleExpanded(principleKey(a.axis, a.name));
      selectPrinciple({ ...a });
      void runDecomposeSubFacet(
        a.axis,
        a.name,
        a.text,
        topicDirectionId,
        selectedLens ?? null,
        topicResultType ?? null,
      );
    }
    setCollapsed(true);
  };
  const proveSingle = () => {
    const a = single?.anchor;
    if (!a) return;
    if (isPendingIdea) {
      setTopicMode("verify");
      setPrincipleControllerMode(`주제::${a.text}`, "verify");
    } else if (a.name === "축 전체") {
      if (!selectedAxes.has(a.axis)) toggleAxis(a.axis);
      selectPrinciple({ ...a });
    } else {
      markPrincipleExpanded(principleKey(a.axis, a.name));
      selectPrinciple({ ...a });
    }
    void runVerifyFacet(a.axis, a.name, a.text, null);
    setCollapsed(true);
  };

  // ── 접힌 한 줄 ──
  if (collapsed && workbench.length > 0) {
    return (
      <div className="mx-auto w-full px-3 md:max-w-[560px] md:px-0">
        <div className="flex items-center gap-2 rounded-[22px] border border-white/10 bg-[#141414] py-1.5 pl-4 pr-1.5">
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
            aria-label="작업대 펼치기"
          >
            <span className="shrink-0 text-[13px] font-bold text-text-primary md:text-[12px]">
              작업대 {workbench.length}
            </span>
            <span className="truncate text-[12px] text-text-muted md:text-[11px]">
              {chosen.length > 0 ? `${chosen.length}개 고름 · ` : ""}
              {workbench.map((p) => p.name).join(", ")}
            </span>
          </button>
          <button
            type="button"
            disabled={chosen.length < 2 || busy}
            onClick={run}
            className="h-9 shrink-0 rounded-full bg-white px-4 text-[13px] font-bold text-black disabled:opacity-30 md:h-8 md:text-[12px]"
          >
            {busy ? "붙이는 중…" : `${chosen.length}개 붙이기`}
          </button>
        </div>
      </div>
    );
  }

  const directions = kBuiltinDirections.filter((d) => !d.retired);
  const resultOpts = [...kBigCategories, ...customResultTypes] as BigCategory[];
  const optsLabel =
    [workbenchOpts.directionLabel, workbenchOpts.resultType].filter(Boolean).join(" · ") ||
    "기본";

  const hint =
    workbench.length < 2
      ? "조각을 누르면 골라져요. 하나만 고르면 그 조각을 분해·증명할 수 있어요."
      : chosen.length === 0
        ? "붙일 조각을 눌러 고르세요. 하나만 고르면 분해·증명도 돼요."
        : chosen.length === 1
          ? "하나 더 고르면 붙일 수 있어요."
          : `고른 ${chosen.length}개만 붙여요. 안 고른 조각은 작업대에 그대로 남아요.`;

  return (
    <div className="mx-auto w-full px-3 md:max-w-[560px] md:px-0">
      <div className="flex max-h-[70vh] flex-col gap-2.5 overflow-hidden rounded-t-[24px] rounded-b-[18px] border border-white/10 bg-[#141414] px-3.5 pb-3 pt-2.5">
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          aria-label="작업대 접기"
          className="mx-auto h-1 w-9 shrink-0 rounded-full bg-white/20"
        />
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="text-[14px] font-bold text-text-primary md:text-[12px]">작업대</span>
          <span className="text-[12px] text-text-muted md:text-[11px]">
            {workbench.length}
            {chosen.length > 0 && (
              <span className="text-text-primary"> · {chosen.length}개 고름</span>
            )}
          </span>
          <span className="flex-1" />
          {workbench.length > 0 && (
            <button
              type="button"
              onClick={clearWorkbench}
              className="h-8 px-2 text-[12px] text-text-muted hover:text-text-primary md:text-[11px]"
            >
              비우기
            </button>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex flex-col gap-2.5">
            {workbench.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {workbench.map((p) => {
                  const on = picked.has(p.id);
                  return (
                    <div
                      key={p.id}
                      className={`inline-flex max-w-full items-center gap-2 rounded-xl border py-1.5 pl-2.5 pr-0.5 ${
                        on ? "border-white/80 bg-[#2a2a2a]" : "border-white/15 bg-[#1c1c1c]"
                      }`}
                    >
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={on}
                        onClick={() => togglePick(p.id)}
                        className="flex min-w-0 items-center gap-2 text-left"
                      >
                        {on ? (
                          <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-white text-black">
                            <svg viewBox="0 0 24 24" fill="none" className="h-3 w-3" aria-hidden>
                              <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          </span>
                        ) : (
                          <span className="h-[18px] w-[18px] shrink-0 rounded-full border-[1.5px] border-white/30" />
                        )}
                        <span className="flex min-w-0 flex-col">
                          <span className="text-[10.5px] text-text-muted">{p.label}</span>
                          <span
                            className={`max-w-[190px] truncate text-[13px] md:text-[12px] ${on ? "text-text-primary" : "text-text-secondary"}`}
                            title={p.text || p.name}
                          >
                            {p.name}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => removeWorkbenchPiece(p.id)}
                        aria-label={`${p.name} 작업대에서 빼기`}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-text-muted hover:bg-white/10 hover:text-text-primary"
                      >
                        <svg viewBox="0 0 24 24" fill="none" className="h-3 w-3" aria-hidden>
                          <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                        </svg>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <p className="text-[12px] leading-[17px] text-text-muted md:text-[11px]">{hint}</p>

            {single && (
              <div className="flex items-center gap-1.5 rounded-xl bg-[#0c0c0c] py-2 pl-3 pr-2">
                <span className="min-w-0 flex-1 truncate text-[12.5px] text-text-primary">
                  &quot;{single.name}&quot;만
                </span>
                {canActOnSingle ? (
                  <>
                    <button
                      type="button"
                      onClick={decomposeSingle}
                      className="h-[34px] shrink-0 rounded-full bg-white px-3.5 text-[12.5px] font-bold text-black md:h-7"
                    >
                      분해
                    </button>
                    <button
                      type="button"
                      onClick={proveSingle}
                      className="h-[34px] shrink-0 rounded-full border border-white/20 px-3.5 text-[12.5px] text-text-primary md:h-7"
                    >
                      증명
                    </button>
                  </>
                ) : (
                  <span className="shrink-0 text-[11.5px] text-text-muted">
                    보드 카드만 분해·증명돼요
                  </span>
                )}
              </div>
            )}

            {/* 조각 더하기 서랍 */}
            {drawerOpen ? (
              <div className="flex flex-col gap-2 border-t border-white/10 pt-2.5">
                <div className="flex items-center">
                  <span className="flex-1 text-[14px] font-bold text-text-primary md:text-[12px]">
                    조각 더하기
                  </span>
                  <button
                    type="button"
                    onClick={() => setDrawerOpen(false)}
                    className="h-8 px-2 text-[12px] text-text-muted hover:text-text-primary md:text-[11px]"
                  >
                    서랍 닫기
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-0.5 rounded-[14px] border border-white/10 bg-[#0f0f0f] p-1">
                  {(
                    [
                      ["memo", "메모"],
                      ["domain", "도메인"],
                      ["similar", "유사칩"],
                      ["search", "검색"],
                    ] as Array<[DrawerTab, string]>
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        setTab(k);
                        setChip(null);
                      }}
                      className={`h-9 rounded-[10px] border text-[12.5px] md:h-8 md:text-[11px] ${
                        tab === k
                          ? "border-white/20 bg-[#262626] font-bold text-text-primary"
                          : "border-transparent text-text-muted"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {full && (
                  <p className="text-[11.5px] text-text-muted">작업대는 5개까지예요. 하나를 빼면 더할 수 있어요.</p>
                )}
                {chip ? (
                  <ChipFacets
                    chip={chip}
                    facets={chipDecompositions[`${chip.kind ?? "object"}::${chip.text}`]}
                    loading={chipDecompStatus[`${chip.kind ?? "object"}::${chip.text}`] === "loading"}
                    onBack={() => setChip(null)}
                    onBench={onBench}
                    add={add}
                    full={full}
                  />
                ) : (
                  <DrawerBody
                    tab={tab}
                    libCat={libCat}
                    setLibCat={setLibCat}
                    memos={recentMemos}
                    userChips={userChips}
                    onBench={onBench}
                    add={add}
                    full={full}
                    similarBase={similarBase}
                    recs={similarPk ? chipRecommendations[similarPk] : undefined}
                    recsLoading={similarPk ? chipStatus[similarPk] === "loading" : false}
                    searchQuery={chipSearchQuery}
                    setSearchQuery={setChipSearchQuery}
                    searchMode={chipSearchMode}
                    setSearchMode={setChipSearchMode}
                    searchResults={chipSearchResults}
                    searching={chipSearchStatus === "loading"}
                    runSearch={() => void runChipSearch()}
                    pickChip={(kind, text, category) => {
                      setChip({ kind, text, category });
                      void runDecomposeChip(kind ?? "object", text, topicDirectionId, null, null);
                    }}
                  />
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className="self-start rounded-xl border border-dashed border-white/20 px-3 py-2 text-[12.5px] text-text-secondary hover:text-text-primary md:text-[11px]"
              >
                + 조각 더하기
              </button>
            )}

            {optsOpen && (
              <div className="flex flex-col gap-1.5 rounded-xl bg-black/40 p-2">
                <div className="flex items-center gap-1 overflow-x-auto">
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
                <div className="flex items-center gap-1 overflow-x-auto">
                  <span className="w-12 shrink-0 text-[11px] text-text-muted">결과물</span>
                  <button
                    type="button"
                    onClick={() => setWorkbenchOpts({ ...workbenchOpts, resultType: null })}
                    className={`${PILL} ${pillTone(!workbenchOpts.resultType)}`}
                  >
                    인사이트
                  </button>
                  {resultOpts.map((r) => (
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
          </div>
        </div>

        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            disabled={chosen.length < 2 || busy}
            onClick={run}
            className={`h-12 flex-1 rounded-full text-[15px] font-bold transition-colors md:h-9 md:text-[13px] ${
              chosen.length >= 2
                ? "bg-white text-black"
                : "border border-white/15 text-text-muted"
            }`}
          >
            {busy
              ? "붙이는 중…"
              : chosen.length >= 2
                ? `${chosen.length}개 붙이기`
                : "2개 이상 골라서 붙이기"}
          </button>
          <button
            type="button"
            onClick={() => setOptsOpen((v) => !v)}
            aria-expanded={optsOpen}
            aria-label="어떻게 붙일지 고르기"
            className="h-12 max-w-[40%] shrink-0 truncate rounded-full border border-white/15 px-3.5 text-[12.5px] text-text-secondary hover:text-text-primary md:h-9 md:text-[11px]"
          >
            {optsLabel} {optsOpen ? "▴" : "▾"}
          </button>
        </div>
      </div>
    </div>
  );
}

function DrawerBody({
  tab,
  libCat,
  setLibCat,
  memos,
  userChips,
  onBench,
  add,
  full,
  similarBase,
  recs,
  recsLoading,
  searchQuery,
  setSearchQuery,
  searchMode,
  setSearchMode,
  searchResults,
  searching,
  runSearch,
  pickChip,
}: {
  tab: DrawerTab;
  libCat: LibCat;
  setLibCat: (c: LibCat) => void;
  memos: Array<{ id: string; text: string; createdAt: number }>;
  userChips: Array<{ id: string; name: string; text: string; definition: string; kind: string }>;
  onBench: (id: string) => boolean;
  add: (p: WorkbenchPiece) => void;
  full: boolean;
  similarBase: { axis: string; name: string; text: string } | null;
  recs: Record<string, Array<{ chipText: string }>> | undefined;
  recsLoading: boolean;
  searchQuery: string;
  setSearchQuery: (v: string) => void;
  searchMode: ChipSearchMode;
  setSearchMode: (m: ChipSearchMode) => void;
  searchResults: string[];
  searching: boolean;
  runSearch: () => void;
  pickChip: (kind: ChipKind | null, text: string, category?: string) => void;
}) {
  const chipBtn = (label: string, onClick: () => void, key?: string) => (
    <button key={key ?? label} type="button" onClick={onClick} className={`${PILL} ${pillTone(false)}`}>
      {label}
    </button>
  );

  if (tab === "memo") {
    if (memos.length === 0) {
      return <p className="py-1 text-[12px] text-text-muted">아직 메모가 없어요.</p>;
    }
    return (
      <div className="flex flex-col">
        {memos.map((m) => {
          const id = `memo::${m.id}`;
          const on = onBench(id);
          return (
            <div key={m.id} className="flex min-h-[48px] items-center gap-2.5 border-b border-white/[0.07] py-1.5">
              <span className="line-clamp-2 min-w-0 flex-1 text-[13px] leading-[19px] text-text-primary md:text-[12px]">
                {m.text}
              </span>
              {on ? (
                <span className="shrink-0 rounded-full bg-white/[0.12] px-2 py-0.5 text-[11px] text-text-secondary">
                  작업대
                </span>
              ) : (
                <button
                  type="button"
                  disabled={full}
                  onClick={() =>
                    add({ id, kind: "chip", label: "메모", name: m.text.slice(0, 40), text: m.text })
                  }
                  aria-label="작업대에 올리기"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/20 text-text-primary disabled:opacity-30"
                >
                  <PlusIcon />
                </button>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  if (tab === "domain") {
    const cats: Array<[LibCat, string]> = [
      ["industry", chipKindLabel.industry],
      ["psychology", chipKindLabel.psychology],
      ["object", chipKindLabel.object],
      ["mine", "내 칩"],
    ];
    const items =
      libCat === "mine"
        ? userChips.map((u) => ({ text: u.name, kind: (u.kind === "memo" ? null : u.kind) as ChipKind | null, category: u.kind === "memo" ? "메모" : undefined }))
        : [
            ...userChips
              .filter((u) => u.kind === libCat)
              .map((u) => ({ text: u.name, kind: libCat as ChipKind, category: undefined as string | undefined })),
            ...POOL[libCat].map((t) => ({ text: t, kind: libCat as ChipKind, category: undefined as string | undefined })),
          ];
    return (
      <div className="flex flex-col gap-2">
        <span className="text-[11.5px] text-text-muted">카테고리</span>
        <div className="flex flex-wrap gap-1.5">
          {cats.map(([k, label]) => (
            <button key={k} type="button" onClick={() => setLibCat(k)} className={`${PILL} ${pillTone(libCat === k)}`}>
              {label}
            </button>
          ))}
        </div>
        {items.length === 0 ? (
          <p className="text-[12px] text-text-muted">아직 없어요.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {items.map((it, i) => chipBtn(it.text, () => pickChip(it.kind, it.text, it.category), `${it.text}-${i}`))}
          </div>
        )}
        <p className="text-[11.5px] text-text-muted">칩을 누르면 펼쳐져요. 한 면씩, 또는 통째로 올릴 수 있어요.</p>
      </div>
    );
  }

  if (tab === "similar") {
    if (!similarBase) {
      return (
        <p className="py-1 text-[12px] leading-[18px] text-text-muted">
          보드에서 카드를 고르거나, 작업대에서 조각 하나를 고르면 그와 닮은 칩을 보여 줘요.
        </p>
      );
    }
    const groups = Object.entries(recs ?? {}).filter(([, arr]) => arr.length > 0);
    return (
      <div className="flex flex-col gap-2.5">
        <div className="rounded-xl bg-[#0c0c0c] px-3 py-2 text-[12.5px] leading-[18px] text-text-secondary">
          고른 조각 <b className="text-text-primary">&quot;{similarBase.name === "축 전체" ? similarBase.axis : similarBase.name.split(">").pop()}&quot;</b>와 닮은 칩
        </div>
        {recsLoading && groups.length === 0 && <p className="text-[12px] text-text-muted">닮은 칩 찾는 중…</p>}
        {!recsLoading && groups.length === 0 && <p className="text-[12px] text-text-muted">아직 추천이 없어요.</p>}
        {groups.map(([cat, arr]) => (
          <div key={cat} className="flex flex-col gap-1.5">
            <span className="text-[11.5px] text-text-muted">{cat}</span>
            <div className="flex flex-wrap gap-1.5">
              {arr.map((r, i) => chipBtn(r.chipText, () => pickChip(null, r.chipText, cat), `${cat}-${i}`))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  // search
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-3 gap-1">
        {(["keyword", "attribute", "mechanism"] as ChipSearchMode[]).map((m) => (
          <button key={m} type="button" onClick={() => setSearchMode(m)} className={`${PILL} ${pillTone(searchMode === m)}`}>
            {chipSearchModeLabel[m]}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (searchQuery.trim()) runSearch();
        }}
        className="flex h-11 items-center gap-2 rounded-full border border-white/30 bg-[#0c0c0c] pl-3.5 pr-1.5"
      >
        <input
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={`${chipSearchModeLabel[searchMode]}로 검색`}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-text-primary placeholder:text-text-muted focus:outline-none md:text-[12px]"
        />
        <button
          type="submit"
          disabled={searching || !searchQuery.trim()}
          aria-label="검색"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-black disabled:opacity-30"
        >
          <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4" aria-hidden>
            <circle cx="11" cy="11" r="6" stroke="currentColor" strokeWidth="2" />
            <path d="M20 20l-4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </form>
      {searching && <p className="text-[12px] text-text-muted">찾는 중…</p>}
      {searchResults.length > 0 && (
        <>
          <span className="text-[11.5px] text-text-muted">
            {searchMode === "mechanism" ? "작동 방식이 같은 것" : "찾은 것"} {searchResults.length}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {searchResults.map((r, i) => chipBtn(r, () => pickChip(null, r, "검색"), `${r}-${i}`))}
          </div>
        </>
      )}
    </div>
  );
}

// 칩을 누르면 펼친 면(축별)이 나온다. 한 면씩 + 로, 또는 통째로 올린다.
function ChipFacets({
  chip,
  facets,
  loading,
  onBack,
  onBench,
  add,
  full,
}: {
  chip: { kind: ChipKind | null; text: string; category?: string };
  facets: Record<string, string> | undefined;
  loading: boolean;
  onBack: () => void;
  onBench: (id: string) => boolean;
  add: (p: WorkbenchPiece) => void;
  full: boolean;
}) {
  const label = chip.category ?? (chip.kind ? chipKindLabel[chip.kind] : "칩");
  const wholeId = `chip::${chip.text}`;
  const wholeOn = onBench(wholeId);
  return (
    <div className="flex flex-col rounded-[14px] border border-white/60 bg-[#1a1a1a] px-3 pb-1 pt-2.5">
      <div className="flex items-center gap-2 pb-2">
        <button type="button" onClick={onBack} aria-label="칩 목록으로" className="h-8 w-8 shrink-0 rounded-full text-text-secondary hover:bg-white/10">
          ‹
        </button>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-[11px] text-text-muted">{label}</span>
          <span className="truncate text-[15px] font-bold text-text-primary md:text-[13px]">{chip.text}</span>
        </div>
        <button
          type="button"
          disabled={!wholeOn && full}
          onClick={() => add({ id: wholeId, kind: "chip", label, name: chip.text, text: "" })}
          className={`h-[34px] shrink-0 rounded-full px-3 text-[12.5px] disabled:opacity-30 md:h-7 ${
            wholeOn ? "bg-white font-bold text-black" : "border border-white/25 text-text-primary"
          }`}
        >
          {wholeOn ? "✓ 통째로 올림" : "통째로 올리기"}
        </button>
      </div>
      {loading || !facets ? (
        <p className="border-t border-white/10 py-3 text-[12px] text-text-muted">펼치는 중…</p>
      ) : (
        Object.entries(facets).map(([ax, principle]) => {
          const id = `chip::${chip.text}::${ax}`;
          const on = onBench(id);
          return (
            <div key={ax} className="flex min-h-[46px] items-center gap-2 border-t border-white/10 py-1.5">
              <div className="flex min-w-0 flex-1 flex-col gap-px">
                <span className="text-[11px] text-text-muted">{ax}</span>
                <span className="text-[12.5px] leading-[18px] text-text-primary">{principle}</span>
              </div>
              {on ? (
                <button
                  type="button"
                  onClick={() => add({ id, kind: "chip", label: `${chip.text}의 한 면`, name: ax, text: principle })}
                  className="shrink-0 rounded-full bg-white/[0.12] px-2 py-0.5 text-[11px] text-text-secondary"
                >
                  작업대
                </button>
              ) : (
                <button
                  type="button"
                  disabled={full}
                  onClick={() => add({ id, kind: "chip", label: `${chip.text}의 한 면`, name: ax, text: principle })}
                  aria-label="작업대에 올리기"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/20 text-text-primary disabled:opacity-30"
                >
                  <PlusIcon />
                </button>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
