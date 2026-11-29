"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useIdea } from "../state/IdeaContext";
import { apiPath } from "@/lib/apiPath";
import {
  FAMILIES,
  NO_RULES,
  PRIM_EFFECT_LABEL,
  PRIM_SHOCKS,
  makeTribe,
  simulatePrimitive,
  type PrimCitizen,
  type PrimEffectKey,
  type PrimResult,
  type Rules,
} from "@/lib/sim/primitive";
import {
  PRIM_YEARS,
  availableCards,
  describePrim,
  detectPrim,
  fedAt,
  happyAt,
  nextPrimShock,
  normalizePrimCard,
  primCardFromInvented,
  primDefeat,
  primGoals,
  stanceAtY,
  topPrimCrisis,
  type PrimCrisis,
  type PrimInventedData,
  type RuleCard,
} from "@/lib/sim/primitiveGame";
import { VALUE_LENSES, type ValueLens } from "@/lib/sim/societyGame";
import type { IncomingIdea } from "@/lib/sim/societyCrisis";
import Village2D, { type CenterMood, type CivicView, type VillageStatus, type ZoneMood } from "./Village2D";

// 🌱 처음부터 — 빈 섬에 도착한 20명. 무지의 베일 뒤에서 규칙을 정하고, 무작위로
// 한 사람으로 태어나 내가 만든 사회를 산다. 마을이 화면 전체, 선택은 위에 얹힌다.

const SEASONS = [
  { name: "봄", tint: "rgba(255,190,220,0.10)" },
  { name: "여름", tint: "rgba(255,235,120,0.08)" },
  { name: "가을", tint: "rgba(255,140,50,0.14)" },
  { name: "겨울", tint: "rgba(170,205,255,0.20)" },
];
const LEVEL_ICON = { warn: "🟠", erupt: "🔴", good: "🎉" } as const;
const AGE_ICON = { child: "👶", adult: "🧑", elder: "👴" } as const;
const pctS = (x: number) => `${Math.round(x * 100)}%`;
const TARGET_LABEL = { all: "모두", weak: "아이·노인·아픈 사람", hungry: "굶주린 사람", adults: "일하는 어른" } as const;

type Toast = { id: number; icon: string; text: string };
type Sheet = "decide" | "crisis" | "report" | "zone" | "detail" | "menu" | null;

function traits(p: { age: "child" | "adult" | "elder"; strength: number; skill: number; frail: boolean }) {
  const t: string[] = [AGE_ICON[p.age]];
  if (p.age === "adult" && p.strength >= 0.75) t.push("💪");
  if (p.skill >= 0.7) t.push("🛠️");
  if (p.frail) t.push("🤒");
  return t.join("");
}
function traitText(p: { age: "child" | "adult" | "elder"; strength: number; skill: number; frail: boolean; family: number }) {
  const t = [FAMILIES[p.family], p.age === "child" ? "아이" : p.age === "elder" ? "노인" : "어른"];
  if (p.age === "adult" && p.strength >= 0.75) t.push("힘센 사냥꾼");
  if (p.skill >= 0.7) t.push("솜씨 좋음");
  if (p.frail) t.push("몸이 약함");
  return t.join(", ");
}

function voiceOf(p: PrimCitizen, y: number): string {
  if (p.diedYear !== null && p.diedYear <= y) return p.diedYear === y ? "(올해 세상을 떠났어요)" : "(이미 세상을 떠났어요)";
  if (p.exiledYear !== null && p.exiledYear <= y) return p.exiledYear === y ? "도둑질로 마을에서 쫓겨났어요…" : "(마을을 떠났어요)";
  if (p.bornYear === y) return "응애! 막 태어났어요.";
  const fed = fedAt(p, y) ?? 1;
  const h = happyAt(p, y) ?? 0.5;
  if (p.stole.includes(y)) return "너무 배고파서… 남의 것에 손을 댔어요.";
  if (p.sick.includes(y)) return "몸이 아파요. 누가 돌봐줬으면.";
  if (fed < 0.7) return "배가 고파요. 우리 가족 몫이 모자라요.";
  if (h > 0.8) return "배부르고, 서로 믿을 수 있어서 좋아요.";
  if (stanceAtY(p, y) === "oppose") return "열심히 해도 내 몫이 공정하지 않은 것 같아요.";
  return "그럭저럭 지내요.";
}

function SheetBox({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 z-30 flex items-end" onClick={onClose}>
      <div
        className="safe-bottom pg-up max-h-[74%] w-full overflow-y-auto rounded-t-[28px] bg-[#141414]/95 p-4 backdrop-blur"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto flex max-w-[560px] flex-col gap-2">
          <div className="mx-auto mb-1 h-1 w-10 rounded-full bg-white/20" />
          <p className="text-[15px] font-medium text-text-primary">{title}</p>
          {children}
        </div>
      </div>
    </div>
  );
}

