"use client";

import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useIdea } from "../state/IdeaContext";
import { apiPath } from "@/lib/apiPath";
import { kBuiltinDirections } from "@/lib/directions";
import { axisById } from "@/lib/axisCards";
import {
  OUTPUTS,
  type Block,
  type BlockKind,
  type Element,
  type Hidden,
  type Inference,
  type OutputId,
  type PartLite,
  type Question,
  type ResultCard,
  type RoundResponse,
  type Trace,
} from "@/lib/invent";

// 발명 작업대 (P줄). 블록: 주제 + 대상 + 고정 조건 + 부품 + 사고방향 + 실행결과.
// 블록을 누르면 그 칩 줄만 열린다. AI는 점선(자동) 블록만 바꾸고, 사용자가
// 놓거나 바꾼 블록(실선)은 건드리지 않고 메모만 붙인다. 엔진 규칙: docs/axis-cards.md

const DIRECTIONS = kBuiltinDirections.filter((d) => !d.retired);
const dirLabel = (id: string) => DIRECTIONS.find((d) => d.id === id)?.label ?? "원리";
const outLabel = (id: OutputId) => OUTPUTS.find((o) => o.id === id)?.label ?? "아이디어";
const STORE_KEY = "invent-bench-v1";
const AUTO_ROUNDS = 3;

type Round = {
  n: number;
  by: "ai" | "me";
  note: string;
  why?: string;
  cards: ResultCard[];
  prev?: ResultCard[];
  trace?: Trace;
  hidden?: Hidden[];
};

type Session = {
  problem: string;
  inference: Inference;
  blocks: Block[];
  direction: string;
  output: OutputId;
  rounds: Round[];
  known: string[];
  history: string[];
  alts: Record<string, PartLite[]>;
  question: Question | null;
  done: boolean;
  seq: number;
};

type Zoom = { blockId: string; elements: Element[]; pick: number | null };

const KIND_LABEL: Record<BlockKind, string> = {
  topic: "주제",
  target: "대상",
  fix: "고정 · 자기 반박",
  part: "부품",
  dir: "사고방향",
  out: "실행결과",
};

// Tailwind가 읽을 수 있게 클래스는 통째로 적는다.
const TONE: Record<BlockKind, { base: string; strong: string; ring: string; label: string; text: string }> = {
  topic: { base: "border-white/15 bg-[#222222]", strong: "border-white/60 bg-[#222222]", ring: "ring-white", label: "text-[#8f8f8f]", text: "text-[#e8e8e8]" },
  target: { base: "border-sky-400/40 bg-sky-400/10", strong: "border-sky-400 bg-sky-400/10", ring: "ring-sky-400", label: "text-sky-300", text: "text-sky-50" },
  part: { base: "border-indigo-400/45 bg-indigo-400/15", strong: "border-indigo-400 bg-indigo-400/15", ring: "ring-indigo-400", label: "text-indigo-300", text: "text-indigo-50" },
  fix: { base: "border-amber-400/45 bg-amber-400/10", strong: "border-amber-400 bg-amber-400/10", ring: "ring-amber-400", label: "text-amber-300", text: "text-amber-50" },
  dir: { base: "border-white/30 bg-[#1a1a1a]", strong: "border-white bg-[#1a1a1a]", ring: "ring-white", label: "text-[#a0a0a0]", text: "text-[#e8e8e8]" },
  out: { base: "border-white/30 bg-[#1a1a1a]", strong: "border-white bg-[#1a1a1a]", ring: "ring-white", label: "text-[#a0a0a0]", text: "text-[#e8e8e8]" },
};

const PILL = "h-9 shrink-0 rounded-full border px-3 text-[13px] transition-colors";
const pillTone = (on: boolean) =>
  on ? "border-white bg-white/15 font-bold text-white" : "border-white/20 text-[#c8c8c8] hover:text-white";

function diffSegs(next: string, prev: string | undefined): { t: string; on: boolean }[] {
  if (!prev || prev === next) return [{ t: next, on: false }];
  const old = new Set(prev.split(/\s+/));
  const out: { t: string; on: boolean }[] = [];
  for (const tok of next.split(/(\s+)/)) {
    const on = !/^\s+$/.test(tok) && tok !== "" && !old.has(tok);
    const last = out[out.length - 1];
    if (last && (last.on === on || /^\s+$/.test(tok))) last.t += tok;
    else out.push({ t: tok, on });
  }
  return out;
}

function Diff({ text, prev }: { text: string; prev?: string }) {
  return (
    <>
      {diffSegs(text, prev).map((s, i) =>
        s.on ? (
          <span key={i} className="rounded bg-indigo-400/25 px-0.5 text-indigo-50">
            {s.t}
          </span>
        ) : (
          <Fragment key={i}>{s.t}</Fragment>
        ),
      )}
    </>
  );
}

function blockOrder(blocks: Block[]): Block[] {
  const rank: Record<BlockKind, number> = { topic: 0, target: 1, fix: 2, part: 3, dir: 4, out: 5 };
  return [...blocks].sort((a, b) => rank[a.kind] - rank[b.kind]);
}

function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Session;
    return s && s.problem && s.inference ? s : null;
  } catch {
    return null;
  }
}

