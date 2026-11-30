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
const STORE = "opendomain.proof.v2"; // 생각마다 마을 하나씩
const OLD_STORE = "opendomain.proof.v1";
const HELP_SEEN = "opendomain.proof.help";
type Fragment = { key: string; text: string; who: string };
type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Saved = {
  id: string;
  sourceIdea: string;
  base: Town;
  actions: Action[];
  versions: Version[];
  day: number;
  fragments: Fragment[];
  updatedAt: number;
};
type Store = { current: string | null; list: Saved[] };

function readStore(): Store {
  try {
    const raw = window.localStorage.getItem(STORE);
    if (raw) return JSON.parse(raw) as Store;
    const old = window.localStorage.getItem(OLD_STORE); // 예전 한 칸짜리 저장본을 옮긴다
    if (old) {
      const o = JSON.parse(old) as Omit<Saved, "id" | "updatedAt">;
      const one: Saved = { ...o, id: "s0", updatedAt: Date.now() };
      return { current: one.id, list: [one] };
    }
  } catch {
    // 저장소가 막혀 있으면 빈 채로 시작
  }
  return { current: null, list: [] };
}
function writeStore(st: Store) {
  try {
    window.localStorage.setItem(STORE, JSON.stringify(st));
  } catch {
    // 저장이 막혀도 플레이는 계속
  }
}
// 예전 저장본에는 없던 칸을 채운다 (맞서는 사람·소문·찾아오는 주민)
function migrate(saved: Saved): Saved {
  const fresh = makeTown();
  return {
    ...saved,
    base: {
      ...fresh,
      ...saved.base,
      opponent: saved.base.opponent ?? null,
      anger: saved.base.anger ?? 0,
      opposed: saved.base.opposed ?? 0,
      rumors: saved.base.rumors ?? [],
      links: saved.base.links ?? [],
      requests: saved.base.requests ?? [],
      stats: saved.base.stats ?? fresh.stats,
      people: saved.base.people.map((pp) => ({ ...pp, doubt: pp.doubt ?? 0 })),
    },
  };
}
const MODE_LABEL = {
  try: { badge: "발명품·서비스", how: "각자 써볼지 정해요" },
  rule: { badge: "제도·규칙", how: "광장 모임에서 받아들여져야 시행돼요" },
  place: { badge: "시설", how: "필요한 사람이 찾아가요" },
} as const;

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
  recentIdeas = [],
}: {
  seedIdea: string;
  recentIdeas?: string[]; // 사고확장에서 최근 만든 생각들
  onClose: () => void;
  onInvent?: (q: { crisisTitle: string; problem: string; origin?: "proof" }) => void;
  incoming?: IncomingIdea | null;
  onIncomingDone?: () => void;
  onOpenLab?: () => void;
}) {
  // (recentIdeas는 위 구조 분해에서 받는다)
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
  const [sheet, setSheet] = useState<"note" | "frags" | "menu" | "throw" | "help" | null>(null);
  const [slotId, setSlotId] = useState<string | null>(null);
  const [slots, setSlots] = useState<Saved[]>([]);
  const [draft, setDraft] = useState("");
  const [throwing, setThrowing] = useState(false);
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
    setSlotId(`s${Date.now().toString(36)}`);
    setBase(b);
    setTown(b);
    setActions([]);
    setVersions([]);
    setFragments([]);
    setSourceIdea(idea);
    setEnergy(ENERGY);
    setPlacing(true);
    setMirror(false);
    setTalk(null);
    setStatus("ready");
    setSheet(null);
    toast(`🖐 「${th.emoji} ${th.title}」이(가) 손에 들려 있어요 — 마을 어디에 둘지 눌러요`);
  }, []);

  const resume = useCallback((sv: Saved) => {
    const m = migrate(sv);
    setSlotId(m.id);
    setBase(m.base);
    setActions(m.actions);
    setVersions(m.versions);
    setFragments(m.fragments);
    setSourceIdea(m.sourceIdea);
    setTown(replay(m.base, m.actions, m.day, m.versions));
    setPlacing(m.actions.every((a) => a.kind !== "place"));
    setMirror(false);
    setTalk(null);
    setStatus("ready");
    setSheet(null);
  }, []);

  // 어떤 생각이든 던진다 — 글로 쓴 것은 번역기를 거쳐 마을의 생각이 된다
  const throwIdea = useCallback(
    async (idea: string) => {
      const text = idea.trim();
      if (!text) return;
      const same = readStore().list.find((x) => x.sourceIdea === text);
      if (same) return resume(same);
      setThrowing(true);
      setErr(null);
      try {
        const res = await fetch(apiPath("/api/proof-thought"), { method: "POST", headers: apiHeaders(), body: JSON.stringify({ idea: text }) });
        const data = (await res.json()) as { thought?: Thought; error?: string };
        if (!res.ok || !data.thought) throw new Error(data.error ?? `요청 실패 (${res.status})`);
        setDraft("");
        startWith(data.thought, text);
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e));
        setStatus((st) => (st === "loading" ? "pick" : st));
      } finally {
        setThrowing(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resume, startWith],
  );

  useEffect(() => {
    const st = readStore();
    setSlots(st.list);
    const idea = seedIdea.trim();
    if (!window.localStorage?.getItem(HELP_SEEN)) {
      try {
        window.localStorage.setItem(HELP_SEEN, "1");
      } catch {
        // 무시
      }
      setSheet("help");
    }
    if (idea) {
      void throwIdea(idea);
      return;
    }
    const cur = st.list.find((x) => x.id === st.current) ?? st.list[0];
    if (cur) resume(cur);
    else setStatus("pick");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!base || !town || !slotId) return;
    const st = readStore();
    const me: Saved = { id: slotId, sourceIdea, base, actions, versions, day: town.day, fragments, updatedAt: Date.now() };
    const list = [me, ...st.list.filter((x) => x.id !== slotId)].slice(0, 8);
    writeStore({ current: slotId, list });
    setSlots(list);
  }, [base, town, actions, versions, fragments, sourceIdea, slotId]);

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

  const throwPanel = (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 rounded-2xl bg-white/[0.06] p-3">
        <label htmlFor="pv-draft" className="text-[13px] text-text-secondary">
          어떤 생각이든 써 보세요 — 물건, 서비스, 제도, 규칙, 시설 무엇이든
        </label>
        <textarea
          id="pv-draft"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={2}
          placeholder="예: 노인과 청년이 함께 사는 셰어하우스 / 동네 공구 도서관 / 주 4일제"
          className="w-full resize-none rounded-xl bg-black/60 px-3 py-2 text-[14px] text-text-primary placeholder:text-text-muted focus:outline-none"
        />
        <button
          type="button"
          disabled={!draft.trim() || throwing}
          onClick={() => void throwIdea(draft)}
          className="rounded-full bg-amber-300 py-2.5 text-[14px] font-medium text-black disabled:opacity-40"
        >
          {throwing ? "마을로 가져가는 중…" : "💡 이 생각을 마을에 던지기"}
        </button>
        {err && <p className="text-[12px] text-red-300">생각을 가져오지 못했어요: {err}</p>}
      </div>
      {recentIdeas.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] text-text-muted">사고확장에서 만든 생각</span>
          {recentIdeas.map((r) => (
            <button key={r} type="button" disabled={throwing} onClick={() => void throwIdea(r)} className="rounded-xl bg-white/[0.06] px-3 py-2 text-left text-[13px] text-text-primary hover:bg-white/[0.12]">
              🧠 {r}
            </button>
          ))}
        </div>
      )}
      {slots.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] text-text-muted">지금까지 던진 생각 — 이어서 보기</span>
          {slots.map((sv) => {
            const t = sv.base.thought;
            return (
              <button
                key={sv.id}
                type="button"
                onClick={() => resume(sv)}
                className={`flex items-center gap-2 rounded-xl px-3 py-2 text-left text-[13px] ${sv.id === slotId ? "bg-amber-300/15 ring-1 ring-amber-300/40" : "bg-white/[0.06] hover:bg-white/[0.12]"}`}
              >
                <span className="text-[20px]">{t?.emoji}</span>
                <span className="flex flex-1 flex-col">
                  <span className="text-text-primary">{t?.title}</span>
                  <span className="text-[11px] text-text-muted">
                    {t ? MODE_LABEL[t.mode].badge : ""} · {dayLabel(sv.day)}까지
                  </span>
                </span>
                {sv.id === slotId && <span className="text-[11px] text-amber-200">지금</span>}
              </button>
            );
          })}
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <span className="text-[12px] text-text-muted">예시로 해 보기</span>
        <div className="grid grid-cols-2 gap-1.5">
          {THOUGHT_PRESETS.map((pr) => (
            <button key={pr.id} type="button" onClick={() => startWith(pr, `__preset:${pr.id}:${Date.now()}`)} className="flex flex-col rounded-xl bg-white/[0.06] px-3 py-2 text-left hover:bg-white/[0.12]">
              <span className="text-[13px] text-text-primary">
                {pr.emoji} {pr.title}
              </span>
              <span className="text-[11px] text-text-muted">{MODE_LABEL[pr.mode].badge}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  const helpPanel = (
    <div className="flex flex-col gap-3 text-[13px] text-text-secondary">
      <div className="flex flex-col gap-1.5">
        <p className="text-text-primary">이렇게 해요</p>
        <p>① 💡 <b className="text-text-primary">생각을 던져요</b> — 물건이든 제도든. 손에 들리면 마을의 동네나 광장을 눌러 놓아요.</p>
        <p>② 🧑 <b className="text-text-primary">사람을 눌러요</b> — 내가(노란 옷 "나") 걸어가 말을 걸어요. 들어주고, 권하고, 부탁해요. 하루에 ⚡3번.</p>
        <p>③ ▶ <b className="text-text-primary">시간을 흘려요</b> — 사람들이 써 보고, 소문이 돌고, 반대하는 사람이 움직여요.</p>
        <p>④ 📓 <b className="text-text-primary">증명 노트</b>를 봐요 — 누구에게 통했고, 누가 손해 봤는지. 🪞로 "안 했다면"과 비교해요.</p>
        <p>⑤ 🧠 <b className="text-text-primary">들은 마음으로 생각을 고쳐요</b> — 사고확장기에서 고친 생각이 v2로 다시 마을에 들어가요.</p>
      </div>
      <div className="flex flex-col gap-1">
        <p className="text-text-primary">머리 위 표시</p>
        <p>👕 (생각의 그림) — 지금 쓰고 있는 사람 · ✕ — 거절한 사람</p>
        <p>❗ — 나를 찾아온 사람 (부탁·항의·고마움) · 😠 — 맞서는 사람</p>
        <p>💢 — 나쁜 소문을 듣고 의심하는 사람 · ♪ 기분 좋음 · … 힘듦</p>
        <p>빨간 점선 — 나쁜 소문이 오가는 중 · 초록 점선 — 좋은 소문</p>
      </div>
      <div className="flex flex-col gap-1">
        <p className="text-text-primary">위의 막대</p>
        <p>🍞 살림 · 🤝 이웃 관계 · 🕊️ 자유 · ❤️ 건강 — 마을 30명의 평균이에요.</p>
      </div>
    </div>
  );

  // --- 화면 ----------------------------------------------------------------------
  if (status !== "ready" || !town || !shown) {
    return (
      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#3f6b34] p-4">
        {status === "loading" ? (
          <p className="rounded-2xl bg-black/60 px-5 py-4 text-[14px] text-white">🔍 지금 생각을 마을로 가져가는 중…</p>
        ) : (
          <div className="flex max-h-[92%] w-full max-w-[460px] flex-col gap-3 overflow-y-auto rounded-[28px] bg-[#141414]/95 p-5">
            <p className="text-[18px] font-medium text-text-primary">🔍 증명 마을에 어떤 생각을 던질까요?</p>
            <p className="text-[12px] text-text-muted">30명이 사는 마을에서 그 생각이 받아들여지는지, 통하는지, 퍼지면 무슨 일이 생기는지 봐요.</p>
            {throwPanel}
            <button type="button" onClick={onClose} className="text-[12px] text-text-muted">
              닫기
            </button>
          </div>
        )}
      </div>
    );
  }

  const person = talk ? town.people[talk.id] : null;
  // 모임을 열면 어떻게 될지 — 지금 마음 그대로라면
  const expected = (() => {
    if (!th || th.mode !== "rule") return { yes: 0, no: 0 };
    const ad = town.people.filter((pp) => pp.age >= 18);
    const ops = ad.map((pp) => Math.max(-1, Math.min(1, appraise(pp, th).score + pp.opinion * 0.5)));
    return { yes: ops.filter((o) => o > 0.05).length, no: ops.filter((o) => o < -0.05).length };
  })();
  // 지금 할 일 — 상황에 맞는 다음 행동 하나
  const next: { text: string; cta?: string; run: () => void } | null = (() => {
    if (!th) return { text: "마을에 던질 생각을 골라요", cta: "💡 던지기", run: () => setSheet("throw") };
    const req = town.requests.find((r) => !r.done && !actions.some((a) => a.kind === "answer" && a.request === r.id));
    if (req) {
      const who = town.people[req.person];
      const kind = req.kind === "favor" ? "부탁이 있대요" : req.kind === "complaint" ? "항의하러 왔어요" : "고맙대요";
      return { text: `❗ ${who.name}(${who.job})이 찾아왔어요 — ${kind}`, cta: "대답하기", run: () => setTalk({ id: who.id, reply: null }) };
    }
    if (energy === 0) return { text: "오늘 기운을 다 썼어요. 시간을 흘려 내일로 가요", cta: "▶ 흘리기", run: () => setSpeed(1) };
    const doubter = town.people.find((pp) => pp.doubt > 0.12 && !pp.using && town.rumors.some((r) => !r.good && r.holders.includes(pp.id)));
    if (doubter) {
      const n = town.people.filter((pp) => pp.doubt > 0.12).length;
      return { text: `💢 나쁜 소문을 들은 사람 ${n}명 — ${doubter.name}부터 바로잡아요`, cta: "찾아가기", run: () => setTalk({ id: doubter.id, reply: null }) };
    }
    if (th.mode === "rule" && !town.enacted) {
      const undecided = town.people.filter((pp) => pp.age >= 18 && Math.abs(appraise(pp, th).score + pp.opinion * 0.5) <= 0.12).sort((a, b) => b.affinity - a.affinity)[0];
      if (expected.yes <= town.people.filter((pp) => pp.age >= 18).length / 2 && undecided)
        return { text: `🏛️ 아직 찬성이 과반이 아니에요(예상 ${expected.yes}명). 망설이는 ${undecided.name}을 설득해 봐요`, cta: "말 걸기", run: () => setTalk({ id: undecided.id, reply: null }) };
      return { text: "🏛️ 찬성이 충분해 보여요 — 광장 모임을 열어 보세요", run: () => undefined };
    }
    if (th.mode !== "rule" && town.people.filter((pp) => pp.using).length < 3) {
      const cand = town.people
        .filter((pp) => !pp.using && pp.age >= 13 && !pp.refusedFor)
        .sort((a, b) => appraise(b, th).score - appraise(a, th).score)[0];
      if (cand) return { text: `🙂 ${cand.name}(${cand.job})에게 ${th.title}을 권해 봐요 — 관심 있어 보여요`, cta: "말 걸기", run: () => setTalk({ id: cand.id, reply: null }) };
    }
    if (fragments.length >= 3) return { text: `🧠 들은 마음이 ${fragments.length}개 모였어요 — 생각을 고쳐 볼까요?`, cta: "보기", run: () => setSheet("frags") };
    if (town.placed && town.day - town.placed.day < 30) return { text: "▶ 시간을 흘려 사람들의 반응을 지켜봐요", cta: "⏩ 빠르게", run: () => setSpeed(4) };
    return { text: "📓 지금까지의 결과를 증명 노트에서 확인해요", cta: "노트", run: () => setSheet("note") };
  })();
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
      <div className="safe-top pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-col gap-1.5 bg-gradient-to-b from-black/80 via-black/50 to-transparent px-3 pb-6 pt-2">
        <div className="pointer-events-auto flex items-center gap-1.5">
          <button type="button" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white" aria-label="닫기">
            ←
          </button>
          <span className="flex-1 truncate text-[14px] font-medium text-white drop-shadow">
            🔍 증명 마을 · {mirror ? "🪞 안 했다면 · " : ""}
            {dayLabel(shown.day)}
          </span>
          <button type="button" onClick={() => setSheet("help")} className="flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-[15px] text-white" aria-label="도움말">
            ?
          </button>
        </div>

        {th && (
          <div className="pointer-events-auto flex items-center gap-2 rounded-2xl bg-black/55 px-3 py-2">
            <span className="text-[26px] leading-none">{th.emoji}</span>
            <span className="flex flex-1 flex-col">
              <span className="text-[14px] text-white">
                {th.title} <span className="text-[11px] text-white/60">v{th.version}</span>{" "}
                <span className="rounded-full bg-white/15 px-1.5 py-0.5 text-[10px] text-white/85">{MODE_LABEL[th.mode].badge}</span>
              </span>
              <span className="text-[11px] text-amber-100/90">
                {!town.placed
                  ? "손에 들고 있어요 — 놓을 곳을 눌러요"
                  : th.mode === "rule"
                    ? town.enacted
                      ? "✅ 시행 중이에요"
                      : `아직 시행 전 — ${MODE_LABEL.rule.how}`
                    : `👥 ${users}명이 쓰고 있어요 · ${MODE_LABEL[th.mode].how}`}
              </span>
            </span>
            <button type="button" onClick={() => setSheet("throw")} className="shrink-0 rounded-full bg-amber-300 px-3 py-1.5 text-[12px] font-medium text-black">
              💡 다른 생각
            </button>
          </div>
        )}

        <div className="pointer-events-auto flex items-center gap-1">
          <span className="mr-0.5 text-[11px] text-white/70">시간</span>
          {(
            [
              [0, "⏸ 멈춤"],
              [1, "▶ 보통"],
              [4, "⏩ 빠르게"],
            ] as const
          ).map(([sp, label]) => (
            <button
              key={sp}
              type="button"
              onClick={() => setSpeed(sp)}
              className={`rounded-full px-2.5 py-1 text-[11px] ${speed === sp ? "bg-white text-black" : "bg-black/45 text-white"}`}
            >
              {label}
            </button>
          ))}
          <button type="button" onClick={() => advance(30)} disabled={busy} className="rounded-full bg-black/45 px-2.5 py-1 text-[11px] text-white disabled:opacity-40">
            ⏭ 한 달 건너뛰기
          </button>
          <span className="ml-auto rounded-full bg-black/45 px-2 py-1 text-[11px] text-amber-200" title="하루에 할 수 있는 일">
            오늘 {"⚡".repeat(energy)}
            {"·".repeat(ENERGY - energy)}
          </span>
        </div>

        {R && (
          <div className="grid grid-cols-4 gap-1.5">
            {(
              [
                ["living", "🍞", "살림"],
                ["trust", "🤝", "이웃 관계"],
                ["freedom", "🕊️", "자유"],
                ["health", "❤️", "건강"],
              ] as const
            ).map(([k, icon, label]) => (
              <div key={k} className="flex flex-col gap-0.5 rounded-lg bg-black/45 px-2 py-1">
                <span className="truncate text-[10px] text-white/85">
                  {icon} {label} <b className="text-white">{Math.round(R[k])}</b>
                </span>
                <div className="h-1 overflow-hidden rounded-full bg-white/15">
                  <div className="h-full bg-emerald-400 transition-all duration-700" style={{ width: `${R[k]}%` }} />
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="pointer-events-auto flex flex-wrap items-center gap-1">
          {town.opponent !== null && town.anger > 0.15 && (
            <button
              type="button"
              onClick={() => setTalk({ id: town.opponent!, reply: null })}
              className="rounded-full bg-red-500/45 px-2.5 py-1 text-[11px] text-white"
            >
              😠 {town.people[town.opponent].name}({town.people[town.opponent].job})이 반대 중 {"▮".repeat(Math.ceil(town.anger * 4))}
            </button>
          )}
          {revising && <span className="pv-in rounded-full bg-amber-500/60 px-2 py-1 text-[11px] text-white">✨ 생각 고치는 중…</span>}
        </div>
        {toasts[0] && (
          <div key={toasts[0].id} className="pv-in mx-auto mt-1 max-w-[92%] rounded-2xl bg-black/75 px-3 py-2 text-[12px] text-white">
            {toasts[0].text}
          </div>
        )}
      </div>

      {/* 아래: 지금 할 일 + 버튼 */}
      {!talk && !sheet && (
        <div className="safe-bottom absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 bg-gradient-to-t from-black/85 via-black/55 to-transparent px-3 pb-3 pt-10">
          {placing ? (
            <div className="flex items-center gap-2 rounded-2xl bg-amber-300/20 px-3 py-2.5 ring-1 ring-amber-300/50">
              <p className="flex-1 text-[13px] text-white">
                🖐 {th?.emoji} {th?.title}을(를) 놓을 곳을 눌러요 — {th?.mode === "rule" ? "가운데 광장" : "빛나는 동네나 가운데 광장"}
              </p>
              {town.placed && (
                <button type="button" onClick={() => setPlacing(false)} className="rounded-full bg-white/15 px-3 py-1.5 text-[12px] text-white">
                  취소
                </button>
              )}
            </div>
          ) : (
            <>
              {next && !mirror && (
                <button
                  type="button"
                  onClick={next.run}
                  className="pv-in flex items-center gap-2 rounded-2xl bg-amber-300/20 px-3 py-2.5 text-left ring-1 ring-amber-300/50"
                >
                  <span className="text-[11px] text-amber-200">지금 할 일</span>
                  <span className="flex-1 text-[13px] text-white">{next.text}</span>
                  {next.cta && <span className="shrink-0 rounded-full bg-amber-300 px-2.5 py-1 text-[11px] font-medium text-black">{next.cta}</span>}
                </button>
              )}
              {mirror && (
                <p className="rounded-2xl bg-indigo-400/25 px-3 py-2 text-center text-[12px] text-white">
                  🪞 지금 보는 건 이 생각이 <b>없었다면</b>의 마을이에요. 막대와 사람들을 지금 마을과 비교해 보세요.
                </p>
              )}
              <div className="grid grid-cols-3 gap-2">
                <button type="button" onClick={() => setSheet("frags")} className="flex flex-col items-center rounded-2xl bg-black/60 py-2 text-white">
                  <span className="text-[13px]">🧠 들은 마음 {fragments.length}</span>
                  <span className="text-[10px] text-white/55">생각 고칠 재료</span>
                </button>
                <button type="button" onClick={() => setMirror((m) => !m)} className={`flex flex-col items-center rounded-2xl py-2 ${mirror ? "bg-indigo-300 text-black" : "bg-black/60 text-white"}`}>
                  <span className="text-[13px]">🪞 {mirror ? "지금 마을로" : "안 했다면"}</span>
                  <span className={`text-[10px] ${mirror ? "text-black/60" : "text-white/55"}`}>비교해 보기</span>
                </button>
                <button type="button" onClick={() => setSheet("note")} className="flex flex-col items-center rounded-2xl bg-white py-2 text-black">
                  <span className="text-[13px] font-medium">📓 증명 노트</span>
                  <span className="text-[10px] text-black/55">결과 정리</span>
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
                  🏛️ 광장 모임 열기 (⚡2) — 찬성 예상 {expected.yes} · 반대 {expected.no}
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

      {sheet === "throw" && (
        <div className="absolute inset-0 z-30 flex items-end" onClick={() => setSheet(null)}>
          <div className="safe-bottom pv-up max-h-[82%] w-full overflow-y-auto rounded-t-[28px] bg-[#141414]/95 p-4" onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto flex max-w-[560px] flex-col gap-2">
              <p className="text-[15px] font-medium text-text-primary">💡 다른 생각 던지기</p>
              <p className="text-[11px] text-text-muted">생각마다 마을이 따로 저장돼요. 언제든 돌아와 이어서 볼 수 있어요.</p>
              {throwPanel}
            </div>
          </div>
        </div>
      )}

      {sheet === "help" && (
        <div className="absolute inset-0 z-30 flex items-end" onClick={() => setSheet(null)}>
          <div className="safe-bottom pv-up max-h-[82%] w-full overflow-y-auto rounded-t-[28px] bg-[#141414]/95 p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto flex max-w-[560px] flex-col gap-3">
              <p className="text-[16px] font-medium text-text-primary">🔍 증명 마을 — 하는 법</p>
              {helpPanel}
              <button type="button" onClick={() => setSheet(null)} className="rounded-full bg-white py-3 text-[14px] font-medium text-black">
                알겠어요
              </button>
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
                onClick={() => setSheet("throw")}
                className="rounded-2xl bg-white/[0.06] px-4 py-3 text-left text-[14px] text-text-primary"
              >
                💡 다른 생각 던지기 · 던진 생각 이어 보기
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
