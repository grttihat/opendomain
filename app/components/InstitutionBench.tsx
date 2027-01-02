"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useIdea } from "../state/IdeaContext";
import { apiPath } from "@/lib/apiPath";
import type { InstitutionResponse, InstitutionSplit } from "@/lib/institution";
import FirstPrinciplesThink, { newBranch, type ThinkState } from "./FirstPrinciplesThink";

// 제1원리 홈 (메인 화면). 주제가 아직 없을 때 사고확장 탭의 첫 화면.
// 지금 구조(고리) → 기존 제도·통념·습관 분해(사실 / 지금 방식 표) → 당연한 것 빼기(질문이 바뀜)
// → 뺀 질문마다 갈래가 생겨 사고(작업대 + facet 트리 + 조합 + 검증)로 이어진다. 단계 막대는 두지 않고,
// 화면 맨 위 초록 한 줄이 직전 단계에서 넘어온 것을 보여 준다.
// inline: 메인 화면 안에 그린다. 아니면 전체 화면 창(닫기 버튼 포함).

const STORE_KEY = "institution-bench-v1";
// 왼쪽 서랍의 "새 주제 시작"이 보내는 신호 — 받으면 홈을 비우고 입력 화면으로.
export const FIRST_PRINCIPLES_RESET = "first-principles-reset";
export function resetFirstPrinciplesHome() {
  // 홈이 아직 안 떠 있어도 다음에 열릴 때 빈 화면이 되도록 저장본부터 지운다.
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {}
  window.dispatchEvent(new Event(FIRST_PRINCIPLES_RESET));
}

type Step = "chain" | "split" | "remove" | "think";

type Session = {
  problem: string;
  split: InstitutionSplit;
  step: Step;
  // 사회 1에서 뺀 당연한 것들(여러 개). 뺀 것마다 질문이 하나씩 바뀐다.
  removed: number[];
  think: ThinkState;
};

const EMPTY_THINK: ThinkState = { branches: [], active: null, verify: null };

function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Session & { picked?: number | null };
    if (!s || !s.problem || !s.split) return null;
    // 예전 저장본(하나만 빼기) 옮기기
    const removed = Array.isArray(s.removed) ? s.removed : typeof s.picked === "number" ? [s.picked] : [];
    return { problem: s.problem, split: s.split, step: s.step ?? "chain", removed, think: s.think ?? EMPTY_THINK };
  } catch {
    return null;
  }
}

