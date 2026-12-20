"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { PROMPT_VERSION, type BigCategory, type ChipKind } from "@/lib/constants";
import type { TopicDecomposition } from "@/lib/types";
import type { ChipRecommendations, CombinedIdea } from "@/lib/llm";
import {
  loadTopicDecomposition,
  saveTopicDecomposition,
} from "@/lib/storage";
import { lensKey, type SelectedLens } from "@/lib/lenses";
import { apiPath } from "@/lib/apiPath";
import type { ChipSearchMode } from "@/lib/prompts";
import {
  DEFAULT_PURPOSE_ID,
  kBuiltinPurposes,
  type ThinkingPurpose,
} from "@/lib/purposes";
import {
  DEFAULT_DIRECTION_ID,
  DEFAULT_EXPAND_DIRECTION_ID,
  kBuiltinDirections,
  type ThinkingAxis,
  type ThinkingDirection,
} from "@/lib/directions";
import type { VerifyReport, FocusChipCandidate } from "@/lib/verify";
import { kBaseConditionPk } from "@/lib/tuner";
import { kChipTraits } from "@/lib/chipTraits";
import type { FocusMatrixReq } from "@/lib/prompts";

type Status = "idle" | "loading" | "error";

export type SelectedPrinciple = { axis: string; name: string; text: string };
export type SelectedChip = { kind: ChipKind; text: string };

export type CombineInput = {
  chipKind?: ChipKind | null;
  chipCategory?: string | null;
  chipText: string;
  chipReason?: string | null;
  chipFacet?: { axis: string; principle: string } | null;
  topicFacet?: { axis: string; principle: string } | null;
  // topicFacet 축의 특정 항목(예: 증명 요건)에 결과를 묶을 때 그 이름.
  topicName?: string | null;
  // 조합 전용 렌즈. 생략 시 전역 selectedLens.
  lens?: SelectedLens | null;
  // 조합 결과를 어떤 사고 방향·실행 결과 형태로 낼지.
  directionLabel?: string | null;
  resultType?: BigCategory | null;
};

export type CombinedIdeaRecord = CombinedIdea & {
  id: string;
  createdAt: number;
  chipText: string;
  chipLabel: string;
  topicAxis: string | null;
  topicName: string | null;
  // 작업대에서 붙인 결과면 그 재료와 붙인 방식 — 재료 하나를 빼고 다시
  // 붙일 때 쓴다.
  recipe?: WorkbenchPiece[];
  recipeOpts?: WorkbenchCombineOpts;
};

// 작업대 조각 — 보드의 카드(축·원리·조합 결과)나 서랍의 칩(또는 칩의 한 면).
// anchor가 있는 조각은 보드 위 위치가 있어서, 붙인 결과가 그 카드 옆에 달린다.
export type WorkbenchPiece = {
  id: string;
  kind: "facet" | "chip";
  label: string;
  name: string;
  text: string;
  anchor?: { axis: string; name: string; text: string } | null;
};

export type WorkbenchCombineOpts = {
  directionLabel?: string | null;
  resultType?: BigCategory | null;
};

export type InputMode = "topic" | "memo";

export type ChipSearchHistoryItem = {
  id: string;
  query: string;
  mode: ChipSearchMode;
  at: number;
  count: number;
};

export type DecompositionHistoryItem = {
  id: string;
  chipKind: ChipKind;
  chipText: string;
  directionId: string;
  lens: SelectedLens | null;
  resultType: BigCategory | null;
  axisToPrinciple: Record<string, string>;
  at: number;
};

export type Memo = {
  id: string;
  text: string;
  createdAt: number;
};

export type Page = {
  id: string;
  type: "topic" | "memo";
  title: string;
  createdAt: number;
  topicSnapshot?: TopicDecomposition;
  // Extended session state so closing a page and reopening it later
  // restores the full exploration (sub-facet decompositions, verify
  // results, expanded cards). Written continuously via effect while
  // the page is current.
  subFacetSnapshot?: Record<
    string,
    Array<{
      key: string;
      directionId: string;
      lens: SelectedLens | null;
      resultType: BigCategory | null;
      subFacets: Record<string, string>;
    }>
  >;
  verifySnapshot?: Record<
    string,
    Array<{
      key: string;
      lens: SelectedLens | null;
      report: VerifyReport;
    }>
  >;
  expandedSnapshot?: string[];
  memoIds?: string[]; // memos belonging to this memo folder page
};

export type ActivityPayload =
  | {
      kind: "topic";
      topicText: string;
      bigCategory: BigCategory;
      purposeId: string;
      // Direction / resultType / custom context picked on the pending card
      // when the user kicked off the decompose. Replay uses them so the
      // reopened decomposition matches what the user originally saw.
      directionId?: string;
      directionLabel?: string;
      resultType?: BigCategory | null;
      userContext?: string;
    }
  | { kind: "chip"; query: string; mode: ChipSearchMode }
  | { kind: "combine"; combinedIdeaId: string }
  | { kind: "memo"; memoId: string };

export type ActivityEntry = {
  id: string;
  createdAt: number;
  kind: "topic" | "chip" | "memo" | "combine";
  title: string;
  subtitle?: string;
  payload?: ActivityPayload;
};

export type AttachedChip = {
  id: string;
  chipText: string;
  chipKind?: ChipKind;
  reason?: string;
  source: "library" | "similar" | "search";
  kindOrCategory: string;
};

export type UserChipKind = ChipKind | "memo";

export type UserChip = {
  id: string;
  name: string;
  definition: string;
  text: string; // canonical text used for combine/decompose APIs
  kind: UserChipKind;
  source: "memo";
  createdAt: number;
};

type Ctx = {
  topicText: string;
  bigCategory: BigCategory;
  setTopicText: (v: string) => void;
  setBigCategory: (v: BigCategory) => void;

  topicPurposeId: string;
  setTopicPurposeId: (id: string) => void;

  pendingTopic: string | null;
  setPendingTopic: (text: string | null) => void;
  cancelPending: () => void;
  commitPending: (purposeId: string, axis?: ThinkingAxis) => Promise<void>;

  pages: Page[];
  currentPageId: string | null;
  draftType: "topic" | "memo" | null;
  startTopicDraft: () => void;
  startMemoDraft: () => void;
  goHome: () => void;
  openPage: (id: string) => void;
  deletePage: (id: string) => void;

  topicDirectionId: string;
  setTopicDirectionId: (id: string) => void;
  topicExpandDirectionId: string;
  setTopicExpandDirectionId: (id: string) => void;
  topicResultType: BigCategory | null;
  setTopicResultType: (rt: BigCategory | null) => void;
  // Topic-level draft state owned by the InputBar + popover. Picked
  // BEFORE enter so the first submit already carries the user's choice —
  // the historic "enter then pick on pending card" step is removed.
  topicMode: "explore" | "verify";
  setTopicMode: (m: "explore" | "verify") => void;
  topicVerifyLens: SelectedLens | null;
  setTopicVerifyLens: (lens: SelectedLens | null) => void;
  topicDraftContext: string;
  setTopicDraftContext: (text: string) => void;

  decomposition: TopicDecomposition | null;
  status: Status;
  error: string | null;
  clearError: () => void;
  runDecompose: (text?: string) => Promise<void>;

  selectedAxes: Set<string>;
  toggleAxis: (name: string) => void;
  clearAxes: () => void;

  facetDecompositions: Record<string, Record<string, string>>;
  facetStatus: Record<string, Status>;
  axisFacetGens: Record<
    string,
    Array<{
      key: string;
      directionId: string;
      lens: SelectedLens | null;
      resultType: BigCategory | null;
      subFacets: Record<string, string>;
    }>
  >;
  removeAxisGen: (axis: string, key: string) => void;
  runDecomposeFacet: (
    axis: string,
    directionId?: string,
    lens?: SelectedLens | null,
    resultType?: BigCategory | null,
  ) => Promise<void>;
  facetDirection: Record<string, string>;
  setFacetDirection: (axis: string, directionId: string) => void;
  facetLens: Record<string, SelectedLens | null>;
  setFacetLens: (axis: string, lens: SelectedLens | null) => void;
  facetResultType: Record<string, BigCategory | null>;
  setFacetResultType: (axis: string, resultType: BigCategory | null) => void;

  customPurposes: ThinkingPurpose[];
  addCustomPurpose: (label: string) => void;
  removeCustomPurpose: (id: string) => void;
  customDirections: ThinkingDirection[];
  addCustomDirection: (label: string) => void;
  removeCustomDirection: (id: string) => void;

  subFacetDerived: Record<
    string,
    Array<{
      key: string;
      directionId: string;
      lens: SelectedLens | null;
      resultType: BigCategory | null;
      subFacets: Record<string, string>;
    }>
  >;
  subFacetDerivedStatus: Record<string, Status>;
  runDecomposeSubFacet: (
    axis: string,
    name: string,
    text: string,
    directionId: string,
    lens: SelectedLens | null,
    resultType: BigCategory | null,
  ) => Promise<void>;
  principleDirection: Record<string, string>;
  principleLens: Record<string, SelectedLens | null>;
  principleResultType: Record<string, BigCategory | null>;
  setPrincipleDirection: (pk: string, directionId: string) => void;
  setPrincipleLens: (pk: string, lens: SelectedLens | null) => void;
  setPrincipleResultType: (pk: string, resultType: BigCategory | null) => void;

  selectedPrinciple: SelectedPrinciple | null;
  selectPrinciple: (p: SelectedPrinciple | null) => void;

  // Global set of principle keys currently expanded. Persists across
  // remounts/selection changes; only closes when the user explicitly
  // re-clicks the same card.
  expandedPrinciples: Set<string>;
  markPrincipleExpanded: (pk: string) => void;
  markPrincipleCollapsed: (pk: string) => void;

  // Principle keys the user has flagged as the realization blocker —
  // the specific sub-principle that keeps the parent idea from being
  // feasible. Downstream flows (chip search, combine) can prioritize
  // these when suggesting cross-domain analogs.
  blockerPrinciples: Set<string>;
  toggleBlockerPrinciple: (pk: string) => void;

  // Per-principle controller mode: "explore" (default) uses the
  // decomposition chips (direction/lens/result), "verify" swaps them for
  // verification method + evaluation chips. Kept per-pk so different
  // principles can be in different modes simultaneously.
  principleControllerMode: Record<string, "explore" | "expand" | "verify">;
  setPrincipleControllerMode: (
    pk: string,
    mode: "explore" | "expand" | "verify",
  ) => void;
  principleVerifyLens: Record<string, SelectedLens | null>;
  setPrincipleVerifyLens: (pk: string, lens: SelectedLens | null) => void;
  // Free-text parent-axis tuning. User types additional context/guidance
  // that gets injected into the next decompose or verify request's prompt
  // for that principle. Keyed per pk.
  principleCustomContext: Record<string, string>;
  setPrincipleCustomContext: (pk: string, text: string) => void;
  verifyDerived: Record<
    string,
    Array<{
      key: string;
      lens: SelectedLens | null;
      report: VerifyReport;
    }>
  >;
  verifyDerivedStatus: Record<string, Status>;
  runVerifyFacet: (
    axis: string,
    name: string,
    text: string,
    lens: SelectedLens | null,
  ) => Promise<void>;

  chipRecommendations: Record<string, ChipRecommendations>;
  chipStatus: Record<string, Status>;
  runRecommendChips: (axis: string, name: string, text: string) => Promise<void>;

  // When set, the chip panel's 유사칩 tab switches to feasibility-reduction
  // mode: it fetches chips whose mechanism *outputs* this token (used when
  // the user clicks a verify dangling need or substitute direction).
  chipFocusTargetOutput: string | null;
  setChipFocusTargetOutput: (token: string | null) => void;
  // Paired with chipFocusTargetOutput: when set, the chip search is
  // further constrained to "produces targetOutput WITHOUT depending on
  // this need" (wingless-fan lateral move, triggered by clicking a
  // need pill in a verify requirement).
  chipFocusExcludeNeed: string | null;
  setChipFocusExcludeNeed: (token: string | null) => void;
  // The full requirement set from the verify report that triggered the
  // focus mode. Needed so the chip panel can run the 후보 × 요건 매칭
  // matrix instead of a flat list.
  chipFocusRequirements: FocusMatrixReq[] | null;
  setChipFocusRequirements: (reqs: FocusMatrixReq[] | null) => void;
  chipFocusMatrix: Record<string, FocusChipCandidate[]>;
  chipFocusMatrixStatus: Record<string, Status>;
  runChipFocusMatrix: (
    axis: string,
    name: string,
    text: string,
  ) => Promise<void>;

  selectedChip: SelectedChip | null;
  selectChip: (c: SelectedChip | null) => void;
  chipDecompositions: Record<string, Record<string, string>>;
  chipDecompStatus: Record<string, Status>;
  runDecomposeChip: (
    kind: ChipKind,
    text: string,
    directionId?: string,
    lens?: SelectedLens | null,
    resultType?: BigCategory | null,
  ) => Promise<void>;
  chipDecompDirection: Record<string, string>;
  setChipDecompDirection: (
    kind: ChipKind,
    text: string,
    directionId: string,
  ) => void;
  chipDecompLens: Record<string, SelectedLens | null>;
  setChipDecompLens: (
    kind: ChipKind,
    text: string,
    lens: SelectedLens | null,
  ) => void;
  chipDecompResultType: Record<string, BigCategory | null>;
  setChipDecompResultType: (
    kind: ChipKind,
    text: string,
    resultType: BigCategory | null,
  ) => void;

  combinedIdeas: CombinedIdeaRecord[];
  combineStatus: Status;
  apiHeaders: () => Record<string, string>;
  runCombine: (input: CombineInput) => Promise<void>;
  clearCombined: () => void;

  workbench: WorkbenchPiece[];
  toggleWorkbenchPiece: (p: WorkbenchPiece) => void;
  removeWorkbenchPiece: (id: string) => void;
  clearWorkbench: () => void;
  workbenchOpts: WorkbenchCombineOpts;
  setWorkbenchOpts: (o: WorkbenchCombineOpts) => void;
  // 칩에서 가져다 쓸 특성 — 기본 칩은 미리 적어 둔 것, 그 밖은 AI.
  chipTraits: Record<string, { desc: string; traits: string[] }>;
  chipTraitsStatus: Record<string, Status>;
  runChipTraits: (text: string, category?: string | null) => Promise<void>;
  runWorkbenchCombine: (
    pieces?: WorkbenchPiece[],
    opts?: WorkbenchCombineOpts,
  ) => Promise<void>;

  inputMode: InputMode;
  setInputMode: (m: InputMode) => void;

  memos: Memo[];
  addMemo: (text: string) => void;
  removeMemo: (id: string) => void;
  reorderMemos: (fromIdx: number, toIdx: number) => void;
  memoAsTopic: (memoId: string, override?: string) => Promise<void>;
  memoAsChip: (memoId: string) => Promise<void>;

  userChips: UserChip[];
  chipifyMemo: (memoId: string, override?: string) => void;
  removeUserChip: (id: string) => void;
  addUserChip: (input: {
    kind: UserChipKind;
    name: string;
    definition: string;
  }) => void;

  chipifyPending: { memoId: string | null; text: string } | null;
  startChipify: (memoId: string, override?: string) => void;
  cancelChipify: () => void;
  saveChipify: (input: {
    kind: UserChipKind;
    name: string;
    definition: string;
  }) => void;

  splitMemoPageId: string | null;
  setSplitMemoPageId: (v: string | null) => void;
  activeSplitView: "memo" | "topic" | "chip";
  setActiveSplitView: (v: "memo" | "topic" | "chip") => void;
  centerMode: "chip" | "topic";
  setCenterMode: (v: "chip" | "topic") => void;

  memoListMode: boolean;
  lastMemoView: string | null;
  pinnedMemoPageIds: Set<string>;
  togglePinMemoPage: (id: string) => void;
  createEmptyMemoPage: (title: string) => string;
  renameMemoPage: (id: string, title: string) => void;
  // Monotonic counter — InputBar watches this to focus its text
  // field whenever a flow (e.g. "+ 새 메모방" dialog) wants the
  // keyboard up.
  memoInputFocusTick: number;
  requestMemoInputFocus: () => void;
  // Increments every time startTopicDraft is called. InputBar watches
  // this to drop its "committedOnce → collapsed" flag so a fresh draft
  // reopens the expanded layout. Needed because startTopicDraft and the
  // in-flight runDecompose both touch topicText/currentPageId, so those
  // state values alone can't distinguish a user-initiated reset.
  topicDraftTick: number;
  // When true, the chip panel ignores the bottom-sheet layout and
  // renders at full screen. Set by the bottom-nav 칩 tab click so a
  // deliberate chip-tab navigation isn't boxed into the small
  // "verify-triggered" sheet.
  chipPanelFullScreen: boolean;
  setChipPanelFullScreen: (v: boolean) => void;
  showMemoList: () => void;

  multiAxisResults: Record<string, string>;
  multiAxisStatus: Status;
  multiAxisDirection: string;
  multiAxisLens: SelectedLens | null;
  multiAxisResultType: BigCategory | null;
  setMultiAxisDirection: (id: string) => void;
  setMultiAxisLens: (lens: SelectedLens | null) => void;
  setMultiAxisResultType: (rt: BigCategory | null) => void;
  runDecomposeMultiAxis: (
    directionId?: string,
    lens?: SelectedLens | null,
    resultType?: BigCategory | null,
  ) => Promise<void>;

  chipSearchQuery: string;
  setChipSearchQuery: (v: string) => void;
  chipSearchMode: ChipSearchMode;
  setChipSearchMode: (m: ChipSearchMode) => void;
  chipSearchResults: string[];
  chipSearchStatus: Status;
  runChipSearch: () => Promise<void>;
  chipSearchHistory: ChipSearchHistoryItem[];
  rerunChipSearch: (item: ChipSearchHistoryItem) => Promise<void>;
  clearChipSearchHistory: () => void;

  decompositionHistory: DecompositionHistoryItem[];
  clearDecompositionHistory: () => void;
  removeDecompositionHistoryItem: (id: string) => void;

  chipPanelOpen: boolean;
  setChipPanelOpen: (v: boolean) => void;

  activityLog: ActivityEntry[];
  openActivity: (entry: ActivityEntry) => Promise<void>;
  focusedCombinedIdeaId: string | null;
  setFocusedCombinedIdeaId: (id: string | null) => void;
  activityPanelOpen: boolean;
  setActivityPanelOpen: (v: boolean) => void;

  userGeminiKey: string | null;
  setUserGeminiKey: (v: string | null) => void;
  useUserKey: boolean;
  setUseUserKey: (v: boolean) => void;
  settingsOpen: boolean;
  setSettingsOpen: (v: boolean) => void;

  authSession: Session | null;
  authUser: User | null;
  authReady: boolean;
  loginModalOpen: boolean;
  setLoginModalOpen: (v: boolean) => void;
  signOut: () => Promise<void>;

  attachedChips: Record<string, AttachedChip[]>;
  attachChip: (principleKey: string, chip: AttachedChip) => void;
  removeAttachedChip: (principleKey: string, chipId: string) => void;

  selectedLens: SelectedLens | null;
  setSelectedLens: (lens: SelectedLens | null) => void;
  lensHistory: SelectedLens[];
  removeLensFromHistory: (lens: SelectedLens) => void;
  customLenses: { discipline: string; scholars: string[] }[];
  addCustomLens: (discipline: string) => void;
  removeCustomLens: (discipline: string) => void;

  customResultTypes: string[];
  addCustomResultType: (label: string) => void;
  removeCustomResultType: (label: string) => void;
  addCustomScholar: (discipline: string, scholar: string) => void;
  removeCustomScholar: (discipline: string, scholar: string) => void;
};

