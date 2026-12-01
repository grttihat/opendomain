"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useIdea } from "../state/IdeaContext";
import { apiPath } from "@/lib/apiPath";
import {
  SOLVED,
  barrierState,
  chainOf,
  closure,
  effectiveLevel,
  overall,
  type Barrier,
  type Contribution,
  type RelayData,
} from "@/lib/relay/model";
import { addContribution, addRebuttal, loadRelay, type RelayMode } from "@/lib/relay/store";
import type { IncomingIdea } from "@/lib/sim/societyCrisis";

// 릴레이 도전 — 여러 사람이 한 목표의 막힌 곳들을 사고확장기로 하나씩 풀어 간다.
// 남의 생각 위에 쌓고, 허점을 반박하고, 마지막 막힌 곳을 푼 사람이 "성립"시킨다.

const NAME_KEY = "opendomain.relay.name";
const SEEN_KEY = "opendomain.relay.seen";
const PENDING_KEY = "opendomain.relay.pending"; // 사고확장기로 나갈 때 어느 막힌 곳이었는지
const HELP_KEY = "opendomain.relay.help";

const pct = (n: number) => `${Math.round(n * 100)}%`;
const ls = {
  get(k: string) {
    try {
      return window.localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      window.localStorage.setItem(k, v);
    } catch {
      /* 저장 못 해도 동작 */
    }
  },
  del(k: string) {
    try {
      window.localStorage.removeItem(k);
    } catch {
      /* noop */
    }
  },
};

// 심사 서버가 아직 이 기능을 모르면(배포 전) HTML이 온다
async function readJson(res: Response): Promise<Record<string, unknown>> {
  const t = await res.text();
  try {
    return JSON.parse(t) as Record<string, unknown>;
  } catch {
    return { error: res.status === 404 ? "심사 서버에 아직 릴레이 심사가 없어요 (배포 후 사용 가능)" : "심사 서버 응답을 읽지 못했어요" };
  }
}

type View = { kind: "board" } | { kind: "barrier"; id: string } | { kind: "tree" };
type Composer = { barrierId: string; parentId: string | null; text: string };
type Result = { barrier: Barrier; before: number; after: number; c: Contribution; closedNow: boolean };

function Bar({ value, solved }: { value: number; solved: boolean }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
      <div
        className={`h-2 rounded-full transition-all duration-700 ${solved ? "bg-emerald-400" : "bg-amber-400"}`}
        style={{ width: `${Math.min(100, (value / SOLVED) * 100)}%` }}
      />
    </div>
  );
}

