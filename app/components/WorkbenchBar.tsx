"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import {
  principleKey,
  useIdea,
  type WorkbenchPiece,
} from "../state/IdeaContext";
import { useBenchUi } from "../state/BoardNav";
import {
  chipKindLabel,
  kIndustryPool,
  kObjectPool,
  kPsychologyPool,
  type ChipKind,
} from "@/lib/constants";
import { chipSearchModeLabel, type ChipSearchMode } from "@/lib/prompts";
import { chipDesc } from "@/lib/chipTraits";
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
// 더한 조각을 모아 두고 모두 붙인다. 붙일 것은 더하고(+ 조각 더하기)
// 빼서(×) 맞춘다. 분해·증명은 보드의 카드에서 한다.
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
    runWorkbenchCombine,
    combineStatus,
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
    chipTraits,
    chipTraitsStatus,
    runChipTraits,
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

  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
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

  // 작업대에 있는 조각을 모두 붙인다 — 고르는 대신 더하고 빼서 맞춘다.
  const chosen = workbench;
  const busy = combineStatus === "loading";

  // 유사칩 기준 — 지금 고른 카드, 없으면 작업대의 마지막 보드 카드.
  const similarBase =
    selectedPrinciple ?? [...workbench].reverse().find((p) => p.anchor)?.anchor ?? null;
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
  const run = () => {
    if (chosen.length < 2 || busy) return;
    setDrawerOpen(false);
    setCollapsed(true);
    onRun?.();
    void runWorkbenchCombine(chosen, {});
  };

  // ── 접힌 한 줄 ──
  if (collapsed && workbench.length > 0) {
    return (
      <div className="mx-auto w-full md:max-w-[560px]">
        <div className="flex items-center gap-2 rounded-t-[22px] border-t border-white/10 bg-[#141414] py-1.5 pl-4 pr-1.5 md:rounded-[22px] md:border">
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
              {workbench.map((p) => p.name).join(", ")}
            </span>
          </button>
          <button
            type="button"
            disabled={chosen.length < 2 || busy}
            onClick={run}
            className="h-9 shrink-0 rounded-full bg-white px-4 text-[13px] font-bold text-black disabled:opacity-30 md:h-8 md:text-[12px]"
          >
            {busy ? "조합 중…" : "조합"}
          </button>
        </div>
      </div>
    );
  }

  const hint =
    workbench.length < 2
      ? "하나 더 올리면 조합할 수 있어요. × 로 빼요."
      : "올린 조각을 모두 조합해요. 빼고 싶은 조각은 × 로 빼요.";

  return (
    <div className="mx-auto w-full md:max-w-[560px]">
      <div className="flex max-h-[70vh] flex-col gap-2.5 overflow-hidden rounded-t-[24px] border-t border-white/10 bg-[#141414] px-4 pb-3 pt-2.5 md:rounded-b-[18px] md:border md:px-3.5">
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
            <div className="flex flex-wrap items-center gap-1.5">
              {workbench.map((p, i) => {
                // 서랍(+ 조각 더하기)에서 더한 조각은 파란색 — 보드 카드와 구분한다.
                const cond = p.kind === "chip";
                return (
                  <Fragment key={p.id}>
                    {i > 0 && (
                      <span aria-hidden className="text-[15px] text-text-muted">+</span>
                    )}
                    <div
                      className={`inline-flex max-w-full items-center gap-1.5 rounded-xl border py-1.5 pl-2.5 pr-0.5 ${
                        cond ? "border-sky-400/40 bg-sky-400/10" : "border-white/15 bg-[#222]"
                      }`}
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className={`text-[10.5px] ${cond ? "text-sky-300" : "text-text-muted"}`}>
                          {p.label}
                        </span>
                        <span
                          className={`max-w-[190px] truncate text-[13px] md:text-[12px] ${cond ? "text-sky-50" : "text-text-primary"}`}
                          title={p.text || p.name}
                        >
                          {p.name}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => removeWorkbenchPiece(p.id)}
                        aria-label={`${p.name} 작업대에서 빼기`}
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full hover:bg-white/10 ${cond ? "text-sky-300" : "text-text-muted hover:text-text-primary"}`}
                      >
                        <svg viewBox="0 0 24 24" fill="none" className="h-3 w-3" aria-hidden>
                          <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                        </svg>
                      </button>
                    </div>
                  </Fragment>
                );
              })}
              {!drawerOpen && !full && (
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="h-11 rounded-xl border border-dashed border-white/20 px-3 text-[12.5px] text-text-secondary hover:text-text-primary md:h-9 md:text-[11px]"
                >
                  + 조각 더하기
                </button>
              )}
            </div>

            <p className="text-[12px] leading-[17px] text-text-muted md:text-[11px]">{hint}</p>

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
                <div className="grid grid-cols-4">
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
                      className={`h-9 text-[15px] tracking-[-0.2px] md:h-8 md:text-[12.5px] ${
                        tab === k ? "font-bold text-text-primary" : "font-medium text-[#6f6f6f] hover:text-text-secondary"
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
                  <ChipTraitsView
                    chip={chip}
                    info={chipTraits[chip.text]}
                    loading={chipTraitsStatus[chip.text] === "loading"}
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
                      void runChipTraits(text, category ?? (kind ? chipKindLabel[kind] : null));
                    }}
                  />
                )}
              </div>
            ) : null}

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
              ? "조합 중…"
              : chosen.length >= 2
                ? "조합"
                : "하나 더 올리면 조합할 수 있어요"}
          </button>
        </div>
      </div>
    </div>
  );
}