function GreenLine({ text, action, onAction, strike = false }: { text: string; action: string; onAction: () => void; strike?: boolean }) {
  return (
    <div className="flex min-h-[46px] items-center justify-between gap-2 rounded-xl border border-[#a7f3d0] bg-[#1f2a25] px-3.5">
      <span className={`min-w-0 flex-1 truncate text-[14px] leading-5 text-[#d4d4d4] ${strike ? "line-through" : ""}`}>{text}</span>
      <button onClick={onAction} className="h-11 shrink-0 px-1 text-[13px] text-[#a7f3d0] hover:text-[#d1fae5]">
        {action}
      </button>
    </div>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="h-3 w-3 shrink-0" aria-hidden>
      <rect x="5" y="11" width="14" height="10" rx="2" stroke="currentColor" strokeWidth="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

const MAIN_BTN =
  "h-[54px] w-full shrink-0 rounded-[14px] bg-white text-[16px] font-bold text-black disabled:bg-white/20 disabled:text-white/60";

export default function InstitutionBench({
  open = true,
  onClose,
  inline = false,
}: {
  open?: boolean;
  onClose?: () => void;
  inline?: boolean;
}) {
  const { apiHeaders } = useIdea();
  const [session, setSession] = useState<Session | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqId = useRef(0);
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;

  useEffect(() => {
    if (open && !sessionRef.current) {
      const s = loadSession();
      if (s) setSession(s);
    }
  }, [open]);

  useEffect(() => {
    try {
      if (session) localStorage.setItem(STORE_KEY, JSON.stringify(session));
    } catch {}
  }, [session]);

  const start = useCallback(
    async (text: string) => {
      const problem = text.trim();
      if (!problem) return;
      const my = ++reqId.current;
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(apiPath("/api/institution"), {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify({ problem }),
        });
        const json = (await res.json()) as InstitutionResponse;
        if (my !== reqId.current) return;
        if (!res.ok || json.error || !json.split) throw new Error(json.error || `오류(${res.status})`);
        setSession({ problem, split: json.split, step: "chain", removed: [], think: EMPTY_THINK });
      } catch (e) {
        if (my === reqId.current) setError(e instanceof Error ? e.message : "오류가 났어요.");
      } finally {
        if (my === reqId.current) setBusy(false);
      }
    },
    [apiHeaders],
  );

  const reset = () => {
    reqId.current++;
    setBusy(false);
    setError(null);
    setDraft(session?.problem ?? "");
    setSession(null);
    try {
      localStorage.removeItem(STORE_KEY);
    } catch {}
  };

  // 서랍의 "새 주제 시작": 지금 주제를 비우고 빈 입력 화면으로.
  useEffect(() => {
    const onReset = () => {
      reqId.current++;
      setBusy(false);
      setError(null);
      setDraft("");
      setSession(null);
      try {
        localStorage.removeItem(STORE_KEY);
      } catch {}
    };
    window.addEventListener(FIRST_PRINCIPLES_RESET, onReset);
    return () => window.removeEventListener(FIRST_PRINCIPLES_RESET, onReset);
  }, []);

  const go = (step: Step) => setSession((s) => (s ? { ...s, step } : s));
  const pick = (i: number) =>
    setSession((s) => (s ? { ...s, removed: s.removed.includes(i) ? s.removed.filter((x) => x !== i) : [...s.removed, i].sort((a, b) => a - b) } : s));

  const setThink = useCallback((f: (t: ThinkState) => ThinkState) => setSession((s) => (s ? { ...s, think: f(s.think) } : s)), []);

  // 뺀 질문마다 갈래를 만든다(이미 있는 갈래는 그대로). 첫 새 갈래를 연다.
  const startThinking = () =>
    setSession((s) => {
      if (!s || !s.removed.length) return s;
      const have = new Set(s.think.branches.map((b) => b.fromRemoved).filter((x): x is number => typeof x === "number"));
      const fresh = s.removed
        .filter((i) => !have.has(i) && s.split.assumptions[i])
        .map((i) =>
          newBranch(
            { title: s.split.assumptions[i].question, text: "" },
            { name: s.split.assumptions[i].text, fromRemoved: i, words: s.split.assumptions[i].words },
          ),
        );
      const branches = [...s.think.branches, ...fresh];
      const firstRemoved = branches.find((b) => b.fromRemoved === s.removed[0]);
      const active = fresh[0]?.id ?? firstRemoved?.id ?? s.think.active;
      return { ...s, step: "think", think: { ...s.think, branches, active, verify: null } };
    });

  if (!open) return null;

  const split = session?.split;
  const removed = session?.removed ?? [];
  const thought = new Set((session?.think.branches ?? []).map((b) => b.fromRemoved));
  const kindWord = split?.kind ?? "제도";

  return (
    <div
      className={
        inline
          ? "flex min-h-0 flex-1 flex-col text-[#f5f5f5]"
          : "fixed inset-0 z-[70] flex flex-col bg-[#111111] text-[#f5f5f5]"
      }
      style={inline ? undefined : { paddingTop: "env(safe-area-inset-top, 0px)" }}
    >
      {inline ? (
        <div className="h-3 shrink-0" />
      ) : (
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-white/[0.08] px-3">
          <button onClick={onClose} aria-label="닫기" className="flex h-11 w-11 items-center justify-center text-[#a0a0a0] hover:text-white">
            <svg viewBox="0 0 24 24" fill="none" className="h-6 w-6" aria-hidden>
              <path d="M15 6l-6 6 6 6" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <h1 className="flex-1 text-[15px] font-bold">제1원리로 보기</h1>
          {session && (
            <button onClick={reset} className="h-9 rounded-full border border-white/20 px-3 text-[12px] text-[#c8c8c8] hover:text-white">
              새 주제
            </button>
          )}
        </div>
      )}

      <div className="mx-auto flex w-full max-w-[640px] min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-5 pb-6 pt-4">
        {!session && (
          <div className="flex flex-col gap-3 pt-4">
            <label htmlFor="institution-problem" className="text-[15px] font-bold">
              고민이나 주제를 한 문장으로
            </label>
            <textarea
              id="institution-problem"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={3}
              placeholder="예: AI가 일을 다 하면 뭘 먹고 살지? · 행복이란 뭘까? · 아침마다 너무 피곤해"
              className="w-full resize-none rounded-xl border border-white/15 bg-[#0f0f0f] p-3 text-[15px] leading-6 text-white outline-none focus:border-white/40"
            />
            <p className="text-[12px] leading-5 text-[#8f8f8f]">
              AI가 지금 흐름을 고리로 풀고, 바꿀 수 없는 사실과 사람이 정해 온 방식을 나눠 보여 줘요.
            </p>
            {error && <p className="text-[13px] text-[#fca5a5]">{error}</p>}
            <button onClick={() => void start(draft)} disabled={!draft.trim() || busy} className={MAIN_BTN}>
              {busy ? "지금 구조를 푸는 중…" : "지금 구조 보기"}
            </button>
          </div>
        )}

        {session && split && session.step === "chain" && (
          <>
            <GreenLine text={`“${session.problem}”`} action="고치기" onAction={reset} />
            <h2 className="text-[17px] font-bold">지금은 이렇게 돌아가요</h2>
            <div className="flex flex-col">
              {split.chain.map((c, i) => (
                <div key={i} className="flex flex-col">
                  {i > 0 && <span className="self-center py-1 text-[13px] text-[#6b6b6b]">↓</span>}
                  <div className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl bg-[#1c1c1c] px-3.5 text-[14px] font-bold">
                    <span>{c}</span>
                    {split.loop && i === split.chain.length - 1 && <span className="text-[12px] font-normal text-[#6b6b6b]">↺ 처음으로</span>}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex-1" />
            <button onClick={() => go("split")} className={MAIN_BTN}>
              기존 {kindWord} 분해하기
            </button>
          </>
        )}

        {session && split && session.step === "split" && (
          <>
            <GreenLine text={split.chain.join(" → ")} action="고리 보기" onAction={() => go("chain")} />
            <h2 className="text-[17px] font-bold">고리마다 나눠 보면</h2>
            <div className="flex flex-col gap-1.5">
              <div className="grid grid-cols-[40px_minmax(0,1fr)_minmax(0,1fr)] gap-1.5 text-[12px] font-bold">
                <span />
                <span className="flex items-center gap-1 text-[#f5f5f5]">
                  <LockIcon />
                  바꿀 수 없는 사실
                </span>
                <span className="text-[#a3a3a3]">지금 {kindWord} · 사람이 정함</span>
              </div>
              {split.rows.map((r, i) => (
                <div key={i} className="grid grid-cols-[40px_minmax(0,1fr)_minmax(0,1fr)] items-stretch gap-1.5">
                  <span className="pt-2 text-[12px] font-bold text-[#a3a3a3]">{r.element}</span>
                  <span className="rounded-[10px] bg-[#1c1c1c] px-2.5 py-2 text-[13px] leading-[1.4]">{r.fact}</span>
                  <span className="rounded-[10px] border border-dashed border-[#5a5a5a] px-2.5 py-2 text-[13px] leading-[1.4] text-[#d4d4d4]">{r.now}</span>
                </div>
              ))}
            </div>
            <div className="flex-1" />
            <button onClick={() => go("remove")} className={MAIN_BTN}>
              바꿀 수 있는 것 추리기
            </button>
          </>
        )}

        {session && split && session.step === "remove" && (
          <>
            <GreenLine
              text={`지금 ${kindWord} ${split.rows.length}개 → 당연한 것 ${split.assumptions.length}개로 추림`}
              action="표 보기"
              onAction={() => go("split")}
            />
            <div className="flex items-baseline justify-between">
              <h2 className="text-[15px] font-bold">당연하게 여긴 것</h2>
              <span className="text-[12px] text-[#a3a3a3]">여러 개를 빼도 돼요</span>
            </div>
            <div className="flex flex-col gap-1.5">
              {split.assumptions.map((a, i) =>
                removed.includes(i) ? (
                  <button
                    key={i}
                    onClick={() => pick(i)}
                    className="flex min-h-[46px] items-center justify-between gap-2 rounded-xl border border-[#3a3a3a] bg-[#1a1a1a] px-3.5 text-left text-[14px] text-[#8f8f8f]"
                  >
                    <span className="line-through">{a.text}</span>
                    <span className="shrink-0 text-[13px] text-[#d4d4d4]">뺐음 · 되돌리기</span>
                  </button>
                ) : (
                  <button
                    key={i}
                    onClick={() => pick(i)}
                    className="flex min-h-[46px] items-center justify-between gap-2 rounded-xl border border-dashed border-[#5a5a5a] px-3.5 text-left text-[14px] text-[#f5f5f5] hover:border-white/50"
                  >
                    <span>{a.text}</span>
                    <span className="shrink-0 text-[13px] text-[#a3a3a3]">빼기 ×</span>
                  </button>
                ),
              )}
            </div>
            {removed.length === 0 ? (
              <div className="flex flex-col gap-2.5 rounded-2xl bg-[#1c1c1c] px-[18px] py-4">
                <span className="text-[12px] text-[#a3a3a3]">지금 질문</span>
                <p className="text-[18px] font-bold leading-[1.5]">{split.question}</p>
                <span className="text-[13px] text-[#a3a3a3]">당연한 것을 빼면 뺀 것마다 질문이 바뀌어요</span>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <span className="text-[12px] text-[#a7f3d0]">
                  질문이 바뀌었어요 <span className="text-[#8f8f8f] line-through">{split.question}</span>
                </span>
                {removed.map((i) => (
                  <div key={i} className="flex flex-col gap-1.5 rounded-2xl bg-[#1c1c1c] px-[18px] py-3.5">
                    <span className="flex items-center justify-between gap-2 text-[12px] text-[#8f8f8f]">
                      <span className="line-through">{split.assumptions[i]?.text}</span>
                      {thought.has(i) && <span className="shrink-0 text-[#d4d4d4]">사고함 ✓</span>}
                    </span>
                    <p className="text-[17px] font-bold leading-[1.5]">{split.assumptions[i]?.question}</p>
                  </div>
                ))}
              </div>
            )}
            <div className="flex-1" />
            <button onClick={startThinking} disabled={removed.length === 0} className={MAIN_BTN}>
              {removed.length > 1 ? `뺀 질문 ${removed.length}개로 사고 시작` : "이 질문으로 사고 시작"}
            </button>
          </>
        )}

        {session && split && session.step === "think" && (
          <FirstPrinciplesThink
            split={split}
            think={session.think}
            setThink={setThink}
            apiHeaders={apiHeaders}
            headerText={`뺀 것: ${removed.map((i) => split.assumptions[i]?.text).filter(Boolean).join(" · ") || "없음"}`}
            onBack={() => go("remove")}
          />
        )}
      </div>
    </div>
  );
}