export default function InventBench({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { apiHeaders } = useIdea();
  const [session, setSession] = useState<Session | null>(null);
  const [draft, setDraft] = useState("");
  const [say, setSay] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [zoom, setZoom] = useState<Zoom | null>(null);
  const [showInfer, setShowInfer] = useState(true);
  const [showLog, setShowLog] = useState(false);
  const autoLeft = useRef(0);
  const reqId = useRef(0);
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;

  useEffect(() => {
    if (open && !sessionRef.current) {
      const s = loadSession();
      if (s) {
        setSession(s);
        setShowInfer(false);
      }
    }
  }, [open]);

  useEffect(() => {
    if (!session) return;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(session));
    } catch {}
  }, [session]);

  const post = useCallback(
    async <T,>(payload: Record<string, unknown>): Promise<T> => {
      const res = await fetch(apiPath("/api/invent"), {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as T & { error?: string };
      if (!res.ok || json.error) throw new Error(json.error || `오류(${res.status})`);
      return json;
    },
    [apiHeaders],
  );

  const stopAuto = () => {
    autoLeft.current = 0;
  };

  // 한 판. mode "ai": AI가 점선 블록 하나만 바꿈 · "user": 사용자가 바꾼 그대로, 메모만.
  const runRound = useCallback(
    async (base: Session, mode: "ai" | "user", changed?: { block: string; label: string; from: string; to: string }) => {
      const my = ++reqId.current;
      setBusy(mode === "ai" ? (base.rounds.length ? "AI가 반박하고 다음 판을 만드는 중…" : "AI가 부품을 고르고 첫 판을 만드는 중…") : "바꾼 블록으로 다시 만드는 중…");
      setError(null);
      try {
        const last = base.rounds[base.rounds.length - 1];
        const r = await post<RoundResponse>({
          action: "round",
          mode,
          problem: base.problem,
          inference: base.inference,
          blocks: base.blocks,
          direction: base.direction,
          output: base.output,
          known: base.known,
          history: base.history,
          lastCards: last?.cards ?? [],
          changed: changed ? { block: changed.block, from: changed.from, to: changed.to } : null,
        });
        if (my !== reqId.current) return;
        let blocks = base.blocks.map((b) => (b.state === "ai" ? { ...b, state: "auto" as const } : b));
        let direction = base.direction;
        let output = base.output;
        let note = "";
        let why: string | undefined;
        if (r.question) {
          stopAuto();
          setSession({ ...base, blocks, question: r.question, seq: base.seq + 1 });
          return;
        }
        // 자기 반박에 걸린 후보 → 고정 조건 블록
        let fixN = blocks.filter((b) => b.kind === "fix").length;
        for (const h of r.hidden ?? []) {
          if (!h.fixed || blocks.some((b) => b.kind === "fix" && b.name === h.fixed)) continue;
          blocks.push({ id: `f${++fixN}`, kind: "fix", name: h.fixed, state: "fixed" });
        }
        if (r.newParts?.length) {
          r.newParts.forEach((p, i) =>
            blocks.push({ id: `p${i + 1}`, kind: "part", name: p.name, domain: p.domain, io: p.io, state: "auto" }),
          );
          note = `AI가 부품 둘을 골랐어요 · ${r.newParts.map((p) => p.name).join(" + ")}`;
        }
        const c = r.change;
        if (c?.block) {
          const target = blocks.find((b) => b.id === c.block);
          if (target) {
            if (target.kind === "dir") {
              const d = DIRECTIONS.find((x) => x.label === c.name);
              if (d) {
                note = `사고방향만 ${dirLabel(direction)} → ${d.label} · AI가 바꿈`;
                direction = d.id;
                blocks = blocks.map((b) => (b.id === "dir" ? { ...b, name: d.label, state: "ai" } : b));
              }
            } else if (target.kind === "out") {
              note = `실행결과만 ${outLabel(output)} → 오늘 해볼 실험 · AI가 바꿈`;
              output = "test";
              blocks = blocks.map((b) => (b.id === "out" ? { ...b, name: "오늘 해볼 실험", state: "ai" } : b));
            } else if (target.kind === "part") {
              note = `부품만 ${target.name} → ${c.name} · AI가 바꿈`;
              blocks = blocks.map((b) =>
                b.id === c.block ? { ...b, name: c.name, domain: c.domain || b.domain, io: c.io || b.io, state: "ai" } : b,
              );
            }
            why = c.reason;
          }
        }
        if (mode === "user" && changed) note = `${changed.label}만 ${changed.from} → ${changed.to}`;
        if (!note) note = mode === "ai" ? "AI가 바꿀 점선 블록이 없어 그대로 다시 냈어요" : "다시 냈어요";
        const flip = r.trace?.flip ? `${axisById(r.trace.axis)?.group ?? "축"} · ${r.trace.flip}` : "";
        const history = flip && mode === "ai" && (c?.block || r.newParts?.length) ? [...base.history, flip] : base.history;
        const round: Round = {
          n: base.rounds.length + 1,
          by: mode === "ai" ? "ai" : "me",
          note,
          why,
          cards: r.cards ?? [],
          prev: last?.cards,
          trace: r.trace,
          hidden: r.hidden,
        };
        const next: Session = {
          ...base,
          blocks,
          direction,
          output,
          rounds: [...base.rounds, round],
          history,
          alts: { ...base.alts, ...(r.alts ?? {}) },
          question: null,
          done: Boolean(r.done),
          seq: base.seq + 1,
        };
        setSession(next);
        setBusy(null);
        if (mode === "ai" && autoLeft.current > 0 && !r.done) {
          autoLeft.current -= 1;
          if (autoLeft.current > 0) void runRound(next, "ai");
        } else {
          autoLeft.current = 0;
        }
      } catch (e) {
        if (my !== reqId.current) return;
        stopAuto();
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (my === reqId.current) setBusy(null);
      }
    },
    [post],
  );

  const start = async () => {
    const problem = draft.trim();
    if (!problem) return;
    const my = ++reqId.current;
    setBusy("문장을 읽는 중… (묻지 않고 문장에서 읽어요)");
    setError(null);
    setSel(null);
    setZoom(null);
    try {
      const { inference } = await post<{ inference: Inference }>({ action: "infer", problem });
      if (my !== reqId.current) return;
      const base: Session = {
        problem,
        inference,
        blocks: [
          { id: "topic", kind: "topic", name: inference.topic, core: inference.core, state: "plain" },
          ...(inference.target ? [{ id: "target", kind: "target" as const, name: inference.target, state: "plain" as const }] : []),
          { id: "dir", kind: "dir", name: dirLabel("principle"), state: "auto" },
          { id: "out", kind: "out", name: outLabel("idea"), state: "auto" },
        ],
        direction: "principle",
        output: "idea",
        rounds: [],
        known: [],
        history: [],
        alts: {},
        question: null,
        done: false,
        seq: 0,
      };
      setSession(base);
      setShowInfer(true);
      autoLeft.current = 0;
      await runRound(base, "ai");
    } catch (e) {
      if (my !== reqId.current) return;
      setError(e instanceof Error ? e.message : String(e));
      setBusy(null);
    }
  };

  // ── 사용자 조작: 모두 자동 판 넘기기를 멈추고, 바꾼 블록은 실선(mine)이 된다 ──
  const userChange = (mutate: (s: Session) => Session, changed: { block: string; label: string; from: string; to: string }) => {
    if (!session) return;
    stopAuto();
    setZoom(null);
    const next = mutate(session);
    setSession(next);
    void runRound(next, "user", changed);
  };

  const pickPart = (id: string, p: PartLite) => {
    const b = session?.blocks.find((x) => x.id === id);
    if (!b) return;
    userChange(
      (s) => ({ ...s, blocks: s.blocks.map((x) => (x.id === id ? { ...x, name: p.name, domain: p.domain, io: p.io, state: "mine" } : x)) }),
      { block: id, label: "부품", from: b.name, to: p.name },
    );
  };

  const pickDirection = (id: string) => {
    if (!session || session.direction === id) return;
    userChange(
      (s) => ({ ...s, direction: id, blocks: s.blocks.map((x) => (x.id === "dir" ? { ...x, name: dirLabel(id), state: "mine" } : x)) }),
      { block: "dir", label: "사고방향", from: dirLabel(session.direction), to: dirLabel(id) },
    );
  };

  const pickOutput = (id: OutputId) => {
    if (!session || session.output === id) return;
    userChange(
      (s) => ({ ...s, output: id, blocks: s.blocks.map((x) => (x.id === "out" ? { ...x, name: outLabel(id), state: "mine" } : x)) }),
      { block: "out", label: "실행결과", from: outLabel(session.output), to: outLabel(id) },
    );
  };

  const removeBlock = (id: string) => {
    const b = session?.blocks.find((x) => x.id === id);
    if (!b) return;
    setSel(null);
    userChange((s) => ({ ...s, blocks: s.blocks.filter((x) => x.id !== id) }), {
      block: id,
      label: b.kind === "fix" ? "고정 조건" : "부품",
      from: b.name,
      to: "뺌",
    });
  };

  const nextPartId = (s: Session) => {
    let n = 1;
    while (s.blocks.some((b) => b.id === `p${n}`)) n++;
    return `p${n}`;
  };

  const addMyPart = (p: PartLite, label: string) => {
    if (!session) return;
    const id = nextPartId(session);
    userChange((s) => ({ ...s, blocks: [...s.blocks, { id, kind: "part", name: p.name, domain: p.domain, io: p.io, state: "mine" }] }), {
      block: id,
      label,
      from: "없음",
      to: p.name,
    });
    setSel(id);
  };

  const addChipFromText = async (text: string) => {
    if (!session) return;
    stopAuto();
    if (/반박|모순|약점/.test(text)) return pickDirection("counter");
    if (/실험|시험/.test(text)) return pickOutput("test");
    const dir = DIRECTIONS.find((d) => text.includes(d.label));
    if (dir) return pickDirection(dir.id);
    const my = ++reqId.current;
    setBusy("칩의 입력 → 출력을 채우는 중…");
    setError(null);
    try {
      const { part } = await post<{ part: PartLite }>({ action: "chip", problem: session.problem, blocks: session.blocks, text });
      if (my !== reqId.current) return;
      setBusy(null);
      addMyPart(part, "내 칩");
    } catch (e) {
      if (my !== reqId.current) return;
      setError(e instanceof Error ? e.message : String(e));
      setBusy(null);
    }
  };

  const openZoom = async (b: Block) => {
    if (!session) return;
    stopAuto();
    const my = ++reqId.current;
    setBusy(`‘${b.name}’을 요소로 쪼개는 중…`);
    setError(null);
    try {
      const { elements } = await post<{ elements: Element[] }>({
        action: "zoom",
        problem: session.problem,
        inference: session.inference,
        blocks: session.blocks,
        block: b,
      });
      if (my !== reqId.current) return;
      setZoom({ blockId: b.id, elements, pick: null });
    } catch (e) {
      if (my !== reqId.current) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (my === reqId.current) setBusy(null);
    }
  };

  const pickElementAlt = (b: Block, el: Element, alt: string) => {
    const name = `${b.name.replace(/\s*\(.*\)$/, "")} (${el.name}: ${alt})`;
    userChange(
      (s) => ({
        ...s,
        blocks: s.blocks.map((x) =>
          x.id === b.id ? { ...x, name, io: `${x.io ?? ""}${x.io ? " · " : ""}${el.name}을 ${alt}(으)로`, state: "mine" } : x,
        ),
      }),
      { block: b.id, label: `${b.name}의 ${el.name}`, from: el.now || "지금", to: alt },
    );
  };

  const updateIo = (id: string, io: string) => {
    setSession((s) => (s ? { ...s, blocks: s.blocks.map((b) => (b.id === id ? { ...b, io } : b)) } : s));
  };

  const answer = (yes: boolean) => {
    if (!session?.question) return;
    const q = session.question;
    const next = { ...session, known: [...session.known, yes ? q.factYes : q.factNo], question: null };
    setSession(next);
    void runRound(next, "ai");
  };

  const aiNext = (auto: boolean) => {
    if (!session || busy) return;
    setSel(null);
    setZoom(null);
    autoLeft.current = auto ? AUTO_ROUNDS : 0;
    void runRound({ ...session, done: false }, "ai");
  };

  const reset = () => {
    stopAuto();
    reqId.current++;
    setSession(null);
    setBusy(null);
    setError(null);
    setSel(null);
    setZoom(null);
    setDraft("");
    try {
      localStorage.removeItem(STORE_KEY);
    } catch {}
  };

  if (!open) return null;

  const last = session?.rounds[session.rounds.length - 1];
  const selBlock = session?.blocks.find((b) => b.id === sel) ?? null;

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-black text-[#e8e8e8]" style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}>
      {/* 머리 */}
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-white/[0.08] px-3">
        <button onClick={onClose} aria-label="발명 작업대 닫기" className="flex h-11 w-11 items-center justify-center text-[#a0a0a0] hover:text-white">
          <svg viewBox="0 0 24 24" fill="none" className="h-6 w-6" aria-hidden>
            <path d="M15 6l-6 6 6 6" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <h1 className="flex-1 text-[15px] font-bold">발명 작업대</h1>
        {session && (
          <>
            <span className="text-[12px] text-[#8f8f8f]">{session.rounds.length ? `${session.rounds.length}판` : "준비"}</span>
            <button onClick={reset} className="h-9 rounded-full border border-white/20 px-3 text-[12px] text-[#c8c8c8] hover:text-white">
              새 문제
            </button>
          </>
        )}
      </div>

      <div className="mx-auto flex w-full max-w-[640px] min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4 pt-3">
        {!session && (
          <div className="flex flex-col gap-3 pt-6">
            <label htmlFor="invent-problem" className="text-[15px] font-bold">
              불편이나 만들고 싶은 것을 한 문장으로
            </label>
            <textarea
              id="invent-problem"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={3}
              placeholder="예: 경량형 머리 감겨주는 기계 · 옛날 창문이라 외풍이 심해서 텐트에서 잔다"
              className="w-full resize-none rounded-xl border border-white/15 bg-[#0f0f0f] p-3 text-[15px] leading-6 text-white outline-none focus:border-white/40"
            />
            <p className="text-[12px] leading-5 text-[#8f8f8f]">
              AI는 묻기 전에 문장에서 먼저 읽어요. 해 본 방법이 있으면 함께 적으면 더 다른 결의 답이 나와요.
            </p>
            <button
              onClick={() => void start()}
              disabled={!draft.trim() || Boolean(busy)}
              className="h-12 rounded-xl bg-white text-[15px] font-bold text-black disabled:bg-white/20 disabled:text-white/60"
            >
              작업대 열기
            </button>
          </div>
        )}

        {session && (
          <>
            {/* 0단계 추론 */}
            <InferenceCard session={session} open={showInfer} onToggle={() => setShowInfer((v) => !v)} />

            {/* 블록 줄 */}
            <div className="flex flex-col gap-2.5 rounded-[14px] border border-white/10 bg-[#0f0f0f] p-3">
              <div className="text-[12px] leading-[18px] text-[#8f8f8f]">“{session.problem}” 에서 꺼낸 블록</div>
              <div className="flex flex-wrap items-center gap-1.5">
                {blockOrder(session.blocks).map((b, i) => (
                  <Fragment key={b.id}>
                    {i > 0 && (
                      <span aria-hidden className="text-[15px] text-[#6b6b6b]">
                        +
                      </span>
                    )}
                    <BlockButton
                      b={b}
                      selected={sel === b.id}
                      onClick={() => {
                        stopAuto();
                        setZoom(null);
                        setSel(sel === b.id ? null : b.id);
                      }}
                    />
                  </Fragment>
                ))}
              </div>
              {selBlock ? (
                <ChipRows
                  b={selBlock}
                  session={session}
                  zoom={zoom?.blockId === selBlock.id ? zoom : null}
                  disabled={Boolean(busy)}
                  onPickPart={(p) => pickPart(selBlock.id, p)}
                  onDirection={pickDirection}
                  onOutput={pickOutput}
                  onRemove={() => removeBlock(selBlock.id)}
                  onZoom={() => void openZoom(selBlock)}
                  onPickElement={(i) => setZoom((z) => (z ? { ...z, pick: i } : z))}
                  onPickAlt={(el, alt) => pickElementAlt(selBlock, el, alt)}
                  onIo={(io) => updateIo(selBlock.id, io)}
                />
              ) : (
                <div className="text-[12px] leading-[18px] text-[#8f8f8f]">
                  블록을 누르면 그 칩 줄 · 점선은 AI가 채운 것(AI만 바꿈) · 실선은 내가 놓은 것(AI가 안 바꿈) · 노란 블록은 자기 반박이 만든 고정 조건
                </div>
              )}
            </div>

            {/* 관찰 질문 */}
            {session.question && <QuestionCard q={session.question} onAnswer={answer} disabled={Boolean(busy)} />}

            {busy && (
              <div className="flex items-center gap-2 text-[13px] text-[#a0a0a0]">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-300" />
                {busy}
              </div>
            )}
            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-red-400/40 bg-red-900/30 p-3 text-[13px] text-red-100">
                <span className="flex-1">{error}</span>
                <button onClick={() => setError(null)} className="text-red-300" aria-label="오류 닫기">
                  ×
                </button>
              </div>
            )}

            {/* 이번 판 */}
            {last && (
              <>
                <div className="flex flex-col gap-0.5 text-[12px] leading-[18px]">
                  <span className="text-[#a0a0a0]">
                    {last.n === 1 && last.by === "ai" ? "이 블록으로 나온 것" : `${last.note} · 바뀐 곳은 남색`}
                  </span>
                  {last.n === 1 && last.by === "ai" && <span className="text-[#8f8f8f]">{last.note}</span>}
                  {last.why && <span className="text-[#e8e8e8]">AI가 바꾼 이유 · {last.why}</span>}
                  {session.done && <span className="text-[#e8e8e8]">멈춤 · 큰 약점이 남지 않아 오늘 해볼 실험으로 넘겼어요</span>}
                </div>
                <div className="flex flex-col gap-2.5">
                  {last.cards.map((c, i) => (
                    <CardView
                      key={`${last.n}-${i}`}
                      c={c}
                      prev={last.prev?.[i]}
                      onLift={() => addMyPart({ name: c.title, domain: "내 결과", io: c.desc.slice(0, 60) }, "결과에서 올림")}
                      disabled={Boolean(busy)}
                    />
                  ))}
                </div>
              </>
            )}

            {/* 판 기록 */}
            {session.rounds.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <button
                  onClick={() => setShowLog((v) => !v)}
                  className="self-start text-[12px] text-[#a0a0a0] underline-offset-2 hover:text-white hover:underline"
                  aria-expanded={showLog}
                >
                  {showLog ? "판 기록 접기" : `판 기록 · AI가 따라간 길 보기 (${session.rounds.length}판)`}
                </button>
                {showLog && <RoundLog rounds={session.rounds} />}
              </div>
            )}
          </>
        )}
      </div>

      {/* 아래: 말로 더하기 + AI가 판 넘기기 */}
      {session && (
        <div className="shrink-0 border-t border-white/[0.08] px-4 pb-3 pt-2" style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 0.75rem)" }}>
          <div className="mx-auto flex w-full max-w-[640px] flex-col gap-2">
            <div className="flex gap-2">
              <button
                onClick={() => aiNext(false)}
                disabled={Boolean(busy) || Boolean(session.question)}
                className="h-11 flex-1 rounded-xl border border-white/25 text-[13px] font-semibold text-white disabled:opacity-40"
              >
                AI가 다음 판
              </button>
              <button
                onClick={() => aiNext(true)}
                disabled={Boolean(busy) || Boolean(session.question)}
                className="h-11 flex-1 rounded-xl bg-white text-[13px] font-bold text-black disabled:bg-white/20 disabled:text-white/60"
              >
                AI가 알아서 {AUTO_ROUNDS}판
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const t = say.trim();
                if (!t || busy) return;
                setSay("");
                void addChipFromText(t);
              }}
              className="flex h-12 items-center gap-1.5 rounded-xl border border-white/25 bg-[#0c0c0c] pl-3.5 pr-1.5"
            >
              <label htmlFor="invent-say" className="sr-only">
                말로 더하기
              </label>
              <input
                id="invent-say"
                value={say}
                onChange={(e) => setSay(e.target.value)}
                placeholder="말로 더하기 · 떠오른 걸 적으면 칩이 돼요 (반박해 줘, 실험으로…)"
                className="min-w-0 flex-1 bg-transparent text-[14px] text-white outline-none placeholder:text-[#8f8f8f]"
              />
              <button type="submit" aria-label="칩으로 더하기" disabled={!say.trim() || Boolean(busy)} className="flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.12] text-white disabled:opacity-40">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden>
                  <path d="M12 19V5M6 11l6-6 6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function BlockButton({ b, selected, onClick }: { b: Block; selected: boolean; onClick: () => void }) {
  const tone = TONE[b.kind];
  const auto = b.state === "auto";
  const strong = b.state === "mine" || b.state === "ai";
  const how =
    b.state === "auto" ? " · 자동" : b.state === "ai" ? " · AI가 바꿈" : b.state === "mine" ? (b.kind === "part" ? " · 내 칩" : " · 내가 고름") : "";
  const label = b.kind === "part" && b.domain ? `부품 · ${b.domain}` : KIND_LABEL[b.kind];
  const core = b.kind === "topic" && b.core && b.name.includes(b.core) ? b.core : "";
  const [pre, post] = core ? [b.name.slice(0, b.name.indexOf(core)), b.name.slice(b.name.indexOf(core) + core.length)] : [b.name, ""];
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={selected}
      className={`inline-flex min-h-[44px] max-w-full flex-col items-start rounded-xl border px-3 py-1.5 text-left ${
        auto ? "border-dashed border-white/30 bg-transparent" : strong ? tone.strong : tone.base
      } ${selected ? `ring-2 ${tone.ring}` : ""}`}
    >
      <span className={`text-[10.5px] ${auto ? "text-[#8f8f8f]" : tone.label}`}>
        {label}
        {how}
      </span>
      <span className={`text-[13px] ${auto ? "text-[#c8c8c8]" : tone.text} ${strong ? "font-bold" : ""}`}>
        {core ? (
          <>
            {pre}
            <b className="font-extrabold text-white">{core}</b>
            {post}
          </>
        ) : (
          pre
        )}
      </span>
    </button>
  );
}

