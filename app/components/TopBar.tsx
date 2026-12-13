"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { principleKey, useIdea } from "../state/IdeaContext";
import { kBaseConditionPk, parseCondition } from "@/lib/tuner";
import { kTunerTone, TunerIcon } from "./TunerControls";

export type TopMode = "decompose" | "expand" | "verify" | "chip" | "memo";

const MODES: { key: TopMode; label: string; icon: JSX.Element }[] = [
  {
    key: "decompose",
    label: "분해",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4">
        <circle cx="12" cy="5" r="2" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="6" cy="19" r="2" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="18" cy="19" r="2" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M12 7v4M12 11l-5 6M12 11l5 6"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  {
    key: "chip",
    label: "조합",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4">
        <rect x="4" y="4" width="7" height="7" rx="1" stroke="currentColor" strokeWidth="1.5" />
        <rect x="13" y="4" width="7" height="7" rx="1" stroke="currentColor" strokeWidth="1.5" />
        <rect x="4" y="13" width="7" height="7" rx="1" stroke="currentColor" strokeWidth="1.5" />
        <rect x="13" y="13" width="7" height="7" rx="1" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    ),
  },
  {
    key: "verify",
    label: "증명",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4">
        <path
          d="M9 3h6M10 3v6l-5 9c-.6 1 .1 2 1.2 2h11.6c1.1 0 1.8-1 1.2-2l-5-9V3"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
];