export default function PrimitiveGame({
  onExit,
  onClose,
  onInvent,
  incoming = null,
  onIncomingDone,
}: {
  onExit?: () => void;
  onClose?: () => void;
  onInvent?: (q: { crisisTitle: string; problem: string; origin?: "society" | "market" | "primitive" }) => void;
  incoming?: IncomingIdea | null;
  onIncomingDone?: () => void;
}) {
  const { apiHeaders } = useIdea();
  const tribe = useMemo(() => makeTribe(), []);
  const [phase, setPhase] = useState<"veil" | "value" | "born" | "play" | "end">("veil");
  const [lens, setLens] = useState<ValueLens>("rawls");
  const [schedule, setSchedule] = useState<Rules[]>([]);
  const [rules, setRules] = useState<Rules>(NO_RULES);
  const [log, setLog] = useState<{ year: number; title: string }[]>([]);
  const [responded, setResponded] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [zone, setZone] = useState<number | "center" | null>(null);
  const [season, setSeason] = useState<number | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [pendingEnd, setPendingEnd] = useState(false);
  const [defeat, setDefeat] = useState<{ title: string; text: string } | null>(null);
  const [meId, setMeId] = useState<number>(0);
  const [deck, setDeck] = useState<PrimInventedData[]>([]);
  const [translating, setTranslating] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ card: RuleCard; source: "crisis" | "decide" } | null>(null);
  const [name, setName] = useState("");
  const toastId = useRef(0);
  const pushToast = (icon: string, text: string) => setToasts((t) => [...t, { id: ++toastId.current, icon, text }]);

  useEffect(() => {
    if (toasts.length === 0 || season !== null) return;
    const id = window.setTimeout(() => setToasts((t) => t.slice(1)), 2400);
    return () => window.clearTimeout(id);
  }, [toasts, season]);

  // 사고확장기에서 돌아온 규칙 아이디어 → 부품 번역
  useEffect(() => {
    if (!incoming) return;
    let alive = true;
    setTranslating(incoming.title);
    fetch(apiPath("/api/society-card"), {
      method: "POST",
      headers: apiHeaders(),
      body: JSON.stringify({
        engine: "primitive",
        idea: { title: incoming.title, summary: incoming.summary },
        crisis: incoming.crisisTitle,
        problem: incoming.problem,
      }),
    })
      .then(async (res) => {
        const data = (await res.json()) as { card?: unknown; error?: string };
        if (!res.ok || !data.card) throw new Error(data.error ?? `요청 실패 (${res.status})`);
        if (!alive) return;
        // 서버가 이미 정규화했지만, 클라이언트에서도 한 번 더 범위를 지킨다
        const card = normalizePrimCard(data.card, incoming.title);
        setDeck((d) => [...d, card]);
        pushToast(card.emoji, `새 규칙 「${card.title}」 — 다음 결정 때 쓸 수 있어요`);
      })
      .catch((e) => alive && pushToast("⚠️", `번역 실패: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => {
        if (alive) setTranslating(null);
        onIncomingDone?.();
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming]);

  const opening = useMemo(() => simulatePrimitive([NO_RULES], 1, { tribe }), [tribe]);
  const result = useMemo(
    () => (schedule.length > 0 ? simulatePrimitive(schedule, schedule.length, { tribe }) : null),
    [schedule, tribe],
  );
  const played = schedule.length;
  const year = played + 1;
  const view = result ?? opening;
  const lastRules = schedule[schedule.length - 1] ?? NO_RULES;
  const crises = useMemo<PrimCrisis[]>(() => (result ? detectPrim(result, played, lastRules) : []), [result, played, lastRules]);
  const crisis = topPrimCrisis(crises);
  const needCrisis = Boolean(crisis) && !responded;
  const goals = useMemo(() => (result ? primGoals(result, lens, lastRules) : null), [result, lens, lastRules]);
  const S = result?.stats[played - 1];
  const shock = nextPrimShock(year);
  const busy = season !== null;
  const me = view.people[meId];

  const deckCards = deck.map((d, i) => primCardFromInvented(d, i));

  // --- 한 해 보내기 ---------------------------------------------------------------
  const runYear = (nextRules: Rules) => {
    const next = [...schedule, nextRules];
    const wasFarming = lastRules.farming;
    setSchedule(next);
    setResponded(false);
    setSheet(null);
    const r = simulatePrimitive(next, next.length, { tribe });
    const y = next.length;
    const d = y >= 3 ? primDefeat(r) : null;
    setSeason(0);
    let k = 0;
    const tick = window.setInterval(() => {
      k++;
      if (k < SEASONS.length) {
        setSeason(k);
        return;
      }
      window.clearInterval(tick);
      setSeason(null);
      const St = r.stats[y - 1];
      const hit = PRIM_SHOCKS.find((s) => s.year === y);
      if (hit) pushToast("🌦️", hit.name);
      if (!wasFarming && nextRules.farming) {
        pushToast("🌾", "부족 농경 사회가 됐어요 — 땅과 비축이 새 문제를 만들어요");
        // 새 시대, 다시 태어나기 — 무지의 베일
        const living = r.people.filter((p) => p.diedYear === null && p.exiledYear === null);
        const pick = living[Math.floor(Math.random() * living.length)];
        if (pick) {
          setMeId(pick.id);
          pushToast("🔁", `새 시대, 당신은 ${pick.name}(${traitText(pick)})로 다시 태어났어요`);
        }
      }
      for (const c of detectPrim(r, y, nextRules).slice(0, 4)) pushToast(LEVEL_ICON[c.level], `${c.title} · ${c.cause}`);
      if (St.deaths > 0) pushToast("🕯️", `${St.deaths}명이 세상을 떠났어요`);
      if (St.births > 0) pushToast("👶", `${St.births}명이 태어났어요`);
      for (const pr of nextRules.programs) {
        const n = r.people.filter((p) => p.joined.some((j) => j.year === y && j.id === pr.id)).length;
        pushToast(pr.emoji, `${pr.name}에 ${n}명이 함께했어요`);
      }
      const mine = r.people[meId];
      if (mine) pushToast("★", `${mine.name}: “${voiceOf(mine, y)}”`);
      if (d) setDefeat(d);
      if (d || y >= PRIM_YEARS) setPendingEnd(true);
    }, 650);
  };

  useEffect(() => {
    if (pendingEnd && toasts.length === 0 && season === null) {
      setPendingEnd(false);
      setPhase("end");
      setSheet(null);
    }
  }, [pendingEnd, toasts, season]);

  const choose = (card: RuleCard, source: "crisis" | "decide") => {
    const to = card.apply(rules);
    setLog((l) => [...l, { year, title: source === "crisis" && crisis ? `${crisis.title} → ${card.title}` : card.title }]);
    setRules(to);
    if (source === "crisis") {
      setResponded(true);
      setSheet(null);
      pushToast(card.emoji, `새 규칙: ${card.title}`);
    } else runYear(to);
  };

  // 1년 뒤 예상
  const sim1 = (r: Rules) => simulatePrimitive([...schedule, r], played + 1, { tribe });
  const previewFx = (c: RuleCard) => {
    const a = sim1(c.apply(rules)).stats[played];
    const b = sim1(rules).stats[played];
    return [
      { k: "🍖", d: a.food - b.food, good: 1, unit: "" },
      { k: "😊", d: (a.happiness - b.happiness) * 100, good: 1, unit: "" },
      { k: "🤝", d: (a.trust - b.trust) * 100, good: 1, unit: "" },
      { k: "😣", d: a.hungry - b.hungry, good: -1, unit: "" },
    ].filter((x) => Math.abs(x.d) >= 0.5);
  };

  // 미리보기 — 가족별 행복 차이로 동네를 칠한다
  const previewTint = useMemo(() => {
    if (!preview) return null;
    const a = sim1(preview.card.apply(rules));
    const b = sim1(rules);
    const out: Record<number, string> = {};
    FAMILIES.forEach((_, f) => {
      const avg = (r: PrimResult) => {
        const g = r.people.filter((p) => p.family === f && happyAt(p, played + 1) !== undefined);
        return g.reduce((s, p) => s + (happyAt(p, played + 1) ?? 0), 0) / Math.max(1, g.length);
      };
      const d = avg(a) - avg(b);
      if (Math.abs(d) < 0.004) return;
      const al = Math.min(0.5, 0.12 + Math.abs(d) * 8);
      out[f] = d > 0 ? `rgba(75,224,138,${al})` : `rgba(255,90,90,${al})`;
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview]);

  // --- 마을 어댑터 ---------------------------------------------------------------
  const vy = view.years;
  const nPeople = view.people.length;
  const people = useMemo(
    () => view.people.map((p) => ({ id: p.id, segment: FAMILIES[p.family] })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nPeople],
  );
  const events = useMemo(() => {
    const ev: { tick: number; personId: number; bubble: string }[] = [];
    for (const p of view.people) {
      for (const y of p.stole) ev.push({ tick: y, personId: p.id, bubble: "배고파서…" });
      for (const y of p.sick) ev.push({ tick: y, personId: p.id, bubble: "아파…" });
      if (p.bornYear) ev.push({ tick: p.bornYear, personId: p.id, bubble: "응애!" });
      if (p.exiledYear) ev.push({ tick: p.exiledYear, personId: p.id, bubble: "쫓겨나…" });
    }
    return ev;
  }, [view]);
  const statusAt = useCallback(
    (id: number, y: number): VillageStatus => {
      const p = view.people[id];
      if (!p) return { icon: null };
      if ((p.diedYear !== null && p.diedYear <= y) || (p.exiledYear !== null && p.exiledYear <= y)) return { icon: null, gone: true };
      const fed = fedAt(p, y) ?? 1;
      const faded = fed < 0.75;
      if (id === meId) return { icon: "★", iconColor: "#ffd84b", faded };
      const j = p.joined.find((x) => x.year === y);
      if (j) return { icon: lastRules.programs.find((pr) => pr.id === j.id)?.emoji ?? "🧪", faded };
      if (p.stole.includes(y)) return { icon: "!", iconColor: "#ff5a5a", faded };
      const st = stanceAtY(p, y);
      if (st === "support") return { icon: "+", iconColor: "#4be08a", faded };
      if (st === "oppose") return { icon: "−", iconColor: "#ff5a5a", faded };
      return { icon: null, faded };
    },
    [view, meId, lastRules],
  );
  const visitsAt = useCallback(
    (id: number, y: number) => {
      const p = view.people[id];
      // 장로 회의가 있으면 불만인 사람이 모닥불로 모인다
      return Boolean(p && lastRules.council && stanceAtY(p, y) === "oppose");
    },
    [view, lastRules],
  );
  const markers = useMemo(() => {
    const m: Record<number, string> = {};
    for (const c of crises) if (c.family !== null) m[c.family] = c.level === "erupt" && !(responded && crisis?.key === c.key) ? "🔴" : c.level === "warn" ? "🟠" : m[c.family];
    return m;
  }, [crises, responded, crisis]);
  const zoneMood = useCallback(
    (i: number, y: number): ZoneMood => {
      const mem = view.people.filter((p) => p.family === i && fedAt(p, y) !== undefined && (p.diedYear === null || p.diedYear > y));
      const hungry = mem.filter((p) => (fedAt(p, y) ?? 1) < 0.8).length / Math.max(1, mem.length);
      const mood: ZoneMood = { dark: hungry >= 0.5 ? 1 : hungry >= 0.3 ? 0.5 : 0 };
      if (hungry >= 0.5) Object.assign(mood, { sign: "굶주림", signColor: "#555a70" });
      if (phase === "play" && !preview && markers[i]) Object.assign(mood, { marker: markers[i], highlight: true });
      if (previewTint?.[i]) mood.tint = previewTint[i];
      return mood;
    },
    [view, markers, preview, previewTint, phase],
  );
  const centerMood = useCallback(
    (y: number): CenterMood => {
      const St = view.stats[y - 1];
      if (!St) return {};
      return {
        treasury: Math.max(0, Math.min(1, St.stock / Math.max(1, St.alive * 2))),
        festival: St.births >= 2 || St.trust >= 0.85,
        notice: St.steals >= 3 ? "도둑질" : St.conflicts >= 4 ? "다툼" : undefined,
      };
    },
    [view],
  );
  const shownRules = preview ? preview.card.apply(rules) : phase === "play" ? rules : NO_RULES;
  const civic = useMemo<CivicView>(() => {
    const r = shownRules;
    const flows: CivicView["flows"] = [];
    if (r.share !== "family") FAMILIES.forEach((_, f) => flows.push({ from: f, to: "center", color: "#c98b4a", amount: 0.6 }));
    if (r.share === "need") flows.push({ from: "center", to: 3, color: "#8fd3ff", amount: 0.8 });
    if (r.share === "equal") FAMILIES.forEach((_, f) => flows.push({ from: "center", to: f, color: "#c98b4a", amount: 0.4 }));
    if (r.chief) FAMILIES.forEach((_, f) => flows.push({ from: f, to: "center", color: "#ffd84b", amount: 0.35 }));
    return {
      buildings: [
        { emoji: "🏚️", level: r.storage ? 2 : 0 },
        { emoji: "🔥", level: r.council ? 2 : 0 },
        { emoji: "⛓️", level: r.punish ? 2 : 0 },
        { emoji: "🌾", level: r.farming ? 3 : 0 },
        { emoji: r.land === "family" ? "🚧" : "🌳", level: r.farming ? 2 : 0 },
        { emoji: "👑", level: r.chief ? 3 : 0 },
        ...r.programs.slice(0, 6).map((p) => ({ emoji: p.emoji, level: 2 })),
      ],
      flows,
      flags: 0,
      stalls: 0,
      wall: 0,
      net: null,
    };
  }, [shownRules]);

  // --- 사고확장으로 -----------------------------------------------------------------
  const problemText = (focus: string) => {
    const parts = [`[원시 마을 · ${lastRules.farming ? "부족 농경" : "수렵채집"}]`, focus];
    if (S) parts.push(`${played}년차, ${S.alive}명, 비축 식량 ${Math.round(S.stock)}, 신뢰 ${pctS(S.trust)}, 굶주린 사람 ${S.hungry}명.`);
    parts.push(`지금 규칙: ${describePrim(lastRules)}. 돈도 국가도 없는 20여 명의 무리예요.`);
    parts.push(`좋은 사회의 기준은 "${VALUE_LENSES.find((l) => l.key === lens)!.title}". 이 문제를 풀 새로운 규칙이나 관습은?`);
    return parts.join(" ");
  };
  const invent = (title: string, focus: string) => onInvent?.({ origin: "primitive", crisisTitle: title, problem: problemText(focus) });

  const cardView = (c: RuleCard, source: "crisis" | "decide", inv?: { d: PrimInventedData; i: number }) => {
    if (inv && inv.d.tier === 3) {
      return (
        <div key={c.id} className="flex gap-3 rounded-2xl border border-dashed border-white/15 px-3 py-3 opacity-80">
          <span className="text-[24px]">🔬</span>
          <span className="flex flex-col gap-1 text-[12px]">
            <span className="text-[14px] text-text-primary">{c.title}</span>
            <span className="text-amber-200/80">아직 이 마을 엔진으로 시험할 수 없어요{c.unmodeled ? ` — ${c.unmodeled}` : ""}</span>
          </span>
        </div>
      );
    }
    const fx = c.id !== "hold" ? previewFx(c) : [];
    return (
      <div key={c.id} className="flex flex-col gap-1">
        <div
          className={`flex items-stretch rounded-2xl ${c.kind === "invented" ? "bg-amber-300/10 ring-1 ring-amber-300/30" : "bg-white/[0.06]"}`}
        >
          <button
            type="button"
            onClick={() => choose(c, source)}
            className="flex flex-1 items-start gap-3 rounded-2xl px-3 py-3 text-left hover:bg-white/[0.08]"
          >
            <span className="text-[26px] leading-none">{c.emoji}</span>
            <span className="flex flex-1 flex-col gap-1">
              <span className="text-[14px] text-text-primary">{c.title}</span>
              <span className="line-clamp-2 text-[11px] leading-snug text-text-muted">{c.desc}</span>
              {c.unmodeled && <span className="text-[11px] text-amber-200/80">⚠ 엔진이 모르는 효과: {c.unmodeled}</span>}
              {c.id !== "hold" && (
                <span className="flex flex-wrap gap-1 text-[12px]">
                  {fx.length === 0 ? (
                    <span className="text-text-muted">큰 변화 없음</span>
                  ) : (
                    fx.map((x) => (
                      <span
                        key={x.k}
                        className={`rounded-full px-1.5 ${x.d * x.good > 0 ? "bg-emerald-400/15 text-emerald-300" : "bg-red-400/15 text-red-300"}`}
                      >
                        {x.k}
                        {x.d > 0 ? "↑" : "↓"}
                      </span>
                    ))
                  )}
                </span>
              )}
            </span>
          </button>
          {c.id !== "hold" && (
            <button
              type="button"
              onClick={() => {
                setPreview({ card: c, source });
                setSheet(null);
              }}
              className="flex w-12 shrink-0 flex-col items-center justify-center rounded-r-2xl border-l border-white/[0.06] text-[16px] text-text-muted"
            >
              👁<span className="text-[9px]">미리보기</span>
            </button>
          )}
        </div>
        {inv?.d.program && (
          <div className="flex flex-col gap-1 rounded-xl bg-white/[0.03] px-3 py-2 text-[11px] text-text-muted">
            <span>
              대상: {TARGET_LABEL[inv.d.program.target]} · 따르는 사람 약 {Math.round(inv.d.program.join * 100)}% · 1명당 식량{" "}
              {inv.d.program.cost}
            </span>
            <span>
              효과:{" "}
              {(Object.entries(inv.d.program.effects) as [PrimEffectKey, number][])
                .map(([k, v]) => `${PRIM_EFFECT_LABEL[k]}${v > 0 ? "↑" : "↓"}${inv.d.program!.hypothesis.includes(k) ? "⚠" : ""}`)
                .join(" · ")}
            </span>
            {inv.d.tier === 2 && (
              <span className="flex items-center gap-1">
                <span className="text-amber-200/80">⚠ 가정의 세기</span>
                {[
                  { v: 0.5, l: "약" },
                  { v: 1, l: "보통" },
                  { v: 1.5, l: "강" },
                ].map((o) => (
                  <button
                    key={o.v}
                    type="button"
                    onClick={() => setDeck((dk) => dk.map((x, j) => (j === inv.i ? { ...x, strength: o.v } : x)))}
                    className={`rounded-full px-2 py-0.5 ${inv.d.strength === o.v ? "bg-amber-300/30 text-amber-100" : "bg-white/[0.06]"}`}
                  >
                    {o.l}
                  </button>
                ))}
              </span>
            )}
          </div>
        )}
      </div>
    );
  };
  const inventRow = (title: string, focus: string) =>
    onInvent ? (
      <button
        type="button"
        onClick={() => invent(title, focus)}
        className="rounded-2xl border border-dashed border-amber-300/40 px-4 py-3 text-left text-[13px] text-amber-200 hover:bg-amber-300/10"
      >
        💡 새 규칙 발명하기 — 사고확장기에서 생각해보기
        <span className="block text-[11px] text-text-muted">마을은 멈춰 있어요. 아이디어를 들고 오면 규칙 카드가 돼요.</span>
      </button>
    ) : null;

  const lensInfo = VALUE_LENSES.find((l) => l.key === lens)!;

  return (
    <div className="fixed inset-0 z-[60] overflow-hidden bg-[#3f6b34]">
      <style>{`
        @keyframes pg-up { from { transform: translateY(100%) } to { transform: none } }
        @keyframes pg-in { from { opacity: 0; transform: translateY(-8px) } to { opacity: 1; transform: none } }
        @keyframes pg-pop { from { opacity: 0; transform: scale(.94) } to { opacity: 1; transform: none } }
        .pg-up { animation: pg-up .25s ease-out } .pg-in { animation: pg-in .25s ease-out } .pg-pop { animation: pg-pop .3s ease-out }
      `}</style>

      <Village2D
        people={people}
        segments={FAMILIES}
        ticks={vy}
        tickUnit="년차"
        centerName="모닥불 광장"
        center="hall"
        statusAt={statusAt}
        visitsAt={visitsAt}
        events={events}
        legend={() => []}
        priorityIds={[meId]}
        onPick={(id) => {
          if (phase !== "play" || busy) return;
          setZone(view.people[id]?.family ?? null);
          setSheet("zone");
        }}
        live
        fill
        tint={season !== null ? SEASONS[season].tint : null}
        zoneMood={zoneMood}
        centerMood={centerMood}
        civic={civic}
        centerMarker={phase === "play" && needCrisis && crisis && crisis.family === null && !preview ? "🔴" : null}
        onZoneTap={(z) => {
          if (phase !== "play" || busy || preview) return;
          if (crisis && needCrisis && ((crisis.family === null && z === "center") || crisis.family === z)) {
            setSheet("crisis");
            return;
          }
          if (z === "civic") {
            setSheet("report");
            return;
          }
          setZone(z);
          setSheet("zone");
        }}
      />

      {/* HUD */}
      <div className="safe-top pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-col gap-1.5 bg-gradient-to-b from-black/70 to-transparent px-3 pb-6 pt-2">
        <div className="pointer-events-auto flex items-center gap-2">
          <button type="button" onClick={() => setSheet("menu")} className="flex h-8 w-8 items-center justify-center rounded-full bg-black/40 text-[15px] text-white">
            ≡
          </button>
          <span className="flex-1 text-[15px] font-medium text-white drop-shadow">
            🌱 {lastRules.farming ? "부족 농경" : "수렵채집"} ·{" "}
            {busy ? `${year - 1}년차 ${SEASONS[season!].name}` : played === 0 ? "도착한 날" : `${played}년차 겨울`}
            <span className="text-[12px] text-white/60"> / {PRIM_YEARS}년</span>
          </span>
          {S && <span className="rounded-full bg-black/40 px-2 py-1 text-[11px] text-white/80">👥 {S.alive}명</span>}
        </div>
        {goals && (
          <div className="grid grid-cols-4 gap-1.5">
            {goals.map((g) => (
              <div key={g.key} className="flex flex-col gap-0.5 rounded-lg bg-black/45 px-2 py-1.5">
                <span className="flex justify-between text-[10px]">
                  <span className="text-white/80">{g.label}</span>
                  <span className={g.ok ? "text-emerald-300" : "text-red-300"}>{g.ok ? "✓" : "✗"}</span>
                </span>
                <span key={g.now} className="pg-in truncate text-[10px] text-white">
                  {g.now}
                </span>
              </div>
            ))}
          </div>
        )}
        {phase === "play" && !busy && shock && (
          <div className="pg-in animate-pulse self-start rounded-full bg-red-500/70 px-3 py-1 text-[11px] text-white">
            내년({year}년차) 🌦️ {shock.name}
          </div>
        )}
        {toasts[0] && !busy && (
          <button
            key={toasts[0].id}
            type="button"
            onClick={() => setToasts((t) => t.slice(1))}
            className="pg-in pointer-events-auto mx-auto mt-1 flex max-w-[92%] items-start gap-2 rounded-2xl bg-black/75 px-3 py-2 text-left text-[12px] text-white shadow-lg"
          >
            <span>{toasts[0].icon}</span>
            <span className="flex-1">{toasts[0].text}</span>
            {toasts.length > 1 && <span className="text-white/50">+{toasts.length - 1}</span>}
          </button>
        )}
        {translating && (
          <div className="pg-in mx-auto rounded-full bg-amber-500/60 px-3 py-1 text-[11px] text-white">🧪 「{translating}」 규칙으로 번역하는 중…</div>
        )}
      </div>

      {/* 미리보기 배너 */}
      {preview && (
        <div className="safe-bottom absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 bg-gradient-to-t from-black/85 to-transparent px-3 pb-3 pt-10">
          <p className="text-center text-[13px] text-white">
            {preview.card.emoji} {preview.card.title}을(를) 하면 — <span className="text-emerald-300">초록 가족은 나아지고</span>,{" "}
            <span className="text-red-300">빨간 가족은 힘들어져요</span>
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setPreview(null);
                setSheet(preview.source === "crisis" ? "crisis" : "decide");
              }}
              className="flex-1 rounded-full bg-white/[0.15] py-3 text-[14px] text-white"
            >
              다시 고르기
            </button>
            <button
              type="button"
              onClick={() => {
                const p = preview;
                setPreview(null);
                choose(p.card, p.source);
              }}
              className="flex-1 rounded-full bg-white py-3 text-[14px] font-medium text-black"
            >
              이걸로 결정
            </button>
          </div>
        </div>
      )}

      {/* 아래 버튼 */}
      {phase === "play" && !preview && (
        <div className="safe-bottom absolute inset-x-0 bottom-0 z-20 flex items-center gap-2 bg-gradient-to-t from-black/70 to-transparent px-3 pb-3 pt-8">
          <button type="button" onClick={() => setSheet("report")} className="flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-[18px]">
            🗂️
          </button>
          {onInvent && (
            <button
              type="button"
              onClick={() =>
                invent(
                  crisis && needCrisis ? crisis.title : `${played}년차 규칙`,
                  crisis && needCrisis ? `${crisis.title}: ${crisis.cause}.` : "이 무리가 더 잘 살 수 있는 새 규칙은?",
                )
              }
              className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-400/30 text-[18px]"
            >
              💡
            </button>
          )}
          {deck.length > 0 && <span className="rounded-full bg-black/50 px-2 py-1 text-[11px] text-amber-200">🧪 {deck.length}</span>}
          <div className="flex-1" />
          {needCrisis && crisis ? (
            <button type="button" disabled={busy} onClick={() => setSheet("crisis")} className="animate-pulse rounded-full bg-red-500/90 px-5 py-3 text-[14px] font-medium text-white disabled:opacity-50">
              🔴 {crisis.title.length > 12 ? `${crisis.title.slice(0, 12)}…` : crisis.title} 대응
            </button>
          ) : (
            <button type="button" disabled={busy} onClick={() => setSheet("decide")} className="rounded-full bg-white px-5 py-3 text-[14px] font-medium text-black disabled:opacity-50">
              ▶ {year}년차 보내기
            </button>
          )}
        </div>
      )}

      {/* 무지의 베일 */}
      {phase === "veil" && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/50 p-4">
          <div className="pg-pop flex max-h-[90%] w-full max-w-[460px] flex-col gap-2 overflow-y-auto rounded-[28px] bg-[#141414]/95 p-5">
            <p className="text-[18px] font-medium text-text-primary">빈 섬에 20명이 도착했어요</p>
            <p className="text-[12px] leading-relaxed text-text-secondary">
              아직 아무 규칙도 없어요. 당신은 이 중 <span className="text-amber-200">누구로 태어날지 몰라요</span>. 힘센 사냥꾼일 수도, 몸이 약한
              노인일 수도 있어요. 누가 되어도 괜찮은 마을을 만들어 보세요.
            </p>
            {FAMILIES.map((fname, f) => (
              <div key={fname} className="flex flex-col gap-1 rounded-2xl bg-white/[0.05] p-3">
                <span className="text-[13px] text-text-primary">{fname}</span>
                <span className="flex flex-wrap gap-1.5 text-[12px] text-text-secondary">
                  {tribe
                    .filter((p) => p.family === f)
                    .map((p) => (
                      <span key={p.id} className="rounded-full bg-white/[0.06] px-2 py-0.5">
                        {traits(p)} {p.name}
                      </span>
                    ))}
                </span>
              </div>
            ))}
            <p className="text-[11px] text-text-muted">👶 아이 · 🧑 어른 · 👴 노인 · 💪 힘센 · 🛠️ 솜씨 좋은 · 🤒 몸이 약한</p>
            <button type="button" onClick={() => setPhase("value")} className="rounded-full bg-white py-3 text-[14px] font-medium text-black">
              다음
            </button>
          </div>
        </div>
      )}

      {phase === "value" && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/40 p-4">
          <div className="pg-pop flex w-full max-w-[460px] flex-col gap-2 rounded-[28px] bg-[#141414]/95 p-5">
            <p className="text-[18px] font-medium text-text-primary">당신이 생각하는 좋은 사회는?</p>
            <p className="text-[12px] text-text-muted">이 답이 성공의 기준이 돼요.</p>
            {VALUE_LENSES.map((l) => (
              <button
                key={l.key}
                type="button"
                onClick={() => {
                  setLens(l.key);
                  setMeId(Math.floor(Math.random() * tribe.length));
                  setPhase("born");
                }}
                className="flex flex-col gap-0.5 rounded-2xl bg-white/[0.06] px-4 py-3 text-left hover:bg-white/[0.14]"
              >
                <span className="text-[14px] text-text-primary">
                  {l.title} <span className="text-[12px] text-text-muted">· {l.thinker}</span>
                </span>
                <span className="text-[12px] text-text-secondary">{l.desc}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {phase === "born" && me && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/40 p-4">
          <div className="pg-pop flex w-full max-w-[420px] flex-col items-center gap-2 rounded-[28px] bg-[#141414]/95 p-6 text-center">
            <span className="text-[44px]">{traits(me)}</span>
            <p className="text-[18px] font-medium text-text-primary">당신은 {me.name}로 태어났어요</p>
            <p className="text-[13px] text-text-secondary">{traitText(me)}</p>
            <p className="text-[12px] text-text-muted">마을에서 ★가 당신이에요. 이제 이 무리의 첫 규칙을 정해 보세요.</p>
            <button
              type="button"
              onClick={() => {
                setSchedule([]);
                setRules(NO_RULES);
                setLog([]);
                setDefeat(null);
                setToasts([]);
                setPhase("play");
              }}
              className="mt-1 w-full rounded-full bg-white py-3 text-[14px] font-medium text-black"
            >
              시작하기
            </button>
          </div>
        </div>
      )}

      {/* 엔딩 */}
      {phase === "end" && result && goals && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/45 p-4">
          <div className="pg-pop flex w-full max-w-[460px] flex-col gap-2 rounded-[28px] bg-[#141414]/95 p-5 text-center">
            <span className="text-[12px] text-text-muted">
              {defeat ? `${result.years}년차` : `${PRIM_YEARS}년`} · {lensInfo.title}
            </span>
            <span className="text-[22px] font-medium text-text-primary">
              {defeat ? defeat.title : goals.every((g) => g.ok) ? "모두가 바라던 마을" : `${goals.filter((g) => g.ok).length}개의 약속을 지킨 마을`}
            </span>
            {defeat && <span className="text-[13px] text-text-secondary">{defeat.text}</span>}
            <div className="flex flex-col gap-1 rounded-2xl bg-white/[0.05] p-3 text-left">
              <span className="text-[12px] text-text-muted">당신이 만든 사회</span>
              <span className="text-[14px] text-text-primary">
                {name.trim() ? `「${name.trim()}」 · ` : ""}
                {describePrim(lastRules)}
              </span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value.slice(0, 20))}
                placeholder="이 사회에 이름 붙이기"
                className="mt-1 rounded-xl bg-black/50 px-3 py-2 text-[13px] text-text-primary placeholder:text-text-muted focus:outline-none"
              />
            </div>
            {goals.map((g) => (
              <div key={g.key} className="flex items-baseline justify-between gap-2 text-left text-[13px]">
                <span className={g.ok ? "text-emerald-300" : "text-red-300"}>
                  {g.ok ? "✓" : "✗"} {g.label}
                </span>
                <span className="text-[12px] text-text-secondary">{g.now}</span>
              </div>
            ))}
            <button type="button" onClick={() => setSheet("detail")} className="text-[12px] text-text-muted hover:underline">
              내 결정과 ★나의 삶 보기
            </button>
            <div className="flex gap-2">
              <button type="button" onClick={() => setPhase("veil")} className="flex-1 rounded-full bg-white py-3 text-[14px] font-medium text-black">
                다시 도전
              </button>
              {onExit && (
                <button type="button" onClick={onExit} className="flex-1 rounded-full bg-white/[0.1] py-3 text-[14px] text-text-secondary">
                  처음 화면
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 시트들 */}
      {sheet === "decide" && phase === "play" && (
        <SheetBox onClose={() => setSheet(null)} title={played === 0 ? "첫 규칙 — 이 무리는 어떻게 살까요?" : `${year}년차를 어떤 규칙으로?`}>
          <p className="text-[11px] text-text-muted">고르면 바로 1년이 흘러가요. 👁로 누가 이득이고 누가 손해인지 먼저 볼 수 있어요.</p>
          {availableCards(rules, year).map((c) => cardView(c, "decide"))}
          {deckCards.map((c, i) => cardView(c, "decide", { d: deck[i], i }))}
          {inventRow(`${played}년차 규칙`, "이 무리가 더 잘 살 수 있는 새 규칙은?")}
        </SheetBox>
      )}
      {sheet === "crisis" && crisis && needCrisis && (
        <SheetBox onClose={() => setSheet(null)} title={`🔴 ${crisis.title}`}>
          <p className="text-[12px] text-red-200/80">원인: {crisis.cause}</p>
          {crisis.options.map((id) => {
            const c = availableCards(rules, year).find((x) => x.id === id);
            return c ? cardView(c, "crisis") : null;
          })}
          {deckCards.map((c, i) => cardView(c, "crisis", { d: deck[i], i }))}
          {inventRow(crisis.title, `${crisis.title}: ${crisis.cause}.`)}
        </SheetBox>
      )}
      {sheet === "report" && (
        <SheetBox onClose={() => setSheet(null)} title="🗂️ 마을 이야기">
          <p className="text-[13px] text-text-secondary">
            🏛️ 지금 이 무리는 <span className="text-text-primary">{describePrim(rules)}</span>
          </p>
          {me && (
            <p className="text-[12px] text-text-secondary">
              ★ 당신: {me.name} ({traitText(me)}) — “{voiceOf(me, Math.max(1, played))}”
            </p>
          )}
          <p className="text-[12px] text-text-muted">다가오는 자연의 일</p>
          {PRIM_SHOCKS.filter((s) => s.year >= year).map((s) => (
            <p key={s.year} className="text-[12px] text-red-300/90">
              {s.year}년차 🌦️ {s.name}
            </p>
          ))}
          {goals && (
            <>
              <p className="text-[12px] text-text-muted">목표 ({lensInfo.title})</p>
              {goals.map((g) => (
                <div key={g.key} className="flex justify-between text-[12px]">
                  <span className={g.ok ? "text-emerald-300" : "text-red-300"}>
                    {g.ok ? "✓" : "✗"} {g.label} <span className="text-text-muted">— {g.rule}</span>
                  </span>
                  <span className="text-text-secondary">{g.now}</span>
                </div>
              ))}
            </>
          )}
          {crises.length > 0 && (
            <>
              <p className="text-[12px] text-text-muted">{played}년차 소식</p>
              {crises.map((c) => (
                <p key={c.key} className="text-[12px] text-text-secondary">
                  {LEVEL_ICON[c.level]} {c.title} <span className="text-text-muted">· {c.cause}</span>
                </p>
              ))}
            </>
          )}
          <p className="text-[11px] text-text-muted">
            모닥불 옆 구역의 🏚️창고 🔥회의 ⛓️처벌 🌾밭 👑족장은 지금 있는 규칙이에요. 갈색 흐름은 나눔, 노란 흐름은 족장에게 바치는 공물이에요. 가족
            동네를 탭하면 그 가족 이야기를 볼 수 있어요.
          </p>
        </SheetBox>
      )}
      {sheet === "zone" && zone !== null && zone !== "center" && (
        <SheetBox onClose={() => setSheet(null)} title={`🏕️ ${FAMILIES[zone]}`}>
          {view.people
            .filter((p) => p.family === zone)
            .map((p) => {
              const gone = (p.diedYear !== null && p.diedYear <= vy) || (p.exiledYear !== null && p.exiledYear <= vy);
              return (
                <div key={p.id} className={`flex gap-2 text-[12px] ${gone ? "opacity-40" : ""}`}>
                  <span className="w-12 shrink-0">{traits(p)}</span>
                  <span className="flex flex-col">
                    <span className="text-text-primary">
                      {p.id === meId ? "★ " : ""}
                      {p.name} <span className="text-text-muted">· 건강 {Math.round(p.health * 100)}</span>
                    </span>
                    <span className="text-text-muted">“{voiceOf(p, vy)}”</span>
                  </span>
                </div>
              );
            })}
          {inventRow(`${FAMILIES[zone]}의 문제`, `${FAMILIES[zone]}: ${view.people.filter((p) => p.family === zone).map((p) => voiceOf(p, vy)).slice(0, 3).join(" / ")}. 이 가족이 잘 살려면?`)}
        </SheetBox>
      )}
      {sheet === "detail" && result && (
        <SheetBox onClose={() => setSheet(null)} title="지난 세월">
          {me && (
            <>
              <p className="text-[12px] text-text-muted">★ {me.name}의 삶</p>
              {Array.from({ length: result.years }, (_, i) => i + 1).map((y) => (
                <p key={y} className="text-[12px] text-text-secondary">
                  <span className="text-text-muted">{y}년 </span>
                  {voiceOf(me, y)}
                </p>
              ))}
            </>
          )}
          <p className="text-[12px] text-text-muted">내 결정</p>
          {log.map((d, i) => (
            <p key={i} className="text-[12px] text-text-secondary">
              <span className="text-text-muted">{d.year}년 </span>
              {d.title}
            </p>
          ))}
        </SheetBox>
      )}
      {sheet === "menu" && (
        <SheetBox onClose={() => setSheet(null)} title="메뉴">
          {onExit && (
            <button type="button" onClick={onExit} className="rounded-2xl bg-white/[0.06] px-4 py-3 text-left text-[14px] text-text-primary">
              🏠 처음 화면으로
            </button>
          )}
          <button type="button" onClick={() => setPhase("veil")} className="rounded-2xl bg-white/[0.06] px-4 py-3 text-left text-[14px] text-text-primary">
            ↺ 처음부터 다시
          </button>
          {onClose && (
            <button type="button" onClick={onClose} className="rounded-2xl bg-white/[0.06] px-4 py-3 text-left text-[14px] text-text-secondary">
              ✕ 가상검증 닫기
            </button>
          )}
        </SheetBox>
      )}
    </div>
  );
}
