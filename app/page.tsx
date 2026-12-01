"use client";

import { useEffect, useState } from "react";
import InputBar from "./components/InputBar";
import TopBar, { type TopMode } from "./components/TopBar";
import BottomBar from "./components/BottomBar";
import DebugErrorBoundary from "./components/DebugErrorBoundary";
import DecompositionTree, {
  FacetJourneyHeader,
} from "./components/DecompositionTree";
import ChipSidePanel from "./components/ChipSidePanel";
import SettingsModal from "./components/SettingsModal";
import BusinessInfoModal from "./components/BusinessInfoModal";
import MemoSidebar from "./components/MemoSidebar";
import LoginModal from "./components/LoginModal";
import AuthMenu from "./components/AuthMenu";
import DesktopMenuButton from "./components/DesktopMenuButton";
import SessionHistoryDrawer from "./components/SessionHistoryDrawer";
import MarketRoom from "./components/MarketRoom";
import ProofVillage from "./components/ProofVillage";
import RelayBoard from "./components/RelayBoard";
import type { IncomingIdea, InventQuest } from "@/lib/sim/societyCrisis";
import { IdeaProvider, useIdea } from "./state/IdeaContext";

function PageInner() {
  const {
    chipPanelOpen,
    setChipPanelOpen,
    setSettingsOpen,
    userGeminiKey,
    useUserKey,
    error,
    clearError,
    splitMemoPageId,
    activeSplitView,
    setActiveSplitView,
    inputMode,
    memoListMode,
    showMemoList,
    startMemoDraft,
    startTopicDraft,
    setPendingTopic,
    loginModalOpen,
    setLoginModalOpen,
    decomposition,
    pendingTopic,
    pages,
    openPage,
    lastMemoView,
    currentPageId,
    chipPanelFullScreen,
    setChipPanelFullScreen,
    selectedPrinciple,
    combinedIdeas,
    selectedAxes,
  } = useIdea();
  const isFreeTier = Boolean(userGeminiKey) && useUserKey;
  const showChipPanel = chipPanelOpen;
  const [businessInfoOpen, setBusinessInfoOpen] = useState(false);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [marketOpen, setMarketOpen] = useState(false);
  // 증명 = 마을. 증명 탭(또는 가상검증)을 누르면 지금 생각을 손에 든 채 바로 마을이 뜬다
  const [proofOpen, setProofOpen] = useState(false);
  // 릴레이 도전 — 여러 사람이 한 목표의 막힌 곳을 사고확장기로 이어 푼다
  const [relayOpen, setRelayOpen] = useState(false);
  // 가상사회 게임 → 사고확장기로 해법을 찾으러 나온 상태. 게임은 MarketRoom
  // 안에 숨은 채로 멈춰 있고, 아이디어를 고르면 들고 돌아간다.
  const [quest, setQuest] = useState<InventQuest | null>(null);
  const [incoming, setIncoming] = useState<IncomingIdea | null>(null);
  const questIdeas = quest ? combinedIdeas.filter((c) => c.createdAt >= quest.startedAt).slice(0, 5) : [];
  const startInvent = (q: { crisisTitle: string; problem: string; origin?: "society" | "market" | "primitive" | "proof" | "relay" }) => {
    setQuest({ ...q, origin: q.origin ?? "society", startedAt: Date.now() });
    setMarketOpen(false);
    setProofOpen(false);
    setRelayOpen(false);
    startTopicDraft();
    setPendingTopic(q.problem);
  };
  const backToGame = (idea?: { title: string; summary: string }) => {
    if (idea && quest) {
      setIncoming({
        title: idea.title,
        summary: idea.summary,
        crisisTitle: quest.crisisTitle,
        problem: quest.problem,
        origin: quest.origin,
      });
    }
    if (quest?.origin === "proof") setProofOpen(true);
    else if (quest?.origin === "relay") setRelayOpen(true);
    else setMarketOpen(true);
    setQuest(null);
  };
  // Topic home mode — null by default so the BottomBar stays hidden until
  // the user explicitly picks 분해 / 확장 / 증명 from the TopBar.
  const [homeMode, setHomeMode] = useState<TopMode | null>(null);
  const inSplit = Boolean(splitMemoPageId) && inputMode === "topic";
  // Memo folder list has its own "+ 새 메모방" button for room creation,
  // so the bottom input bar is just visual noise there — hide it on
  // every list view (empty or not). The input bar still appears inside
  // individual memo rooms where typing is the primary action.
  const hideInputBarInMemoList = inputMode === "memo" && memoListMode;
  // In topic mode, hide the InputBar once the user has staged a topic
  // (pendingTopic set) or already committed one (decomposition / a
  // topic page is open). The pending-topic card below has its own
  // controller + "분해 시작" button — a top input would just add noise
  // and double-input temptation. Still show on the empty-state screen
  // so the user can enter their first topic.
  const inTopicPage =
    inputMode === "topic" &&
    currentPageId !== null &&
    pages.some((p) => p.id === currentPageId && p.type === "topic");
  const hideInputBarInTopic =
    inputMode === "topic" &&
    (Boolean(pendingTopic) || Boolean(decomposition) || inTopicPage);
  const hideInputBar = hideInputBarInMemoList || hideInputBarInTopic;
  // Any topic view (home / pending / decomposition / opened page) renders
  // the global TopBar + BottomBar shell. Memo mode keeps the legacy
  // InputBar bottom dock.
  const showTopicShell = inputMode === "topic";
  // TopBar/BottomBar 가시성 — 원리나 축을 고르지 않은 상태의 decomposition
  // 뷰에서는 상·하단 컨트롤러를 숨겨 트리 자체에 집중하게 하고, facet 축/
  // 원리를 클릭하는 순간 위아래에서 슬라이드-인시킨다. 홈(주제 미입력)은
  // TopBar가 "주제 입력" 창 역할도 하므로 그대로 노출.
  const hasFacetFocus =
    selectedPrinciple !== null || selectedAxes.size > 0;
  // 주제 입력 전 + 주제 스테이징 직후(분해 전)에도 노출 — 스테이징 후
  // 하단 컨트롤러에서 방향·렌즈를 고르고 제출해야 분해가 실행된다.
  const isFreshTopicHome =
    inputMode === "topic" && !decomposition && !inTopicPage;
  const showTopicControllers = isFreshTopicHome || hasFacetFocus;
  const canGoBack = inputMode === "memo" && !memoListMode;
  // Bottom-sheet variant only applies to the "verify auto-opened the
  // chip panel while the user is on a 사고확장 topic" flow. A manual
  // bottom-nav 칩 tap sets chipPanelFullScreen=true, which forces the
  // full-screen layout regardless of inputMode.
  const chipAsBottomSheet =
    showChipPanel &&
    !inSplit &&
    inputMode === "topic" &&
    !chipPanelFullScreen;

  // Any of these overlays sits above the mobile FAB and would otherwise
  // reveal the pill peeking out on the uncovered side of the screen.
  // The CSS selector below hides .mobile-decompose-fab while any of
  // them is open.
  const mobileOverlayOpen =
    chipAsBottomSheet || historyDrawerOpen;

  // Reset the "full-screen chip" flag whenever the panel is closed by
  // any path (its own × button, verify flow, tab retap). Otherwise the
  // flag could linger and force the next verify-triggered open into
  // full-screen too.
  useEffect(() => {
    if (!chipPanelOpen && chipPanelFullScreen) setChipPanelFullScreen(false);
  }, [chipPanelOpen, chipPanelFullScreen, setChipPanelFullScreen]);

  return (
    <div
      data-mobile-overlay={mobileOverlayOpen ? "true" : undefined}
      className="relative flex h-full w-full bg-black"
    >
      <button
        onClick={() => setChipPanelOpen(!showChipPanel)}
        aria-label={showChipPanel ? "칩 패널 닫기" : "칩 패널 열기"}
        title={showChipPanel ? "칩 검색 패널 닫기" : "칩 검색 패널 열기"}
        style={
          showChipPanel
            ? { left: "calc(20rem + 0.75rem)" }
            : undefined
        }
        className={`safe-top-offset absolute z-30 hidden h-8 w-8 items-center justify-center rounded-md text-text-secondary hover:text-text-primary md:flex ${
          showChipPanel
            ? "bg-white/[0.16] text-text-primary"
            : "left-3 bg-white/[0.08] hover:bg-white/[0.16]"
        }`}
      >
        <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4">
          <rect
            x="3"
            y="4"
            width="8"
            height="16"
            rx="1.5"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M14 8h6M14 12h6M14 16h4"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>
      <DesktopMenuButton onOpenBusinessInfo={() => setBusinessInfoOpen(true)} />
      {/* Mobile hamburger — top-left, opens the session history drawer.
          No bg, just the icon. Hidden on the memo tab (a back button
          takes its slot) and when the chip panel is covering the main
          area full-screen (main is hidden, so the hamburger has
          nothing to anchor to). */}
      {inputMode !== "memo" && !(showChipPanel && !chipAsBottomSheet) && (
        <button
          onClick={() => setHistoryDrawerOpen(true)}
          aria-label="세션 히스토리 열기"
          className="safe-top-offset absolute left-3 z-30 flex h-10 w-10 items-center justify-center text-text-secondary hover:text-text-primary md:hidden"
        >
          <svg viewBox="0 0 24 24" fill="none" className="h-7 w-7">
            <path
              d="M4 9h16M4 15h16"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
            />
          </svg>
        </button>
      )}
      {/* Mobile memo-room back button — appears when the user is inside
          a memo room on the memo tab. Taps it to pop back to the folder
          list. */}
      {inputMode === "memo" &&
        !memoListMode &&
        currentPageId !== null &&
        pages.some(
          (p) => p.id === currentPageId && p.type === "memo",
        ) && (
          <button
            onClick={showMemoList}
            aria-label="메모방 목록으로"
            className="safe-top-offset absolute left-3 z-30 flex h-11 w-11 items-center justify-center rounded-md text-text-secondary hover:text-text-primary md:hidden"
          >
            <svg viewBox="0 0 24 24" fill="none" className="h-7 w-7">
              <path
                d="M15 6l-6 6 6 6"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
      {/* Desktop session-history button — sits directly below the chip
          button on the left rail so the user can jump between topic
          sessions without reaching for the mobile-only hamburger. */}
      <button
        onClick={() => setHistoryDrawerOpen(true)}
        aria-label="세션 히스토리 열기"
        title="세션 히스토리"
        style={{
          top: "calc(env(safe-area-inset-top, 0px) + 3.25rem)",
          ...(showChipPanel ? { left: "calc(20rem + 0.75rem)" } : {}),
        }}
        className={`absolute z-30 hidden h-8 w-8 items-center justify-center rounded-md text-text-secondary hover:text-text-primary md:flex ${
          showChipPanel
            ? "bg-white/[0.16] text-text-primary"
            : "left-3 bg-white/[0.08] hover:bg-white/[0.16]"
        }`}
      >
        <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4">
          <path
            d="M4 9h16M4 15h16"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>
      <>
          {showChipPanel && (
            <div
              className={
                chipAsBottomSheet
                  ? "bottom-safe-14 absolute inset-x-0 top-[20%] z-40 flex bg-neutral-900 shadow-2xl md:relative md:inset-auto md:bottom-auto md:z-auto md:h-full md:w-80 md:flex-none md:bg-transparent md:shadow-none"
                  : `${
                      inSplit && activeSplitView !== "chip"
                        ? "hidden md:flex"
                        : "flex"
                    } h-full min-w-0 flex-1 pt-safe-8 pb-safe-14 md:flex-none md:pt-0 md:pb-0`
              }
            >
              <ChipSidePanel />
            </div>
          )}
          <main
            className={`min-w-0 flex-1 overflow-hidden bg-black pt-safe-8 md:pb-0 md:pt-12 ${
              showTopicShell
                ? "flex-col pb-safe-12"
                : "flex-col-reverse md:flex-col pb-safe-14"
            } ${
              inSplit
                ? activeSplitView === "topic"
                  ? "flex"
                  : "hidden md:flex"
                : showChipPanel && !chipAsBottomSheet
                  ? "hidden md:flex"
                  : "flex"
            }`}
          >
            {showTopicShell ? (
              <>
                {/* 인풋바는 항상 상단에 남고, 분해/확장/증명 탭만 facet
                    축/원리 클릭 시 펼쳐진다. */}
                <div className="shrink-0 pt-10 pb-2">
                  <TopBar
                    mode={homeMode}
                    onModeChange={(m) => {
                      // 증명은 마을에서 한다 — 누르면 바로 마을
                      if (m === "verify") {
                        setProofOpen(true);
                        return;
                      }
                      setHomeMode(m);
                    }}
                    showModes={showTopicControllers}
                  />
                </div>
                {decomposition && (
                  <div className="shrink-0 px-6 pb-2 pt-1">
                    <FacetJourneyHeader />
                  </div>
                )}
                <div className="flex-1 min-h-0 overflow-auto">
                  <DecompositionTree />
                </div>
                <div
                  className={`shrink-0 overflow-hidden transition-all duration-200 ease-out ${
                    showTopicControllers
                      ? "max-h-[20rem] translate-y-0 opacity-100"
                      : "max-h-0 translate-y-2 opacity-0 pointer-events-none"
                  }`}
                >
                  <div className="pb-1">
                    <BottomBar mode={homeMode} />
                  </div>
                </div>
              </>
            ) : (
              <>
                {!hideInputBar && <InputBar />}
                <DecompositionTree />
              </>
            )}
          </main>
          {inSplit && (
            <div
              className={`${
                activeSplitView === "memo" ? "flex" : "hidden"
              } h-full min-w-0 flex-1 pb-safe-14 pt-safe-16 md:flex md:flex-none md:pb-0 md:pt-12`}
            >
              <MemoSidebar />
            </div>
          )}
          <nav className="safe-bottom absolute inset-x-0 bottom-0 z-30 flex border-t border-black bg-black md:hidden">
            {(
              [
                { key: "topic", label: "사고확장" },
                { key: "memo", label: "메모" },
              ] as const
            ).map((t) => {
              const active = inSplit
                ? activeSplitView === t.key
                : !showChipPanel && inputMode === t.key;
              return (
                <button
                  key={t.key}
                  onClick={() => {
                    if (inSplit) {
                      setActiveSplitView(t.key);
                      return;
                    }
                    if (showChipPanel) setChipPanelOpen(false);
                    // Memo tab landing (카톡-식): always restore the
                    // user's last memo-tab view (`lastMemoView`). The
                    // in-room back button is how the user explicitly
                    // leaves a room, so tab clicks never force a jump
                    // to the list. First-time entry (lastMemoView=null)
                    // lands on the folder list regardless of whether
                    // any room exists yet.
                    if (t.key === "memo") {
                      if (
                        typeof lastMemoView === "string" &&
                        lastMemoView !== "list" &&
                        pages.some(
                          (p) =>
                            p.id === lastMemoView && p.type === "memo",
                        )
                      ) {
                        openPage(lastMemoView);
                      } else {
                        showMemoList();
                      }
                    } else if (t.key === "topic") {
                      startTopicDraft();
                    }
                  }}
                  className={`flex h-12 flex-1 items-center justify-center text-[14px] transition-colors ${
                    active
                      ? "text-text-primary"
                      : "text-text-muted hover:text-text-secondary"
                  }`}
                >
                  <span>{t.label}</span>
                </button>
              );
            })}
            <button
              onClick={() => setProofOpen(true)}
              className="flex h-12 flex-1 items-center justify-center text-[14px] text-text-muted transition-colors hover:text-text-secondary"
            >
              <span>가상검증</span>
            </button>
            <button
              onClick={() => setRelayOpen(true)}
              className="flex h-12 flex-1 items-center justify-center text-[14px] text-amber-200 transition-colors hover:text-amber-100"
            >
              <span>🏃 릴레이</span>
            </button>
          </nav>
        </>
      {quest && !marketOpen && (
        <div className="safe-top fixed left-1/2 top-2 z-40 flex w-[min(560px,calc(100%-24px))] -translate-x-1/2 flex-col gap-2 rounded-2xl bg-[#1d1a10]/95 p-3 shadow-lg ring-1 ring-amber-300/30">
          <div className="flex items-center gap-2">
            <span className="flex-1 text-[12px] text-amber-200">
              {quest.origin === "relay" ? "🏃 릴레이 바통 쥐는 중" : quest.origin === "proof" ? "🔍 증명 마을 멈춤" : quest.origin === "market" ? "🛍️ 가상시장 멈춤" : quest.origin === "primitive" ? "🌱 마을 멈춤" : "🎮 게임 멈춤"} · 「
              {quest.crisisTitle}」 해법 찾는 중
              <span className="block text-[11px] text-text-muted">
                {questIdeas.length > 0
                  ? "조합으로 나온 아이디어를 게임에 가져갈 수 있어요."
                  : "주제를 분해하고 칩과 조합해 아이디어를 만들어 보세요."}
              </span>
            </span>
            <button
              type="button"
              onClick={() => backToGame()}
              className="shrink-0 rounded-full bg-white/[0.12] px-3 py-1.5 text-[12px] text-text-primary hover:bg-white/[0.2]"
            >
              {quest.origin === "relay" ? "릴레이로" : "게임으로"}
            </button>
          </div>
          {questIdeas.map((idea) => (
            <button
              key={idea.id}
              type="button"
              onClick={() => backToGame(idea)}
              className="rounded-xl bg-white/[0.06] px-3 py-2 text-left text-[12px] hover:bg-white/[0.12]"
            >
              <span className="text-text-primary">🧪 {idea.title}</span>
              <span className="block truncate text-text-muted">{idea.summary}</span>
              <span className="text-amber-200">
                {quest.origin === "relay" ? "이 아이디어로 막힌 곳 풀러 가기 →" : quest.origin === "proof" ? "이 생각으로 고쳐서 마을에서 다시 보기 →" : quest.origin === "market" ? "이 해법을 제품에 적용해보기 →" : "이 해법을 게임에 가져가기 →"}
              </span>
            </button>
          ))}
        </div>
      )}
      {proofOpen && (
        <ProofVillage
          seedIdea={
            incoming?.origin === "proof"
              ? ""
              : combinedIdeas[0]
                ? `${combinedIdeas[0].title} — ${combinedIdeas[0].summary}`
                : selectedPrinciple?.text ?? decomposition?.topicText ?? pendingTopic ?? ""
          }
          recentIdeas={combinedIdeas.slice(0, 5).map((c) => `${c.title} — ${c.summary}`)}
          onClose={() => setProofOpen(false)}
          onInvent={startInvent}
          incoming={incoming?.origin === "proof" ? incoming : null}
          onIncomingDone={() => setIncoming(null)}
          onOpenLab={() => {
            setProofOpen(false);
            setMarketOpen(true);
          }}
        />
      )}
      {relayOpen && (
        <RelayBoard
          onClose={() => setRelayOpen(false)}
          onInvent={startInvent}
          incoming={incoming?.origin === "relay" ? incoming : null}
          onIncomingDone={() => setIncoming(null)}
          recentIdeas={combinedIdeas.slice(0, 5).map((c) => `${c.title} — ${c.summary}`)}
        />
      )}
      <MarketRoom
        open={marketOpen}
        onClose={() => setMarketOpen(false)}
        onInvent={startInvent}
        incoming={incoming?.origin === "relay" ? null : incoming}
        onIncomingDone={() => setIncoming(null)}
        initialIdea={
          combinedIdeas[0]
            ? `${combinedIdeas[0].title} — ${combinedIdeas[0].summary}`
            : selectedPrinciple?.text ??
              decomposition?.topicText ??
              pendingTopic ??
              ""
        }
      />
      <AuthMenu />
      <SessionHistoryDrawer
        open={historyDrawerOpen}
        onClose={() => setHistoryDrawerOpen(false)}
        onOpenBusinessInfo={() => setBusinessInfoOpen(true)}
      />
      <LoginModal
        open={loginModalOpen}
        onClose={() => setLoginModalOpen(false)}
      />
      <SettingsModal />
      <BusinessInfoModal
        open={businessInfoOpen}
        onClose={() => setBusinessInfoOpen(false)}
      />
      {error && (
        <div className="absolute bottom-4 left-1/2 z-40 flex max-w-[600px] -translate-x-1/2 items-start gap-3 rounded-md bg-red-900/80 px-4 py-2 text-[11px] text-red-100 shadow-lg">
          <span className="text-red-300">⚠</span>
          <span className="flex-1 whitespace-pre-wrap break-words">
            {error}
          </span>
          <button
            onClick={clearError}
            className="shrink-0 text-red-300 hover:text-red-100"
            aria-label="에러 닫기"
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}

export default function Page() {
  return (
    <DebugErrorBoundary>
      <IdeaProvider>
        <PageInner />
      </IdeaProvider>
    </DebugErrorBoundary>
  );
}