function ChipRows(props: {
  b: Block;
  session: Session;
  zoom: Zoom | null;
  disabled: boolean;
  onPickPart: (p: PartLite) => void;
  onDirection: (id: string) => void;
  onOutput: (id: OutputId) => void;
  onRemove: () => void;
  onZoom: () => void;
  onPickElement: (i: number) => void;
  onPickAlt: (el: Element, alt: string) => void;
  onIo: (io: string) => void;
}) {
  const { b, session, zoom, disabled } = props;
  const row = (label: string, children: ReactNode) => (
    <div className="flex flex-col gap-1.5 border-t border-white/[0.08] pt-2.5">
      <div className="text-[12px] text-[#8f8f8f]">{label}</div>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
  if (b.kind === "topic" || b.kind === "target") {
    return <div className="border-t border-white/[0.08] pt-2.5 text-[12px] text-[#8f8f8f]">주제와 대상은 문장에서 읽은 그대로예요. 바꾸려면 새 문제로 적어 주세요.</div>;
  }
  if (b.kind === "dir") {
    return row(
      "사고방향",
      DIRECTIONS.map((d) => (
        <button key={d.id} disabled={disabled} onClick={() => props.onDirection(d.id)} className={`${PILL} ${pillTone(session.direction === d.id)}`}>
          {d.label}
        </button>
      )),
    );
  }
  if (b.kind === "out") {
    return row(
      "실행결과",
      OUTPUTS.map((o) => (
        <button key={o.id} disabled={disabled} onClick={() => props.onOutput(o.id)} className={`${PILL} ${pillTone(session.output === o.id)}`}>
          {o.label}
        </button>
      )),
    );
  }
  if (b.kind === "fix") {
    return row(
      "고정 조건 · 자기 반박이 만든 것",
      <button disabled={disabled} onClick={props.onRemove} className={`${PILL} ${pillTone(false)}`}>
        이 조건 빼기
      </button>,
    );
  }
  // 부품
  const alts = session.alts[b.id] ?? [];
  const el = zoom && zoom.pick !== null ? zoom.elements[zoom.pick] : null;
  return (
    <>
      <div className="flex flex-col gap-1.5 border-t border-white/[0.08] pt-2.5">
        <label htmlFor={`io-${b.id}`} className="text-[12px] text-[#8f8f8f]">
          {b.name} · 입력 → 출력 {b.state === "mine" ? "(눌러서 고치기)" : "(AI가 채움)"}
        </label>
        <input
          id={`io-${b.id}`}
          value={b.io ?? ""}
          onChange={(e) => props.onIo(e.target.value)}
          readOnly={b.state !== "mine"}
          className="rounded-[10px] border border-dashed border-indigo-400/60 bg-indigo-400/[0.08] px-2.5 py-2 text-[13px] text-indigo-50 outline-none"
        />
      </div>
      {row(
        "다른 부품 · 다른 세계에서 빌려오기",
        <>
          {alts.map((p) => (
            <button key={p.name} disabled={disabled} onClick={() => props.onPickPart(p)} className={`${PILL} ${pillTone(false)}`}>
              {p.name}
              {p.domain && <span className="ml-1 text-[10px] text-[#8f8f8f]">{p.domain}</span>}
            </button>
          ))}
          <button disabled={disabled} onClick={props.onZoom} className={`${PILL} ${pillTone(Boolean(zoom))}`}>
            요소로 쪼개기
          </button>
          {b.state === "mine" && (
            <button disabled={disabled} onClick={props.onRemove} className={`${PILL} border-dashed border-white/20 text-[#a0a0a0]`}>
              이 칩 빼기
            </button>
          )}
        </>,
      )}
      {zoom &&
        row(
          `${b.name}의 요소`,
          zoom.elements.map((e, i) => (
            <button key={e.name} disabled={disabled} onClick={() => props.onPickElement(i)} className={`${PILL} ${pillTone(zoom.pick === i)}`}>
              {e.name}
            </button>
          )),
        )}
      {el &&
        row(
          `${el.name} 바꾸기 · 지금: ${el.now || "-"}`,
          el.alts.map((a) => (
            <button key={a} disabled={disabled} onClick={() => props.onPickAlt(el, a)} className={`${PILL} ${pillTone(false)}`}>
              {a}
            </button>
          )),
        )}
    </>
  );
}

function InferenceCard({ session, open, onToggle }: { session: Session; open: boolean; onToggle: () => void }) {
  const inf = session.inference;
  const mark = (text: string) => {
    const parts: { t: string; k?: "weak" | "keep" }[] = [{ t: text }];
    const split = (word: string, k: "weak" | "keep") => {
      if (!word) return;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (p.k) continue;
        const at = p.t.indexOf(word);
        if (at < 0) continue;
        parts.splice(i, 1, { t: p.t.slice(0, at) }, { t: word, k }, { t: p.t.slice(at + word.length) });
        return;
      }
    };
    split(inf.weakWord, "weak");
    split(inf.keepWord, "keep");
    return parts.map((p, i) =>
      p.k ? (
        <span key={i} className={`rounded px-1 ${p.k === "weak" ? "bg-sky-400/20 text-sky-50" : "bg-amber-400/20 text-amber-50"}`}>
          {p.t}
        </span>
      ) : (
        <Fragment key={i}>{p.t}</Fragment>
      ),
    );
  };
  const asked = session.known.length > 0 || Boolean(session.question);
  return (
    <div className="flex flex-col gap-2 rounded-[14px] border border-white/10 bg-[#141414] p-3">
      <button onClick={onToggle} aria-expanded={open} className="flex items-center gap-2 text-left">
        <span className="flex-1 text-[12px] text-[#8f8f8f]">AI가 문장에서 읽은 것{inf.chronic ? " · 고질 문제" : ""}</span>
        <span className="text-[12px] text-[#a0a0a0]">{open ? "접기" : "보기"}</span>
      </button>
      {open && (
        <>
          <div className="text-[16px] font-bold leading-7">{mark(session.problem)}</div>
          <div className="text-[11.5px] text-[#8f8f8f]">하늘색 = 가장 큰 약점 · 노란색 = 지킬 기능</div>
          <dl className="grid grid-cols-[76px_minmax(0,1fr)] gap-x-2 gap-y-1.5 text-[13px] leading-5">
            <dt className="text-[12px] text-[#8f8f8f]">하던 방법</dt>
            <dd>{inf.tried.join(" · ") || "-"}</dd>
            <dt className="text-[12px] text-[#8f8f8f]">판정</dt>
            <dd>{inf.chronic ? "고질 문제 · 하던 동사부터 뒤집기" : "고질 문제 아님 · 약점에 맞는 축으로"}</dd>
            <dt className="text-[12px] text-[#8f8f8f]">하던 동사</dt>
            <dd>{inf.verbs.join(" · ") || "-"}</dd>
            <dt className="text-[12px] text-[#8f8f8f]">가장 큰 약점</dt>
            <dd className="text-sky-50">{inf.weakness || "-"}</dd>
            <dt className="text-[12px] text-[#8f8f8f]">지킬 기능</dt>
            <dd className="text-amber-50">{inf.keep.join(" · ") || "-"}</dd>
            {session.known.length > 0 && (
              <>
                <dt className="text-[12px] text-[#8f8f8f]">알게 된 것</dt>
                <dd>{session.known.join(" · ")}</dd>
              </>
            )}
          </dl>
          {!asked && (
            <div className="flex items-center gap-2 rounded-xl border border-dashed border-white/25 px-3 py-2 text-[13px] text-[#c8c8c8]">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden>
                <path d="M5 12l5 5 9-10" stroke="#7dd3fc" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              물을 게 없어서 묻지 않았어요
            </div>
          )}
        </>
      )}
    </div>
  );
}

