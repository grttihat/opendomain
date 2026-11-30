"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useIdea } from "../state/IdeaContext";
import { apiPath } from "@/lib/apiPath";
import {
  HOODS,
  NEED_LABEL,
  appraise,
  concernOf,
  dayLabel,
  dims,
  makeTown,
  parallelTown,
  proofNote,
  replay,
  rumorChain,
  stepDay,
  voiceFor,
  type Action,
  type NeedKey,
  type Person,
  type Thought,
  type Town,
  type Version,
} from "@/lib/proof/engine";
import { THOUGHT_PRESETS } from "@/lib/proof/presets";
import type { IncomingIdea } from "@/lib/sim/societyCrisis";
import Village2D, { type CenterMood, type CivicView, type VillageStatus, type ZoneMood } from "./Village2D";

// 증명 마을 — 증명 탭을 누르면 바로 뜬다. 손에는 지금 생각이 들려 있고, 나는 마을의
// 한 사람으로 걸어 다니며 놓고, 건네고, 부탁하고, 모임을 연다.
// 증명의 세 질문: ① 받아들여지나(대화·모임) ② 작동하나(🪞 평행 마을) ③ 퍼지면(⏭ 빨리 감기).

const ENERGY = 3;
const SPEED_MS = { 1: 2500, 4: 600, 16: 140 } as const;
const STORE = "opendomain.proof.v1";
type Fragment = { key: string; text: string; who: string };
type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Saved = { sourceIdea: string; base: Town; actions: Action[]; versions: Version[]; day: number; fragments: Fragment[] };

const face = (p: Person) => (p.age < 13 ? "🧒" : p.age >= 65 ? "🧓" : "🧑");
const hearts = (a: number) => "♥".repeat(Math.max(1, Math.round(a / 25))) + "♡".repeat(Math.max(0, 4 - Math.round(a / 25)));