const IdeaCtx = createContext<Ctx | null>(null);

const principleKey = (axis: string, name: string) => `${axis}::${name}`;

// 주제 단계에서 추가한 조건은 하위 facet 요청에도 계속 적용된다.
const scopedUserContext = (
  ctx: Record<string, string>,
  topicText: string | undefined,
  pk: string,
): string | undefined => {
  const topicPk = topicText ? `주제::${topicText}` : null;
  const parts = [
    ctx[kBaseConditionPk],
    topicPk && topicPk !== pk ? ctx[topicPk] : undefined,
    ctx[pk],
  ]
    .map((s) => s?.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.join("\n") : undefined;
};
const chipKey = (kind: ChipKind, text: string) => `${kind}::${text}`;
const facetKey = (
  axis: string,
  directionId: string,
  lens: SelectedLens | null,
  resultType: BigCategory | null,
  providerTag: string,
) =>
  `${axis}::${directionId}::${lensKey(lens)}::${resultType ?? "*"}::${providerTag}`;
const chipDecompKey = (
  kind: ChipKind,
  text: string,
  directionId: string,
  lens: SelectedLens | null,
  resultType: BigCategory | null,
  providerTag: string,
) =>
  `${chipKey(kind, text)}::${directionId}::${lensKey(lens)}::${resultType ?? "*"}::${providerTag}`;

export function IdeaProvider({ children }: { children: ReactNode }) {
  const [topicText, setTopicText] = useState("");
  const [bigCategory, setBigCategory] = useState<BigCategory>("서비스");
  const [topicPurposeId, setTopicPurposeId] = useState<string>(DEFAULT_PURPOSE_ID);
  // Draft state the InputBar + popover writes into before enter. These
  // persist across popover opens so the user's last choice sticks.
  const [topicMode, setTopicMode] = useState<"explore" | "verify">("explore");
  const [topicVerifyLens, setTopicVerifyLens] = useState<SelectedLens | null>(
    null,
  );
  const [topicDraftContext, setTopicDraftContext] = useState<string>("");
  const [pendingTopic, setPendingTopic] = useState<string | null>(null);
  const [userChips, setUserChips] = useState<UserChip[]>([]);
  const [chipifyPending, setChipifyPending] = useState<
    { memoId: string | null; text: string } | null
  >(null);
  const [splitMemoPageId, setSplitMemoPageId] = useState<string | null>(null);
  const [activeSplitView, setActiveSplitView] = useState<
    "memo" | "topic" | "chip"
  >("topic");
  const [centerMode, setCenterMode] = useState<"chip" | "topic">("topic");
  const [memoListMode, setMemoListMode] = useState(false);
  // Remember the user's last memo-tab UI state so switching to another
  // bottom-nav tab and back lands on exactly that view (카톡 식). Values:
  //   null → user has not visited the memo tab yet (first-use)
  //   "list" → last on the folder list
  //   <pageId> → last inside that specific memo room
  const [lastMemoView, setLastMemoViewState] = useState<string | null>(null);
  const [pinnedMemoPageIds, setPinnedMemoPageIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [memoInputFocusTick, setMemoInputFocusTick] = useState(0);
  const [topicDraftTick, setTopicDraftTick] = useState(0);
  const [chipPanelFullScreen, setChipPanelFullScreen] = useState(false);

  const togglePinMemoPage = useCallback((id: string) => {
    setPinnedMemoPageIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const renameMemoPage = useCallback((id: string, title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    setPages((prev) =>
      prev.map((p) => (p.id === id && p.type === "memo" ? { ...p, title: trimmed } : p)),
    );
  }, []);

  const requestMemoInputFocus = useCallback(() => {
    setMemoInputFocusTick((t) => t + 1);
  }, []);
  const [multiAxisResultsByKey, setMultiAxisResultsByKey] = useState<
    Record<string, Record<string, string>>
  >({});
  const [multiAxisStatusByKey, setMultiAxisStatusByKey] = useState<
    Record<string, Status>
  >({});
  const [multiAxisDirection, setMultiAxisDirection] = useState<string>(
    DEFAULT_DIRECTION_ID,
  );
  const [multiAxisLens, setMultiAxisLensState] = useState<SelectedLens | null>(
    null,
  );
  const [multiAxisResultType, setMultiAxisResultType] =
    useState<BigCategory | null>(null);

  const showMemoList = useCallback(() => {
    setMemoListMode(true);
    setInputMode("memo");
    setCurrentPageId(null);
    setDraftType("memo");
    setPendingTopic(null);
    setDecomposition(null);
    setSplitMemoPageId(null);
    setLastMemoViewState("list");
  }, []);

  // Create a memo folder with the given title but no memos yet, then
  // drop the user straight into that folder. Powers the "+ 새 메모방"
  // dialog flow: user names the room, then starts typing memos.
  const createEmptyMemoPage = useCallback((title: string): string => {
    const trimmed = title.trim() || "새 메모방";
    const id = `page-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const page: Page = {
      id,
      type: "memo",
      title: trimmed,
      createdAt: Date.now(),
      memoIds: [],
    };
    setPages((prev) => [page, ...prev]);
    setCurrentPageId(id);
    setMemoListMode(false);
    setInputMode("memo");
    setDraftType(null);
    setPendingTopic(null);
    setDecomposition(null);
    setLastMemoViewState(id);
    setMemoInputFocusTick((t) => t + 1);
    return id;
  }, []);
  const [pages, setPages] = useState<Page[]>([]);
  const [currentPageId, setCurrentPageId] = useState<string | null>(null);
  const [draftType, setDraftType] = useState<"topic" | "memo" | null>("topic");
  const [topicDirectionId, setTopicDirectionId] = useState<string>(
    DEFAULT_DIRECTION_ID,
  );
  const [topicExpandDirectionId, setTopicExpandDirectionId] = useState<string>(
    DEFAULT_EXPAND_DIRECTION_ID,
  );
  const [topicResultType, setTopicResultType] = useState<BigCategory | null>(
    null,
  );

  const cancelPending = useCallback(() => {
    setPendingTopic(null);
    setSplitMemoPageId(null);
  }, []);

  const goHome = useCallback(() => {
    setCurrentPageId(null);
    setDraftType(null);
    setPendingTopic(null);
    setTopicText("");
    setDecomposition(null);
    setSplitMemoPageId(null);
  }, []);

  const startTopicDraft = useCallback(() => {
    setCurrentPageId(null);
    setDraftType("topic");
    setInputMode("topic");
    setPendingTopic(null);
    setTopicText("");
    setDecomposition(null);
    setMemoListMode(false);
    // 새 세션 — 이전 세션에서 고른 카드·축을 비운다.
    setSelectedPrinciple(null);
    setSelectedAxes(new Set());
    setTopicDraftTick((t) => t + 1);
  }, []);

  const startMemoDraft = useCallback(() => {
    setCurrentPageId(null);
    setDraftType("memo");
    setInputMode("memo");
    setPendingTopic(null);
    setDecomposition(null);
    setMemoListMode(false);
  }, []);

  const openPage = useCallback(
    (id: string) => {
      const page = pages.find((p) => p.id === id);
      if (!page) return;
      setDraftType(null);
      setCurrentPageId(id);
      setPendingTopic(null);
      setMemoListMode(false);
      if (page.type === "topic") {
        setInputMode("topic");
        setDecomposition(page.topicSnapshot ?? null);
        setSubFacetDerived(page.subFacetSnapshot ?? {});
        setVerifyDerived(page.verifySnapshot ?? {});
        setExpandedPrinciples(new Set(page.expandedSnapshot ?? []));
      } else {
        setInputMode("memo");
        setDecomposition(null);
        setLastMemoViewState(id);
      }
    },
    [pages],
  );

  const deletePage = useCallback(
    (id: string) => {
      setPages((prev) => prev.filter((p) => p.id !== id));
      if (currentPageId === id) {
        setCurrentPageId(null);
        setDraftType(null);
        setPendingTopic(null);
        setDecomposition(null);
      }
      if (splitMemoPageId === id) setSplitMemoPageId(null);
      setLastMemoViewState((cur) => (cur === id ? "list" : cur));
      setPinnedMemoPageIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    },
    [currentPageId, splitMemoPageId],
  );

  const [userGeminiKey, setUserGeminiKeyState] = useState<string | null>(null);
  const [useUserKey, setUseUserKeyState] = useState<boolean>(true);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [authSession, setAuthSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loginModalOpen, setLoginModalOpen] = useState(false);

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setAuthSession(data.session);
      setAuthReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_evt, session) => {
      setAuthSession(session);
      setAuthReady(true);
    });

    // Capacitor deep-link handler. When the OAuth provider returns to
    // opendomain://auth/callback?code=... the App plugin fires this event —
    // we extract the code, run the PKCE exchange, close the in-app browser,
    // and dismiss the login modal.
    type CapWindow = {
      Capacitor?: { isNativePlatform?: () => boolean };
    };
    const capWin = window as unknown as CapWindow;
    const isNative = Boolean(capWin.Capacitor?.isNativePlatform?.());
    let unlisten: (() => void) | undefined;
    if (isNative) {
      (async () => {
        try {
          const { App } = await import("@capacitor/app");
          const { Browser } = await import("@capacitor/browser");
          const handle = await App.addListener("appUrlOpen", async (evt) => {
            const raw = evt?.url ?? "";
            if (!raw.startsWith("opendomain://")) return;
            try {
              const url = new URL(raw);
              const code = url.searchParams.get("code");
              if (code) {
                await supabase.auth.exchangeCodeForSession(code);
              }
            } catch {
              // Non-URL payloads on the scheme are ignored.
            }
            try {
              await Browser.close();
            } catch {
              // Browser may already be closed.
            }
            setLoginModalOpen(false);
          });
          unlisten = () => handle.remove();
        } catch {
          // Plugins unavailable — nothing to do (web build).
        }
      })();
    }

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
      if (unlisten) unlisten();
    };
  }, []);

  const signOut = useCallback(async () => {
    const supabase = createSupabaseBrowserClient();
    await supabase.auth.signOut();
    setAuthSession(null);
  }, []);

  const authUser = authSession?.user ?? null;

  useEffect(() => {
    const key = window.localStorage.getItem("user_gemini_key");
    if (key) setUserGeminiKeyState(key);
    const useKey = window.localStorage.getItem("use_user_key");
    if (useKey !== null) setUseUserKeyState(useKey === "1");
  }, []);

  const setUserGeminiKey = useCallback((v: string | null) => {
    setUserGeminiKeyState(v);
    if (typeof window !== "undefined") {
      if (v && v.trim().length > 0) {
        window.localStorage.setItem("user_gemini_key", v.trim());
      } else {
        window.localStorage.removeItem("user_gemini_key");
      }
    }
  }, []);

  const setUseUserKey = useCallback((v: boolean) => {
    setUseUserKeyState(v);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("use_user_key", v ? "1" : "0");
    }
  }, []);

  const apiHeaders = useCallback((): Record<string, string> => {
    const h: Record<string, string> = { "content-type": "application/json" };
    if (
      useUserKey &&
      userGeminiKey &&
      userGeminiKey.trim().length > 0
    ) {
      h["x-user-gemini-key"] = userGeminiKey.trim();
    }
    return h;
  }, [userGeminiKey, useUserKey]);

  const providerTag = useMemo(() => {
    const provider =
      useUserKey && userGeminiKey && userGeminiKey.trim().length > 0
        ? "gemini"
        : "anthropic";
    return `${PROMPT_VERSION}-${provider}`;
  }, [useUserKey, userGeminiKey]);
  const [customDirections, setCustomDirections] = useState<ThinkingDirection[]>(
    [],
  );

  const addCustomDirection = useCallback((label: string) => {
    const trimmed = label.trim();
    if (!trimmed) return;
    setCustomDirections((prev) => {
      if (
        prev.some((d) => d.label === trimmed) ||
        kBuiltinDirections.some((d) => d.label === trimmed)
      )
        return prev;
      return [
        ...prev,
        {
          id: `dir-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          label: trimmed,
          isCustom: true,
        },
      ];
    });
  }, []);

  const removeCustomDirection = useCallback((id: string) => {
    setCustomDirections((prev) => prev.filter((d) => d.id !== id));
  }, []);
  const [decomposition, setDecomposition] = useState<TopicDecomposition | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const clearError = useCallback(() => setError(null), []);
  const [selectedAxes, setSelectedAxes] = useState<Set<string>>(new Set());

  const [facetDecompositionsByKey, setFacetDecompositionsByKey] = useState<
    Record<string, Record<string, string>>
  >({});
  const [axisGens, setAxisGens] = useState<
    Record<
      string,
      Array<{
        key: string;
        directionId: string;
        lens: SelectedLens | null;
        resultType: BigCategory | null;
      }>
    >
  >({});
  const appendAxisGen = useCallback(
    (
      axis: string,
      gen: {
        key: string;
        directionId: string;
        lens: SelectedLens | null;
        resultType: BigCategory | null;
      },
    ) => {
      setAxisGens((prev) => {
        const cur = prev[axis] ?? [];
        if (cur.some((g) => g.key === gen.key)) return prev;
        return { ...prev, [axis]: [...cur, gen] };
      });
    },
    [],
  );
  const removeAxisGen = useCallback((axis: string, key: string) => {
    setAxisGens((prev) => {
      const cur = prev[axis] ?? [];
      if (!cur.some((g) => g.key === key)) return prev;
      const next = cur.filter((g) => g.key !== key);
      const clone = { ...prev };
      if (next.length === 0) delete clone[axis];
      else clone[axis] = next;
      return clone;
    });
  }, []);
  const [facetStatusByKey, setFacetStatusByKey] = useState<
    Record<string, Status>
  >({});
  const [facetDirection, setFacetDirectionState] = useState<
    Record<string, string>
  >({});
  const [facetLens, setFacetLensState] = useState<
    Record<string, SelectedLens | null>
  >({});
  const [facetResultType, setFacetResultTypeState] = useState<
    Record<string, BigCategory | null>
  >({});
  const [customPurposes, setCustomPurposes] = useState<ThinkingPurpose[]>([]);

  const setFacetLens = useCallback(
    (axis: string, lens: SelectedLens | null) => {
      setFacetLensState((prev) => ({ ...prev, [axis]: lens }));
      if (lens) {
        setSelectedLensState(lens);
        setLensHistory((prev) => {
          const k = lensKey(lens);
          if (prev.some((l) => lensKey(l) === k)) return prev;
          return [...prev, lens];
        });
      }
    },
    [],
  );

  const [subFacetDerived, setSubFacetDerived] = useState<
    Record<
      string,
      Array<{
        key: string;
        directionId: string;
        lens: SelectedLens | null;
        resultType: BigCategory | null;
        subFacets: Record<string, string>;
      }>
    >
  >({});
  const [subFacetDerivedStatus, setSubFacetDerivedStatus] = useState<
    Record<string, Status>
  >({});
  const [principleDirection, setPrincipleDirectionState] = useState<
    Record<string, string>
  >({});
  const [principleLens, setPrincipleLensState] = useState<
    Record<string, SelectedLens | null>
  >({});
  const [principleResultType, setPrincipleResultTypeState] = useState<
    Record<string, BigCategory | null>
  >({});

  const setPrincipleDirection = useCallback(
    (pk: string, directionId: string) => {
      setPrincipleDirectionState((prev) => ({ ...prev, [pk]: directionId }));
    },
    [],
  );

  const setPrincipleLens = useCallback(
    (pk: string, lens: SelectedLens | null) => {
      setPrincipleLensState((prev) => ({ ...prev, [pk]: lens }));
      if (lens) {
        setSelectedLensState(lens);
        setLensHistory((prev) => {
          const k = lensKey(lens);
          if (prev.some((l) => lensKey(l) === k)) return prev;
          return [...prev, lens];
        });
      }
    },
    [],
  );

  const setMultiAxisLens = useCallback((lens: SelectedLens | null) => {
    setMultiAxisLensState(lens);
    if (lens) {
      setSelectedLensState(lens);
      setLensHistory((prev) => {
        const k = lensKey(lens);
        if (prev.some((l) => lensKey(l) === k)) return prev;
        return [...prev, lens];
      });
    }
  }, []);

  const setPrincipleResultType = useCallback(
    (pk: string, resultType: BigCategory | null) => {
      setPrincipleResultTypeState((prev) => ({ ...prev, [pk]: resultType }));
    },
    [],
  );

  const [principleCustomContext, setPrincipleCustomContextState] = useState<
    Record<string, string>
  >({});
  const setPrincipleCustomContext = useCallback(
    (pk: string, text: string) => {
      setPrincipleCustomContextState((prev) => ({ ...prev, [pk]: text }));
    },
    [],
  );

  const runDecomposeSubFacet = useCallback(
    async (
      axis: string,
      name: string,
      text: string,
      directionId: string,
      lens: SelectedLens | null,
      resultType: BigCategory | null,
    ) => {
      const pk = `${axis}::${name}`;
      const compound = `${pk}::${directionId}::${lensKey(lens)}::${resultType ?? "*"}::${providerTag}`;
      // Always re-run on button click: drop any existing gen with the same
      // compound so the fresh fetch replaces it (user expectation per bug #2).
      setSubFacetDerived((m) => {
        const cur = m[pk] ?? [];
        const filtered = cur.filter((d) => d.key !== compound);
        if (filtered.length === cur.length) return m;
        return { ...m, [pk]: filtered };
      });

      const directionMeta =
        kBuiltinDirections.find((d) => d.id === directionId) ??
        customDirections.find((d) => d.id === directionId);

      setSubFacetDerivedStatus((s) => ({ ...s, [compound]: "loading" }));
      try {
        const res = await fetch(apiPath("/api/decompose-facet"), {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify({
            parentAxis: name,
            parentPrinciple: text,
            rootTopic: decomposition?.topicText,
            bigCategory: decomposition?.bigCategory,
            directionId,
            directionLabel: directionMeta?.label,
            lens,
            resultType,
            userContext: scopedUserContext(
              principleCustomContext,
              decomposition?.topicText,
              pk,
            ),
          }),
        });
        const data = (await res.json()) as {
          subFacets?: Record<string, string>;
          error?: string;
        };
        if (!res.ok || !data.subFacets) {
          throw new Error(data.error ?? `Request failed: ${res.status}`);
        }
        setSubFacetDerived((m) => ({
          ...m,
          [pk]: [
            ...(m[pk] ?? []),
            {
              key: compound,
              directionId,
              lens,
              resultType,
              subFacets: data.subFacets!,
            },
          ],
        }));
        setSubFacetDerivedStatus((s) => ({ ...s, [compound]: "idle" }));
      } catch (err) {
        setSubFacetDerivedStatus((s) => ({ ...s, [compound]: "error" }));
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [
      subFacetDerived,
      decomposition,
      customDirections,
      providerTag,
      principleCustomContext,
    ],
  );

  const [principleControllerMode, setPrincipleControllerModeState] = useState<
    Record<string, "explore" | "expand" | "verify">
  >({});
  const setPrincipleControllerMode = useCallback(
    (pk: string, mode: "explore" | "expand" | "verify") => {
      setPrincipleControllerModeState((prev) => ({ ...prev, [pk]: mode }));
    },
    [],
  );
  const [principleVerifyLens, setPrincipleVerifyLensState] = useState<
    Record<string, SelectedLens | null>
  >({});
  const setPrincipleVerifyLens = useCallback(
    (pk: string, lens: SelectedLens | null) => {
      setPrincipleVerifyLensState((prev) => ({ ...prev, [pk]: lens }));
    },
    [],
  );
  const [verifyDerived, setVerifyDerived] = useState<
    Record<
      string,
      Array<{
        key: string;
        lens: SelectedLens | null;
        report: VerifyReport;
      }>
    >
  >({});
  const [verifyDerivedStatus, setVerifyDerivedStatus] = useState<
    Record<string, Status>
  >({});

  const runVerifyFacet = useCallback(
    async (
      axis: string,
      name: string,
      text: string,
      lens: SelectedLens | null,
    ) => {
      const pk = `${axis}::${name}`;
      const compound = `${pk}::${lensKey(lens)}::${providerTag}`;
      // Always re-run on button click.
      setVerifyDerived((m) => {
        const cur = m[pk] ?? [];
        const filtered = cur.filter((d) => d.key !== compound);
        if (filtered.length === cur.length) return m;
        return { ...m, [pk]: filtered };
      });

      setVerifyDerivedStatus((s) => ({ ...s, [compound]: "loading" }));
      try {
        const res = await fetch(apiPath("/api/verify-facet"), {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify({
            parentAxis: name,
            parentPrinciple: text,
            rootTopic: decomposition?.topicText,
            bigCategory: decomposition?.bigCategory,
            lens,
            userContext: scopedUserContext(
              principleCustomContext,
              decomposition?.topicText,
              pk,
            ),
          }),
        });
        const data = (await res.json()) as {
          report?: VerifyReport;
          error?: string;
        };
        if (!res.ok || !data.report) {
          throw new Error(data.error ?? `Request failed: ${res.status}`);
        }
        setVerifyDerived((m) => ({
          ...m,
          [pk]: [
            ...(m[pk] ?? []),
            {
              key: compound,
              lens,
              report: data.report!,
            },
          ],
        }));
        setVerifyDerivedStatus((s) => ({ ...s, [compound]: "idle" }));
      } catch (err) {
        setVerifyDerivedStatus((s) => ({ ...s, [compound]: "error" }));
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [verifyDerived, decomposition, providerTag, principleCustomContext],
  );

  const setFacetDirection = useCallback((axis: string, directionId: string) => {
    setFacetDirectionState((prev) => ({ ...prev, [axis]: directionId }));
  }, []);

  const setFacetResultType = useCallback(
    (axis: string, resultType: BigCategory | null) => {
      setFacetResultTypeState((prev) => ({ ...prev, [axis]: resultType }));
    },
    [],
  );

  const addCustomPurpose = useCallback((label: string) => {
    const trimmed = label.trim();
    if (!trimmed) return;
    setCustomPurposes((prev) => {
      if (
        prev.some((p) => p.label === trimmed) ||
        kBuiltinPurposes.some((p) => p.label === trimmed)
      )
        return prev;
      return [
        ...prev,
        {
          id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          label: trimmed,
          isCustom: true,
        },
      ];
    });
  }, []);

  const removeCustomPurpose = useCallback((id: string) => {
    setCustomPurposes((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const facetDecompositions = useMemo(() => {
    const flat: Record<string, Record<string, string>> = {};
    for (const [axis, directionId] of Object.entries(facetDirection)) {
      const val =
        facetDecompositionsByKey[
          facetKey(
            axis,
            directionId,
            facetLens[axis] ?? null,
            facetResultType[axis] ?? null,
            providerTag,
          )
        ];
      if (val) flat[axis] = val;
    }
    return flat;
  }, [facetDecompositionsByKey, facetDirection, facetLens, facetResultType, providerTag]);

  const facetStatus = useMemo(() => {
    const flat: Record<string, Status> = {};
    for (const [axis, directionId] of Object.entries(facetDirection)) {
      const st =
        facetStatusByKey[
          facetKey(
            axis,
            directionId,
            facetLens[axis] ?? null,
            facetResultType[axis] ?? null,
            providerTag,
          )
        ];
      if (st) flat[axis] = st;
    }
    return flat;
  }, [facetStatusByKey, facetDirection, facetLens, facetResultType, providerTag]);

  const axisFacetGens = useMemo(() => {
    const out: Record<
      string,
      Array<{
        key: string;
        directionId: string;
        lens: SelectedLens | null;
        resultType: BigCategory | null;
        subFacets: Record<string, string>;
      }>
    > = {};
    for (const [axis, gens] of Object.entries(axisGens)) {
      const list = gens
        .map((g) => {
          const subFacets = facetDecompositionsByKey[g.key];
          return subFacets ? { ...g, subFacets } : null;
        })
        .filter(
          (
            g,
          ): g is {
            key: string;
            directionId: string;
            lens: SelectedLens | null;
            resultType: BigCategory | null;
            subFacets: Record<string, string>;
          } => Boolean(g),
        );
      if (list.length > 0) out[axis] = list;
    }
    return out;
  }, [axisGens, facetDecompositionsByKey]);

  const [expandedPrinciples, setExpandedPrinciples] = useState<Set<string>>(
    new Set(),
  );
  const markPrincipleExpanded = useCallback((pk: string) => {
    setExpandedPrinciples((prev) => {
      if (prev.has(pk)) return prev;
      const next = new Set(prev);
      next.add(pk);
      return next;
    });
  }, []);
  const markPrincipleCollapsed = useCallback((pk: string) => {
    setExpandedPrinciples((prev) => {
      if (!prev.has(pk)) return prev;
      const next = new Set(prev);
      next.delete(pk);
      return next;
    });
  }, []);

  // Continuously mirror sub-facet / verify / expanded state into the
  // currently open topic page. Without this, closing a session and
  // reopening it from the history drawer restored only the top-level
  // decomposition — all further exploration (sub-facet trees, verify
  // results, which cards were open) was dropped on the floor.
  useEffect(() => {
    if (!currentPageId) return;
    setPages((prev) => {
      let changed = false;
      const next = prev.map((p) => {
        if (p.id !== currentPageId || p.type !== "topic") return p;
        const expandedArr = Array.from(expandedPrinciples);
        if (
          p.subFacetSnapshot === subFacetDerived &&
          p.verifySnapshot === verifyDerived &&
          (p.expandedSnapshot?.length ?? 0) === expandedArr.length &&
          (p.expandedSnapshot ?? []).every((k, i) => k === expandedArr[i])
        ) {
          return p;
        }
        changed = true;
        return {
          ...p,
          subFacetSnapshot: subFacetDerived,
          verifySnapshot: verifyDerived,
          expandedSnapshot: expandedArr,
        };
      });
      return changed ? next : prev;
    });
  }, [currentPageId, subFacetDerived, verifyDerived, expandedPrinciples]);

  const [blockerPrinciples, setBlockerPrinciples] = useState<Set<string>>(
    new Set(),
  );
  const toggleBlockerPrinciple = useCallback((pk: string) => {
    setBlockerPrinciples((prev) => {
      const next = new Set(prev);
      if (next.has(pk)) next.delete(pk);
      else next.add(pk);
      return next;
    });
  }, []);

  const [selectedPrinciple, setSelectedPrinciple] =
    useState<SelectedPrinciple | null>(null);

  const [chipRecommendations, setChipRecommendations] = useState<
    Record<string, ChipRecommendations>
  >({});
  const [chipStatus, setChipStatus] = useState<Record<string, Status>>({});

  const [combinedIdeas, setCombinedIdeas] = useState<CombinedIdeaRecord[]>([]);
  const [combineStatus, setCombineStatus] = useState<Status>("idle");

  const [inputMode, setInputMode] = useState<InputMode>("topic");
  const [memos, setMemos] = useState<Memo[]>([]);
  const [chipSearchQuery, setChipSearchQuery] = useState("");
  const [chipSearchMode, setChipSearchMode] = useState<ChipSearchMode>("keyword");
  const [chipSearchResults, setChipSearchResults] = useState<string[]>([]);
  const [chipSearchStatus, setChipSearchStatus] = useState<Status>("idle");
  const [chipSearchHistory, setChipSearchHistory] = useState<
    ChipSearchHistoryItem[]
  >([]);
  const [decompositionHistory, setDecompositionHistory] = useState<
    DecompositionHistoryItem[]
  >([]);
  const [chipPanelOpen, setChipPanelOpen] = useState(false);
  const [chipFocusTargetOutput, setChipFocusTargetOutput] = useState<
    string | null
  >(null);
  const [chipFocusExcludeNeed, setChipFocusExcludeNeed] = useState<
    string | null
  >(null);
  const [chipFocusRequirements, setChipFocusRequirements] = useState<
    FocusMatrixReq[] | null
  >(null);
  const [chipFocusMatrix, setChipFocusMatrix] = useState<
    Record<string, FocusChipCandidate[]>
  >({});
  const [chipFocusMatrixStatus, setChipFocusMatrixStatus] = useState<
    Record<string, Status>
  >({});
  const [activityLog, setActivityLog] = useState<ActivityEntry[]>([]);
  const [focusedCombinedIdeaId, setFocusedCombinedIdeaId] = useState<
    string | null
  >(null);
  const [activityPanelOpen, setActivityPanelOpen] = useState(false);

  const [attachedChips, setAttachedChips] = useState<
    Record<string, AttachedChip[]>
  >({});
  const [selectedLensState, setSelectedLensState] =
    useState<SelectedLens | null>(null);
  const [lensHistory, setLensHistory] = useState<SelectedLens[]>([]);
  const setSelectedLens = useCallback((lens: SelectedLens | null) => {
    setSelectedLensState(lens);
    if (lens) {
      setLensHistory((prev) => {
        const k = lensKey(lens);
        if (prev.some((l) => lensKey(l) === k)) return prev;
        return [...prev, lens];
      });
    }
  }, []);
  const selectedLens = selectedLensState;
  const removeLensFromHistory = useCallback(
    (lens: SelectedLens) => {
      const k = lensKey(lens);
      setLensHistory((prev) => prev.filter((l) => lensKey(l) !== k));
      if (selectedLensState && lensKey(selectedLensState) === k) {
        setSelectedLensState(null);
      }
    },
    [selectedLensState],
  );
  const [customResultTypes, setCustomResultTypes] = useState<string[]>([]);
  const addCustomResultType = useCallback((label: string) => {
    const trimmed = label.trim();
    if (!trimmed) return;
    setCustomResultTypes((prev) =>
      prev.includes(trimmed) ? prev : [...prev, trimmed],
    );
  }, []);
  const removeCustomResultType = useCallback((label: string) => {
    setCustomResultTypes((prev) => prev.filter((x) => x !== label));
  }, []);

  const [customLenses, setCustomLenses] = useState<
    { discipline: string; scholars: string[] }[]
  >([]);

  const addCustomLens = useCallback((discipline: string) => {
    const name = discipline.trim();
    if (!name) return;
    setCustomLenses((prev) =>
      prev.some((l) => l.discipline === name)
        ? prev
        : [...prev, { discipline: name, scholars: [] }],
    );
  }, []);

  const removeCustomLens = useCallback((discipline: string) => {
    setCustomLenses((prev) => prev.filter((l) => l.discipline !== discipline));
  }, []);

  const addCustomScholar = useCallback(
    (discipline: string, scholar: string) => {
      const s = scholar.trim();
      if (!s) return;
      setCustomLenses((prev) => {
        const exists = prev.some((l) => l.discipline === discipline);
        if (!exists) {
          return [...prev, { discipline, scholars: [s] }];
        }
        return prev.map((l) =>
          l.discipline === discipline && !l.scholars.includes(s)
            ? { ...l, scholars: [...l.scholars, s] }
            : l,
        );
      });
    },
    [],
  );

  const removeCustomScholar = useCallback(
    (discipline: string, scholar: string) => {
      setCustomLenses((prev) =>
        prev.map((l) =>
          l.discipline === discipline
            ? { ...l, scholars: l.scholars.filter((x) => x !== scholar) }
            : l,
        ),
      );
    },
    [],
  );

  const pushActivity = useCallback((entry: Omit<ActivityEntry, "id" | "createdAt">) => {
    setActivityLog((prev) => [
      {
        ...entry,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: Date.now(),
      },
      ...prev,
    ]);
  }, []);

  const addMemo = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      setMemoListMode(false);
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const memo: Memo = { id, text: trimmed, createdAt: Date.now() };
      setMemos((prev) => [memo, ...prev]);

      // Prefer current memo page; fall back to split memo page (split-view case).
      const targetPageId =
        pages.find((p) => p.id === currentPageId && p.type === "memo")?.id ??
        pages.find((p) => p.id === splitMemoPageId && p.type === "memo")?.id ??
        null;

      if (targetPageId) {
        setPages((prev) =>
          prev.map((p) =>
            p.id === targetPageId
              ? { ...p, memoIds: [id, ...(p.memoIds ?? [])] }
              : p,
          ),
        );
      } else {
        const pageId = `page-${id}`;
        const newPage: Page = {
          id: pageId,
          type: "memo",
          title: trimmed.slice(0, 40),
          createdAt: memo.createdAt,
          memoIds: [id],
        };
        setPages((prev) => [newPage, ...prev]);
        setCurrentPageId(pageId);
        setLastMemoViewState(pageId);
        setDraftType(null);
      }

      pushActivity({
        kind: "memo",
        title: trimmed.slice(0, 40),
        payload: { kind: "memo", memoId: id },
      });
    },
    [pages, currentPageId, splitMemoPageId, pushActivity],
  );

  const removeMemo = useCallback((id: string) => {
    setMemos((prev) => prev.filter((m) => m.id !== id));
    // Remove memo id from any memo page's memoIds. If a page becomes empty, drop it.
    setPages((prev) => {
      const next = prev
        .map((p) => {
          if (p.type !== "memo") return p;
          if (!p.memoIds?.includes(id)) return p;
          const remaining = p.memoIds.filter((mid) => mid !== id);
          return { ...p, memoIds: remaining };
        })
        .filter((p) => p.type !== "memo" || (p.memoIds?.length ?? 0) > 0);
      // If the last-opened memo room was dropped (became empty), fall
      // back to the list view rather than null — preserves the user's
      // memo-tab history.
      setLastMemoViewState((cur) =>
        cur && cur !== "list" && !next.some((p) => p.id === cur)
          ? "list"
          : cur,
      );
      return next;
    });
  }, []);

  const reorderMemos = useCallback(
    (fromIdx: number, toIdx: number) => {
      // Reorder memoIds within the current memo page
      setPages((prev) =>
        prev.map((p) => {
          if (p.id !== currentPageId || p.type !== "memo") return p;
          const ids = p.memoIds ?? [];
          if (
            fromIdx < 0 ||
            toIdx < 0 ||
            fromIdx >= ids.length ||
            toIdx >= ids.length ||
            fromIdx === toIdx
          )
            return p;
          const next = ids.slice();
          const [moved] = next.splice(fromIdx, 1);
          next.splice(toIdx, 0, moved);
          return { ...p, memoIds: next };
        }),
      );
    },
    [currentPageId],
  );

  const doChipSearch = useCallback(
    async (q: string, mode: ChipSearchMode) => {
      const query = q.trim();
      if (!query) return;
      setChipSearchStatus("loading");
      try {
        const res = await fetch(apiPath("/api/chip-search"), {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify({ query, mode }),
        });
        const data = (await res.json()) as {
          chips?: string[];
          error?: string;
        };
        if (!res.ok || !data.chips) {
          throw new Error(data.error ?? `Request failed: ${res.status}`);
        }
        setChipSearchResults(data.chips);
        setChipSearchStatus("idle");
        const modeLabel =
          mode === "attribute" ? "특성" : mode === "mechanism" ? "메커니즘" : "키워드";
        pushActivity({
          kind: "chip",
          title: query,
          subtitle: `${modeLabel} · ${data.chips.length}개`,
          payload: { kind: "chip", query, mode },
        });
        setChipSearchHistory((prev) => {
          const next = [
            {
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              query,
              mode,
              at: Date.now(),
              count: data.chips!.length,
            },
            ...prev.filter((h) => !(h.query === query && h.mode === mode)),
          ];
          return next.slice(0, 20);
        });
      } catch (err) {
        setChipSearchStatus("error");
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [pushActivity],
  );

  const runChipSearch = useCallback(
    () => doChipSearch(chipSearchQuery, chipSearchMode),
    [doChipSearch, chipSearchQuery, chipSearchMode],
  );

  const rerunChipSearch = useCallback(
    async (item: ChipSearchHistoryItem) => {
      setChipSearchQuery(item.query);
      setChipSearchMode(item.mode);
      await doChipSearch(item.query, item.mode);
    },
    [doChipSearch],
  );

  const clearChipSearchHistory = useCallback(
    () => setChipSearchHistory([]),
    [],
  );

  const clearDecompositionHistory = useCallback(
    () => setDecompositionHistory([]),
    [],
  );
  const removeDecompositionHistoryItem = useCallback((id: string) => {
    setDecompositionHistory((prev) => prev.filter((h) => h.id !== id));
  }, []);

  const attachChip = useCallback((pk: string, chip: AttachedChip) => {
    setAttachedChips((prev) => {
      const cur = prev[pk] ?? [];
      if (cur.some((c) => c.chipText === chip.chipText)) return prev;
      return { ...prev, [pk]: [...cur, chip] };
    });
  }, []);

  const removeAttachedChip = useCallback((pk: string, chipId: string) => {
    setAttachedChips((prev) => {
      const cur = prev[pk] ?? [];
      const next = cur.filter((c) => c.id !== chipId);
      if (next.length === cur.length) return prev;
      return { ...prev, [pk]: next };
    });
  }, []);

  const [selectedChip, setSelectedChip] = useState<SelectedChip | null>(null);
  const [chipDecompositionsByKey, setChipDecompositionsByKey] = useState<
    Record<string, Record<string, string>>
  >({});
  const [chipDecompStatusByKey, setChipDecompStatusByKey] = useState<
    Record<string, Status>
  >({});
  const [chipDecompDirection, setChipDecompDirectionState] = useState<
    Record<string, string>
  >({});
  const [chipDecompLens, setChipDecompLensState] = useState<
    Record<string, SelectedLens | null>
  >({});
  const [chipDecompResultType, setChipDecompResultTypeState] = useState<
    Record<string, BigCategory | null>
  >({});

  const setChipDecompDirection = useCallback(
    (kind: ChipKind, text: string, directionId: string) => {
      const k = chipKey(kind, text);
      setChipDecompDirectionState((prev) => ({ ...prev, [k]: directionId }));
    },
    [],
  );

  const setChipDecompLens = useCallback(
    (kind: ChipKind, text: string, lens: SelectedLens | null) => {
      const k = chipKey(kind, text);
      setChipDecompLensState((prev) => ({ ...prev, [k]: lens }));
    },
    [],
  );

  const setChipDecompResultType = useCallback(
    (kind: ChipKind, text: string, resultType: BigCategory | null) => {
      const k = chipKey(kind, text);
      setChipDecompResultTypeState((prev) => ({ ...prev, [k]: resultType }));
    },
    [],
  );

  const chipDecompositions = useMemo(() => {
    const flat: Record<string, Record<string, string>> = {};
    for (const [chipK, directionId] of Object.entries(chipDecompDirection)) {
      const lens = chipDecompLens[chipK] ?? null;
      const resultType = chipDecompResultType[chipK] ?? null;
      const compound = `${chipK}::${directionId}::${lensKey(lens)}::${resultType ?? "*"}::${providerTag}`;
      const val = chipDecompositionsByKey[compound];
      if (val) flat[chipK] = val;
    }
    return flat;
  }, [chipDecompositionsByKey, chipDecompDirection, chipDecompLens, chipDecompResultType, providerTag]);

  const chipDecompStatus = useMemo(() => {
    const flat: Record<string, Status> = {};
    for (const [chipK, directionId] of Object.entries(chipDecompDirection)) {
      const lens = chipDecompLens[chipK] ?? null;
      const resultType = chipDecompResultType[chipK] ?? null;
      const compound = `${chipK}::${directionId}::${lensKey(lens)}::${resultType ?? "*"}::${providerTag}`;
      const st = chipDecompStatusByKey[compound];
      if (st) flat[chipK] = st;
    }
    return flat;
  }, [chipDecompStatusByKey, chipDecompDirection, chipDecompLens, chipDecompResultType, providerTag]);

  const runDecomposeFor = useCallback(
    async (
      trimmed: string,
      cat: BigCategory,
      purposeId: string,
      opts: {
        pushActivity: boolean;
        directionId?: string;
        directionLabel?: string;
        resultType?: BigCategory | null;
        userContext?: string;
      },
    ): Promise<TopicDecomposition | null> => {
      if (!trimmed) return null;
      const lk = lensKey(selectedLens);
      const effectiveDirectionId = opts.directionId;
      const effectiveResultType = opts.resultType ?? null;
      const cached = loadTopicDecomposition(
        trimmed,
        cat,
        purposeId,
        lk,
        providerTag,
        effectiveDirectionId,
        effectiveResultType,
      );
      const resetFacetState = () => {
        setSelectedAxes(new Set());
        setFacetDecompositionsByKey({});
        setFacetStatusByKey({});
        setFacetDirectionState({});
        setFacetLensState({});
        setFacetResultTypeState({});
        setSubFacetDerived({});
        setSubFacetDerivedStatus({});
        setPrincipleDirectionState({});
        setPrincipleLensState({});
        setPrincipleResultTypeState({});
        setSelectedPrinciple(null);
      };
      if (cached) {
        setDecomposition(cached);
        setStatus("idle");
        setError(null);
        resetFacetState();
        return cached;
      }

      setStatus("loading");
      setError(null);
      resetFacetState();
      try {
        const res = await fetch(apiPath("/api/decompose-topic"), {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify({
            topicText: trimmed,
            bigCategory: cat,
            lens: selectedLens,
            purposeId,
            directionId: effectiveDirectionId,
            directionLabel: opts.directionLabel,
            resultType: effectiveResultType,
            userContext: opts.userContext,
          }),
        });
        const data = (await res.json()) as {
          axes?: Record<string, string>;
          error?: string;
        };
        if (!res.ok || !data.axes) {
          throw new Error(data.error ?? `Request failed: ${res.status}`);
        }
        const td: TopicDecomposition = {
          topicText: trimmed,
          bigCategory: cat,
          purposeId,
          lensKey: lk,
          providerTag,
          directionId: effectiveDirectionId,
          resultType: effectiveResultType,
          axisToPrinciple: data.axes,
        };
        saveTopicDecomposition(td);
        setDecomposition(td);
        setStatus("idle");
        if (opts.pushActivity) {
          pushActivity({
            kind: "topic",
            title: trimmed,
            subtitle: cat,
            payload: {
              kind: "topic",
              topicText: trimmed,
              bigCategory: cat,
              purposeId,
              directionId: effectiveDirectionId,
              directionLabel: opts.directionLabel,
              resultType: effectiveResultType,
              userContext: opts.userContext,
            },
          });
        }
        return td;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setStatus("error");
        return null;
      }
    },
    [selectedLens, pushActivity, providerTag],
  );

  // Enter on the InputBar just stages pendingTopic. The actual
  // decompose kicks off when the user picks direction/lens/mode on the
  // pending card and clicks "분해 시작" (which calls commitPending).
  const runDecompose = useCallback(async (textArg?: string) => {
    const trimmed = (textArg ?? topicText).trim();
    if (!trimmed) return;
    setPendingTopic(trimmed);
    setTopicText("");
    setDecomposition(null);
    setCurrentPageId(null);
    setDraftType("topic");
    setSelectedAxes(new Set());
    setSelectedPrinciple(null);
    setSplitMemoPageId(null);
    setCenterMode("topic");
  }, [topicText]);

  const commitPending = useCallback(
    async (purposeId: string, axis: ThinkingAxis = "decompose") => {
      const trimmed = pendingTopic?.trim();
      if (!trimmed) return;
      setTopicPurposeId(purposeId);
      // Keep pendingTopic set while the decompose is in flight so the
      // PendingTopicCard stays on screen with its loading state. Only
      // clear it after the API returns (or on failure, leave it so the
      // user can retry).
      const effectiveDirectionId =
        axis === "expand" ? topicExpandDirectionId : topicDirectionId;
      const directionMeta =
        kBuiltinDirections.find((d) => d.id === effectiveDirectionId) ??
        customDirections.find((d) => d.id === effectiveDirectionId);
      const pk = `주제::${trimmed}`;
      const td = await runDecomposeFor(trimmed, bigCategory, purposeId, {
        pushActivity: true,
        directionId: effectiveDirectionId,
        directionLabel: directionMeta?.label,
        resultType: topicResultType,
        userContext: scopedUserContext(principleCustomContext, trimmed, pk),
      });
      if (td) {
        setPendingTopic(null);
        const page: Page = {
          id: `page-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type: "topic",
          title: trimmed,
          createdAt: Date.now(),
          topicSnapshot: td,
        };
        setPages((prev) => [page, ...prev]);
        setCurrentPageId(page.id);
        setDraftType(null);
      }
    },
    [
      pendingTopic,
      bigCategory,
      runDecomposeFor,
      topicDirectionId,
      topicExpandDirectionId,
      customDirections,
      topicResultType,
      principleCustomContext,
    ],
  );

  const memoAsTopic = useCallback(
    async (memoId: string, override?: string) => {
      const memo = memos.find((m) => m.id === memoId);
      if (!memo) return;
      const text = (override && override.trim()) || memo.text;
      const sourceMemoPage = pages.find(
        (p) => p.id === currentPageId && p.type === "memo",
      );
      if (sourceMemoPage) {
        setSplitMemoPageId(sourceMemoPage.id);
      }
      setActiveSplitView("topic");
      setInputMode("topic");
      setDraftType("topic");
      setCurrentPageId(null);
      setDecomposition(null);
      setPendingTopic(text);
    },
    [memos, pages, currentPageId],
  );

  const chipifyMemo = useCallback(
    (memoId: string, override?: string) => {
      const memo = memos.find((m) => m.id === memoId);
      if (!memo) return;
      const text = (override && override.trim()) || memo.text;
      const id = `uchip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setUserChips((prev) => [
        {
          id,
          name: text.slice(0, 40),
          definition: text,
          text,
          kind: "memo",
          source: "memo",
          createdAt: Date.now(),
        },
        ...prev,
      ]);
    },
    [memos],
  );

  const startChipify = useCallback(
    (memoId: string, override?: string) => {
      const memo = memos.find((m) => m.id === memoId);
      if (!memo) return;
      const text = (override && override.trim()) || memo.text;
      const sourceMemoPage = pages.find(
        (p) => p.id === currentPageId && p.type === "memo",
      );
      if (sourceMemoPage) {
        setSplitMemoPageId(sourceMemoPage.id);
        setInputMode("topic");
        setDraftType("topic");
        setCurrentPageId(null);
      }
      setChipifyPending({ memoId, text });
      setCenterMode("chip");
      setActiveSplitView("topic");
    },
    [memos, pages, currentPageId],
  );

  const exitSplitIfIdle = useCallback(() => {
    if (decomposition || pendingTopic) return;
    if (!splitMemoPageId) return;
    setCurrentPageId(splitMemoPageId);
    setInputMode("memo");
    setDraftType(null);
    setCenterMode("topic");
    setActiveSplitView("memo");
    setSplitMemoPageId(null);
  }, [decomposition, pendingTopic, splitMemoPageId]);

  const cancelChipify = useCallback(() => {
    setChipifyPending(null);
    setCenterMode("topic");
    exitSplitIfIdle();
  }, [exitSplitIfIdle]);

  const saveChipify = useCallback(
    (input: { kind: UserChipKind; name: string; definition: string }) => {
      if (!chipifyPending) return;
      const name = input.name.trim();
      const definition = input.definition.trim();
      if (!name && !definition) return;
      const canonical = name || definition;
      const id = `uchip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setUserChips((prev) => [
        {
          id,
          name: name || canonical,
          definition,
          text: canonical,
          kind: input.kind,
          source: "memo",
          createdAt: Date.now(),
        },
        ...prev,
      ]);
      setChipifyPending(null);
      setCenterMode("topic");
      setChipPanelOpen(true);
      // Trigger chip decomposition for library-kind chips (industry/psychology/object)
      if (input.kind !== "memo") {
        void runDecomposeChip(input.kind, canonical);
      }
      exitSplitIfIdle();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chipifyPending, exitSplitIfIdle],
  );

  const removeUserChip = useCallback((id: string) => {
    setUserChips((prev) => prev.filter((c) => c.id !== id));
  }, []);

  // Direct-add path for the "+ 칩추가" button on the chip panel. Unlike
  // saveChipify (which consumes chipifyPending from a memo-chipify flow),
  // this just appends to the user chip library from whatever name/
  // definition the caller supplies.
  const addUserChip = useCallback(
    (input: { kind: UserChipKind; name: string; definition: string }) => {
      const name = input.name.trim();
      const definition = input.definition.trim();
      if (!name && !definition) return;
      const canonical = name || definition;
      const id = `uchip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setUserChips((prev) => [
        {
          id,
          name: name || canonical,
          definition,
          text: canonical,
          kind: input.kind,
          source: "memo",
          createdAt: Date.now(),
        },
        ...prev,
      ]);
    },
    [],
  );

  const openActivity = useCallback(
    async (entry: ActivityEntry) => {
      const p = entry.payload;
      if (!p) return;
      if (p.kind === "topic") {
        setTopicText(p.topicText);
        setBigCategory(p.bigCategory);
        setTopicPurposeId(p.purposeId);
        await runDecomposeFor(p.topicText.trim(), p.bigCategory, p.purposeId, {
          pushActivity: false,
          directionId: p.directionId,
          directionLabel: p.directionLabel,
          resultType: p.resultType,
          userContext: p.userContext,
        });
      } else if (p.kind === "chip") {
        setChipSearchQuery(p.query);
        setChipSearchMode(p.mode);
        setChipPanelOpen(true);
        await doChipSearch(p.query, p.mode);
      } else if (p.kind === "combine") {
        setFocusedCombinedIdeaId(p.combinedIdeaId);
      } else if (p.kind === "memo") {
        // memo lives on the board; nothing extra to open
      }
    },
    [runDecomposeFor, doChipSearch, memos],
  );

  const toggleAxis = useCallback((name: string) => {
    setSelectedAxes((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);

  const clearAxes = useCallback(() => setSelectedAxes(new Set()), []);

  const runDecomposeFacet = useCallback(
    async (
      axis: string,
      directionIdArg?: string,
      lensArg?: SelectedLens | null,
      resultTypeArg?: BigCategory | null,
    ) => {
      if (!decomposition) return;
      const parentPrinciple = decomposition.axisToPrinciple[axis];
      if (!parentPrinciple) return;
      const directionId =
        directionIdArg ?? facetDirection[axis] ?? DEFAULT_DIRECTION_ID;
      const lens =
        lensArg !== undefined
          ? lensArg
          : facetLens[axis] ?? selectedLens ?? null;
      const resultType =
        resultTypeArg !== undefined ? resultTypeArg : facetResultType[axis] ?? null;
      const key = facetKey(axis, directionId, lens, resultType, providerTag);
      setFacetDirectionState((prev) => ({ ...prev, [axis]: directionId }));
      setFacetLensState((prev) => ({ ...prev, [axis]: lens }));
      setFacetResultTypeState((prev) => ({ ...prev, [axis]: resultType }));
      // Always re-run on button click: drop existing gen with this compound
      // (user clicked expecting a fresh result).
      setAxisGens((prev) => {
        const cur = prev[axis] ?? [];
        const filtered = cur.filter((g) => g.key !== key);
        if (filtered.length === cur.length) return prev;
        const clone = { ...prev };
        if (filtered.length === 0) delete clone[axis];
        else clone[axis] = filtered;
        return clone;
      });

      const directionMeta =
        kBuiltinDirections.find((d) => d.id === directionId) ??
        customDirections.find((d) => d.id === directionId);

      setFacetStatusByKey((s) => ({ ...s, [key]: "loading" }));
      try {
        const res = await fetch(apiPath("/api/decompose-facet"), {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify({
            parentAxis: axis,
            parentPrinciple,
            rootTopic: decomposition.topicText,
            bigCategory: decomposition.bigCategory,
            directionId,
            directionLabel: directionMeta?.label,
            lens,
            resultType,
            userContext: scopedUserContext(
              principleCustomContext,
              decomposition.topicText,
              `${axis}::축 전체`,
            ),
          }),
        });
        const data = (await res.json()) as {
          subFacets?: Record<string, string>;
          error?: string;
        };
        if (!res.ok || !data.subFacets) {
          throw new Error(data.error ?? `Request failed: ${res.status}`);
        }
        setFacetDecompositionsByKey((m) => ({
          ...m,
          [key]: data.subFacets!,
        }));
        setFacetStatusByKey((s) => ({ ...s, [key]: "idle" }));
        appendAxisGen(axis, { key, directionId, lens, resultType });
      } catch (err) {
        setFacetStatusByKey((s) => ({ ...s, [key]: "error" }));
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [
      decomposition,
      facetDecompositionsByKey,
      facetDirection,
      facetLens,
      facetResultType,
      customDirections,
      providerTag,
      appendAxisGen,
      selectedLens,
      principleCustomContext,
    ],
  );

  const multiAxisKey = useCallback(
    (
      axesNames: string[],
      directionId: string,
      lens: SelectedLens | null,
      resultType: BigCategory | null,
    ) =>
      `${axesNames.slice().sort().join("|")}::${directionId}::${lensKey(lens)}::${resultType ?? "*"}::${providerTag}`,
    [providerTag],
  );

  const runDecomposeMultiAxis = useCallback(
    async (
      directionIdArg?: string,
      lensArg?: SelectedLens | null,
      resultTypeArg?: BigCategory | null,
    ) => {
      if (!decomposition) return;
      const activeAxes = Array.from(selectedAxes)
        .map((name) => ({
          axis: name,
          principle: decomposition.axisToPrinciple[name],
        }))
        .filter((p) => Boolean(p.principle));
      if (activeAxes.length < 2) return;

      const directionId = directionIdArg ?? multiAxisDirection;
      const lens =
        lensArg !== undefined ? lensArg : multiAxisLens ?? selectedLens;
      const resultType =
        resultTypeArg !== undefined ? resultTypeArg : multiAxisResultType;
      const key = multiAxisKey(
        activeAxes.map((a) => a.axis),
        directionId,
        lens,
        resultType,
      );
      setMultiAxisDirection(directionId);
      setMultiAxisLens(lens);
      setMultiAxisResultType(resultType);
      if (multiAxisResultsByKey[key]) return;

      const directionMeta =
        kBuiltinDirections.find((d) => d.id === directionId) ??
        customDirections.find((d) => d.id === directionId);

      setMultiAxisStatusByKey((s) => ({ ...s, [key]: "loading" }));
      try {
        const res = await fetch(apiPath("/api/decompose-multi-axis"), {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify({
            parents: activeAxes,
            rootTopic: decomposition.topicText,
            bigCategory: decomposition.bigCategory,
            directionId,
            directionLabel: directionMeta?.label,
            lens,
            resultType,
          }),
        });
        const data = (await res.json()) as {
          subFacets?: Record<string, string>;
          error?: string;
        };
        if (!res.ok || !data.subFacets) {
          throw new Error(data.error ?? `Request failed: ${res.status}`);
        }
        setMultiAxisResultsByKey((m) => ({ ...m, [key]: data.subFacets! }));
        setMultiAxisStatusByKey((s) => ({ ...s, [key]: "idle" }));
      } catch (err) {
        setMultiAxisStatusByKey((s) => ({ ...s, [key]: "error" }));
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [
      decomposition,
      selectedAxes,
      multiAxisDirection,
      multiAxisLens,
      multiAxisResultType,
      multiAxisResultsByKey,
      customDirections,
      multiAxisKey,
      selectedLens,
    ],
  );

  const multiAxisResults = useMemo<Record<string, string>>(() => {
    if (!decomposition) return {};
    const axesNames = Array.from(selectedAxes);
    if (axesNames.length < 2) return {};
    const key = multiAxisKey(
      axesNames,
      multiAxisDirection,
      multiAxisLens,
      multiAxisResultType,
    );
    return multiAxisResultsByKey[key] ?? {};
  }, [
    decomposition,
    selectedAxes,
    multiAxisDirection,
    multiAxisLens,
    multiAxisResultType,
    multiAxisResultsByKey,
    multiAxisKey,
  ]);

  const multiAxisStatus = useMemo<Status>(() => {
    if (!decomposition) return "idle";
    const axesNames = Array.from(selectedAxes);
    if (axesNames.length < 2) return "idle";
    const key = multiAxisKey(
      axesNames,
      multiAxisDirection,
      multiAxisLens,
      multiAxisResultType,
    );
    return multiAxisStatusByKey[key] ?? "idle";
  }, [
    decomposition,
    selectedAxes,
    multiAxisDirection,
    multiAxisLens,
    multiAxisResultType,
    multiAxisStatusByKey,
    multiAxisKey,
  ]);

  const selectPrinciple = useCallback((p: SelectedPrinciple | null) => {
    setSelectedPrinciple(p);
  }, []);

  const runRecommendChips = useCallback(
    async (axis: string, name: string, text: string) => {
      // Verify can trigger focused chip search from the PendingTopicCard
      // (before any decomposition exists), so fall back to pendingTopic.
      const topicText = decomposition?.topicText ?? pendingTopic ?? "";
      if (!topicText) return;
      // Cache key separates normal recs from focused recs. When
      // excludeNeed is also set (wingless-fan lateral move), include it
      // in the key so a different exclusion fetches fresh.
      const focus = chipFocusTargetOutput;
      const exclude = chipFocusExcludeNeed;
      const base = principleKey(axis, name);
      const key = focus
        ? exclude
          ? `${base}::out::${focus}::ex::${exclude}`
          : `${base}::out::${focus}`
        : base;
      if (chipRecommendations[key]) return;

      setChipStatus((s) => ({ ...s, [key]: "loading" }));
      try {
        const res = await fetch(apiPath("/api/recommend-chips"), {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify({
            topicText,
            axis,
            principle: text,
            targetOutput: focus ?? undefined,
            excludeNeed: exclude ?? undefined,
          }),
        });
        const data = (await res.json()) as {
          recommendations?: ChipRecommendations;
          error?: string;
        };
        if (!res.ok || !data.recommendations) {
          throw new Error(data.error ?? `Request failed: ${res.status}`);
        }
        setChipRecommendations((m) => ({ ...m, [key]: data.recommendations! }));
        setChipStatus((s) => ({ ...s, [key]: "idle" }));
      } catch (err) {
        setChipStatus((s) => ({ ...s, [key]: "error" }));
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [
      decomposition,
      pendingTopic,
      chipRecommendations,
      chipFocusTargetOutput,
      chipFocusExcludeNeed,
    ],
  );

  const runChipFocusMatrix = useCallback(
    async (axis: string, name: string, text: string) => {
      const topicText = decomposition?.topicText ?? pendingTopic ?? "";
      const target = chipFocusTargetOutput;
      const reqs = chipFocusRequirements;
      if (!topicText || !target || !reqs || reqs.length === 0) return;
      const exclude = chipFocusExcludeNeed;
      const reqsKey = reqs.map((r) => r.id).join(",");
      const base = principleKey(axis, name);
      const key = exclude
        ? `${base}::mx::${target}::ex::${exclude}::rq::${reqsKey}`
        : `${base}::mx::${target}::rq::${reqsKey}`;
      if (chipFocusMatrix[key]) return;

      setChipFocusMatrixStatus((s) => ({ ...s, [key]: "loading" }));
      try {
        const res = await fetch(apiPath("/api/focus-chip-matrix"), {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify({
            topicText,
            axis,
            principle: text,
            targetOutput: target,
            excludeNeed: exclude ?? undefined,
            requirements: reqs,
          }),
        });
        const data = (await res.json()) as {
          chips?: FocusChipCandidate[];
          error?: string;
        };
        if (!res.ok || !data.chips) {
          throw new Error(data.error ?? `Request failed: ${res.status}`);
        }
        setChipFocusMatrix((m) => ({ ...m, [key]: data.chips! }));
        setChipFocusMatrixStatus((s) => ({ ...s, [key]: "idle" }));
      } catch (err) {
        setChipFocusMatrixStatus((s) => ({ ...s, [key]: "error" }));
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [
      decomposition,
      pendingTopic,
      chipFocusTargetOutput,
      chipFocusExcludeNeed,
      chipFocusRequirements,
      chipFocusMatrix,
    ],
  );

  const selectChip = useCallback((c: SelectedChip | null) => {
    setSelectedChip(c);
  }, []);

  const runDecomposeChip = useCallback(
    async (
      kind: ChipKind,
      text: string,
      directionIdArg?: string,
      lensArg?: SelectedLens | null,
      resultTypeArg?: BigCategory | null,
    ) => {
      const chipK = chipKey(kind, text);
      const directionId =
        directionIdArg ?? chipDecompDirection[chipK] ?? DEFAULT_DIRECTION_ID;
      const lens = lensArg !== undefined ? lensArg : chipDecompLens[chipK] ?? null;
      const resultType =
        resultTypeArg !== undefined
          ? resultTypeArg
          : chipDecompResultType[chipK] ?? null;
      const compound = chipDecompKey(kind, text, directionId, lens, resultType, providerTag);
      setChipDecompDirectionState((prev) => ({ ...prev, [chipK]: directionId }));
      setChipDecompLensState((prev) => ({ ...prev, [chipK]: lens }));
      setChipDecompResultTypeState((prev) => ({ ...prev, [chipK]: resultType }));
      if (chipDecompositionsByKey[compound]) return;

      const directionMeta =
        kBuiltinDirections.find((d) => d.id === directionId) ??
        customDirections.find((d) => d.id === directionId);

      setChipDecompStatusByKey((s) => ({ ...s, [compound]: "loading" }));
      try {
        const res = await fetch(apiPath("/api/decompose-chip"), {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify({
            chipText: text,
            kind,
            directionId,
            directionLabel: directionMeta?.label,
            lens,
            resultType,
          }),
        });
        const data = (await res.json()) as {
          axisToPrinciple?: Record<string, string>;
          error?: string;
        };
        if (!res.ok || !data.axisToPrinciple) {
          throw new Error(data.error ?? `Request failed: ${res.status}`);
        }
        setChipDecompositionsByKey((m) => ({
          ...m,
          [compound]: data.axisToPrinciple!,
        }));
        setChipDecompStatusByKey((s) => ({ ...s, [compound]: "idle" }));
        setDecompositionHistory((prev) => {
          const filtered = prev.filter(
            (h) =>
              !(
                h.chipKind === kind &&
                h.chipText === text &&
                h.directionId === directionId &&
                lensKey(h.lens) === lensKey(lens) &&
                (h.resultType ?? null) === (resultType ?? null)
              ),
          );
          return [
            {
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              chipKind: kind,
              chipText: text,
              directionId,
              lens,
              resultType,
              axisToPrinciple: data.axisToPrinciple!,
              at: Date.now(),
            },
            ...filtered,
          ].slice(0, 30);
        });
      } catch (err) {
        setChipDecompStatusByKey((s) => ({ ...s, [compound]: "error" }));
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [
      chipDecompositionsByKey,
      chipDecompDirection,
      chipDecompLens,
      chipDecompResultType,
      customDirections,
      providerTag,
    ],
  );

  const clearCombined = useCallback(() => setCombinedIdeas([]), []);

  const runCombine = useCallback(
    async (input: CombineInput) => {
      // Verify can trigger combine from the PendingTopicCard (before any
      // decomposition exists), so fall back to pendingTopic as topicText.
      const topicText = decomposition?.topicText ?? pendingTopic ?? "";
      if (!topicText) return;
      const topicFacets = input.topicFacet
        ? [input.topicFacet]
        : selectedPrinciple
          ? [{ axis: selectedPrinciple.axis, principle: selectedPrinciple.text }]
          : [];
      const chipFacets = input.chipFacet
        ? [{ axis: input.chipFacet.axis, principle: input.chipFacet.principle }]
        : [];

      setCombineStatus("loading");
      try {
        const res = await fetch(apiPath("/api/combine"), {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify({
            topicText,
            topicFacets,
            chipKind: input.chipKind ?? null,
            chipText: input.chipText,
            chipFacets,
            chipCategory: input.chipCategory ?? null,
            chipReason: input.chipReason ?? null,
            lens: input.lens !== undefined ? input.lens : selectedLens,
            directionLabel: input.directionLabel ?? null,
            resultType: input.resultType ?? null,
            userContext: scopedUserContext(
              principleCustomContext,
              topicText,
              input.topicFacet
                ? principleKey(input.topicFacet.axis, input.topicName ?? "축 전체")
                : selectedPrinciple
                  ? principleKey(selectedPrinciple.axis, selectedPrinciple.name)
                  : `주제::${topicText}`,
            ),
          }),
        });
        const data = (await res.json()) as {
          ideas?: CombinedIdea[];
          idea?: CombinedIdea;
          error?: string;
        };
        const rawIdeas: CombinedIdea[] =
          data.ideas && data.ideas.length > 0
            ? data.ideas
            : data.idea
              ? [data.idea]
              : [];
        if (!res.ok || rawIdeas.length === 0) {
          throw new Error(data.error ?? `Request failed: ${res.status}`);
        }
        const label = input.chipFacet
          ? `${input.chipText} · ${input.chipFacet.axis}`
          : input.chipText;
        const topicAxis = input.topicFacet?.axis ?? selectedPrinciple?.axis ?? null;
        const topicName =
          input.topicName ??
          (input.topicFacet?.axis
            ? "축 전체"
            : selectedPrinciple?.name ?? null);
        const now = Date.now();
        const recs: CombinedIdeaRecord[] = rawIdeas.map((idea, i) => ({
          ...idea,
          id: `${now}-${i}-${Math.random().toString(36).slice(2, 8)}`,
          createdAt: now + i,
          chipText: input.chipText,
          chipLabel: label,
          topicAxis,
          topicName,
        }));
        setCombinedIdeas((prev) => [...recs, ...prev]);
        setCombineStatus("idle");
        pushActivity({
          kind: "combine",
          title: recs[0].title || label,
          subtitle: label,
          payload: { kind: "combine", combinedIdeaId: recs[0].id },
        });
      } catch (err) {
        setCombineStatus("error");
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [decomposition, pendingTopic, selectedPrinciple, pushActivity, selectedLens, principleCustomContext],
  );

  const [chipTraits, setChipTraits] = useState<
    Record<string, { desc: string; traits: string[] }>
  >({});
  const [chipTraitsStatus, setChipTraitsStatus] = useState<Record<string, Status>>({});
  const runChipTraits = useCallback(
    async (text: string, category?: string | null) => {
      const key = text.trim();
      if (!key || chipTraits[key] || chipTraitsStatus[key] === "loading") return;
      const known = kChipTraits[key];
      if (known) {
        setChipTraits((m) => ({ ...m, [key]: known }));
        return;
      }
      setChipTraitsStatus((s) => ({ ...s, [key]: "loading" }));
      try {
        const res = await fetch(apiPath("/api/chip-traits"), {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify({
            chipText: key,
            category: category ?? null,
            topicText: decomposition?.topicText ?? pendingTopic ?? null,
          }),
        });
        const data = (await res.json()) as { desc?: string; traits?: string[]; error?: string };
        if (!res.ok || !data.traits?.length) throw new Error(data.error ?? `Request failed: ${res.status}`);
        setChipTraits((m) => ({ ...m, [key]: { desc: data.desc ?? "", traits: data.traits! } }));
        setChipTraitsStatus((s) => ({ ...s, [key]: "idle" }));
      } catch (err) {
        setChipTraitsStatus((s) => ({ ...s, [key]: "error" }));
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [chipTraits, chipTraitsStatus, apiHeaders, decomposition, pendingTopic],
  );

  // ── 작업대 ─────────────────────────────────────────────────────────
  const [workbench, setWorkbench] = useState<WorkbenchPiece[]>([]);
  const [workbenchOpts, setWorkbenchOpts] = useState<WorkbenchCombineOpts>({});
  const toggleWorkbenchPiece = useCallback((p: WorkbenchPiece) => {
    setWorkbench((prev) =>
      prev.some((x) => x.id === p.id)
        ? prev.filter((x) => x.id !== p.id)
        : prev.length >= 5
          ? prev
          : [...prev, p],
    );
  }, []);
  // 작업대는 세션(주제 페이지)마다 따로다. 다른 세션으로 가면 지금 작업대를
  // 그 세션 몫으로 맡겨 두고, 새 세션의 작업대를 꺼낸다. 메모 탭에 다녀와도
  // 바뀌지 않는다. 주제를 세우는 중(draft)에 올린 조각은 그 주제로 막 만든
  // 페이지로 따라간다.
  const benchStoreRef = useRef<Record<string, WorkbenchPiece[]>>({});
  const benchKeyRef = useRef<string>("draft");
  useEffect(() => {
    if (inputMode !== "topic") return;
    const nextKey = currentPageId ?? "draft";
    const prevKey = benchKeyRef.current;
    if (prevKey === nextKey) return;
    benchKeyRef.current = nextKey;
    setWorkbench((cur) => {
      benchStoreRef.current[prevKey] = cur;
      const stored = benchStoreRef.current[nextKey];
      if (stored) return stored;
      const justMade = pages.find((p) => p.id === nextKey);
      if (prevKey === "draft" && justMade && Date.now() - justMade.createdAt < 5 * 60 * 1000) {
        delete benchStoreRef.current.draft;
        return cur;
      }
      return [];
    });
  }, [currentPageId, inputMode, pages]);
  // 새 주제 시작(사고확장 탭 다시 누르기 등) = 새 세션 → 빈 작업대.
  useEffect(() => {
    if (topicDraftTick === 0) return;
    delete benchStoreRef.current.draft;
    if (currentPageId === null) setWorkbench([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topicDraftTick]);

  const removeWorkbenchPiece = useCallback((id: string) => {
    setWorkbench((prev) => prev.filter((x) => x.id !== id));
  }, []);
  const clearWorkbench = useCallback(() => setWorkbench([]), []);

  const runWorkbenchCombine = useCallback(
    async (piecesArg?: WorkbenchPiece[], optsArg?: WorkbenchCombineOpts) => {
      const pieces = piecesArg ?? workbench;
      const opts = optsArg ?? workbenchOpts;
      const topicText = decomposition?.topicText ?? pendingTopic ?? "";
      if (!topicText || pieces.length < 2) return;
      // 결과는 보드 위 첫 조각 옆에 달린다. 보드 조각이 없으면 지금 고른 카드.
      const anchor =
        pieces.find((p) => p.anchor)?.anchor ??
        (selectedPrinciple
          ? {
              axis: selectedPrinciple.axis,
              name: selectedPrinciple.name,
              text: selectedPrinciple.text,
            }
          : null);
      if (!anchor) {
        setError("보드의 카드를 하나 이상 작업대에 올려 주세요.");
        return;
      }
      // 결과가 보이도록 그 카드(와 속한 축)를 펼친다.
      setSelectedAxes((prev) =>
        prev.has(anchor.axis) ? prev : new Set(prev).add(anchor.axis),
      );
      if (anchor.name !== "축 전체") {
        markPrincipleExpanded(principleKey(anchor.axis, anchor.name));
      }
      setSelectedPrinciple({ ...anchor });

      const label = pieces.map((p) => p.name).join(" + ");
      setCombineStatus("loading");
      try {
        const res = await fetch(apiPath("/api/combine"), {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify({
            topicText,
            pieces: pieces.map((p) => ({
              label: p.label,
              name: p.name,
              text: p.text,
            })),
            lens: null,
            directionLabel: opts.directionLabel ?? null,
            resultType: opts.resultType ?? null,
            userContext: scopedUserContext(
              principleCustomContext,
              topicText,
              principleKey(anchor.axis, anchor.name),
            ),
          }),
        });
        const data = (await res.json()) as {
          ideas?: CombinedIdea[];
          error?: string;
        };
        const rawIdeas = data.ideas ?? [];
        if (!res.ok || rawIdeas.length === 0) {
          throw new Error(data.error ?? `Request failed: ${res.status}`);
        }
        const now = Date.now();
        const recs: CombinedIdeaRecord[] = rawIdeas.map((idea, i) => ({
          ...idea,
          id: `${now}-${i}-${Math.random().toString(36).slice(2, 8)}`,
          createdAt: now + i,
          chipText: label,
          chipLabel: label,
          topicAxis: anchor.axis,
          topicName: anchor.name,
          recipe: pieces,
          recipeOpts: opts,
        }));
        setCombinedIdeas((prev) => [...recs, ...prev]);
        setCombineStatus("idle");
        pushActivity({
          kind: "combine",
          title: recs[0].title || label,
          subtitle: label,
          payload: { kind: "combine", combinedIdeaId: recs[0].id },
        });
      } catch (err) {
        setCombineStatus("error");
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [
      workbench,
      workbenchOpts,
      decomposition,
      pendingTopic,
      selectedPrinciple,
      markPrincipleExpanded,
      principleCustomContext,
      pushActivity,
    ],
  );

  const memoAsChip = useCallback(
    async (memoId: string) => {
      const memo = memos.find((m) => m.id === memoId);
      if (!memo) {
        setError("메모를 찾을 수 없습니다.");
        return;
      }
      if (!selectedPrinciple) {
        setError("먼저 사고확장 보드에서 조합할 원리를 선택하세요.");
        return;
      }
      const pk = principleKey(selectedPrinciple.axis, selectedPrinciple.name);
      const attached: AttachedChip = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        chipText: memo.text,
        source: "search",
        kindOrCategory: "메모",
      };
      attachChip(pk, attached);
      await runCombine({
        chipKind: null,
        chipCategory: "메모",
        chipText: memo.text,
        chipReason: null,
      });
    },
    [memos, selectedPrinciple, attachChip, runCombine],
  );

  const value = useMemo<Ctx>(
    () => ({
      topicText,
      bigCategory,
      setTopicText,
      setBigCategory,
      topicPurposeId,
      setTopicPurposeId,
      pendingTopic,
      setPendingTopic,
      cancelPending,
      commitPending,
      pages,
      currentPageId,
      draftType,
      startTopicDraft,
      startMemoDraft,
      goHome,
      openPage,
      deletePage,
      topicDirectionId,
      setTopicDirectionId,
      topicExpandDirectionId,
      setTopicExpandDirectionId,
      topicResultType,
      setTopicResultType,
      topicMode,
      setTopicMode,
      topicVerifyLens,
      setTopicVerifyLens,
      topicDraftContext,
      setTopicDraftContext,
      decomposition,
      status,
      error,
      clearError,
      runDecompose,
      selectedAxes,
      toggleAxis,
      clearAxes,
      facetDecompositions,
      facetStatus,
      axisFacetGens,
      removeAxisGen,
      runDecomposeFacet,
      facetDirection,
      setFacetDirection,
      facetResultType,
      setFacetResultType,
      customPurposes,
      addCustomPurpose,
      removeCustomPurpose,
      customDirections,
      addCustomDirection,
      removeCustomDirection,
      facetLens,
      setFacetLens,
      subFacetDerived,
      subFacetDerivedStatus,
      runDecomposeSubFacet,
      principleDirection,
      principleLens,
      principleResultType,
      setPrincipleDirection,
      setPrincipleLens,
      setPrincipleResultType,
      selectedPrinciple,
      selectPrinciple,
      expandedPrinciples,
      markPrincipleExpanded,
      markPrincipleCollapsed,
      blockerPrinciples,
      toggleBlockerPrinciple,
      principleControllerMode,
      setPrincipleControllerMode,
      principleVerifyLens,
      setPrincipleVerifyLens,
      principleCustomContext,
      setPrincipleCustomContext,
      verifyDerived,
      verifyDerivedStatus,
      runVerifyFacet,
      chipRecommendations,
      chipStatus,
      runRecommendChips,
      chipFocusTargetOutput,
      setChipFocusTargetOutput,
      chipFocusExcludeNeed,
      setChipFocusExcludeNeed,
      chipFocusRequirements,
      setChipFocusRequirements,
      chipFocusMatrix,
      chipFocusMatrixStatus,
      runChipFocusMatrix,
      selectedChip,
      selectChip,
      chipDecompositions,
      chipDecompStatus,
      runDecomposeChip,
      chipDecompDirection,
      setChipDecompDirection,
      chipDecompLens,
      setChipDecompLens,
      chipDecompResultType,
      setChipDecompResultType,
      combinedIdeas,
      combineStatus,
      apiHeaders,
      runCombine,
      clearCombined,
      workbench,
      toggleWorkbenchPiece,
      removeWorkbenchPiece,
      clearWorkbench,
      workbenchOpts,
      setWorkbenchOpts,
      runWorkbenchCombine,
      chipTraits,
      chipTraitsStatus,
      runChipTraits,
      inputMode,
      setInputMode,
      memos,
      addMemo,
      removeMemo,
      reorderMemos,
      memoAsTopic,
      memoAsChip,
      userChips,
      chipifyMemo,
      removeUserChip,
      addUserChip,
      chipifyPending,
      startChipify,
      cancelChipify,
      saveChipify,
      splitMemoPageId,
      setSplitMemoPageId,
      activeSplitView,
      setActiveSplitView,
      centerMode,
      setCenterMode,
      memoListMode,
      lastMemoView,
      pinnedMemoPageIds,
      togglePinMemoPage,
      createEmptyMemoPage,
      renameMemoPage,
      memoInputFocusTick,
      requestMemoInputFocus,
      topicDraftTick,
      chipPanelFullScreen,
      setChipPanelFullScreen,
      showMemoList,
      multiAxisResults,
      multiAxisStatus,
      multiAxisDirection,
      multiAxisLens,
      multiAxisResultType,
      setMultiAxisDirection,
      setMultiAxisLens,
      setMultiAxisResultType,
      runDecomposeMultiAxis,
      chipSearchQuery,
      setChipSearchQuery,
      chipSearchMode,
      setChipSearchMode,
      chipSearchResults,
      chipSearchStatus,
      runChipSearch,
      chipSearchHistory,
      rerunChipSearch,
      clearChipSearchHistory,
      decompositionHistory,
      clearDecompositionHistory,
      removeDecompositionHistoryItem,
      chipPanelOpen,
      setChipPanelOpen,
      activityLog,
      openActivity,
      focusedCombinedIdeaId,
      setFocusedCombinedIdeaId,
      activityPanelOpen,
      setActivityPanelOpen,
      userGeminiKey,
      setUserGeminiKey,
      useUserKey,
      setUseUserKey,
      settingsOpen,
      setSettingsOpen,
      authSession,
      authUser,
      authReady,
      loginModalOpen,
      setLoginModalOpen,
      signOut,
      attachedChips,
      attachChip,
      removeAttachedChip,
      selectedLens,
      setSelectedLens,
      lensHistory,
      removeLensFromHistory,
      customLenses,
      addCustomLens,
      removeCustomLens,
      customResultTypes,
      addCustomResultType,
      removeCustomResultType,
      addCustomScholar,
      removeCustomScholar,
    }),
    [
      topicText,
      bigCategory,
      topicPurposeId,
      pendingTopic,
      cancelPending,
      commitPending,
      pages,
      currentPageId,
      draftType,
      startTopicDraft,
      startMemoDraft,
      goHome,
      openPage,
      deletePage,
      topicDirectionId,
      topicExpandDirectionId,
      topicResultType,
      topicMode,
      topicVerifyLens,
      topicDraftContext,
      decomposition,
      status,
      error,
      clearError,
      runDecompose,
      selectedAxes,
      toggleAxis,
      clearAxes,
      facetDecompositions,
      facetStatus,
      axisFacetGens,
      removeAxisGen,
      runDecomposeFacet,
      facetDirection,
      setFacetDirection,
      facetResultType,
      setFacetResultType,
      customPurposes,
      addCustomPurpose,
      removeCustomPurpose,
      customDirections,
      addCustomDirection,
      removeCustomDirection,
      facetLens,
      setFacetLens,
      subFacetDerived,
      subFacetDerivedStatus,
      runDecomposeSubFacet,
      principleDirection,
      principleLens,
      principleResultType,
      setPrincipleDirection,
      setPrincipleLens,
      setPrincipleResultType,
      selectedPrinciple,
      selectPrinciple,
      expandedPrinciples,
      markPrincipleExpanded,
      markPrincipleCollapsed,
      blockerPrinciples,
      toggleBlockerPrinciple,
      principleControllerMode,
      setPrincipleControllerMode,
      principleVerifyLens,
      setPrincipleVerifyLens,
      principleCustomContext,
      setPrincipleCustomContext,
      verifyDerived,
      verifyDerivedStatus,
      runVerifyFacet,
      chipRecommendations,
      chipStatus,
      runRecommendChips,
      chipFocusTargetOutput,
      setChipFocusTargetOutput,
      chipFocusExcludeNeed,
      setChipFocusExcludeNeed,
      chipFocusRequirements,
      setChipFocusRequirements,
      chipFocusMatrix,
      chipFocusMatrixStatus,
      runChipFocusMatrix,
      selectedChip,
      selectChip,
      chipDecompositions,
      chipDecompStatus,
      runDecomposeChip,
      chipDecompDirection,
      setChipDecompDirection,
      chipDecompLens,
      setChipDecompLens,
      chipDecompResultType,
      setChipDecompResultType,
      combinedIdeas,
      combineStatus,
      apiHeaders,
      runCombine,
      clearCombined,
      workbench,
      toggleWorkbenchPiece,
      removeWorkbenchPiece,
      clearWorkbench,
      workbenchOpts,
      setWorkbenchOpts,
      runWorkbenchCombine,
      chipTraits,
      chipTraitsStatus,
      runChipTraits,
      inputMode,
      memos,
      addMemo,
      removeMemo,
      reorderMemos,
      memoAsTopic,
      memoAsChip,
      userChips,
      chipifyMemo,
      removeUserChip,
      addUserChip,
      chipifyPending,
      startChipify,
      cancelChipify,
      saveChipify,
      splitMemoPageId,
      activeSplitView,
      centerMode,
      memoListMode,
      lastMemoView,
      pinnedMemoPageIds,
      togglePinMemoPage,
      createEmptyMemoPage,
      renameMemoPage,
      memoInputFocusTick,
      requestMemoInputFocus,
      topicDraftTick,
      chipPanelFullScreen,
      setChipPanelFullScreen,
      showMemoList,
      multiAxisResults,
      multiAxisStatus,
      multiAxisDirection,
      multiAxisLens,
      multiAxisResultType,
      runDecomposeMultiAxis,
      chipSearchQuery,
      chipSearchMode,
      chipSearchResults,
      chipSearchStatus,
      runChipSearch,
      chipSearchHistory,
      rerunChipSearch,
      clearChipSearchHistory,
      decompositionHistory,
      clearDecompositionHistory,
      removeDecompositionHistoryItem,
      chipPanelOpen,
      activityLog,
      openActivity,
      focusedCombinedIdeaId,
      setFocusedCombinedIdeaId,
      activityPanelOpen,
      setActivityPanelOpen,
      userGeminiKey,
      setUserGeminiKey,
      useUserKey,
      setUseUserKey,
      settingsOpen,
      setSettingsOpen,
      authSession,
      authUser,
      authReady,
      loginModalOpen,
      signOut,
      attachedChips,
      attachChip,
      removeAttachedChip,
      selectedLens,
      setSelectedLens,
      lensHistory,
      removeLensFromHistory,
      customLenses,
      addCustomLens,
      removeCustomLens,
      customResultTypes,
      addCustomResultType,
      removeCustomResultType,
      addCustomScholar,
      removeCustomScholar,
    ],
  );

  return <IdeaCtx.Provider value={value}>{children}</IdeaCtx.Provider>;
}

export function useIdea(): Ctx {
  const ctx = useContext(IdeaCtx);
  if (!ctx) throw new Error("useIdea must be used inside IdeaProvider");
  return ctx;
}

export { principleKey, chipKey };
