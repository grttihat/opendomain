"use client";

import { useEffect, useState } from "react";
import InputBar from "./components/InputBar";
import TopBar, { type TopMode } from "./components/TopBar";
import WorkbenchBar from "./components/WorkbenchBar";
import { BenchUiProvider } from "./state/BoardNav";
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
import SpaceScanner from "./components/SpaceScanner";
import InventBench from "./components/InventBench";
import InstitutionBench from "./components/InstitutionBench";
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
    selectedAxes,
  } = useIdea();
  const isFreeTier = Boolean(userGeminiKey) && useUserKey;
  const showChipPanel = chipPanelOpen;
  const [businessInfoOpen, setBusinessInfoOpen] = useState(false);
  const [spaceScanOpen, setSpaceScanOpen] = useState(false);
  const [inventOpen, setInventOpen] = useState(false);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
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
  // 메인 화면: 주제가 아직 없으면(스테이징 전) 제1원리 홈을 보여 준다.
  // "이 질문으로 사고 시작"을 누르면 pendingTopic이 잡히고 기존 사고확장 화면으로 넘어간다.
  const showFirstPrinciplesHome = isFreshTopicHome && !pendingTopic;
  // 축·원리 스코프에서 실행하면(분해·증명·조합) 첫 주제 분해 때처럼 상·하단
  // 컨트롤러를 모두 접는다. 다른 축/원리를 고르면 다시 펼친다.
  const [controllersCollapsed, setControllersCollapsed] = useState(false);
  const focusKey = `${selectedPrinciple?.axis ?? ""}::${selectedPrinciple?.name ?? ""}::${Array.from(selectedAxes).join("|")}`;
  useEffect(() => {
    setControllersCollapsed(false);
  }, [focusKey]);
  // 조합(작업대 서랍)은 카드를 고르지 않아도 열 수 있다.
  const showTopicControllers =
    isFreshTopicHome ||
    ((hasFacetFocus || homeMode === "chip") && !controllersCollapsed);
  // 하단 컨트롤러가 넘겨준 조합 실행 함수(칩 facet·설정을 다 고른 상태).
  const [comboRun, setComboRun] = useState<(() => void) | null>(null);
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
      <DesktopMenuButton
        onOpenBusinessInfo={() => setBusinessInfoOpen(true)}
        onOpenSpaceScan={() => setSpaceScanOpen(true)}
        onOpenInvent={() => setInventOpen(true)}
      />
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
            {showTopicShell && showFirstPrinciplesHome ? (
              <div className="flex min-h-0 flex-1 flex-col pt-8 md:pt-0">
                <InstitutionBench inline />
              </div>
            ) : showTopicShell ? (
              <>
                {/* 인풋바는 항상 상단에 남고, 분해/확장/증명 탭만 facet
                    축/원리 클릭 시 펼쳐진다. */}
                <div className="shrink-0 pt-10 pb-2">
                  <TopBar
                    mode={homeMode}
                    onModeChange={setHomeMode}
                    showModes={showTopicControllers}
                    onRun={() => setControllersCollapsed(true)}
                    comboRun={comboRun}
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
                {/* 작업대 — 카드의 "작업대에"·서랍에서 모은 조각. 분해 설정은
                    고른 카드 아래 컨트롤러가 맡아서 하단 컨트롤러는 없다. */}
                <div className="shrink-0 md:pb-2">
                  <WorkbenchBar />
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
          </nav>
        </>
      <AuthMenu />
      <SessionHistoryDrawer
        open={historyDrawerOpen}
        onClose={() => setHistoryDrawerOpen(false)}
        onOpenBusinessInfo={() => setBusinessInfoOpen(true)}
        onOpenSpaceScan={() => setSpaceScanOpen(true)}
        onOpenInvent={() => setInventOpen(true)}
      />
      <SpaceScanner
        open={spaceScanOpen}
        onClose={() => setSpaceScanOpen(false)}
      />
      <InventBench open={inventOpen} onClose={() => setInventOpen(false)} />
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
        <BenchUiProvider>
          <PageInner />
        </BenchUiProvider>
      </IdeaProvider>
    </DebugErrorBoundary>
  );
}