function AddButton({ on, disabled, onClick }: { on: boolean; disabled?: boolean; onClick: () => void }) {
  if (on) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="flex h-[30px] shrink-0 items-center gap-1 rounded-full bg-sky-400/15 px-2.5 text-[12px] text-sky-300"
      >
        <svg viewBox="0 0 24 24" fill="none" className="h-3 w-3" aria-hidden>
          <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        더함
      </button>
    );
  }
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label="작업대에 더하기"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/20 text-text-primary disabled:opacity-30"
    >
      <PlusIcon />
    </button>
  );
}

// 칩 목록 한 줄 — 이름 › (누르면 특성 고르기) · 한 줄 설명 · + (통째로).
function ChipRow({
  name,
  desc,
  tag,
  id,
  label,
  onBench,
  add,
  full,
  onOpen,
}: {
  name: string;
  desc?: string;
  tag?: string;
  id: string;
  label: string;
  onBench: (id: string) => boolean;
  add: (p: WorkbenchPiece) => void;
  full: boolean;
  onOpen?: () => void;
}) {
  const on = onBench(id);
  return (
    <div className="flex min-h-[50px] items-center gap-2.5 border-b border-white/[0.07] py-1.5">
      <button
        type="button"
        onClick={onOpen}
        disabled={!onOpen}
        className="flex min-w-0 flex-1 flex-col gap-px text-left"
      >
        {tag && <span className="text-[11px] text-text-muted">{tag}</span>}
        <span className="flex items-center gap-1 text-[14px] text-text-primary md:text-[12.5px]">
          <span className="line-clamp-2">{name}</span>
          {onOpen && <span className="text-[15px] text-[#5f5f5f]">›</span>}
        </span>
        {desc && <span className="text-[12px] leading-[17px] text-[#9a9a9a] md:text-[11px]">{desc}</span>}
      </button>
      <AddButton
        on={on}
        disabled={full}
        onClick={() => add({ id, kind: "chip", label, name, text: desc ?? "" })}
      />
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
  recs: Record<string, Array<{ chipText: string; reason?: string }>> | undefined;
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
  // 작은 글씨 분류 줄 — 고른 것만 옅은 알약.
  const subTab = (on: boolean) =>
    `h-7 shrink-0 whitespace-nowrap rounded-full px-[11px] text-[12.5px] md:h-6 md:text-[11px] ${
      on ? "bg-[#262626] font-semibold text-text-primary" : "text-[#8a8a8a] hover:text-text-secondary"
    }`;

  if (tab === "memo") {
    if (memos.length === 0) {
      return <p className="py-1 text-[12px] text-text-muted">아직 메모가 없어요.</p>;
    }
    return (
      <div className="flex flex-col">
        {memos.map((m) => {
          const id = `memo::${m.id}`;
          const d = new Date(m.createdAt);
          const when = `${d.getMonth() + 1}월 ${d.getDate()}일`;
          return (
            <div key={m.id} className="flex min-h-[50px] items-center gap-2.5 border-b border-white/[0.07] py-1.5">
              <div className="flex min-w-0 flex-1 flex-col gap-px">
                <span className="line-clamp-2 text-[14px] leading-[20px] text-text-primary md:text-[12.5px]">{m.text}</span>
                <span className="text-[11.5px] text-text-muted">{when}</span>
              </div>
              <AddButton
                on={onBench(id)}
                disabled={full}
                onClick={() => add({ id, kind: "chip", label: "메모", name: m.text.slice(0, 40), text: m.text })}
              />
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
        ? userChips.map((u) => ({
            text: u.name,
            kind: (u.kind === "memo" ? null : u.kind) as ChipKind | null,
            category: u.kind === "memo" ? "메모" : chipKindLabel[u.kind as ChipKind] ?? "내 칩",
            desc: u.definition && u.definition !== u.name ? u.definition : undefined,
          }))
        : [
            ...userChips
              .filter((u) => u.kind === libCat)
              .map((u) => ({ text: u.name, kind: libCat as ChipKind, category: chipKindLabel[libCat as ChipKind], desc: u.definition || undefined })),
            ...POOL[libCat].map((t) => ({ text: t, kind: libCat as ChipKind, category: chipKindLabel[libCat as ChipKind], desc: chipDesc(t) })),
          ];
    return (
      <div className="flex flex-col gap-1">
        <div className="-ml-[11px] flex gap-1 overflow-x-auto">
          {cats.map(([k, label]) => (
            <button key={k} type="button" onClick={() => setLibCat(k)} className={subTab(libCat === k)}>
              {label}
            </button>
          ))}
        </div>
        {items.length === 0 ? (
          <p className="py-2 text-[12px] text-text-muted">아직 없어요.</p>
        ) : (
          <div className="flex flex-col">
            {items.map((it, i) => (
              <ChipRow
                key={`${it.text}-${i}`}
                name={it.text}
                desc={it.desc}
                id={`chip::${it.text}`}
                label={it.category}
                onBench={onBench}
                add={add}
                full={full}
                onOpen={() => pickChip(it.kind, it.text, it.category)}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  if (tab === "similar") {
    if (!similarBase) {
      return (
        <p className="py-1 text-[12px] leading-[18px] text-text-muted">
          보드에서 카드를 고르면 그 카드와 닮은 칩을 보여 줘요.
        </p>
      );
    }
    const flat = Object.entries(recs ?? {}).flatMap(([cat, arr]) =>
      arr.map((r) => ({ cat, text: r.chipText, reason: r.reason })),
    );
    const baseName =
      similarBase.name === "축 전체" ? similarBase.axis : similarBase.name.split(">").pop();
    return (
      <div className="flex flex-col gap-1">
        <span className="pb-1 text-[12px] text-[#9a9a9a]">&quot;{baseName}&quot;와 닮은 칩</span>
        {recsLoading && flat.length === 0 && <p className="text-[12px] text-text-muted">닮은 칩 찾는 중…</p>}
        {!recsLoading && flat.length === 0 && <p className="text-[12px] text-text-muted">아직 추천이 없어요.</p>}
        <div className="flex flex-col">
          {flat.map((r, i) => (
            <ChipRow
              key={`${r.cat}-${r.text}-${i}`}
              tag={r.cat}
              name={r.text}
              desc={r.reason}
              id={`chip::${r.text}`}
              label={r.cat}
              onBench={onBench}
              add={add}
              full={full}
              onOpen={() => pickChip(null, r.text, r.cat)}
            />
          ))}
        </div>
      </div>
    );
  }

  // search
  return (
    <div className="flex flex-col gap-1.5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (searchQuery.trim()) runSearch();
        }}
        className="flex h-11 items-center gap-2 rounded-xl border border-white/25 bg-[#0c0c0c] pl-3.5 pr-1.5"
      >
        <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4 shrink-0 text-text-muted" aria-hidden>
          <circle cx="11" cy="11" r="6" stroke="currentColor" strokeWidth="1.8" />
          <path d="M20 20l-4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
        <input
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={`${chipSearchModeLabel[searchMode]}로 찾기`}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-text-primary placeholder:text-text-muted focus:outline-none md:text-[12px]"
        />
        <button
          type="submit"
          disabled={searching || !searchQuery.trim()}
          className="h-8 shrink-0 rounded-full bg-white px-3 text-[12.5px] font-bold text-black disabled:opacity-30"
        >
          찾기
        </button>
      </form>
      <div className="-ml-[11px] flex gap-1">
        {(["keyword", "attribute", "mechanism"] as ChipSearchMode[]).map((m) => (
          <button key={m} type="button" onClick={() => setSearchMode(m)} className={subTab(searchMode === m)}>
            {chipSearchModeLabel[m]}
          </button>
        ))}
      </div>
      {searching && <p className="text-[12px] text-text-muted">찾는 중…</p>}
      {searchResults.length > 0 && (
        <div className="flex flex-col">
          {searchResults.map((r, i) => (
            <ChipRow
              key={`${r}-${i}`}
              name={r}
              id={`chip::${r}`}
              label="검색"
              onBench={onBench}
              add={add}
              full={full}
              onOpen={() => pickChip(null, r, "검색")}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// 칩 안 — 다시 쪼개지 않고 "가져다 쓸 특성"을 골라 작업대에 더한다.
function ChipTraitsView({
  chip,
  info,
  loading,
  onBack,
  onBench,
  add,
  full,
}: {
  chip: { kind: ChipKind | null; text: string; category?: string };
  info: { desc: string; traits: string[] } | undefined;
  loading: boolean;
  onBack: () => void;
  onBench: (id: string) => boolean;
  add: (p: WorkbenchPiece) => void;
  full: boolean;
}) {
  const category = chip.category ?? (chip.kind ? chipKindLabel[chip.kind] : "칩");
  const wholeId = `chip::${chip.text}`;
  const wholeOn = onBench(wholeId);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 border-b border-white/[0.07] pb-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="칩 목록으로"
          className="h-8 w-8 shrink-0 rounded-full bg-[#1f1f1f] text-[16px] text-text-primary"
        >
          ‹
        </button>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-[11px] text-text-muted">{category}</span>
          <span className="truncate text-[15px] font-bold text-text-primary md:text-[13px]">{chip.text}</span>
        </div>
        {wholeOn ? (
          <AddButton on onClick={() => add({ id: wholeId, kind: "chip", label: category, name: chip.text, text: info?.desc ?? "" })} />
        ) : (
          <button
            type="button"
            disabled={full}
            onClick={() => add({ id: wholeId, kind: "chip", label: category, name: chip.text, text: info?.desc ?? "" })}
            className="flex h-8 shrink-0 items-center gap-1 rounded-full border border-white/20 px-3 text-[12.5px] text-text-primary disabled:opacity-30"
          >
            <PlusIcon />
            통째로
          </button>
        )}
      </div>
      {info?.desc && <span className="text-[12.5px] leading-[18px] text-[#bdbdbd]">{info.desc}</span>}
      <span className="pt-1 text-[13px] font-bold text-text-primary">가져다 쓸 특성을 골라요</span>
      <span className="text-[11.5px] leading-[17px] text-text-muted">
        여러 개 고를 수 있어요. 고른 특성은 작업대에 &quot;{chip.text} · 특성&quot;처럼 붙어요.
      </span>
      {loading || !info ? (
        <p className="py-2 text-[12px] text-text-muted">{loading ? "특성 찾는 중…" : "특성을 불러오지 못했어요."}</p>
      ) : (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {info.traits.map((t) => {
            const id = `trait::${chip.text}::${t}`;
            const on = onBench(id);
            return (
              <button
                key={t}
                type="button"
                aria-pressed={on}
                disabled={!on && full}
                onClick={() => add({ id, kind: "chip", label: chip.text, name: t, text: `${chip.text}의 ${t}` })}
                className={`inline-flex h-[38px] items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] disabled:opacity-30 md:h-8 md:text-[12px] ${
                  on
                    ? "border-sky-400/50 bg-sky-400/15 text-sky-50"
                    : "border-white/20 text-text-primary hover:bg-white/[0.05]"
                }`}
              >
                {on && (
                  <svg viewBox="0 0 24 24" fill="none" className="h-3 w-3" aria-hidden>
                    <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
                {t}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