function QuestionCard({ q, onAnswer, disabled }: { q: Question; onAnswer: (yes: boolean) => void; disabled: boolean }) {
  return (
    <div className="flex flex-col gap-2 rounded-[14px] border-[1.5px] border-sky-400/60 bg-[#141414] p-3" role="group" aria-label="AI의 관찰 질문">
      <span className="text-[11px] text-sky-300">AI가 묻기 · 보면 바로 답할 수 있는 것</span>
      <p className="m-0 text-[15px] font-semibold leading-6">{q.text}</p>
      <div className="flex flex-col gap-0.5 text-[12px] leading-[18px] text-[#a0a0a0]">
        {q.yes && <span>예면 {q.yes}</span>}
        {q.no && <span>아니오면 {q.no}</span>}
      </div>
      <div className="grid grid-cols-2 gap-2 pt-1">
        <button disabled={disabled} onClick={() => onAnswer(true)} className="h-11 rounded-xl bg-white text-[14px] font-bold text-black disabled:opacity-40">
          예
        </button>
        <button disabled={disabled} onClick={() => onAnswer(false)} className="h-11 rounded-xl border border-white/25 text-[14px] font-semibold text-white disabled:opacity-40">
          아니오
        </button>
      </div>
    </div>
  );
}

function CardView({ c, prev, onLift, disabled }: { c: ResultCard; prev?: ResultCard; onLift: () => void; disabled: boolean }) {
  const changed = prev && (prev.title !== c.title || prev.desc !== c.desc);
  return (
    <div className="flex flex-col gap-1.5 rounded-[14px] border border-white/10 bg-[#141414] p-3.5">
      {(c.from || c.upkeep) && (
        <div className="flex items-start gap-2 text-[11px]">
          <span className="flex-1 text-indigo-300">{c.from}</span>
          {c.upkeep && <span className="shrink-0 text-[#8f8f8f]">손 가는 일 · {c.upkeep}</span>}
        </div>
      )}
      <div className="text-[15px] font-bold leading-[22px]">
        <Diff text={c.title} prev={changed ? prev?.title : undefined} />
      </div>
      <div className="text-[13px] leading-5 text-[#a0a0a0]">
        <Diff text={c.desc} prev={changed ? prev?.desc : undefined} />
      </div>
      {changed && <div className="text-[12px] leading-[18px] text-[#8f8f8f]">전 · {prev?.title}</div>}
      {c.memos?.map((m, i) => (
        <div
          key={i}
          className={`flex flex-col gap-0.5 rounded-[10px] px-2.5 py-2 ${
            m.kind === "grow" ? "border border-indigo-400/35 bg-indigo-400/[0.12]" : "border border-white/10 bg-[#1a1a1a]"
          }`}
        >
          <span className={`text-[11px] ${m.kind === "grow" ? "text-indigo-300" : "text-[#a0a0a0]"}`}>
            AI 메모 · {m.kind === "grow" ? "발전" : "반박"}
          </span>
          <span className="text-[12.5px] leading-[19px]">{m.text}</span>
        </div>
      ))}
      <button
        onClick={onLift}
        disabled={disabled}
        className="mt-0.5 self-start rounded-lg border border-dashed border-white/25 px-2.5 py-1 text-[12px] text-[#a0a0a0] hover:text-white disabled:opacity-40"
      >
        ↑ 블록으로 올리기
      </button>
    </div>
  );
}