export default function TopBar({
  mode,
  onModeChange,
  showModes = true,
  onRun,
  comboRun = null,
}: {
  mode: TopMode | null;
  onModeChange: (m: TopMode | null) => void;
  // 축·원리 스코프에서 실행했을 때 알린다 — 상·하단 컨트롤러를 접는 데 쓴다.
  onRun?: () => void;
  // 조합 모드에서 칩 facet과 설정을 다 고르면 하단 컨트롤러가 넘겨주는
  // 실행 함수. 있으면 → / Enter가 조합을 실행한다.
  comboRun?: (() => void) | null;
  // false면 인풋바만 남기고 분해/확장/증명 탭 줄을 접는다 — facet 축/원리
  // 클릭 시 펼쳐진다.
  showModes?: boolean;
}) {
  const {
    topicText,
    setTopicText,
    status,
    runDecompose,
    commitPending,
    runDecomposeFacet,
    runDecomposeSubFacet,
    runVerifyFacet,
    setTopicMode,
    setPrincipleCustomContext,
    principleCustomContext,
    pendingTopic,
    decomposition,
    topicPurposeId,
    selectedLens,
    selectedPrinciple,
    selectedAxes,
    principleLens,
    principleVerifyLens,
    principleDirection,
    principleResultType,
    facetDirection,
    facetLens,
    facetResultType,
    topicDirectionId,
    topicResultType,
    addMemo,
  } = useIdea();

  // Scope hierarchy (가장 세분화 우선):
  //   selectedPrinciple → principle pk
  //   selectedAxes.first → axis pk
  //   pendingTopic / decomposition.topicText → 주제 pk
  // 선택 상태가 바뀌면 TopBar의 pill·조건·제출·메모 대상이 다같이 재스코프된다.
  const rootTopic = pendingTopic ?? decomposition?.topicText ?? null;
  const principleScopePk = selectedPrinciple
    ? principleKey(selectedPrinciple.axis, selectedPrinciple.name)
    : null;
  const focusedAxis =
    !principleScopePk && selectedAxes.size > 0
      ? (selectedAxes.values().next().value as string)
      : null;
  const activeTopic = selectedPrinciple
    ? `[${selectedPrinciple.axis}] ${selectedPrinciple.name}`
    : focusedAxis
      ? `[${focusedAxis}]`
      : rootTopic;
  const topicPk = rootTopic ? `주제::${rootTopic}` : null;
  const effectivePk = principleScopePk
    ? principleScopePk
    : focusedAxis
      ? principleKey(focusedAxis, "축 전체")
      : topicPk;
  const splitLines = (pk: string | null) =>
    pk
      ? (principleCustomContext[pk] ?? "")
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  const conditions = splitLines(effectivePk);
  // 인풋바 태그 = 사용자가 쓴 주제 + 탐색 중 추가한 조건들. 선택한 축/원리
  // 이름은 태그로 올리지 않는다(위치 정보는 AncestorStack이 담당).
  const conditionTags: { pk: string; idx: number; text: string }[] = [];
  splitLines(kBaseConditionPk).forEach((text, idx) =>
    conditionTags.push({ pk: kBaseConditionPk, idx, text }),
  );
  if (topicPk) {
    splitLines(topicPk).forEach((text, idx) =>
      conditionTags.push({ pk: topicPk, idx, text }),
    );
  }
  if (effectivePk && effectivePk !== topicPk) {
    conditions.forEach((text, idx) =>
      conditionTags.push({ pk: effectivePk, idx, text }),
    );
  }

  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const shiftHeldRef = useRef(false);
  // 글이 길어져 두 줄 이상이 되면 인풋바가 세로로 커지고, 알약 모양
  // (rounded-full)이 그대로면 어색하므로 모서리를 줄인다.
  const [multiline, setMultiline] = useState(false);
  const busy = status === "loading";

  const hasTopic = Boolean(activeTopic);
  const canSubmit =
    (hasTopic || draft.trim().length > 0 || (mode === "chip" && !!comboRun)) &&
    !busy;

  const addCondition = (text: string) => {
    const t = text.trim();
    if (!t || !effectivePk) return;
    setPrincipleCustomContext(
      effectivePk,
      [...conditions, t].join("\n"),
    );
    setDraft("");
  };
  const removeCondition = (pk: string, idx: number) => {
    setPrincipleCustomContext(
      pk,
      splitLines(pk)
        .filter((_, i) => i !== idx)
        .join("\n"),
    );
  };

  // Enter(키패드 "이동" 포함): 입력 중인 글이 있으면 — 주제가 있을 땐 조건
  // 태그로, 없을 땐 주제 스테이징. 입력이 비어 있고 주제가 있으면 → 버튼과
  // 똑같이 현재 모드를 실행한다(스테이징 직후 Enter로 바로 분해).
  const handleEnter = () => {
    const t = draft.trim();
    if (t) {
      if (hasTopic && !(mode === "chip" && comboRun)) addCondition(t);
      else submit();
      return;
    }
    if (canSubmit) submit();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    shiftHeldRef.current = e.shiftKey;
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleEnter();
      return;
    }
    if (e.key === "Backspace" && draft.length === 0) {
      const last = conditionTags[conditionTags.length - 1];
      if (hasTopic && last) removeCondition(last.pk, last.idx);
    }
  };

  // → 버튼을 눌렀을 때 입력창에 남은 글자가 있으면 먼저 조건 태그로 올리고,
  // 그 조건이 반영된 다음 렌더에서 실행한다.
  const [queuedRun, setQueuedRun] = useState(false);
  useEffect(() => {
    if (!queuedRun) return;
    setQueuedRun(false);
    runAction();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedRun]);

  const submit = () => {
    if (busy) return;
    if (hasTopic && mode !== "memo" && draft.trim()) {
      addCondition(draft);
      setQueuedRun(true);
      return;
    }
    runAction();
  };

  // 증명은 고를 설정이 없다 — 버튼을 누르면 지금 보고 있는 대상(원리 >
  // 축 > 주제)을 바로 필수 부품으로 분해해 가능/불가능을 매긴다.
  const runVerifyNow = () => {
    if (selectedPrinciple) {
      const sp = selectedPrinciple;
      void runVerifyFacet(sp.axis, sp.name, sp.text, principleVerifyLens[principleScopePk!] ?? null);
    } else if (focusedAxis) {
      const principle = decomposition?.axisToPrinciple?.[focusedAxis] ?? focusedAxis;
      void runVerifyFacet(focusedAxis, "축 전체", principle, principleVerifyLens[principleKey(focusedAxis, "축 전체")] ?? null);
    } else if (rootTopic) {
      setTopicMode("verify");
      void runVerifyFacet("주제", rootTopic, rootTopic, principleVerifyLens[`주제::${rootTopic}`] ?? null);
    } else {
      return;
    }
    onRun?.();
    inputRef.current?.blur();
  };

  const runAction = () => {
    // Memo is a save action, not a decompose action. Handle it inline
    // and bail before the decompose/verify paths run.
    if (mode === "memo") {
      if (!activeTopic) return;
      const memoText = selectedPrinciple
        ? `[${selectedPrinciple.axis}] ${selectedPrinciple.name}\n${selectedPrinciple.text}`
        : focusedAxis && decomposition?.axisToPrinciple?.[focusedAxis]
          ? `[${focusedAxis}] ${decomposition.axisToPrinciple[focusedAxis]}`
          : activeTopic;
      addMemo(memoText);
      // Deselect the memo mode so the user has a clear "saved" moment
      // rather than an ambiguous locked state.
      onModeChange(null);
      inputRef.current?.blur();
      return;
    }
    // 조합: 하단에서 칩 facet·설정을 고른 상태면 조합을 실행한다.
    if (mode === "chip" && comboRun) {
      comboRun();
      onRun?.();
      inputRef.current?.blur();
      return;
    }
    // Principle scope: run the current mode's action against the selected
    // principle (not the root topic). Skip the home-stage flow entirely.
    if (selectedPrinciple) {
      const sp = selectedPrinciple;
      if (mode === "verify") {
        const lens = principleVerifyLens[principleScopePk!] ?? selectedLens;
        void runVerifyFacet(sp.axis, sp.name, sp.text, lens);
      } else if (sp.name === "축 전체") {
        void runDecomposeFacet(sp.axis);
      } else {
        // 선택한 세부 facet 자체를 분해한다 — 결과는 그 카드 오른쪽에 붙는다.
        // 설정이 따로 없으면 그 facet이 속한 축의 설정을 이어받는다.
        const pk = principleScopePk!;
        void runDecomposeSubFacet(
          sp.axis,
          sp.name,
          sp.text,
          principleDirection[pk] ?? facetDirection[sp.axis] ?? topicDirectionId,
          principleLens[pk] ?? facetLens[sp.axis] ?? selectedLens ?? null,
          principleResultType[pk] ?? facetResultType[sp.axis] ?? topicResultType ?? null,
        );
      }
      onRun?.();
      inputRef.current?.blur();
      return;
    }
    // Axis scope: no principle but a focused axis → runDecomposeFacet
    // uses facetDirection/facetLens[axis] that BottomBar wrote into.
    if (focusedAxis) {
      void runDecomposeFacet(focusedAxis);
      onRun?.();
      inputRef.current?.blur();
      return;
    }
    const effectiveTopic = activeTopic ?? draft.trim();
    if (!effectiveTopic) return;
    const effectiveMode = mode;
    setTopicMode(effectiveMode === "verify" ? "verify" : "explore");
    if (!rootTopic) {
      // 첫 제출은 주제만 스테이징한다. 분해 결과는 하단 컨트롤러에서
      // 방향·렌즈를 고른 뒤 제출 버튼을 다시 눌러야 생성된다 — 키패드
      // "이동"만으로 바로 결과가 뜨지 않게.
      setTopicText(effectiveTopic);
      setDraft("");
      void runDecompose();
      if (mode === null) onModeChange("decompose");
    } else {
      // Topic already staged — commit immediately in the current frame.
      if (effectiveMode === "verify") {
        void runVerifyFacet("주제", rootTopic, rootTopic, selectedLens);
      } else {
        void commitPending(
          topicPurposeId,
          effectiveMode === "expand" ? "expand" : "decompose",
        );
      }
    }
    inputRef.current?.blur();
  };

  const inputValue = hasTopic ? draft : draft || topicText;
  // 입력 높이를 글 길이에 맞춘다(최대 max-h-40, 넘치면 안에서 스크롤).
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [inputValue]);
  // 알약 높이가 한 줄(약 52px)을 넘으면 모서리를 줄인다. 조건 태그가
  // 여러 줄로 감길 때도 똑같이 적용된다.
  useLayoutEffect(() => {
    const el = pillRef.current;
    if (!el) return;
    const check = () => setMultiline(el.offsetHeight > 60);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="mx-auto w-full px-3 md:max-w-[560px] md:px-0">
    <div className="flex flex-col rounded-[28px] bg-white/[0.08] p-3">
      <div
        ref={pillRef}
        className={`bg-black/70 py-2.5 pl-4 pr-2 transition-[border-radius] duration-150 ${
          multiline ? "rounded-[22px]" : "rounded-full"
        }`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleEnter();
          }}
          className="flex items-end gap-1.5"
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            className="mt-1 h-5 w-5 shrink-0 self-start text-text-secondary"
          >
            <path
              d="M12 3l1.7 4.3L18 9l-4.3 1.7L12 15l-1.7-4.3L6 9l4.3-1.7L12 3z"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          </svg>

          {rootTopic && (
            <span
              className="inline-flex max-w-full items-center rounded-full bg-white/[0.22] px-3 py-1 text-[13px] font-medium text-text-primary md:text-[12px]"
              title={rootTopic}
            >
              <span className="truncate">{rootTopic}</span>
            </span>
          )}

          {conditionTags.map((c) => {
            const pc = parseCondition(c.text);
            return (
            <span
              key={`${c.pk}-${c.idx}`}
              className={`inline-flex items-center gap-1 rounded-full border py-1 pl-2.5 pr-1 text-[12px] md:text-[11px] ${kTunerTone[pc.kind ?? "free"]}`}
              title={c.pk === kBaseConditionPk ? `기본 조건 · ${c.text}` : c.text}
            >
              {pc.kind ? <TunerIcon kind={pc.kind} /> : <span>+</span>}
              <span className="max-w-[140px] truncate">{pc.text}</span>
              <button
                type="button"
                onClick={() => removeCondition(c.pk, c.idx)}
                aria-label="조건 제거"
                className="rounded-full p-0.5 text-text-muted hover:bg-white/10 hover:text-text-primary"
              >
                <svg viewBox="0 0 24 24" fill="none" className="h-3 w-3">
                  <path
                    d="M6 6l12 12M18 6L6 18"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </span>
            );
          })}

          <textarea
            ref={inputRef}
            rows={1}
            enterKeyHint="go"
            value={hasTopic ? draft : draft || topicText}
            onChange={(e) => {
              // 모바일 키패드의 Enter는 조합(한글) 중이면 keydown을 건너뛰고
              // 줄바꿈 입력으로 들어온다 — Shift 없이 들어온 줄바꿈은 제출로 처리.
              const ne = e.nativeEvent as InputEvent;
              if (ne.inputType === "insertLineBreak" && !shiftHeldRef.current) {
                handleEnter();
                return;
              }
              setDraft(e.target.value);
              if (!hasTopic) setTopicText(e.target.value);
            }}
            onKeyDown={onKeyDown}
            onKeyUp={(e) => {
              shiftHeldRef.current = e.shiftKey;
            }}
            onFocus={() => document.body.classList.add("inputbar-focused")}
            onBlur={() => document.body.classList.remove("inputbar-focused")}
            placeholder={
              mode === "chip" && comboRun
                ? "Enter로 조합 실행"
                : hasTopic
                  ? "추가 조건 입력"
                  : "탐색하고 싶은 주제를 입력하세요"
            }
            className="max-h-40 min-w-[8rem] flex-1 resize-none overflow-y-auto bg-transparent py-1 text-[14px] leading-6 text-text-primary placeholder:text-text-muted focus:outline-none"
          />
          </div>

          <button
            type="button"
            onClick={submit}
            disabled={!canSubmit}
            aria-label="제출"
            className="flex h-8 w-8 shrink-0 self-end items-center justify-center rounded-full bg-white/[0.08] text-text-secondary transition-colors hover:bg-white/[0.16] hover:text-text-primary disabled:opacity-30"
          >
            {busy ? (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                className="h-4 w-4 animate-spin"
              >
                <circle
                  cx="12"
                  cy="12"
                  r="9"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeOpacity="0.25"
                />
                <path
                  d="M21 12a9 9 0 0 0-9-9"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4">
                <path
                  d="M5 12h14M13 5l7 7-7 7"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
          </button>
        </form>
      </div>

      <div
        className={`overflow-hidden transition-all duration-200 ease-out ${
          showModes
            ? "max-h-24 opacity-100"
            : "max-h-0 opacity-0 pointer-events-none"
        }`}
      >
      <div className="flex gap-1 pt-2">
        {MODES.map((m) => {
          const active = mode === m.key;
          // 메모 버튼은 저장할 축/주제가 있어야 활성. 홈(아무것도 없음)에서는
          // 비활성 — 유저가 "뭘 저장할지" 모호해지는 걸 방지한다.
          const disabled =
            (m.key === "memo" && !activeTopic) || (m.key === "verify" && !rootTopic);
          return (
            <button
              key={m.key}
              type="button"
              disabled={disabled}
              onClick={() => {
                if (disabled) return;
                // 증명은 모드로 머물지 않고 누르는 즉시 실행된다.
                if (m.key === "verify") {
                  runVerifyNow();
                  return;
                }
                onModeChange(active ? null : m.key);
              }}
              className={`flex flex-1 flex-col items-center gap-1 rounded-full py-1.5 text-[11px] transition-colors ${
                active
                  ? "bg-white/[0.12] text-text-primary"
                  : disabled
                    ? "text-text-muted/40"
                    : "text-text-muted hover:text-text-primary"
              }`}
            >
              {m.icon}
              <span>{m.label}</span>
            </button>
          );
        })}
      </div>
      </div>
    </div>
    </div>
  );
}