function load(): Saved | null {
  try {
    const raw = window.localStorage.getItem(STORE);
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
}
function save(s: Saved) {
  try {
    window.localStorage.setItem(STORE, JSON.stringify(s));
  } catch {
    // 저장이 막혀도 플레이는 계속
  }
}

export default function ProofVillage({
  seedIdea,
  onClose,
  onInvent,
  incoming = null,
  onIncomingDone,
  onOpenLab,
}: {
  seedIdea: string;
  onClose: () => void;
  onInvent?: (q: { crisisTitle: string; problem: string; origin?: "proof" }) => void;
  incoming?: IncomingIdea | null;
  onIncomingDone?: () => void;
  onOpenLab?: () => void;
}) {
  const { apiHeaders } = useIdea();
  const [base, setBase] = useState<Town | null>(null);
  const [town, setTown] = useState<Town | null>(null);
  const [actions, setActions] = useState<Action[]>([]);
  const [versions, setVersions] = useState<Version[]>([]);
  const [fragments, setFragments] = useState<Fragment[]>([]);
  const [sourceIdea, setSourceIdea] = useState("");
  const [status, setStatus] = useState<"loading" | "pick" | "ready">("loading");
  const [err, setErr] = useState<string | null>(null);
  const [speed, setSpeed] = useState<0 | 1 | 4 | 16>(1);
  const [energy, setEnergy] = useState(ENERGY);
  const [placing, setPlacing] = useState(false);
  const [talk, setTalk] = useState<{ id: number; reply: string | null } | null>(null);
  const [sheet, setSheet] = useState<"note" | "frags" | "menu" | null>(null);
  const [mirror, setMirror] = useState(false);
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const [revising, setRevising] = useState(false);
  const tid = useRef(0);
  const toast = (text: string) => setToasts((t) => [...t, { id: ++tid.current, text }].slice(-5));
  useEffect(() => {
    if (!toasts.length) return;
    const id = window.setTimeout(() => setToasts((t) => t.slice(1)), 2600);
    return () => window.clearTimeout(id);
  }, [toasts]);

  // --- 시작: 저장된 마을을 이어가거나, 지금 생각으로 새 마을 --------------------------
  const startWith = useCallback((th: Thought, idea: string) => {
    const b: Town = { ...makeTown(), thought: th };
    setBase(b);
    setTown(b);
    setActions([]);
    setVersions([]);
    setFragments([]);
    setSourceIdea(idea);
    setEnergy(ENERGY);
    setPlacing(true);
    setStatus("ready");
    toast(`🖐 「${th.emoji} ${th.title}」이(가) 손에 들려 있어요 — 마을 어디에 둘지 눌러요`);
  }, []);

  useEffect(() => {
    const saved = load();
    const idea = seedIdea.trim();
    if (saved && (!idea || idea === saved.sourceIdea)) {
      // 예전 저장본에는 없던 칸을 채운다 (맞서는 사람·소문·찾아오는 주민)
      const fresh = makeTown();
      saved.base = {
        ...fresh,
        ...saved.base,
        opponent: saved.base.opponent ?? null,
        anger: saved.base.anger ?? 0,
        opposed: saved.base.opposed ?? 0,
        rumors: saved.base.rumors ?? [],
        links: saved.base.links ?? [],
        requests: saved.base.requests ?? [],
        stats: saved.base.stats ?? fresh.stats,
        people: saved.base.people.map((p) => ({ ...p, doubt: p.doubt ?? 0 })),
      };
      setBase(saved.base);
      setActions(saved.actions);
      setVersions(saved.versions);
      setFragments(saved.fragments);
      setSourceIdea(saved.sourceIdea);
      setTown(replay(saved.base, saved.actions, saved.day, saved.versions));
      setStatus("ready");
      return;
    }
    if (!idea) {
      setStatus("pick");
      return;
    }
    // 지금 생각을 마을에서 시험할 수 있는 형태로
    fetch(apiPath("/api/proof-thought"), { method: "POST", headers: apiHeaders(), body: JSON.stringify({ idea }) })
      .then(async (res) => {
        const data = (await res.json()) as { thought?: Thought; error?: string };
        if (!res.ok || !data.thought) throw new Error(data.error ?? `요청 실패 (${res.status})`);
        startWith(data.thought, idea);
      })
      .catch((e) => {
        setErr(e instanceof Error ? e.message : String(e));
        setStatus("pick");
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (base && town) save({ sourceIdea, base, actions, versions, day: town.day, fragments });
  }, [base, town, actions, versions, fragments, sourceIdea]);

  // --- 하루가 흐른다 ---------------------------------------------------------------
  const townRef = useRef(town);
  townRef.current = town;
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const advance = useCallback((days: number) => {
    let t = townRef.current;
    if (!t) return;
    const lines: string[] = [];
    for (let k = 0; k < days; k++) {
      t = stepDay(t, actionsRef.current.filter((a) => a.day === t!.day + 1));
      lines.push(...t.log);
    }
    townRef.current = t;
    setTown(t);
    setEnergy(ENERGY);
    for (const l of lines.slice(-4)) toast(l);
  }, []);
  const busy = Boolean(talk) || placing || Boolean(sheet) || status !== "ready" || mirror;
  useEffect(() => {
    if (busy || speed === 0) return;
    const id = window.setInterval(() => advance(1), SPEED_MS[speed]);
    return () => window.clearInterval(id);
  }, [busy, speed, advance]);

  const th = town?.thought ?? null;
  const record = (a: DistOmit<Action, "day">) => {
    if (!town) return;
    setActions((l) => [...l, { ...a, day: town.day + 1 } as Action]);
  };
  const spend = (n = 1) => {
    if (energy < n) {
      toast("⚡ 오늘은 기운이 없어요 — 내일 다시 해요");
      return false;
    }
    setEnergy((e) => e - n);
    return true;
  };
  const addFrag = (key: string, text: string, who: string) =>
    setFragments((f) => (f.some((x) => x.text === text) ? f : [...f, { key, text, who }]));

  // --- 사고확장기에서 고친 생각을 들고 돌아오면 다음 버전으로 ---------------------------
  const handled = useRef<IncomingIdea | null>(null);
  useEffect(() => {
    // 마을을 불러온 뒤에 처리한다 (다시 열릴 때 저장소에서 마을이 먼저 돌아와야 한다)
    if (!incoming || incoming.origin !== "proof" || !th || handled.current === incoming) return;
    handled.current = incoming;
    let alive = true;
    setRevising(true);
    fetch(apiPath("/api/proof-thought"), {
      method: "POST",
      headers: apiHeaders(),
      body: JSON.stringify({ revise: { current: th, objections: fragments.map((f) => f.text), newIdea: `${incoming.title} — ${incoming.summary}` } }),
    })
      .then(async (res) => {
        const data = (await res.json()) as { thought?: Thought; error?: string };
        if (!res.ok || !data.thought) throw new Error(data.error ?? `요청 실패 (${res.status})`);
        if (!alive || !town) return;
        const next: Thought = { ...data.thought, id: th.id, version: th.version + 1 };
        setVersions((v) => [...v, { day: town.day + 1, thought: next }]);
        setTown({ ...town, thought: next });
        toast(`✨ 생각을 고쳤어요 — ${next.emoji} ${next.title} v${next.version}`);
      })
      .catch((e) => alive && toast(`⚠️ 고치기 실패: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => {
        if (alive) setRevising(false);
        onIncomingDone?.();
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming, th?.id, status]);

  // --- 평행 마을 · 증명 노트 ----------------------------------------------------------
  const parallel = useMemo(
    () => (base && town && (mirror || sheet === "note") ? parallelTown(base, actions, town.day) : null),
    [base, town, actions, mirror, sheet],
  );
  const note = useMemo(() => (town && parallel && sheet === "note" ? proofNote(town, parallel, actions) : null), [town, parallel, actions, sheet]);
  const shown = mirror && parallel ? parallel : town;

  // --- 마을 어댑터 -----------------------------------------------------------------
  const people = useMemo(() => (town ? town.people.map((p) => ({ id: p.id, segment: HOODS[p.hood] })) : []), [town?.people.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const ticks = Math.max(1, shown?.day ?? 1);
  const bubbles = useMemo(() => {
    if (!shown) return [];
    const out: { tick: number; personId: number; bubble: string }[] = [];
    for (const line of shown.log) {
      const p = shown.people.find((q) => line.includes(q.name));
      const m = line.match(/"([^"]+)"/);
      if (p && m) out.push({ tick: ticks, personId: p.id, bubble: m[1] });
    }
    for (let k = 0; k < 2; k++) {
      const p = shown.people[(shown.day * 7 + k * 13) % shown.people.length];
      out.push({ tick: ticks, personId: p.id, bubble: concernOf(p).text });
    }
    return out;
  }, [shown, ticks]);
  const statusAt = useCallback(
    (id: number): VillageStatus => {
      const p = shown?.people[id];
      if (!p) return { icon: null };
      const tht = shown?.thought;
      if (!mirror && shown?.requests.some((r) => r.person === id && !r.done)) return { icon: "❗", iconColor: "#ffd84b" };
      if (!mirror && shown?.opponent === id && shown.anger > 0.2) return { icon: "😠" };
      if (tht && p.doubt > 0.15 && !p.using) return { icon: "💢" };
      if (tht && (p.using || (tht.mode === "rule" && shown?.enacted))) return { icon: tht.emoji, faded: p.health < 40 };
      if (tht && p.refusedFor) return { icon: "✕", iconColor: "#ff8a8a", faded: p.health < 40 };
      if (p.mood > 72) return { icon: "♪", iconColor: "#ffd84b" };
      if (p.mood < 35) return { icon: "…", iconColor: "#9ab" , faded: true };
      return { icon: null, faded: p.health < 40 };
    },
    [shown, mirror],
  );
  const zoneMood = useCallback(
    (i: number): ZoneMood => {
      if (placing) return { tint: "rgba(255,216,75,0.18)", highlight: th?.mode !== "rule" };
      if (shown?.placed?.hood === i && shown.thought) return { sign: `${shown.thought.emoji} ${shown.thought.title}`, signColor: "#8a5a2a" };
      if (mirror) return { tint: "rgba(120,140,200,0.18)" };
      return {};
    },
    [placing, shown, th, mirror],
  );
  const civic = useMemo<CivicView>(() => {
    const t = shown;
    const atPlaza = t?.thought && t.placed && t.placed.hood === null;
    return {
      buildings: atPlaza ? [{ emoji: t!.thought!.emoji, level: t!.thought!.mode === "rule" && !t!.enacted ? 1 : 3 }] : [],
      flows: [],
      wall: 0,
      flags: 0,
      stalls: 0,
      net: null,
    };
  }, [shown]);
  const centerMood = useCallback((): CenterMood => ({ notice: mirror ? "🪞 안 했다면" : undefined }), [mirror]);

  // --- 행동 ----------------------------------------------------------------------
  const place = (z: number | "center" | "civic") => {
    if (!th || !town) return;
    const hood = z === "center" || z === "civic" ? null : z;
    if (th.mode === "rule" && hood !== null) return toast("🏛️ 제도는 광장(가운데)에 놓아야 모두의 규칙이 될 수 있어요");
    record({ kind: "place", thought: th.id, hood });
    setPlacing(false);
    toast(`${th.emoji} ${hood === null ? "광장" : HOODS[hood]}에 「${th.title}」을 놓았어요${th.mode === "rule" ? " — 🏛️ 모임을 열어 받아들여지는지 보세요" : ""}`);
    if (speed === 0) setSpeed(1);
  };

  const R = useMemo(() => (shown ? dims(shown.people) : null), [shown]);
  const RB = useMemo(() => (town && parallel ? dims(parallel.people) : null), [town, parallel]);

  // --- 화면 ----------------------------------------------------------------------
  if (status !== "ready" || !town || !shown) {
    return (
      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#3f6b34] p-4">
        {status === "loading" ? (
          <p className="rounded-2xl bg-black/60 px-5 py-4 text-[14px] text-white">🔍 지금 생각을 마을로 가져가는 중…</p>
        ) : (
          <div className="flex w-full max-w-[440px] flex-col gap-2 rounded-[28px] bg-[#141414]/95 p-5">
            <p className="text-[18px] font-medium text-text-primary">마을에서 무엇을 증명해 볼까요?</p>
            {err && <p className="text-[12px] text-red-300">생각을 가져오지 못했어요: {err}</p>}
            <p className="text-[12px] text-text-muted">사고확장에서 생각을 만든 뒤 증명을 누르면 그 생각이 바로 들려 와요. 지금은 예시로 시작할 수 있어요.</p>
            {THOUGHT_PRESETS.map((p) => (
              <button key={p.id} type="button" onClick={() => startWith(p, `__preset:${p.id}`)} className="flex gap-3 rounded-2xl bg-white/[0.06] px-4 py-3 text-left hover:bg-white/[0.12]">
                <span className="text-[26px]">{p.emoji}</span>
                <span className="flex flex-col">
                  <span className="text-[14px] text-text-primary">
                    {p.title} <span className="text-[11px] text-text-muted">{p.mode === "rule" ? "· 제도" : p.mode === "place" ? "· 시설" : "· 발명품"}</span>
                  </span>
                  <span className="text-[12px] text-text-secondary">{p.summary}</span>
                </span>
              </button>
            ))}
            <button type="button" onClick={onClose} className="mt-1 text-[12px] text-text-muted">
              닫기
            </button>
          </div>
        )}
      </div>
    );
  }

  const person = talk ? town.people[talk.id] : null;
  const users = town.people.filter((p) => p.using).length;

  return (
    <div className="fixed inset-0 z-[60] overflow-hidden bg-[#3f6b34]">
      <style>{`
        @keyframes pv-up { from { transform: translateY(100%) } to { transform: none } }
        @keyframes pv-in { from { opacity: 0; transform: translateY(-6px) } to { opacity: 1; transform: none } }
        .pv-up { animation: pv-up .22s ease-out } .pv-in { animation: pv-in .25s ease-out }
      `}</style>

      <Village2D
        people={people}
        segments={HOODS}
        ticks={ticks}
        tickUnit="일"
        centerName="광장"
        center="hall"
        statusAt={statusAt}
        visitsAt={(id) => Boolean(shown.thought && shown.placed?.hood === null && shown.people[id]?.using && (shown.day + id) % 5 === 0)}
        events={bubbles}
        legend={() => []}
        priorityIds={town.people.map((p) => p.id)}
        onPick={(id) => {
          if (placing || mirror) return;
          setTalk({ id, reply: null });
        }}
        live
        fill
        avatar={!mirror}
        placing={placing}
        links={mirror ? null : shown.links}
        seekers={mirror ? null : shown.requests.filter((r) => !r.done).map((r) => r.person)}
        zoneMood={zoneMood}
        centerMood={centerMood}
        civic={civic}
        centerMarker={placing ? "👇" : null}
        onZoneTap={(z) => {
          if (placing) place(z);
        }}
      />

      {/* HUD */}
      <div className="safe-top pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-col gap-1.5 bg-gradient-to-b from-black/75 to-transparent px-3 pb-6 pt-2">
        <div className="pointer-events-auto flex items-center gap-1.5">
          <button type="button" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full bg-black/45 text-white" aria-label="닫기">
            ←
          </button>
          <span className="flex-1 truncate text-[14px] font-medium text-white drop-shadow">
            {mirror ? "🪞 안 했다면 · " : ""}
            {dayLabel(shown.day)}
          </span>
          <span className="rounded-full bg-black/45 px-2 py-1 text-[12px] text-amber-200">{"⚡".repeat(energy)}{"·".repeat(ENERGY - energy)}</span>
          {([0, 1, 4, 16] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSpeed(s)}
              className={`rounded-full px-2 py-1 text-[12px] ${speed === s ? "bg-white text-black" : "bg-black/45 text-white"}`}
            >
              {s === 0 ? "⏸" : s === 1 ? "▶" : s === 4 ? "⏩" : "⏩⏩"}
            </button>
          ))}
          <button type="button" onClick={() => advance(30)} disabled={busy} className="rounded-full bg-black/45 px-2 py-1 text-[12px] text-white disabled:opacity-40">
            ⏭달
          </button>
        </div>
        {R && (
          <div className="grid grid-cols-4 gap-1.5">
            {(
              [
                ["living", "🍞", "살림"],
                ["trust", "🤝", "관계"],
                ["freedom", "🕊️", "자유"],
                ["health", "❤️", "건강"],
              ] as const
            ).map(([k, icon, label]) => (
              <div key={k} className="flex flex-col gap-0.5 rounded-lg bg-black/45 px-2 py-1">
                <span className="text-[10px] text-white/85">
                  {icon} {label} {Math.round(R[k])}
                </span>
                <div className="h-1 overflow-hidden rounded-full bg-white/15">
                  <div className="h-full bg-emerald-400 transition-all duration-700" style={{ width: `${R[k]}%` }} />
                </div>
              </div>
            ))}
          </div>
        )}
        {th && (
          <div className="pointer-events-auto flex flex-wrap items-center gap-1">
            <span className="rounded-full bg-amber-300/25 px-2.5 py-1 text-[12px] text-amber-50">
              {th.emoji} {th.title} v{th.version} ·{" "}
              {!town.placed ? "손에 들고 있어요" : th.mode === "rule" ? (town.enacted ? "시행 중" : "받아들여지기 전") : `쓰는 사람 ${users}명`}
            </span>
            {town.opponent !== null && town.anger > 0.15 && (
              <span className="rounded-full bg-red-500/40 px-2.5 py-1 text-[12px] text-white">
                😠 {town.people[town.opponent].name} 반대 중 {"▮".repeat(Math.ceil(town.anger * 4))}
              </span>
            )}
            {town.requests.filter((r) => !r.done).length > 0 && (
              <span className="animate-pulse rounded-full bg-amber-400/60 px-2.5 py-1 text-[12px] text-black">
                ❗ 찾아온 사람 {town.requests.filter((r) => !r.done).length}
              </span>
            )}
            {revising && <span className="pv-in rounded-full bg-amber-500/60 px-2 py-1 text-[11px] text-white">✨ 생각 고치는 중…</span>}
          </div>
        )}
        {toasts[0] && (
          <div key={toasts[0].id} className="pv-in mx-auto mt-1 max-w-[92%] rounded-2xl bg-black/75 px-3 py-2 text-[12px] text-white">
            {toasts[0].text}
          </div>
        )}
      </div>

      {/* 아래 버튼 */}
      {!talk && !sheet && (
        <div className="safe-bottom absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 bg-gradient-to-t from-black/75 to-transparent px-3 pb-3 pt-8">
          {placing ? (
            <div className="flex items-center gap-2">
              <p className="flex-1 text-center text-[13px] text-white">
                🖐 {th?.emoji} {th?.title} — {th?.mode === "rule" ? "가운데 광장을 눌러 놓아요" : "동네나 광장을 눌러 놓아요"}
              </p>
              {town.placed && (
                <button type="button" onClick={() => setPlacing(false)} className="rounded-full bg-white/15 px-3 py-2 text-[12px] text-white">
                  취소
                </button>
              )}
            </div>
          ) : (
            <>
              {!mirror && <p className="text-center text-[11px] text-white/70">땅을 누르면 걷고, 사람을 누르면 다가가 말을 걸어요</p>}
              <div className="flex gap-2">
                <button type="button" onClick={() => setSheet("frags")} className="flex-1 rounded-full bg-black/55 py-2.5 text-[13px] text-white">
                  🧠 들은 마음 {fragments.length}
                </button>
                <button type="button" onClick={() => setMirror((m) => !m)} className={`flex-1 rounded-full py-2.5 text-[13px] ${mirror ? "bg-indigo-300 text-black" : "bg-black/55 text-white"}`}>
                  🪞 {mirror ? "지금 마을로" : "안 했다면"}
                </button>
                <button type="button" onClick={() => setSheet("note")} className="flex-1 rounded-full bg-white py-2.5 text-[13px] font-medium text-black">
                  📓 증명 노트
                </button>
              </div>
              {th?.mode === "rule" && town.placed && !town.enacted && !mirror && (
                <button
                  type="button"
                  onClick={() => {
                    if (!spend(2)) return;
                    record({ kind: "meeting", thought: th.id });
                    toast("🏛️ 내일 광장에서 모임을 열어요 — 사람들이 찬반을 말할 거예요");
                    if (speed === 0) setSpeed(1);
                  }}
                  className="rounded-full bg-amber-300 py-2.5 text-[13px] font-medium text-black"
                >
                  🏛️ 광장 모임 열기 (⚡2)
                </button>
              )}
              <button type="button" onClick={() => setSheet("menu")} className="self-center text-[11px] text-white/60">
                메뉴
              </button>
            </>
          )}
        </div>
      )}

      {/* 대화창 — RPG처럼 */}
      {person && talk && th && (() => {
        const ap = appraise(person, th);
        const pending = actions.some((a) => a.day === town.day + 1 && "target" in a && a.target === person.id);
        const req = town.requests.find((r) => r.person === person.id && !r.done);
        const answered = req && actions.some((a) => a.kind === "answer" && a.request === req.id);
        const heard = town.rumors.find((r) => !r.good && r.holders.includes(person.id));
        const isOpp = town.opponent === person.id && town.anger > 0.15;
        const line =
          talk.reply ??
          (req && !answered
            ? req.text
            : isOpp
              ? `${th.title} 때문에 속이 터져요. 두고 봐요.`
              : heard && !person.using
                ? `${rumorChain(th)[Math.min(heard.level, rumorChain(th).length - 1)]}… 정말이야?`
                : person.using
            ? th.praise
            : th.mode === "rule" && town.enacted
              ? th.praise
              : person.refusedFor
                ? voiceFor(th, person.refusedFor)
                : concernOf(person).text);
        const opts: { label: string; cost: number; run: () => string }[] = [];
        if (req && !answered) {
          opts.push({
            label: req.kind === "favor" ? "🤝 도와준다" : req.kind === "complaint" ? "🙇 사과하고 이야기를 듣는다" : "😊 고맙다고 한다",
            cost: req.kind === "thanks" ? 0 : 1,
            run: () => {
              record({ kind: "answer", request: req.id, accept: true });
              return req.kind === "favor" ? "고마워요! 바로 해 볼게요." : req.kind === "complaint" ? "…그래도 들어줘서 조금 낫네요." : "제 친구들한테도 말해 줄게요!";
            },
          });
          opts.push({
            label: req.kind === "complaint" ? "🙅 내 탓이 아니라고 한다" : "🙅 지금은 어렵다고 한다",
            cost: 0,
            run: () => {
              record({ kind: "answer", request: req.id, accept: false });
              return req.kind === "complaint" ? "흥, 그럴 줄 알았어요." : "…알겠어요.";
            },
          });
        }
        if (heard || person.doubt > 0.1)
          opts.push({
            label: "🧹 소문을 바로잡아 준다",
            cost: 1,
            run: () => {
              record({ kind: "correct", thought: th.id, target: person.id });
              return "아, 그런 거였구나. 괜히 걱정했네.";
            },
          });
        opts.push({
          label: "💬 이야기를 들어준다",
          cost: 1,
          run: () => {
            record({ kind: "listen", target: person.id });
            if (isOpp) {
              const v = th.sideEffect && person.job.includes(th.sideEffect.job) ? th.sideEffect.text : voiceFor(th, ap.reason);
              addFrag("price", v, person.name);
              return `${v}… 나도 먹고살아야 하잖아요. 그래도 들어줘서 좀 낫네요.`;
            }
            const c = concernOf(person);
            addFrag(c.need, c.text, person.name);
            return `${c.text}… 들어줘서 고마워.`;
          },
        });
        if (th.mode !== "rule" && !person.using && town.placed)
          opts.push({
            label: `${th.emoji} ${th.title}을(를) 권한다`,
            cost: 1,
            run: () => {
              record({ kind: "give", thought: th.id, target: person.id });
              const ok = ap.score + 0.12 * (person.affinity / 100) > 0.05;
              if (ok) return `${th.praise}! 한번 써 볼게.`;
              const v = voiceFor(th, ap.reason);
              addFrag(ap.reason, v, person.name);
              return v;
            },
          });
        if (th.mode !== "rule" && person.using)
          opts.push({
            label: "📣 친구들에게 알려 달라고 부탁한다",
            cost: 1,
            run: () => {
              record({ kind: "spread", thought: th.id, target: person.id });
              return person.affinity > 45 ? "좋아, 친구들한테 말해 볼게." : "음… 내가 굳이?";
            },
          });
        if (th.mode === "rule" && town.placed && !town.enacted)
          opts.push({
            label: `🏛️ ${th.title} 모임에 와 달라고 한다`,
            cost: 1,
            run: () => {
              record({ kind: "invite", thought: th.id, target: person.id });
              if (ap.score > 0.05) return `${th.title}? 찬성이야. 꼭 갈게.`;
              const v = voiceFor(th, ap.reason);
              addFrag(ap.reason, v, person.name);
              return ap.score > -0.1 ? `글쎄… ${v}` : `반대야. ${v}`;
            },
          });
        return (
          <div className="absolute inset-0 z-30 flex items-end" onClick={() => setTalk(null)}>
            <div className="safe-bottom pv-up w-full p-3" onClick={(e) => e.stopPropagation()}>
              <div className="mx-auto flex max-w-[560px] flex-col gap-2 rounded-[22px] border-2 border-amber-200/40 bg-[#1b1712]/95 p-4 shadow-2xl">
                <div className="flex items-center gap-3">
                  <span className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-100/15 text-[28px]">{face(person)}</span>
                  <span className="flex flex-col">
                    <span className="text-[16px] text-amber-50">{person.name}</span>
                    <span className="text-[11px] text-amber-100/60">
                      {person.age}세 · {person.job} · {HOODS[person.hood]} · <span className="text-rose-300">{hearts(person.affinity)}</span>
                    </span>
                  </span>
                </div>
                <p className="pv-in rounded-xl bg-black/30 px-3 py-3 text-[15px] leading-relaxed text-amber-50">“{line}”</p>
                {talk.reply === null ? (
                  <div className="flex flex-col gap-1.5">
                    {pending && <p className="text-[11px] text-amber-100/50">오늘은 이미 이 사람과 이야기했어요.</p>}
                    {!pending &&
                      opts.map((o) => (
                        <button
                          key={o.label}
                          type="button"
                          onClick={() => {
                            if (!spend(o.cost)) return;
                            setTalk({ id: person.id, reply: o.run() });
                          }}
                          className="rounded-xl bg-amber-100/10 px-3 py-2.5 text-left text-[14px] text-amber-50 hover:bg-amber-100/20"
                        >
                          ▸ {o.label} <span className="text-[11px] text-amber-200/70">⚡{o.cost}</span>
                        </button>
                      ))}
                    <button type="button" onClick={() => setTalk(null)} className="rounded-xl px-3 py-2 text-left text-[13px] text-amber-100/60">
                      ▸ 👋 다음에 또 봐요
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setTalk(null)} className="rounded-xl bg-amber-100/10 px-3 py-2.5 text-[14px] text-amber-50">
                    ▸ 계속
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* 들은 마음 → 생각 고치기 */}
      {sheet === "frags" && (
        <div className="absolute inset-0 z-30 flex items-end" onClick={() => setSheet(null)}>
          <div className="safe-bottom pv-up max-h-[70%] w-full overflow-y-auto rounded-t-[28px] bg-[#141414]/95 p-4" onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto flex max-w-[560px] flex-col gap-2">
              <p className="text-[15px] font-medium text-text-primary">🧠 들은 마음</p>
              <p className="text-[11px] text-text-muted">사람들의 속마음과 망설이는 이유예요. 이 마음들이 생각을 고칠 재료(사고확장의 조각)가 돼요.</p>
              {fragments.length === 0 && <p className="text-[13px] text-text-muted">아직 들은 마음이 없어요. 사람들에게 말을 걸어 보세요.</p>}
              {fragments.map((f, i) => (
                <p key={i} className="rounded-xl bg-white/[0.06] px-3 py-2 text-[14px] text-text-primary">
                  🗨️ “{f.text}” <span className="text-[11px] text-text-muted">— {f.who} · {NEED_LABEL[f.key as NeedKey] ?? "값"}</span>
                </p>
              ))}
              {th && onInvent && fragments.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSheet(null);
                    onInvent({
                      origin: "proof",
                      crisisTitle: `${th.title} 고치기`,
                      problem: `[${th.title}] ${th.summary} 마을 사람들이 이렇게 말했어요: ${fragments.map((f) => `"${f.text}"(${f.who})`).join(", ")}. 이 마음들을 풀면서 원래 좋은 점은 지키도록 생각을 고치려면?`,
                    });
                  }}
                  className="rounded-full bg-amber-300 py-3 text-[14px] font-medium text-black"
                >
                  💡 이 마음들로 생각 고치기 — 사고확장기
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 증명 노트 */}
      {sheet === "note" && (
        <div className="absolute inset-0 z-30 flex items-end" onClick={() => setSheet(null)}>
          <div className="safe-bottom pv-up max-h-[80%] w-full overflow-y-auto rounded-t-[28px] bg-[#f3ead8] p-5 text-[#2b2117]" onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto flex max-w-[560px] flex-col gap-3">
              <p className="text-[17px] font-semibold">📓 증명 노트 — {th?.emoji} {th?.title} v{th?.version}</p>
              {!note ? (
                <p className="text-[13px]">마을에 생각을 놓고 며칠 지나면 노트가 써져요.</p>
              ) : (
                <>
                  <p className="text-[12px] opacity-70">
                    {dayLabel(note.days)}까지 · 내가 직접 한 일 {note.effort}번 (평행 마을엔 이 생각이 없어요)
                  </p>
                  <div>
                    <p className="text-[13px] font-semibold">① 받아들여지나</p>
                    <p className="text-[13px]">{note.accepted}</p>
                    {note.refusals.map((r) => (
                      <p key={r.key} className="text-[13px]">
                        🙅 “{r.voice}” — {r.count}명 ({r.who.slice(0, 3).join(", ")})
                      </p>
                    ))}
                  </div>
                  <div>
                    <p className="text-[13px] font-semibold">② 작동하나 — 🪞 안 했을 때와 비교</p>
                    <p className="text-[13px]">
                      {(
                        [
                          ["living", "🍞 살림"],
                          ["trust", "🤝 관계"],
                          ["freedom", "🕊️ 자유"],
                          ["health", "❤️ 건강"],
                          ["mood", "🙂 기분"],
                        ] as const
                      )
                        .map(([k, l]) => `${l} ${note.vsParallel.all[k] >= 0 ? "+" : ""}${note.vsParallel.all[k].toFixed(1)}`)
                        .join(" · ")}
                    </p>
                    {note.worksFor.length > 0 && <p className="text-[13px]">✅ 나아진 사람: {note.worksFor.join(", ")}</p>}
                    {note.notFor.length > 0 && <p className="text-[13px]">❌ 나빠진 사람: {note.notFor.join(", ")}</p>}
                  </div>
                  <div>
                    <p className="text-[13px] font-semibold">③ 퍼지면 — 부작용</p>
                    {note.sideHit.length === 0 ? (
                      <p className="text-[13px]">아직 뚜렷한 피해는 없어요.</p>
                    ) : (
                      note.sideHit.map((s) => (
                        <p key={s.name} className="text-[13px]">
                          ⚠️ {s.name}({s.job}) 살림 −{s.drop.toFixed(1)}
                        </p>
                      ))
                    )}
                    {th?.harmOthers && <p className="text-[13px]">⚠️ {th.harmOthers.text}</p>}
                  </div>
                  <div>
                    <p className="text-[13px] font-semibold">🌪️ 마을의 반응</p>
                    {note.opponent ? (
                      <p className="text-[13px]">
                        😠 {note.opponent.name}({note.opponent.job})의 반대 {note.opponent.acts}번을 견디며
                      </p>
                    ) : (
                      <p className="text-[13px]">뚜렷하게 맞서는 사람은 없었어요.</p>
                    )}
                    <p className="text-[13px]">
                      👎 나쁜 소문을 들은 사람 {note.rumorsBad}명 · 🧹 바로잡은 소문 {note.corrected}번
                    </p>
                    <p className="text-[13px]">
                      ❗ 찾아온 부탁에 답함 {note.answered}번 · 내버려 둠 {note.ignored}번
                    </p>
                  </div>
                  {note.assumptions.length > 0 && (
                    <div>
                      <p className="text-[13px] font-semibold">❓ 가정 (근거가 약해요)</p>
                      {note.assumptions.map((a) => (
                        <p key={a} className="text-[13px]">· {a}</p>
                      ))}
                    </div>
                  )}
                  {RB && R && <p className="text-[11px] opacity-60">숫자는 마을 30명의 평균이에요. 정확한 값보다 방향과 사람을 보세요.</p>}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {sheet === "menu" && (
        <div className="absolute inset-0 z-30 flex items-end" onClick={() => setSheet(null)}>
          <div className="safe-bottom pv-up w-full rounded-t-[28px] bg-[#141414]/95 p-4" onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto flex max-w-[560px] flex-col gap-2">
              {!placing && th && (
                <button type="button" onClick={() => { setSheet(null); setPlacing(true); }} className="rounded-2xl bg-white/[0.06] px-4 py-3 text-left text-[14px] text-text-primary">
                  🖐 생각을 다른 곳에 놓기
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSheet(null);
                  setStatus("pick");
                }}
                className="rounded-2xl bg-white/[0.06] px-4 py-3 text-left text-[14px] text-text-primary"
              >
                🔁 다른 생각으로 새 마을
              </button>
              {onOpenLab && (
                <button type="button" onClick={onOpenLab} className="rounded-2xl bg-white/[0.06] px-4 py-3 text-left text-[14px] text-text-secondary">
                  🔬 실험실 (이전 가상검증 화면)
                </button>
              )}
              <button type="button" onClick={onClose} className="rounded-2xl bg-white/[0.06] px-4 py-3 text-left text-[14px] text-text-secondary">
                ✕ 닫기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