function RoundLog({ rounds }: { rounds: Round[] }) {
  return (
    <div className="flex flex-col gap-1.5">
      {[...rounds].reverse().map((r) => (
        <div key={r.n} className="flex flex-col gap-1.5">
          {r.hidden?.map((h, i) => (
            <div key={i} className="flex flex-col gap-0.5 rounded-xl border border-dashed border-white/20 px-3 py-2">
              <div className="flex items-center gap-2 text-[13px]">
                <span className="text-[11px] text-[#8f8f8f]">{r.n}판 후보</span>
                <span className="flex-1 font-bold text-[#8f8f8f] line-through">{h.title}</span>
                <span className="text-[11px] text-amber-300">숨김</span>
              </div>
              <div className="text-[12px] leading-[18px] text-[#8f8f8f]">
                {h.reason}
                {h.fixed ? ` → 고정 ‘${h.fixed}’` : ""}
              </div>
            </div>
          ))}
          <div className="flex flex-col gap-1 rounded-xl border border-white/10 bg-[#141414] px-3 py-2">
            <div className="flex items-center gap-2 text-[13px]">
              <span className="text-[11px] text-[#8f8f8f]">{r.n}판</span>
              <span className="flex-1 font-bold">{r.cards[0]?.title ?? r.note}</span>
              <span className="text-[11px] text-sky-300">{r.by === "ai" ? "AI" : "나"}</span>
            </div>
            <div className="text-[12px] leading-[18px] text-[#a0a0a0]">{r.note}</div>
            {r.trace && (r.trace.cause || r.trace.flip) && (
              <dl className="grid grid-cols-[58px_minmax(0,1fr)] gap-x-1.5 gap-y-0.5 text-[12px] leading-[18px]">
                {r.trace.weakness && (
                  <>
                    <dt className="text-[#8f8f8f]">약점</dt>
                    <dd>{r.trace.weakness}</dd>
                  </>
                )}
                {r.trace.cause && (
                  <>
                    <dt className="text-[#8f8f8f]">원인</dt>
                    <dd>{r.trace.cause}</dd>
                  </>
                )}
                {r.trace.neutral && (
                  <>
                    <dt className="text-[#8f8f8f]">중립 언어</dt>
                    <dd>{r.trace.neutral}</dd>
                  </>
                )}
                {r.trace.flip && (
                  <>
                    <dt className="text-[#8f8f8f]">축</dt>
                    <dd>
                      {axisById(r.trace.axis)?.group ? `${axisById(r.trace.axis)?.group} · ` : ""}
                      {r.trace.flip}
                    </dd>
                  </>
                )}
                {r.trace.caseText && (
                  <>
                    <dt className="text-[#8f8f8f]">사례</dt>
                    <dd>{r.trace.caseText}</dd>
                  </>
                )}
                {r.trace.cost && (
                  <>
                    <dt className="text-[#8f8f8f]">대가</dt>
                    <dd>{r.trace.cost}</dd>
                  </>
                )}
                {r.trace.check && (
                  <>
                    <dt className="text-[#8f8f8f]">자기 반박</dt>
                    <dd>{r.trace.check}</dd>
                  </>
                )}
              </dl>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