export default function RelayBoard({
  onClose,
  onInvent,
  incoming,
  onIncomingDone,
  recentIdeas,
}: {
  onClose: () => void;
  onInvent: (q: { crisisTitle: string; problem: string; origin: "relay" }) => void;
  incoming: IncomingIdea | null;
  onIncomingDone: () => void;
  recentIdeas: string[];
}) {
  const { apiHeaders, authUser, setLoginModalOpen } = useIdea();
  const [mode, setMode] = useState<RelayMode | null>(null);
  const [data, setData] = useState<RelayData | null>(null);
  const [view, setView] = useState<View>({ kind: "board" });
  const [composer, setComposer] = useState<Composer | null>(null);
  const [rebutting, setRebutting] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [rebutResult, setRebutResult] = useState<{ upheld: boolean; penalty: number; reason: string } | null>(null);
  const [name, setName] = useState("");
  const [nameSaved, setNameSaved] = useState(false); // 이름표를 한 번 정하면 입력칸을 접는다
  const [help, setHelp] = useState(false);
  const [news, setNews] = useState<string[]>([]);
  const seenRef = useRef<string | null>(null);

  const myId = mode === "local" ? "me" : authUser?.id ?? null;
  const isMine = useCallback((authorId: string | null) => myId !== null && authorId === myId, [myId]);

  const refresh = useCallback(async () => {
    const r = await loadRelay();
    setMode(r.mode);
    setData(r.data);
    return r;
  }, []);

  // 처음 열 때: 불러오고, 내 생각 위에 쌓인 소식을 모은다
  useEffect(() => {
    const saved = ls.get(NAME_KEY) ?? "";
    setName(saved);
    setNameSaved(Boolean(saved));
    if (!ls.get(HELP_KEY)) setHelp(true);
    seenRef.current = ls.get(SEEN_KEY);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!data || myId === null) return;
    const seen = seenRef.current;
    const mine = new Set(data.contributions.filter((c) => isMine(c.authorId)).map((c) => c.id));
    const out: string[] = [];
    if (seen) {
      const built = data.contributions.filter((c) => c.parentId && mine.has(c.parentId) && !isMine(c.authorId) && c.createdAt > seen);
      if (built.length) out.push(`🧱 내 생각 위에 ${new Set(built.map((b) => b.authorName)).size}명이 쌓았어요`);
      const reb = data.rebuttals.filter((r) => mine.has(r.contributionId) && !isMine(r.authorId) && r.createdAt > seen);
      const up = reb.filter((r) => r.upheld).length;
      if (reb.length) out.push(`⚔️ 내 생각에 반박 ${reb.length}개 (인정 ${up}개)`);
      const others = data.contributions.filter((c) => !isMine(c.authorId) && c.createdAt > seen).length;
      if (others) out.push(`📈 그사이 다른 사람들이 생각 ${others}개를 올렸어요`);
    }
    setNews(out);
    ls.set(SEEN_KEY, new Date().toISOString());
  }, [data, myId, isMine]);

  // 같이 하는 판이면 가끔 새로 불러온다
  useEffect(() => {
    if (mode !== "shared") return;
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible" && !busy) void refresh();
    }, 30000);
    return () => window.clearInterval(t);
  }, [mode, busy, refresh]);

  // 사고확장기에서 아이디어를 들고 돌아왔다
  const handled = useRef<IncomingIdea | null>(null);
  useEffect(() => {
    if (!incoming || !data || handled.current === incoming) return;
    handled.current = incoming;
    let pending: { barrierId: string; parentId: string | null } | null = null;
    try {
      pending = JSON.parse(ls.get(PENDING_KEY) ?? "null");
    } catch {
      pending = null;
    }
    const b = data.barriers.find((x) => x.id === pending?.barrierId) ?? data.barriers.find((x) => incoming.problem.includes(x.question));
    if (b) {
      setView({ kind: "barrier", id: b.id });
      setComposer({ barrierId: b.id, parentId: pending?.parentId ?? null, text: `${incoming.title} — ${incoming.summary}` });
    }
    ls.del(PENDING_KEY);
    onIncomingDone();
  }, [incoming, data, onIncomingDone]);

  const states = useMemo(() => {
    if (!data) return new Map<string, ReturnType<typeof barrierState>>();
    return new Map(data.barriers.map((b) => [b.id, barrierState(b, data)]));
  }, [data]);
  const close = useMemo(() => (data ? closure(data) : null), [data]);
  const hottest = useMemo(() => {
    if (!data) return null;
    const open = data.barriers.filter((b) => (states.get(b.id)?.level ?? 0) < SOLVED);
    open.sort((a, b) => (states.get(a.id)!.level - states.get(b.id)!.level) || (states.get(a.id)!.count - states.get(b.id)!.count));
    return open[0]?.id ?? null;
  }, [data, states]);

  const needLogin = mode === "shared" && !authUser;
  const ensureReady = () => {
    if (needLogin) {
      setLoginModalOpen(true);
      return false;
    }
    if (!name.trim()) {
      setErr("이름표를 먼저 적어 주세요 (다른 사람에게 보여요)");
      return false;
    }
    ls.set(NAME_KEY, name.trim().slice(0, 20));
    setNameSaved(true);
    return true;
  };

  const goInvent = (barrierId: string, parentId: string | null) => {
    if (!data) return;
    const b = data.barriers.find((x) => x.id === barrierId)!;
    const parent = parentId ? data.contributions.find((c) => c.id === parentId) : null;
    ls.set(PENDING_KEY, JSON.stringify({ barrierId, parentId }));
    onInvent({
      crisisTitle: `${b.emoji} ${b.title}`,
      problem: `${data.challenge.title.replace("을 성립시켜라", "").replace("를 성립시켜라", "")}: ${b.question}${parent?.remains ? ` (남은 문제: ${parent.remains})` : ""}`,
      origin: "relay",
    });
  };

  const submit = async () => {
    if (!data || !composer || !composer.text.trim() || busy) return;
    if (!ensureReady()) return;
    const b = data.barriers.find((x) => x.id === composer.barrierId)!;
    const parent = composer.parentId ? data.contributions.find((c) => c.id === composer.parentId) : null;
    const chain = parent ? chainOf(parent, data.contributions) : [];
    const chainIds = new Set(chain.map((c) => c.id));
    const before = states.get(b.id)?.level ?? 0;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(apiPath("/api/relay-judge"), {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          kind: "contribute",
          goal: `${data.challenge.title} — ${data.challenge.goal}`,
          barrier: { title: b.title, question: b.question },
          chain: chain.map((c) => ({ idea: c.idea, level: effectiveLevel(c, data.rebuttals), remains: c.remains })),
          rebuttals: data.rebuttals.filter((r) => r.upheld && chainIds.has(r.contributionId)).map((r) => r.text),
          idea: composer.text.trim(),
        }),
      });
      const j = (await readJson(res)) as { level?: number; reason?: string; remains?: string; error?: string };
      if (!res.ok || j.level === undefined) throw new Error(j.error ?? "심사에 실패했어요");
      const c = await addContribution(mode!, {
        challengeId: data.challenge.id,
        barrierId: b.id,
        parentId: composer.parentId,
        authorName: name.trim().slice(0, 20),
        idea: composer.text.trim().slice(0, 1000),
        level: j.level,
        reason: j.reason ?? "",
        remains: j.remains ?? "",
      });
      const wasClosed = close?.closed ?? false;
      const next: RelayData = { ...data, contributions: [...data.contributions, c] };
      setData(next);
      const after = barrierState(b, next).level;
      setResult({ barrier: b, before, after, c, closedNow: !wasClosed && closure(next).closed });
      setComposer(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const submitRebut = async () => {
    if (!data || !rebutting || !rebutting.text.trim() || busy) return;
    if (!ensureReady()) return;
    const target = data.contributions.find((c) => c.id === rebutting.id)!;
    const b = data.barriers.find((x) => x.id === target.barrierId)!;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(apiPath("/api/relay-judge"), {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          kind: "rebut",
          goal: `${data.challenge.title} — ${data.challenge.goal}`,
          barrier: { title: b.title, question: b.question },
          idea: target.idea,
          rebuttal: rebutting.text.trim(),
        }),
      });
      const j = (await readJson(res)) as { upheld?: boolean; penalty?: number; reason?: string; error?: string };
      if (!res.ok || j.upheld === undefined) throw new Error(j.error ?? "심사에 실패했어요");
      const r = await addRebuttal(mode!, data.challenge.id, {
        contributionId: target.id,
        authorName: name.trim().slice(0, 20),
        text: rebutting.text.trim().slice(0, 600),
        upheld: j.upheld,
        penalty: j.penalty ?? 0,
        reason: j.reason ?? "",
      });
      setData({ ...data, rebuttals: [...data.rebuttals, r] });
      setRebutResult({ upheld: j.upheld, penalty: j.penalty ?? 0, reason: j.reason ?? "" });
      setRebutting(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // --- 화면 조각 -----------------------------------------------------------
  if (!data || !mode) {
    return (
      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#12141a] text-text-secondary">
        릴레이 판을 불러오는 중…
      </div>
    );
  }

  const people = new Set(data.contributions.map((c) => c.authorName)).size;
  const solvedCount = data.barriers.filter((b) => (states.get(b.id)?.level ?? 0) >= SOLVED).length;
  const total = overall(data);

  const contributionCard = (c: Contribution, depth: number) => {
    const eff = effectiveLevel(c, data.rebuttals);
    const rebs = data.rebuttals.filter((r) => r.contributionId === c.id);
    const best = states.get(c.barrierId)?.best?.id === c.id;
    return (
      <div key={c.id} style={{ marginLeft: Math.min(depth, 4) * 14 }} className="flex flex-col gap-1.5">
        <div className={`flex flex-col gap-1.5 rounded-2xl p-3 ${best ? "bg-amber-300/10 ring-1 ring-amber-300/40" : "bg-white/[0.05]"}`}>
          <div className="flex items-center gap-2 text-[12px]">
            {depth > 0 && <span className="text-text-muted">↳</span>}
            <span className="font-bold text-text-primary">{c.authorName}{isMine(c.authorId) ? " (나)" : ""}</span>
            {best && <span className="rounded-full bg-amber-300/20 px-2 py-0.5 text-[11px] text-amber-200">지금 가장 멀리 간 생각</span>}
            <span className="ml-auto font-bold text-amber-200">
              {eff < c.level && <s className="mr-1 font-normal text-text-muted">{pct(c.level)}</s>}
              {pct(eff)}
            </span>
          </div>
          <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-text-primary">{c.idea}</p>
          {c.reason && <p className="text-[12px] text-text-secondary">⚖️ {c.reason}</p>}
          {c.remains && <p className="text-[12px] text-sky-200">남은 문제: {c.remains}</p>}
          {rebs.map((r) => (
            <div key={r.id} className={`rounded-xl px-2.5 py-1.5 text-[12px] ${r.upheld ? "bg-red-400/10 text-red-200" : "bg-white/[0.04] text-text-muted"}`}>
              ⚔️ {r.authorName}: {r.text}
              <span className="block">{r.upheld ? `→ 인정 (−${pct(r.penalty)})` : "→ 기각"} · {r.reason}</span>
            </div>
          ))}
          <div className="flex gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => setComposer({ barrierId: c.barrierId, parentId: c.id, text: "" })}
              className="rounded-full bg-amber-400 px-3 py-1.5 text-[12px] font-bold text-black"
            >
              🧱 이 위에 쌓기
            </button>
            {!isMine(c.authorId) && (
              <button
                type="button"
                onClick={() => setRebutting({ id: c.id, text: "" })}
                className="rounded-full bg-white/[0.08] px-3 py-1.5 text-[12px] text-text-primary"
              >
                ⚔️ 반박
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderTree = (barrierId: string) => {
    const list = data.contributions.filter((c) => c.barrierId === barrierId);
    const kids = (pid: string | null) => list.filter((c) => (c.parentId ?? null) === pid || (pid === null && c.parentId && !list.some((x) => x.id === c.parentId)));
    const out: JSX.Element[] = [];
    const walk = (pid: string | null, depth: number) => {
      for (const c of kids(pid)) {
        out.push(contributionCard(c, depth));
        walk(c.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  };

  // --- 시트들 ---------------------------------------------------------------
  const errLine = err ? (
    <p className="rounded-xl bg-red-900/40 px-3 py-2 text-[12px] text-red-200">⚠ {err}</p>
  ) : null;
  const nameField = !nameSaved ? (
    <input
      value={name}
      onChange={(e) => setName(e.target.value)}
      maxLength={20}
      placeholder="내 이름표 (다른 사람에게 보여요)"
      className="w-full rounded-xl bg-white/[0.06] px-3 py-2 text-[13px] text-text-primary outline-none ring-1 ring-white/10 focus:ring-amber-300/50"
    />
  ) : null;

  const composerSheet = composer && (() => {
    const b = data.barriers.find((x) => x.id === composer.barrierId)!;
    const parent = composer.parentId ? data.contributions.find((c) => c.id === composer.parentId) : null;
    return (
      <Sheet onClose={() => !busy && setComposer(null)} title={`✋ 내 차례 · ${b.emoji} ${b.title}`}>
        <p className="text-[13px] text-text-secondary">{b.question}</p>
        {parent ? (
          <div className="rounded-xl bg-white/[0.05] p-2.5 text-[12px]">
            <span className="text-text-muted">바탕 — {parent.authorName}의 생각 ({pct(effectiveLevel(parent, data.rebuttals))})</span>
            <p className="line-clamp-3 text-text-primary">{parent.idea}</p>
            {parent.remains && <p className="pt-1 text-sky-200">이걸 풀면 올라가요 → {parent.remains}</p>}
            <button type="button" onClick={() => setComposer({ ...composer, parentId: null })} className="pt-1 text-text-muted underline">
              바탕 없이 새로 시작
            </button>
          </div>
        ) : (
          <p className="text-[12px] text-text-muted">처음부터 새로운 방법을 내요. 남의 생각 위에 쌓으려면 그 생각의 🧱를 누르세요.</p>
        )}
        <button
          type="button"
          onClick={() => goInvent(b.id, composer.parentId)}
          className="flex flex-col items-start rounded-2xl bg-amber-300/10 p-3 text-left ring-1 ring-amber-300/40"
        >
          <span className="text-[14px] font-bold text-amber-200">🧠 사고확장기로 아이디어 만들기</span>
          <span className="text-[12px] text-text-secondary">이 막힌 곳을 분해하고 먼 분야의 칩과 조합해요. 고른 아이디어를 들고 여기로 돌아와요.</span>
        </button>
        {recentIdeas.length > 0 && (
          <div className="flex flex-col gap-1">
            <span className="text-[12px] text-text-muted">사고확장기에서 만든 최근 아이디어</span>
            {recentIdeas.slice(0, 3).map((r) => (
              <button key={r} type="button" onClick={() => setComposer({ ...composer, text: r })} className="truncate rounded-xl bg-white/[0.05] px-3 py-1.5 text-left text-[12px] text-text-primary">
                {r}
              </button>
            ))}
          </div>
        )}
        <textarea
          value={composer.text}
          onChange={(e) => setComposer({ ...composer, text: e.target.value })}
          rows={4}
          maxLength={1000}
          placeholder="어떻게 풀까요? 작동 원리와 근거(비슷한 제품, 부품, 수치)가 있으면 점수가 높아요."
          className="w-full resize-none rounded-xl bg-white/[0.06] p-3 text-[14px] text-text-primary outline-none ring-1 ring-white/10 focus:ring-amber-300/50"
        />
        {nameField}
        {errLine}
        {needLogin && <p className="text-[12px] text-amber-200">함께하는 판이라 로그인해야 이름이 남아요.</p>}
        <button
          type="button"
          disabled={busy || !composer.text.trim()}
          onClick={() => void submit()}
          className="h-12 rounded-full bg-amber-400 text-[15px] font-bold text-black disabled:opacity-40"
        >
          {busy ? "심사 중…" : needLogin ? "로그인하고 올리기" : "⚖️ 심사받고 올리기"}
        </button>
      </Sheet>
    );
  })();

  const rebutSheet = rebutting && (() => {
    const target = data.contributions.find((c) => c.id === rebutting.id)!;
    return (
      <Sheet onClose={() => !busy && setRebutting(null)} title="⚔️ 허점 찾기">
        <div className="rounded-xl bg-white/[0.05] p-2.5 text-[12px]">
          <span className="text-text-muted">{target.authorName}의 생각</span>
          <p className="line-clamp-4 text-text-primary">{target.idea}</p>
        </div>
        <p className="text-[12px] text-text-secondary">실제로 안 되는 이유를 짚으면 그 생각의 점수가 깎이고, 막힌 곳이 다시 열려요. 트집은 기각돼요.</p>
        <textarea
          value={rebutting.text}
          onChange={(e) => setRebutting({ ...rebutting, text: e.target.value })}
          rows={3}
          maxLength={600}
          placeholder="예: 3L로는 거품 헹굼까지 부족해요. 미용실 기준 한 번에 6~8L를 써요."
          className="w-full resize-none rounded-xl bg-white/[0.06] p-3 text-[14px] text-text-primary outline-none ring-1 ring-white/10 focus:ring-amber-300/50"
        />
        {nameField}
        {errLine}
        <button
          type="button"
          disabled={busy || !rebutting.text.trim()}
          onClick={() => void submitRebut()}
          className="h-12 rounded-full bg-white/[0.9] text-[15px] font-bold text-black disabled:opacity-40"
        >
          {busy ? "심사 중…" : needLogin ? "로그인하고 반박하기" : "반박 올리기"}
        </button>
      </Sheet>
    );
  })();

  const resultSheet = result && (
    <Sheet onClose={() => setResult(null)} title={result.closedNow ? "🎉 성립!" : "⚖️ 심사 결과"}>
      {result.closedNow && (
        <p className="rounded-2xl bg-emerald-400/15 p-3 text-[14px] font-bold text-emerald-200">
          마지막 막힌 곳을 당신이 풀었어요. {data.challenge.title.replace("을 성립시켜라", "이").replace("를 성립시켜라", "가")} 성립했어요!
        </p>
      )}
      <div className="flex flex-col gap-2 rounded-2xl bg-white/[0.05] p-3">
        <span className="text-[13px] text-text-secondary">{result.barrier.emoji} {result.barrier.title}</span>
        <Bar value={result.after} solved={result.after >= SOLVED} />
        <span className="text-[20px] font-black text-text-primary">
          {pct(result.before)} → <span className={result.after > result.before ? "text-amber-300" : "text-text-muted"}>{pct(result.after)}</span>
        </span>
        <span className="text-[12px] text-text-muted">내 생각 {pct(result.c.level)}{result.after > result.before ? " — 이 막힌 곳에서 가장 멀리 갔어요" : " — 아직 앞선 생각이 더 멀리 있어요"}</span>
      </div>
      {result.c.reason && <p className="text-[13px] text-text-secondary">⚖️ {result.c.reason}</p>}
      {result.c.remains && <p className="text-[13px] text-sky-200">다음 사람에게 남긴 문제: {result.c.remains}</p>}
      <button type="button" onClick={() => setResult(null)} className="h-12 rounded-full bg-amber-400 text-[15px] font-bold text-black">
        바통 넘기기
      </button>
    </Sheet>
  );

  const rebutResultSheet = rebutResult && (
    <Sheet onClose={() => setRebutResult(null)} title={rebutResult.upheld ? "⚔️ 반박 인정" : "반박 기각"}>
      <p className="text-[14px] text-text-primary">
        {rebutResult.upheld ? `허점을 찾았어요. 그 생각의 점수가 ${pct(rebutResult.penalty)} 깎였어요.` : "이번엔 그 생각이 버텼어요."}
      </p>
      <p className="text-[13px] text-text-secondary">⚖️ {rebutResult.reason}</p>
      <button type="button" onClick={() => setRebutResult(null)} className="h-12 rounded-full bg-amber-400 text-[15px] font-bold text-black">
        확인
      </button>
    </Sheet>
  );

  const helpSheet = help && (
    <Sheet
      onClose={() => {
        setHelp(false);
        ls.set(HELP_KEY, "1");
      }}
      title="🏃 릴레이 도전이란"
    >
      <div className="flex flex-col gap-2 text-[13px] text-text-secondary">
        <p>여러 사람이 바통을 넘기듯 하나의 발명을 <b className="text-text-primary">성립</b>시켜요.</p>
        <p>① <b className="text-text-primary">막힌 곳을 골라요</b> — 🔥가 붙은 곳이 지금 가장 막힌 곳이에요.</p>
        <p>② <b className="text-text-primary">🧠 사고확장기로 아이디어를 만들어요</b> — 분해하고 먼 분야와 조합해요.</p>
        <p>③ <b className="text-text-primary">⚖️ 심사를 받아요</b> — 막대가 오르면, 남은 문제를 다음 사람이 이어받아요.</p>
        <p>④ <b className="text-text-primary">🧱 남의 생각 위에 쌓거나 ⚔️ 반박해요</b> — 허점을 찾는 것도 큰 기여예요.</p>
        <p>모든 막힌 곳이 {pct(SOLVED)}를 넘으면 <b className="text-emerald-300">성립</b>. 마지막 조각을 놓은 사람이 성립시킨 사람이 되고, 이어 온 모두의 이름이 나무에 남아요.</p>
      </div>
      <button
        type="button"
        onClick={() => {
          setHelp(false);
          ls.set(HELP_KEY, "1");
        }}
        className="h-12 rounded-full bg-amber-400 text-[15px] font-bold text-black"
      >
        시작하기
      </button>
    </Sheet>
  );

  // --- 본 화면 ---------------------------------------------------------------
  const barrierView = view.kind === "barrier" ? data.barriers.find((b) => b.id === view.id) : null;

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-[#12141a] text-text-primary">
      <header className="safe-top flex items-center gap-2 px-4 pb-2 pt-3">
        <button
          type="button"
          onClick={() => (view.kind === "board" ? onClose() : setView({ kind: "board" }))}
          aria-label={view.kind === "board" ? "닫기" : "도전 보드로"}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white/[0.08] text-[18px]"
        >
          {view.kind === "board" ? "×" : "‹"}
        </button>
        <span className="flex-1 truncate text-[15px] font-bold">
          {view.kind === "tree" ? "🌳 기여 나무" : barrierView ? `${barrierView.emoji} ${barrierView.title}` : "🏃 릴레이 도전"}
        </span>
        <button type="button" onClick={() => setHelp(true)} aria-label="도움말" className="flex h-11 w-11 items-center justify-center rounded-full bg-white/[0.08] text-[15px]">
          ?
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-4 pb-28">
        {mode === "local" && (
          <p className="mb-3 rounded-xl bg-white/[0.05] px-3 py-2 text-[12px] text-text-muted">
            📴 혼자 연습 중 — 함께하는 서버가 준비되기 전이라 이 기기에만 저장돼요.
          </p>
        )}
        {err && (
          <p className="mb-3 rounded-xl bg-red-900/40 px-3 py-2 text-[12px] text-red-200" onClick={() => setErr(null)}>
            ⚠ {err}
          </p>
        )}

        {view.kind === "board" && (
          <div className="flex flex-col gap-3">
            <section className={`flex flex-col gap-2 rounded-3xl p-4 ${close?.closed ? "bg-emerald-400/10 ring-1 ring-emerald-300/40" : "bg-white/[0.05]"}`}>
              <span className="text-[12px] text-amber-200">🎯 지금의 도전</span>
              <span className="text-[20px] font-black leading-snug">{data.challenge.emoji} {data.challenge.title}</span>
              <span className="text-[13px] text-text-secondary">{data.challenge.goal}</span>
              <div className="flex items-center gap-2 pt-1">
                <div className="h-3 flex-1 overflow-hidden rounded-full bg-white/[0.08]">
                  <div className={`h-3 rounded-full transition-all duration-700 ${close?.closed ? "bg-emerald-400" : "bg-amber-400"}`} style={{ width: pct(total) }} />
                </div>
                <span className="text-[15px] font-black">{close?.closed ? "성립!" : pct(total)}</span>
              </div>
              <span className="text-[12px] text-text-muted">
                풀린 곳 {solvedCount}/{data.barriers.length} · 생각 {data.contributions.length}개 · 반박 {data.rebuttals.length}개 · 참여 {people}명
              </span>
              {close?.closed && close.closer && (
                <span className="text-[13px] font-bold text-emerald-200">🏁 성립시킨 사람: {close.closer.authorName}</span>
              )}
            </section>

            {news.length > 0 && (
              <section className="flex flex-col gap-1 rounded-2xl bg-sky-400/10 p-3 text-[13px] text-sky-100 ring-1 ring-sky-300/30">
                <span className="text-[12px] text-sky-300">🔔 지난번 이후</span>
                {news.map((n) => (
                  <span key={n}>{n}</span>
                ))}
              </section>
            )}

            <span className="pt-1 text-[13px] text-text-secondary">막힌 곳 — 하나를 골라 바통을 받으세요</span>
            {data.barriers.map((b) => {
              const s = states.get(b.id)!;
              const solved = s.level >= SOLVED;
              const hot = hottest === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setView({ kind: "barrier", id: b.id })}
                  className={`flex flex-col gap-1.5 rounded-2xl p-3 text-left ${hot ? "bg-orange-400/10 ring-1 ring-orange-300/50" : "bg-white/[0.05]"}`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-bold">{b.emoji} {b.title}</span>
                    {hot && <span className="rounded-full bg-orange-400/20 px-2 py-0.5 text-[11px] text-orange-200">🔥 가장 막힌 곳</span>}
                    <span className={`ml-auto text-[13px] font-bold ${solved ? "text-emerald-300" : "text-amber-200"}`}>{solved ? "✓ 풀림" : pct(s.level)}</span>
                  </div>
                  <Bar value={s.level} solved={solved} />
                  <span className="text-[12px] text-text-secondary">{b.question}</span>
                  {s.best ? (
                    <span className="line-clamp-2 text-[12px] text-text-muted">
                      🏃 {s.best.authorName}: {s.best.idea}
                      {s.best.remains && !solved ? <span className="text-sky-200"> · 남은 문제: {s.best.remains}</span> : null}
                    </span>
                  ) : (
                    <span className="text-[12px] text-text-muted">아직 아무도 손대지 않았어요 — 첫 바통의 주인공이 되세요</span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {barrierView && (() => {
          const s = states.get(barrierView.id)!;
          const solved = s.level >= SOLVED;
          const tree = renderTree(barrierView.id);
          return (
            <div className="flex flex-col gap-3">
              <section className="flex flex-col gap-2 rounded-2xl bg-white/[0.05] p-3">
                <span className="text-[14px] text-text-primary">{barrierView.question}</span>
                <Bar value={s.level} solved={solved} />
                <span className="text-[12px] text-text-muted">
                  {solved ? "✓ 풀렸어요 — 그래도 반박으로 다시 열릴 수 있어요" : `${pct(s.level)} · ${pct(SOLVED)}가 되면 풀려요`} · 생각 {s.count}개
                </span>
                {s.best?.remains && !solved && <span className="text-[13px] text-sky-200">지금 남은 문제: {s.best.remains}</span>}
              </section>
              {tree.length ? tree : <p className="py-6 text-center text-[13px] text-text-muted">아직 생각이 없어요. 첫 바통을 잡아 보세요.</p>}
            </div>
          );
        })()}

        {view.kind === "tree" && (() => {
          const byName = new Map<string, { pieces: number; best: number; rebuts: number; mine: boolean }>();
          for (const c of data.contributions) {
            const e = byName.get(c.authorName) ?? { pieces: 0, best: 0, rebuts: 0, mine: false };
            e.pieces++;
            e.best = Math.max(e.best, effectiveLevel(c, data.rebuttals));
            e.mine ||= isMine(c.authorId);
            byName.set(c.authorName, e);
          }
          for (const r of data.rebuttals.filter((x) => x.upheld)) {
            const e = byName.get(r.authorName) ?? { pieces: 0, best: 0, rebuts: 0, mine: false };
            e.rebuts++;
            e.mine ||= isMine(r.authorId);
            byName.set(r.authorName, e);
          }
          const rows = Array.from(byName.entries()).sort((a, b) => b[1].pieces + b[1].rebuts - (a[1].pieces + a[1].rebuts));
          return (
            <div className="flex flex-col gap-3">
              <section className="flex flex-col gap-2 rounded-2xl bg-white/[0.05] p-3">
                <span className="text-[13px] font-bold">📐 설계 요약 — 막힌 곳마다 지금까지 이어진 사슬</span>
                {data.barriers.map((b) => {
                  const s = states.get(b.id)!;
                  const chain = s.best ? chainOf(s.best, data.contributions) : [];
                  return (
                    <div key={b.id} className="flex flex-col gap-0.5 border-t border-white/5 pt-2 text-[12px]">
                      <span className="text-text-primary">{b.emoji} {b.title} <span className={s.level >= SOLVED ? "text-emerald-300" : "text-amber-200"}>{pct(s.level)}</span></span>
                      {chain.length ? (
                        chain.map((c, i) => (
                          <span key={c.id} className="text-text-secondary">
                            {i > 0 ? "↳ " : "• "}<b className="text-text-primary">{c.authorName}</b> {c.idea.slice(0, 80)}{c.idea.length > 80 ? "…" : ""}
                          </span>
                        ))
                      ) : (
                        <span className="text-text-muted">비어 있음</span>
                      )}
                      {s.best?.remains && <span className="text-sky-200">남은 가정: {s.best.remains}</span>}
                    </div>
                  );
                })}
              </section>
              <section className="flex flex-col gap-1.5 rounded-2xl bg-white/[0.05] p-3">
                <span className="text-[13px] font-bold">🙌 함께 이어 온 사람들</span>
                {rows.length === 0 && <span className="text-[12px] text-text-muted">아직 아무도 없어요.</span>}
                {rows.map(([n, e]) => (
                  <div key={n} className="flex items-center gap-2 text-[13px]">
                    <span className="font-bold">{n}{e.mine ? " (나)" : ""}</span>
                    {close?.closer?.authorName === n && <span className="rounded-full bg-emerald-400/20 px-2 py-0.5 text-[11px] text-emerald-200">🏁 성립</span>}
                    <span className="ml-auto text-[12px] text-text-muted">생각 {e.pieces} · 반박 인정 {e.rebuts} · 최고 {pct(e.best)}</span>
                  </div>
                ))}
              </section>
            </div>
          );
        })()}
      </div>

      <footer className="safe-bottom absolute inset-x-0 bottom-0 flex gap-2 bg-gradient-to-t from-[#12141a] via-[#12141a] to-transparent px-4 pb-4 pt-6">
        {view.kind === "board" && (
          <>
            <button type="button" onClick={() => setView({ kind: "tree" })} className="h-12 rounded-full bg-white/[0.08] px-4 text-[14px]">
              🌳 기여 나무
            </button>
            {hottest && (
              <button
                type="button"
                onClick={() => {
                  setView({ kind: "barrier", id: hottest });
                  setComposer({ barrierId: hottest, parentId: states.get(hottest)?.best?.id ?? null, text: "" });
                }}
                className="h-12 flex-1 rounded-full bg-amber-400 text-[15px] font-bold text-black"
              >
                ✋ 가장 막힌 곳 풀기
              </button>
            )}
          </>
        )}
        {barrierView && (
          <button
            type="button"
            onClick={() => setComposer({ barrierId: barrierView.id, parentId: states.get(barrierView.id)?.best?.id ?? null, text: "" })}
            className="h-12 flex-1 rounded-full bg-amber-400 text-[15px] font-bold text-black"
          >
            ✋ 내가 이어받기
          </button>
        )}
      </footer>

      {composerSheet}
      {rebutSheet}
      {resultSheet}
      {rebutResultSheet}
      {helpSheet}
    </div>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={onClose}>
      <div
        className="safe-bottom flex max-h-[88%] w-full max-w-[560px] flex-col gap-3 overflow-y-auto rounded-t-3xl bg-[#1b1e26] p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center">
          <span className="flex-1 text-[16px] font-bold text-text-primary">{title}</span>
          <button type="button" onClick={onClose} aria-label="닫기" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.08] text-text-primary">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
