"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useIdea } from "../state/IdeaContext";
import { apiPath } from "@/lib/apiPath";
import {
  AI_SPEED,
  EFFECT_LABEL,
  LEVER_META,
  type EffectKey,
  type ProgramTarget,
  SHOCK_KIND_LABEL,
  simulateSociety,
  type AiSpeed,
  type Citizen,
  type Levers,
  type Shock,
  type SocietyResult,
  type SocietySpec,
} from "@/lib/sim/society";
import {
  GAME_YEARS,
  extendShocks,
  isElection,
  VALUE_LENSES,
  checkDefeat,
  describeSociety,
  endingTitle,
  evalGoals,
  makeCtx,
  movedKeys,
  nextElection,
  upcomingShock,
  voice,
  type Defeat,
  type ValueLens,
} from "@/lib/sim/societyGame";
import {
  BASIC_CARDS as BASIC,
  cardFromInvented,
  detectCrises,
  topCrisis,
  yearEndOptions,
  type Card,
  type Crisis,
  type IncomingIdea,
  type InventedCardData,
} from "@/lib/sim/societyCrisis";
import SocietyVillage from "./SocietyVillage";
import { NO_TECH_POLICY, TECH_FX_LABEL, TECH_PRESETS, type TechPolicy, type TechSpec } from "@/lib/sim/tech";
import { PRINCIPLE_DESC, justiceProfile, makeDilemma, type Verdict } from "@/lib/sim/dilemma";
import type { ChronicleEntry, VillageSave } from "@/lib/villageStore";

// 통치 게임 — 마을이 화면 전체다. 정보와 선택은 그 위에 얹힌다:
//   위: HUD(목표 게이지·연도·선거·다가오는 충격)
//   마을 위: 위기가 터진 동네에 🔴, 동네를 탭하면 그 동네 이야기
//   아래: 보고·발명·1년 보내기 버튼, 선택은 아래에서 올라오는 시트
//   해가 넘어가면 계절 색감이 흐르고, 소식은 토스트로 하나씩

const MARK = ["", "▲", "▲▲", "▲▲▲"];
const GOAL_SHORT: Record<string, string> = {
  legit: "지지",
  fiscal: "금고",
  inclusion: "포용",
  happiness: "행복",
  liberty: "자유",
  vitality: "활력",
};
const SPEEDS: { k: AiSpeed; label: string }[] = [
  { k: "slow", label: "느림" },
  { k: "normal", label: "보통" },
  { k: "fast", label: "빠름" },
];
const SEASONS = [
  { name: "봄", tint: "rgba(255,190,220,0.10)" },
  { name: "여름", tint: "rgba(255,235,120,0.08)" },
  { name: "가을", tint: "rgba(255,140,50,0.14)" },
  { name: "겨울", tint: "rgba(170,205,255,0.20)" },
];
const LEVEL_ICON: Record<Crisis["level"], string> = { omen: "🟡", warn: "🟠", erupt: "🔴", good: "🎉" };
const pctS = (x: number) => `${Math.round(x * 100)}%`;
const shockLine = (s: Shock) => `${MARK[s.power]} ${SHOCK_KIND_LABEL[s.kind]}: ${s.name}${s.target ? ` — ${s.target}` : ""}`;

type Toast = { id: number; icon: string; text: string };

// 아래에서 올라오는 시트 — 컴포넌트 밖에 둬야 다시 그릴 때마다 애니메이션이 반복되지 않는다
function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 z-30 flex items-end" onClick={onClose}>
      <div
        className="safe-bottom sg-up max-h-[72%] w-full overflow-y-auto rounded-t-[28px] bg-[#141414]/95 p-4 backdrop-blur"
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
type SheetKind = "decide" | "crisis" | "report" | "zone" | "detail" | "menu" | "civic" | "tech" | "dilemma" | "chronicle" | null;
export type VillageProgress = Omit<VillageSave, "id" | "name" | "createdAt" | "updatedAt" | "spec">;
type ViewMode = "base" | "money" | "jobs" | "mood";

// 카드마다 그림 하나 — 읽지 않아도 무엇인지 알 수 있게
const CARD_ICON: Record<string, string> = {
  school: "🏫",
  benefit: "🏢",
  aitax: "🤖",
  dividend: "🪙",
  floor: "🛟",
  floorDown: "✂️",
  richtax: "💎",
  alltax: "🧾",
  relief: "🎁",
  austerity: "🪢",
  reformMarket: "🏪",
  tightenMarket: "🔒",
  nationalize: "🚩",
  privatize: "🏷️",
  rationUp: "📦",
  rationDown: "📭",
  openBorder: "🚪",
  closeBorder: "🧱",
  pensionCut: "📉",
  pensionUp: "🏡",
  hold: "⏸️",
};
const cardIcon = (c: Card) => (c.kind === "invented" ? "🧪" : c.kind === "promise" ? "📜" : CARD_ICON[c.id] ?? "🗂️");

export default function SocietyGame({
  spec,
  onPick,
  followId = null,
  onExit,
  onSandbox,
  onClose,
  onInvent,
  incoming = null,
  onIncomingDone,
  initial = null,
  onSave,
}: {
  spec: SocietySpec;
  onPick: (c: Citizen, years: number) => void;
  followId?: number | null;
  onExit?: () => void; // 처음 화면(시작 고르기)으로
  onSandbox?: () => void; // 자유 실험으로
  onClose?: () => void; // 가상검증 닫기
  onInvent?: (q: { crisisTitle: string; problem: string }) => void;
  incoming?: IncomingIdea | null;
  onIncomingDone?: () => void;
  initial?: VillageSave | null; // 저장된 마을에서 이어하기
  onSave?: (v: VillageProgress) => void;
}) {
  const { apiHeaders } = useIdea();
  const [phase, setPhase] = useState<"value" | "play" | "end">(initial ? "play" : "value");
  const [lens, setLens] = useState<ValueLens>(initial?.lens ?? "rawls");
  const [ai, setAi] = useState<AiSpeed>(initial?.ai ?? "normal");
  const [schedule, setSchedule] = useState<Levers[]>(initial?.schedule ?? []);
  const [lv, setLv] = useState<Levers>(initial?.lv ?? spec.baseline);
  const [log, setLog] = useState<{ year: number; title: string; from: Levers; to: Levers }[]>(initial?.log ?? []);
  const [chronicle, setChronicle] = useState<ChronicleEntry[]>(initial?.chronicle ?? []);
  const [techLibrary, setTechLibrary] = useState<TechSpec[]>(initial?.techLibrary ?? []);
  const [verdicts, setVerdicts] = useState<Verdict[]>(initial?.verdicts ?? []);
  const [dilemmaDone, setDilemmaDone] = useState(false);
  const [techDraft, setTechDraft] = useState("");
  const [techLoading, setTechLoading] = useState(false);
  const [responded, setResponded] = useState(false);
  const [defeat, setDefeat] = useState<Defeat>(null);
  const [sheet, setSheet] = useState<SheetKind>(null);
  const [zoneCls, setZoneCls] = useState<string | null>(null);
  const [season, setSeason] = useState<number | null>(null); // 해가 넘어가는 중
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [pendingEnd, setPendingEnd] = useState(false);
  const toastId = useRef(0);
  const [deck, setDeck] = useState<InventedCardData[]>(initial?.deck ?? []);
  const [translating, setTranslating] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("base");
  const [societyName, setSocietyName] = useState(initial?.societyName ?? ""); // 플레이어가 붙인 우리 사회의 이름
  const [previewCard, setPreviewCard] = useState<{ card: Card; source: "crisis" | "yearEnd" } | null>(null);

  const pushToast = (icon: string, text: string) =>
    setToasts((t) => [...t, { id: ++toastId.current, icon, text }]);
  const chron = (y: number, icon: string, text: string) => setChronicle((c) => [...c, { year: y, icon, text }]);

  // 마을은 쌓인다 — 바뀔 때마다 저장
  useEffect(() => {
    if (phase === "value" || !onSave) return;
    onSave({ lens, ai, schedule, lv, log, deck, societyName, followId, chronicle, techLibrary, verdicts });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lens, ai, schedule, lv, log, deck, societyName, followId, chronicle, techLibrary, verdicts, phase]);

  // 토스트는 하나씩 2.4초
  useEffect(() => {
    if (toasts.length === 0 || season !== null) return;
    const id = window.setTimeout(() => setToasts((t) => t.slice(1)), 2400);
    return () => window.clearTimeout(id);
  }, [toasts, season]);

  // 사고확장기에서 아이디어를 들고 돌아오면 번역기로 카드를 만든다
  useEffect(() => {
    if (!incoming) return;
    let alive = true;
    setTranslating(incoming.title);
    fetch(apiPath("/api/society-card"), {
      method: "POST",
      headers: apiHeaders(),
      body: JSON.stringify({
        idea: { title: incoming.title, summary: incoming.summary },
        crisis: incoming.crisisTitle,
        problem: incoming.problem,
      }),
    })
      .then(async (res) => {
        const data = (await res.json()) as { card?: InventedCardData; error?: string };
        if (!res.ok || !data.card) throw new Error(data.error ?? `요청 실패 (${res.status})`);
        if (alive) {
          setDeck((d) => [...d, data.card!]);
          pushToast("🧪", `새 카드 「${data.card!.title}」 — 다음 결정 때 쓸 수 있어요`);
        }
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

  // 마을은 10년 뒤에도 이어진다 — 앞으로 올 바깥의 일을 늘려 둔다
  const specX = useMemo(() => extendShocks(spec, schedule.length + 12), [spec, schedule.length]);
  const projection = useMemo(
    () => simulateSociety(specX, { ai, schedule: [spec.baseline], years: GAME_YEARS }),
    [specX, spec, ai],
  );
  const opening = useMemo(() => simulateSociety(specX, { ai, schedule: [spec.baseline], years: 1 }), [specX, spec, ai]);
  const ctx = useMemo(() => makeCtx(spec, projection, lens), [spec, projection, lens]);
  const result = useMemo(
    () => (schedule.length > 0 ? simulateSociety(specX, { ai, schedule, years: schedule.length }) : null),
    [specX, ai, schedule],
  );
  const lastLv = schedule[schedule.length - 1] ?? spec.baseline;
  const goals = useMemo(() => (result ? evalGoals(result, ctx, lastLv) : null), [result, ctx, lastLv]);
  const played = schedule.length;
  const year = played + 1;
  const crises = useMemo<Crisis[]>(() => (result ? detectCrises(result, spec, played) : []), [result, spec, played]);
  const crisis = topCrisis(crises);
  const needCrisis = Boolean(crisis) && !responded;
  const meId = followId;
  const hasAi = spec.shocks.some((s) => s.kind === "ai");
  const shock = upcomingShock(specX, year);
  const nextShock = upcomingShock(specX, year + 1);
  const election = nextElection(year);
  const P = result?.policy[played - 1];
  const B = result?.baseline[played - 1];
  const hasLens = (lastLv.techs ?? []).some((t) => /렌즈|녹화|lens/i.test(t.spec.name + t.spec.id));
  const dilemma = useMemo(() => (result ? makeDilemma(result, played, hasLens) : null), [result, played, hasLens]);
  const needDilemma = Boolean(dilemma) && !dilemmaDone && !needCrisis;

  const begin = (l: ValueLens) => {
    setLens(l);
    setSchedule([]);
    setLv(spec.baseline);
    setLog([]);
    setChronicle([{ year: 0, icon: "🏛️", text: `${spec.policyName}에서 취임했어요 — 좋은 사회의 기준: ${VALUE_LENSES.find((x) => x.key === l)!.title}` }]);
    setVerdicts([]);
    setDilemmaDone(false);
    setResponded(false);
    setDefeat(null);
    setPendingEnd(false);
    setToasts([]);
    setPhase("play");
    setSheet("report"); // 첫날엔 보좌관 보고부터
  };

  // 한 해를 보낸다 — 계절이 흐르고, 겨울에 소식이 토스트로 온다
  const runYear = (nextLv: Levers) => {
    const next = [...schedule, nextLv];
    const prevP = P;
    setSchedule(next);
    setLv({ ...nextLv, incidents: [] }); // 딜레마의 결과는 그 해에 한 번만
    setResponded(false);
    setDilemmaDone(false);
    setSheet(null);
    const r = simulateSociety(specX, { ai, schedule: next, years: next.length });
    const d = next.length >= 3 ? checkDefeat(r) : null;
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
      announce(r, next.length, prevP, next);
      if (d) setDefeat(d);
      if (d) chron(next.length, "🗳️", `${d.title} — ${d.text}`);
      if (d || next.length % GAME_YEARS === 0) setPendingEnd(true);
    }, 650);
  };

  const announce = (
    r: SocietyResult,
    y: number,
    prevP: SocietyResult["policy"][number] | undefined,
    next: Levers[],
  ) => {
    const Pn = r.policy[y - 1];
    const was = describeSociety(next[next.length - 2] ?? spec.baseline).label;
    const now = describeSociety(next[next.length - 1]).label;
    if (was !== now) {
      pushToast("🏛️", `우리 사회가 '${now}'에 가까워졌어요`);
      chron(y, "🏛️", `사회가 '${now}'에 가까워졌어요`);
    }
    const hit = upcomingShock(specX, y);
    if (hit) {
      pushToast("🌊", `${shockLine(hit)}이(가) 덮쳤어요`);
      chron(y, "🌊", shockLine(hit));
    }
    for (const c of detectCrises(r, spec, y).filter((c) => c.level === "erupt").slice(0, 2)) chron(y, "🔴", `${c.title} · ${c.cause}`);
    for (const t of next.at(-1)?.techs ?? []) {
      const rate = Pn.techRates[t.spec.id] ?? 0;
      pushToast(t.spec.emoji, `${t.spec.name} 보급 ${pctS(rate)} · 감시 ${pctS(Pn.surveillance)}`);
    }
    const dead = r.citizens.filter((c) => c.diedYear === y);
    if (dead.length > 0) pushToast("🕯️", `${dead.map((c) => c.name).join(", ")} — 지난 결정으로 세상을 떠났어요`);
    for (const c of detectCrises(r, spec, y).filter((c) => c.level !== "omen").slice(0, 4)) {
      pushToast(LEVEL_ICON[c.level], `${c.title}${c.level === "warn" ? " 경고" : ""} · ${c.cause}`);
    }
    if (prevP) {
      const ds = Math.round((Pn.support - prevP.support) * 100);
      if (Math.abs(ds) >= 3) pushToast(ds > 0 ? "📈" : "📉", `지지 ${ds > 0 ? "+" : ""}${ds}%p → ${pctS(Pn.support)}`);
      const df = (Pn.fiscalBalance - prevP.fiscalBalance) * 100;
      if (Math.abs(df) >= 1) pushToast("🏦", `금고 ${df > 0 ? "+" : ""}${df.toFixed(1)}%p`);
    }
    for (const pr of next.at(-1)?.programs ?? []) {
      const n = r.programStats.find((x) => x.year === y && x.id === pr.id)?.n ?? 0;
      pushToast(pr.emoji, `${pr.name}에 ${n}명이 참여했어요`);
    }
    if (meId !== null && r.citizens[meId]) {
      pushToast("★", `${r.citizens[meId].name}: “${voice(r.citizens[meId], y)}”`);
    }
    if (isElection(y) && y >= 3) {
      pushToast("🗳️", `${y}년차 선거 — 반대 ${pctS(Pn.oppose)}`);
      chron(y, "🗳️", `선거 — 지지 ${pctS(Pn.support)}, 반대 ${pctS(Pn.oppose)}`);
    }
  };

  useEffect(() => {
    if (pendingEnd && toasts.length === 0 && season === null) {
      setPendingEnd(false);
      setPhase("end");
      setSheet(null);
    }
  }, [pendingEnd, toasts, season]);

  const choose = (card: Card, source: "crisis" | "yearEnd") => {
    const to = card.apply(lv);
    const title = source === "crisis" && crisis ? `${crisis.title} → ${card.title}` : card.title;
    setLog((l) => [...l, { year, title, from: lv, to }]);
    chron(year, card.kind === "invented" ? "🧪" : "📜", title);
    setLv(to);
    if (source === "crisis") {
      setResponded(true);
      setSheet(null);
      pushToast(card.kind === "invented" ? card.emoji ?? "🧪" : "✅", `대응: ${card.title}`);
    } else {
      runYear(to);
    }
  };

  // --- 1년 뒤 예상 ------------------------------------------------------------
  const sim1 = (l: Levers) =>
    simulateSociety(specX, { ai, schedule: [...schedule, l], years: played + 1 }).policy[played];
  const preview = (c: Card) => {
    const holdNext = sim1(lv);
    const n = sim1(c.apply(lv));
    const pp = (x: number) => Math.round(x * 1000) / 10;
    return [
      { k: "금고", d: pp(n.fiscalBalance - holdNext.fiscalBalance), good: 1 },
      { k: "지지", d: pp(n.support - holdNext.support), good: 1 },
      { k: "실업", d: pp(n.unemployment - holdNext.unemployment), good: -1 },
      { k: "물자 부족", d: pp(n.shortage - holdNext.shortage), good: -1 },
    ].filter((x) => Math.abs(x.d) >= 0.5);
  };

  // --- 사고확장기로 ------------------------------------------------------------
  const problemText = (focus: string) => {
    const parts: string[] = [`[${spec.policyName}]`, focus];
    if (P) {
      parts.push(
        `${played}년차, 실업 ${pctS(P.unemployment)}, 재정 ${(P.fiscalBalance * 100).toFixed(1)}%, 지지 ${pctS(P.support)}${P.shortage > 0.05 ? `, 물자 부족 ${pctS(P.shortage)}` : ""}.`,
      );
    }
    const s = shock ?? nextShock;
    if (s) parts.push(`곧 ${SHOCK_KIND_LABEL[s.kind]}: ${s.name}.`);
    parts.push(`좋은 사회의 기준은 "${VALUE_LENSES.find((l) => l.key === lens)!.title}". 금고를 지키면서 이 문제를 풀 해법은?`);
    return parts.join(" ");
  };
  const invent = (title: string, focus: string) => onInvent?.({ crisisTitle: title, problem: problemText(focus) });
  const generalFocus = () => {
    if (crisis && needCrisis) return { title: crisis.title, focus: `${crisis.title}: ${crisis.cause}.` };
    const bad = goals?.filter((g) => !g.ok).map((g) => `${g.label}(${g.now})`) ?? [];
    return {
      title: `${played}년차 방향`,
      focus: bad.length ? `지켜지지 않는 목표: ${bad.join(", ")}.` : "지금 사회를 더 낫게 만들 다음 한 걸음은?",
    };
  };

  // --- 마을 위 표시 -------------------------------------------------------------
  const markers = useMemo(() => {
    const m: Record<string, string> = {};
    for (const c of crises) {
      if (!c.cls) continue;
      if (c.level === "erupt" && !(responded && crisis?.key === c.key)) m[c.cls] = "🔴";
      else if (c.level === "warn" && !m[c.cls]) m[c.cls] = "🟠";
    }
    if (needDilemma && dilemma && !m[dilemma.cls]) m[dilemma.cls] = "⚖️";
    return m;
  }, [crises, responded, crisis, needDilemma, dilemma]);
  const centerMarker =
    needCrisis && crisis && !crisis.cls ? "🔴" : crises.some((c) => !c.cls && c.level === "warn") ? "🟠" : null;

  const options = yearEndOptions(spec, lv, result, shock ?? nextShock);

  const gauges =
    P && B && goals
      ? goals.map((g, idx) => {
          const v =
            g.key === "legit"
              ? P.support
              : g.key === "fiscal"
                ? (P.fiscalBalance + 0.1) / 0.15
                : g.key === "vitality"
                  ? (P.gdpPerCapita / B.gdpPerCapita - 0.9) / 0.2
                  : g.ok
                    ? 0.65
                    : 0.35;
          return {
            key: g.key,
            label: GOAL_SHORT[g.key],
            v,
            line: idx === 1 ? 0.07 / 0.15 : 0.5,
            ok: g.ok,
            now: g.now.replace(/^(만족|자유|지지|재정) /, ""),
          };
        })
      : null;

  // --- 조각들 -------------------------------------------------------------------
  const cardButton = (c: Card, source: "crisis" | "yearEnd") => {
    const fx = c.id !== "hold" ? preview(c) : [];
    const FX_ICON: Record<string, string> = { 금고: "🏦", 지지: "😊", 실업: "💼", "물자 부족": "📦" };
    return (
      <div
        key={c.id}
        className={`flex items-stretch gap-2 rounded-2xl transition-colors ${
          c.kind === "promise"
            ? "bg-sky-400/10 ring-1 ring-sky-300/30"
            : c.kind === "invented"
              ? "bg-amber-300/10 ring-1 ring-amber-300/30"
              : "bg-white/[0.06]"
        }`}
      >
        <button
          type="button"
          onClick={() => choose(c, source)}
          className="flex flex-1 items-start gap-3 rounded-2xl px-3 py-3 text-left hover:bg-white/[0.08]"
        >
          <span className="text-[26px] leading-none">{cardIcon(c)}</span>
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
                      title={`${x.k} ${x.d > 0 ? "+" : ""}${x.d}%p`}
                      className={`rounded-full px-1.5 ${
                        x.d * x.good > 0 ? "bg-emerald-400/15 text-emerald-300" : "bg-red-400/15 text-red-300"
                      }`}
                    >
                      {FX_ICON[x.k]}
                      {x.d > 0 ? "↑" : "↓"}
                      {Math.abs(x.d) >= 3 ? (x.d > 0 ? "↑" : "↓") : ""}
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
              setPreviewCard({ card: c, source });
              setSheet(null);
            }}
            aria-label="마을에서 미리보기"
            className="flex w-12 shrink-0 flex-col items-center justify-center rounded-r-2xl border-l border-white/[0.06] text-[16px] text-text-muted hover:bg-white/[0.08]"
          >
            👁<span className="text-[9px]">미리보기</span>
          </button>
        )}
      </div>
    );
  };

  // 발명 카드 — 부품이 무엇인지 보여주고, 가정의 세기는 플레이어가 정한다
  const TARGET_LABEL: Record<ProgramTarget, string> = {
    all: "모두",
    employed: "일하는 사람",
    unemployed: "일자리를 잃은 사람",
    aiRisk: "AI 대체 위험이 큰 사람",
    poor: "가난한 사람",
    retired: "은퇴한 사람",
  };
  const inventedRow = (d: InventedCardData, i: number, source: "crisis" | "yearEnd") => {
    if (d.tier === 3) {
      return (
        <div key={`inv${i}`} className="flex gap-3 rounded-2xl border border-dashed border-white/15 px-3 py-3 opacity-80">
          <span className="text-[24px] leading-none">🔬</span>
          <span className="flex flex-col gap-1 text-[12px]">
            <span className="text-[14px] text-text-primary">{d.title}</span>
            <span className="text-text-muted">{d.desc}</span>
            <span className="text-amber-200/80">아직 이 엔진으로 시험할 수 없어요{d.unmodeled ? ` — ${d.unmodeled}` : ""}</span>
            <span className="text-text-muted">엔진 확장 후보로 남겨둘게요.</span>
          </span>
        </div>
      );
    }
    const pr = d.program;
    return (
      <div key={`inv${i}`} className="flex flex-col gap-1">
        {cardButton(cardFromInvented(d, i), source)}
        {pr && (
          <div className="flex flex-col gap-1 rounded-xl bg-white/[0.03] px-3 py-2 text-[11px] text-text-muted">
            <span>
              {d.emoji} 대상: {TARGET_LABEL[pr.target]}
              {pr.classes?.length ? ` (${pr.classes.join(", ")})` : ""} · 참여 약 {Math.round(pr.join * 100)}% · 1인 연{" "}
              {pr.costPer.toLocaleString()}만원
            </span>
            <span>
              효과:{" "}
              {(Object.entries(pr.effects) as [EffectKey, number][])
                .map(([k, v]) => `${EFFECT_LABEL[k]}${v > 0 ? "↑" : "↓"}${pr.hypothesis.includes(k) ? "⚠" : ""}`)
                .join(" · ")}
            </span>
            {d.tier === 2 && (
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
                    onClick={() => setDeck((dk) => dk.map((x, j) => (j === i ? { ...x, strength: o.v } : x)))}
                    className={`rounded-full px-2 py-0.5 ${d.strength === o.v ? "bg-amber-300/30 text-amber-100" : "bg-white/[0.06]"}`}
                  >
                    {o.l}
                  </button>
                ))}
                <span>— “이 가정이 맞다면”의 결과예요</span>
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
        💡 새 해법 발명하기 — 사고확장기에서 생각해보기
        <span className="block text-[11px] text-text-muted">게임은 멈춰 있어요. 아이디어를 들고 오면 카드가 돼요.</span>
      </button>
    ) : null;

  const closeSheet = () => setSheet(null);

  const PB = projection.baseline;
  const fallYear = PB.findIndex(
    (s, i) => (isElection(i + 1) && s.oppose > 0.5) || (i > 0 && s.oppose > 0.65 && PB[i - 1].oppose > 0.65),
  );

  const lensInfo = VALUE_LENSES.find((l) => l.key === lens)!;

  // 미리보기: 이 카드를 고른 해 vs 그냥 버틴 해 — 계층별 삶의 만족 차이로 동네를 칠한다
  const previewTints = useMemo(() => {
    if (!previewCard) return null;
    const run = (l: Levers) =>
      simulateSociety(specX, { ai, schedule: [...schedule, l], years: played + 1 });
    const a = run(previewCard.card.apply(lv));
    const b = run(lv);
    const out: Record<string, string> = {};
    for (const cl of spec.classes) {
      const avg = (r: SocietyResult) => {
        const g = r.citizens.filter((c) => c.cls === cl.name && (c.emigratedYear === null || c.emigratedYear > played + 1));
        return g.reduce((s2, c) => s2 + (c.wellbeing[played] ?? 0), 0) / Math.max(1, g.length);
      };
      const d = avg(a) - avg(b);
      if (Math.abs(d) < 0.003) continue;
      const alpha = Math.min(0.5, 0.12 + Math.abs(d) * 10);
      out[cl.name] = d > 0 ? `rgba(75,224,138,${alpha})` : `rgba(255,90,90,${alpha})`;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewCard]);

  // 보기 모드 — 돈(소득), 일자리(실업), 민심(지지-반대)
  const modeTints = useMemo(() => {
    if (viewMode === "base") return null;
    const r = result ?? opening;
    const y = r.years;
    const out: Record<string, string> = {};
    const incs = spec.classes.map((cl) => {
      const g = r.citizens.filter((c) => c.cls === cl.name && (c.emigratedYear === null || c.emigratedYear > y));
      const n = Math.max(1, g.length);
      return {
        name: cl.name,
        inc: g.reduce((s2, c) => s2 + (c.income[y - 1] ?? 0), 0) / n,
        unemp: g.filter((c) => c.unemployedYears.includes(y)).length / n,
        mood: (g.filter((c) => c.stance[y - 1] === "support").length - g.filter((c) => c.stance[y - 1] === "oppose").length) / n,
      };
    });
    const maxInc = Math.max(1, ...incs.map((x) => x.inc));
    for (const x of incs) {
      if (viewMode === "money") out[x.name] = `rgba(246,211,101,${0.08 + 0.5 * (x.inc / maxInc)})`;
      else if (viewMode === "jobs") out[x.name] = `rgba(255,90,90,${Math.min(0.6, x.unemp * 2.5)})`;
      else out[x.name] = x.mood >= 0 ? `rgba(75,224,138,${Math.min(0.55, 0.1 + x.mood)})` : `rgba(255,90,90,${Math.min(0.55, 0.1 - x.mood)})`;
    }
    return out;
  }, [viewMode, result, opening, spec]);
  const villageResult = result ?? opening;
  const busy = season !== null;

  return (
    <div className="fixed inset-0 z-[60] overflow-hidden bg-[#3f6b34]">
      <style>{`
        @keyframes sg-up { from { transform: translateY(100%) } to { transform: none } }
        @keyframes sg-in { from { opacity: 0; transform: translateY(-8px) } to { opacity: 1; transform: none } }
        @keyframes sg-pop { from { opacity: 0; transform: scale(.94) } to { opacity: 1; transform: none } }
        .sg-up { animation: sg-up .25s ease-out }
        .sg-in { animation: sg-in .25s ease-out }
        .sg-pop { animation: sg-pop .3s ease-out }
      `}</style>

      {/* 마을 — 화면 전체 */}
      <SocietyVillage
        spec={spec}
        result={villageResult}
        meId={meId}
        live
        fill
        tint={season !== null ? SEASONS[season].tint : null}
        markers={phase === "play" && !previewCard ? markers : null}
        centerMarker={phase === "play" && !previewCard ? centerMarker : null}
        levers={previewCard ? previewCard.card.apply(lv) : phase === "value" ? spec.baseline : lv}
        zoneTints={previewTints ?? modeTints}
        onPick={(c) => onPick(c, villageResult.years)}
        onZoneTap={(cls) => {
          if (phase !== "play" || busy || previewCard) return;
          if (cls === "civic") {
            setSheet("civic");
            return;
          }
          if (crisis && needCrisis && (crisis.cls ?? "center") === cls) {
            setSheet("crisis");
            return;
          }
          if (needDilemma && dilemma?.cls === cls) {
            setSheet("dilemma");
            return;
          }
          setZoneCls(cls);
          setSheet("zone");
        }}
      />

      {/* 위: HUD */}
      <div className="safe-top pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-col gap-1.5 bg-gradient-to-b from-black/70 to-transparent px-3 pb-6 pt-2">
        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSheet("menu")}
            aria-label="메뉴"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-black/40 text-[15px] text-white"
          >
            ≡
          </button>
          <span className="flex-1 text-[15px] font-medium text-white drop-shadow">
            {phase === "value"
              ? `${spec.policyName} · 취임 첫날`
              : busy
                ? `${year - 1}년차 ${SEASONS[season!].name}`
                : played === 0
                  ? "취임 첫날"
                  : `${played}년차 겨울`}
            <span className="text-[12px] text-white/60"> · {Math.max(1, Math.ceil(Math.max(1, played) / GAME_YEARS))}장</span>
          </span>
          {P && P.surveillance > 0.02 && (
            <span
              className={`rounded-full px-2 py-1 text-[11px] ${P.surveillance >= 0.5 ? "animate-pulse bg-red-500/70 text-white" : "bg-black/40 text-white/80"}`}
            >
              👁️ 감시 {pctS(P.surveillance)}
            </span>
          )}
          {phase === "play" && (
            <span className="rounded-full bg-black/40 px-2 py-1 text-[11px] text-white/80">
              {played < 2 ? "🌱 배우는 구간" : `🗳️ 선거 ${election}년차`}
            </span>
          )}
        </div>
        {gauges && (
          <div className="grid grid-cols-4 gap-1.5">
            {gauges.map((g) => (
              <div key={g.key} className="flex flex-col gap-0.5 rounded-lg bg-black/45 px-2 py-1.5">
                <span className="flex justify-between text-[10px]">
                  <span className="text-white/80">{g.label}</span>
                  <span className={g.ok ? "text-emerald-300" : "text-red-300"}>{g.ok ? "✓" : "✗"}</span>
                </span>
                <div className="relative h-1 overflow-hidden rounded-full bg-white/15">
                  <div
                    className={`h-full transition-all duration-700 ${g.ok ? "bg-emerald-400" : "bg-red-400"}`}
                    style={{ width: `${Math.max(3, Math.min(100, g.v * 100))}%` }}
                  />
                  <div className="absolute top-0 h-full w-[2px] bg-white/70" style={{ left: `${g.line * 100}%` }} />
                </div>
                <span key={g.now} className="sg-in truncate text-[10px] text-white">
                  {g.now}
                </span>
              </div>
            ))}
          </div>
        )}
        {phase === "play" && !busy && (shock || nextShock) && (
          <div
            className={`sg-in self-start rounded-full px-3 py-1 text-[11px] ${
              shock ? "animate-pulse bg-red-500/70 text-white" : "bg-amber-500/50 text-white"
            }`}
          >
            {shock ? `내년(${year}년차) ` : `${year + 1}년차 예고 · `}
            {shockLine((shock ?? nextShock)!)}
          </div>
        )}
        {/* 토스트 — 소식이 하나씩 */}
        {toasts[0] && !busy && (
          <button
            key={toasts[0].id}
            type="button"
            onClick={() => setToasts((t) => t.slice(1))}
            className="sg-in pointer-events-auto mx-auto mt-1 flex max-w-[92%] items-start gap-2 rounded-2xl bg-black/75 px-3 py-2 text-left text-[12px] text-white shadow-lg"
          >
            <span>{toasts[0].icon}</span>
            <span className="flex-1">{toasts[0].text}</span>
            {toasts.length > 1 && <span className="text-white/50">+{toasts.length - 1}</span>}
          </button>
        )}
        {translating && (
          <div className="sg-in mx-auto rounded-full bg-amber-500/60 px-3 py-1 text-[11px] text-white">
            🧪 「{translating}」 카드로 번역하는 중…
          </div>
        )}
      </div>

      {/* 미리보기 — 마을이 초록(이득)·빨강(손해)으로 물든다 */}
      {previewCard && (
        <div className="safe-bottom absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 bg-gradient-to-t from-black/85 to-transparent px-3 pb-3 pt-10">
          <p className="text-center text-[13px] text-white">
            {cardIcon(previewCard.card)} {previewCard.card.title}을(를) 하면 —{" "}
            <span className="text-emerald-300">초록 동네는 나아지고</span>,{" "}
            <span className="text-red-300">빨간 동네는 힘들어져요</span>
          </p>
          <p className="text-center text-[11px] text-white/60">시설·동전 흐름도 바뀐 모습으로 보여요 (1년 뒤 기준)</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setPreviewCard(null);
                setSheet(previewCard.source === "crisis" ? "crisis" : "decide");
              }}
              className="flex-1 rounded-full bg-white/[0.15] py-3 text-[14px] text-white"
            >
              다시 고르기
            </button>
            <button
              type="button"
              onClick={() => {
                const pc = previewCard;
                setPreviewCard(null);
                choose(pc.card, pc.source);
              }}
              className="flex-1 rounded-full bg-white py-3 text-[14px] font-medium text-black"
            >
              이걸로 결정
            </button>
          </div>
        </div>
      )}

      {/* 아래: 버튼 */}
      {phase === "play" && !previewCard && (
        <div className="safe-bottom absolute inset-x-0 bottom-0 z-20 flex items-center gap-2 bg-gradient-to-t from-black/70 to-transparent px-3 pb-3 pt-8">
          <button
            type="button"
            onClick={() => setSheet("report")}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-[18px]"
            aria-label="보좌관 보고"
          >
            🗂️
          </button>
          {onInvent && (
            <button
              type="button"
              onClick={() => {
                const f = generalFocus();
                invent(f.title, f.focus);
              }}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-400/30 text-[18px]"
              aria-label="새 해법 발명하기"
            >
              💡
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              setViewMode((m) => (m === "base" ? "money" : m === "money" ? "jobs" : m === "jobs" ? "mood" : "base"))
            }
            className="flex h-11 items-center justify-center rounded-full bg-black/50 px-3 text-[12px] text-white"
            aria-label="보기 모드 바꾸기"
          >
            👁 {viewMode === "base" ? "보기" : viewMode === "money" ? "🪙 돈" : viewMode === "jobs" ? "💼 일자리" : "😊 민심"}
          </button>
          <button
            type="button"
            onClick={() => setSheet("tech")}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-violet-400/30 text-[18px]"
            aria-label="기술 풀기"
          >
            🔮
          </button>
          {deck.length > 0 && (
            <span className="rounded-full bg-black/50 px-2 py-1 text-[11px] text-amber-200">🧪 {deck.length}</span>
          )}
          <div className="flex-1" />
          {needDilemma && dilemma ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setSheet("dilemma")}
              className="animate-pulse rounded-full bg-indigo-500/90 px-5 py-3 text-[14px] font-medium text-white disabled:opacity-50"
            >
              ⚖️ {dilemma.title}
            </button>
          ) : needCrisis && crisis ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setSheet("crisis")}
              className="animate-pulse rounded-full bg-red-500/90 px-5 py-3 text-[14px] font-medium text-white disabled:opacity-50"
            >
              🔴 {crisis.title.length > 14 ? `${crisis.title.slice(0, 14)}…` : crisis.title} 대응
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => setSheet("decide")}
              className="rounded-full bg-white px-5 py-3 text-[14px] font-medium text-black disabled:opacity-50"
            >
              ▶ {year}년차 보내기
            </button>
          )}
        </div>
      )}

      {/* 취임 첫날: 좋은 사회란? */}
      {phase === "value" && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/40 p-4">
          <div className="sg-pop flex w-full max-w-[460px] flex-col gap-2 rounded-[28px] bg-[#141414]/95 p-5">
            <p className="text-[12px] text-text-muted">{spec.policySummary}</p>
            <p className="text-[18px] font-medium text-text-primary">당신이 생각하는 좋은 사회는?</p>
            <p className="text-[12px] text-text-muted">이 답이 당신의 성공 기준이 돼요.</p>
            {VALUE_LENSES.map((l) => (
              <button
                key={l.key}
                type="button"
                onClick={() => begin(l.key)}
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

      {/* 엔딩 */}
      {phase === "end" && result && goals && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/45 p-4">
          <div className="sg-pop flex w-full max-w-[460px] flex-col gap-2 rounded-[28px] bg-[#141414]/95 p-5 text-center">
            <span className="text-[12px] text-text-muted">
              {defeat ? `${result.years}년차, 정권을 잃었어요` : `${Math.round(result.years / GAME_YEARS)}장을 돌아보며 · ${result.years}년차`} · {lensInfo.title}
            </span>
            <span className="text-[24px] font-medium text-text-primary">{(defeat ?? endingTitle(goals)).title}</span>
            <span className="text-[13px] text-text-secondary">{(defeat ?? endingTitle(goals)).text}</span>
            {(() => {
              const d = describeSociety(lastLv);
              return (
                <div className="flex flex-col gap-1 rounded-2xl bg-white/[0.05] p-3 text-left">
                  <span className="text-[12px] text-text-muted">당신이 만든 사회</span>
                  <span className="text-[15px] text-text-primary">
                    {societyName.trim() ? `「${societyName.trim()}」 · ` : ""}
                    {d.label}
                  </span>
                  {d.types.map((t) => (
                    <span key={t.key} className="text-[11px] text-text-muted">
                      {t.name}: {t.desc}
                    </span>
                  ))}
                  {d.novel && <span className="text-[11px] text-amber-200/80">역사에 없던 조합이에요. 이름을 붙여주세요.</span>}
                  <input
                    value={societyName}
                    onChange={(e) => setSocietyName(e.target.value.slice(0, 20))}
                    placeholder="이 사회에 이름 붙이기"
                    className="mt-1 rounded-xl bg-black/50 px-3 py-2 text-[13px] text-text-primary placeholder:text-text-muted focus:outline-none"
                  />
                </div>
              );
            })()}
            <div className="my-1 flex flex-col gap-1 text-left">
              {goals.map((g) => (
                <div key={g.key} className="flex items-baseline justify-between gap-2 text-[13px]">
                  <span className={g.ok ? "text-emerald-300" : "text-red-300"}>
                    {g.ok ? "✓" : "✗"} {g.label}
                  </span>
                  <span className="text-[12px] text-text-secondary">{g.now}</span>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setSheet("detail")}
              className="text-[12px] text-text-muted underline-offset-2 hover:underline"
            >
              내 결정과 ★주민의 삶 보기
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setDefeat(null);
                  setPhase("play");
                }}
                className="flex-1 rounded-full bg-white py-3 text-[14px] font-medium text-black"
              >
                {defeat ? "같은 마을에서 다시 신임 얻기" : "다음 장으로"}
              </button>
              {onExit && (
                <button
                  type="button"
                  onClick={onExit}
                  className="flex-1 rounded-full bg-white/[0.1] py-3 text-[14px] text-text-secondary"
                >
                  처음 화면
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setPhase("value")}
              className="text-[11px] text-text-muted hover:underline"
            >
              이 마을을 처음부터 다시
            </button>
          </div>
        </div>
      )}

      {/* --- 시트들 --- */}
      {sheet === "decide" && phase === "play" && (
        <Sheet onClose={closeSheet} title={played === 0 ? "첫 결정 — 어떤 방향으로 시작할까요?" : `${year}년차를 어떤 방향으로?`}>
          <p className="text-[11px] text-text-muted">고르면 바로 1년이 흘러가요.</p>
          {options.map((c) => cardButton(c, "yearEnd"))}
          {deck.map((d, i) => inventedRow(d, i, "yearEnd"))}
          {inventRow(`${played}년차 방향`, generalFocus().focus)}
        </Sheet>
      )}

      {sheet === "crisis" && crisis && needCrisis && (
        <Sheet onClose={closeSheet} title={`🔴 ${crisis.title}`}>
          <p className="text-[12px] text-red-200/80">원인: {crisis.cause}</p>
          {crisis.options.map((id) => (BASIC[id] ? cardButton(BASIC[id], "crisis") : null))}
          {deck.map((d, i) => inventedRow(d, i, "crisis"))}
          {inventRow(crisis.title, `${crisis.title}: ${crisis.cause}.`)}
        </Sheet>
      )}

      {sheet === "report" && phase === "play" && (
        <Sheet onClose={closeSheet} title="🗂️ 보좌관 보고">
          {played === 0 && (
            <p className="text-[13px] leading-relaxed text-text-secondary">
              대통령님, 아무것도 하지 않으면{" "}
              {fallYear >= 0 ? (
                <span className="text-red-300">{fallYear + 1}년차에 정권을 잃습니다.</span>
              ) : (
                "임기는 버티지만 사회가 나빠집니다."
              )}{" "}
              10년 뒤 실업 {pctS(PB[0].unemployment)} → {pctS(PB[GAME_YEARS - 1].unemployment)}, 불평등(지니){" "}
              {PB[0].gini.toFixed(2)} → {PB[GAME_YEARS - 1].gini.toFixed(2)}
              {PB[GAME_YEARS - 1].shortage > 0.05 && `, 물자 부족 ${pctS(PB[GAME_YEARS - 1].shortage)}`}.
            </p>
          )}
          <p className="text-[13px] text-text-secondary">
            🏛️ 지금 우리 사회는 <span className="text-text-primary">{describeSociety(lv).label}</span>에 가까워요.
          </p>
          {verdicts.length > 0 &&
            (() => {
              const jp = justiceProfile(verdicts);
              return (
                <p className="text-[13px] text-text-secondary">
                  ⚖️ 이 마을의 정의관: 주로 <span className="text-text-primary">'{jp.top}'</span>
                  <span className="text-[11px] text-text-muted"> — {jp.top ? PRINCIPLE_DESC[jp.top] : ""} · 판례 {verdicts.length}건</span>
                </p>
              );
            })()}
          <button type="button" onClick={() => setSheet("chronicle")} className="self-start text-[12px] text-amber-200 hover:underline">
            📜 마을 연대기 보기 ({chronicle.length})
          </button>
          <p className="text-[12px] text-text-muted">다가오는 일</p>
          <ul className="flex flex-col gap-1 text-[12px] text-text-secondary">
            {specX.shocks
              .filter((s) => s.year >= year)
              .map((s, i) => (
                <li key={i}>
                  <span className="text-text-muted">{s.year}년차</span> <span className="text-red-300">{shockLine(s)}</span>
                </li>
              ))}
            {[nextElection(year), nextElection(year) + 4]
              .filter((e) => e >= year)
              .map((e) => (
                <li key={`e${e}`}>
                  <span className="text-text-muted">{e}년차</span> 🗳️{" "}
                  선거 — 반대가 과반이면 정권을 잃어요
                </li>
              ))}
          </ul>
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
                <div key={c.key} className="flex gap-2 text-[12px]">
                  <span>{LEVEL_ICON[c.level]}</span>
                  <span className="text-text-secondary">
                    {c.title} <span className="text-text-muted">· {c.cause}</span>
                  </span>
                </div>
              ))}
            </>
          )}
          <p className="text-[11px] text-text-muted">
            동네를 탭하면 그 동네 이야기, 주민을 탭하면 그 사람의 삶을 볼 수 있어요. 🔴가 뜬 동네는 대응이 필요해요.
          </p>
        </Sheet>
      )}

      {sheet === "zone" && zoneCls && (
        <Sheet onClose={closeSheet} title={zoneCls === "center" ? "🏛️ 시청 — 나라 전체" : `🏘️ ${zoneCls}`}>
          {zoneCls === "center" ? (
            P ? (
              <ul className="flex flex-col gap-1 text-[13px] text-text-secondary">
                <li>지지 {pctS(P.support)} · 반대 {pctS(P.oppose)}</li>
                <li>
                  금고(재정) {P.fiscalBalance >= 0 ? "+" : ""}
                  {(P.fiscalBalance * 100).toFixed(1)}% · 실업 {pctS(P.unemployment)}
                </li>
                {P.shortage > 0.05 && <li>물자 부족 {pctS(P.shortage)}</li>}
                <li>떠난 사람 {P.emigrants}명</li>
              </ul>
            ) : (
              <p className="text-[12px] text-text-muted">첫 해를 보내면 나라 살림이 보여요.</p>
            )
          ) : (
            (() => {
              const r = villageResult;
              const y = r.years;
              const group = r.citizens.filter((c) => c.cls === zoneCls);
              const stay = group.filter((c) => c.emigratedYear === null || c.emigratedYear >= y);
              const n = Math.max(1, stay.length);
              const incomes = stay.map((c) => c.income[y - 1] ?? 0).sort((a, b) => a - b);
              const med = incomes[Math.floor(incomes.length / 2)] ?? 0;
              const cl = spec.classes.find((c) => c.name === zoneCls);
              return (
                <>
                  <ul className="flex flex-col gap-1 text-[13px] text-text-secondary">
                    <li>
                      {group.length}명 · 월 실수령 약 {Math.round(med / 12).toLocaleString()}만원
                    </li>
                    <li>
                      실업 {pctS(stay.filter((c) => c.unemployedYears.includes(y)).length / n)} · 반대{" "}
                      {pctS(stay.filter((c) => c.stance[y - 1] === "oppose").length / n)} · 떠남{" "}
                      {group.length - stay.length}명
                    </li>
                    {cl && <li className="text-text-muted">AI 대체 위험 {pctS(cl.aiExposure)}</li>}
                  </ul>
                  {crises
                    .filter((c) => c.cls === zoneCls)
                    .map((c) => (
                      <div key={c.key} className="flex gap-2 text-[12px]">
                        <span>{LEVEL_ICON[c.level]}</span>
                        <span className="text-text-secondary">
                          {c.title} <span className="text-text-muted">· {c.cause}</span>
                        </span>
                      </div>
                    ))}
                  {inventRow(
                    `${zoneCls}의 문제`,
                    `${zoneCls} 동네: 실업 ${pctS(stay.filter((c) => c.unemployedYears.includes(y)).length / n)}, 반대 ${pctS(stay.filter((c) => c.stance[y - 1] === "oppose").length / n)}. 이 사람들의 삶을 낫게 할 방법은?`,
                  )}
                </>
              );
            })()
          )}
        </Sheet>
      )}

      {sheet === "detail" && result && (
        <Sheet onClose={closeSheet} title="지난 10년">
          {meId !== null && result.citizens[meId] && (
            <>
              <p className="text-[12px] text-text-muted">
                ★ {result.citizens[meId].name}({result.citizens[meId].cls})
              </p>
              <ul className="flex flex-col gap-1">
                {Array.from({ length: result.years }, (_, i) => i + 1).map((y) => (
                  <li key={y} className="flex gap-3 text-[12px]">
                    <span className="w-9 shrink-0 text-text-muted">{y}년</span>
                    <span className="text-text-secondary">{voice(result.citizens[meId], y)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="text-[12px] text-text-muted">내 결정</p>
          <ul className="flex flex-col gap-1.5 text-[12px]">
            {log.map((d, i) => {
              const ks = movedKeys(d.from, d.to);
              return (
                <li key={i} className="flex gap-3">
                  <span className="w-9 shrink-0 text-text-muted">{d.year}년</span>
                  <span className="flex flex-col">
                    <span className="text-text-secondary">{d.title}</span>
                    {ks.length > 0 && (
                      <span className="text-[11px] text-text-muted">
                        {ks
                          .map((k) => {
                            const m = LEVER_META.find((x) => x.key === k)!;
                            return `${m.label} ${m.fmt(d.from[k])}→${m.fmt(d.to[k])}`;
                          })
                          .join(", ")}
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          {hasAi && (
            <>
              <p className="text-[12px] text-text-muted">다음 판의 AI 속도</p>
              <div className="flex gap-1 rounded-full bg-white/[0.06] p-1">
                {SPEEDS.map((d) => (
                  <button
                    key={d.k}
                    type="button"
                    onClick={() => setAi(d.k)}
                    className={`flex-1 rounded-full py-1.5 text-[13px] ${
                      ai === d.k ? "bg-white/[0.18] text-text-primary" : "text-text-muted"
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-text-muted">{AI_SPEED[ai].desc} (10년 평균)</p>
            </>
          )}
        </Sheet>
      )}

      {sheet === "civic" && (
        <Sheet onClose={closeSheet} title="🏛️ 마을에 보이는 제도">
          <p className="text-[11px] text-text-muted">레버는 숫자가 아니라 마을의 모습이에요. 클수록 건물이 커지고 ●가 늘어요.</p>
          {(() => {
            const pip = (v: number, a: number, b: number, c: number) => {
              const n = v >= c ? 3 : v >= b ? 2 : v >= a ? 1 : 0;
              return "●".repeat(n) + "○".repeat(3 - n);
            };
            const rows: [string, string, string][] = [
              ["🏫", `직업학교 ${pip(lv.reskill, 0.2, 0.8, 1.6)}`, "일자리를 잃은 사람이 새 일을 배워요. 클수록 다시 일하기 쉬워요."],
              ["🏢", `고용센터 ${pip(lv.unemployBenefit, 20, 50, 75)}`, "일자리를 잃으면 2년 동안 예전 월급의 일부를 받아요."],
              ["🏡", `경로당 ${pip(lv.pension, 15, 35, 55)}`, "은퇴한 사람의 연금이에요."],
              ["📦", `배급소 ${pip(lv.ration, 1, 40, 90)}`, "현금 대신 물건으로 나눠줘요. 생산이 못 따라가면 줄이 생겨요."],
              ["🤖", "AI 공장", "사람 대신 AI가 일해서 번 돈은 공장 주인(자본)에게 가요."],
              ["🟡", `세금 흐름 ${pip(lv.taxRate, 10, 20, 30)}`, "동네에서 시청으로 가는 노란 동전이에요."],
              ["🟢", `기본소득 ${pip(lv.basicIncome, 1, 40, 90)}`, "시청에서 모든 동네로 가는 초록 동전이에요."],
              ["🔵", `안전망 ${pip(lv.minLiving, 40, 80, 130)}`, "가장 어려운 동네로 가는 파란 동전과 바닥의 그물이에요."],
              ["🟣", `AI세 ${pip(lv.aiTax, 1, 20, 40)}`, "AI 공장에서 시청으로 가는 보라 동전이에요."],
              ["🧱", `출구 성벽 ${pip(lv.exitBarrier, 40, 65, 85)}`, "높을수록 나라를 떠나기 어려워요."],
              ["🚩", `국유화 깃발 ${pip(lv.stateOwnership, 15, 40, 70)}`, "기업 이익 중 국가가 가져가는 몫이에요."],
              ["🏪", `가판대 ${pip(lv.marketFreedom, 30, 60, 85)}`, "시장 자유. 많을수록 창업과 거래가 자유로워요."],
            ];
            return rows.map(([icon, name, desc]) => (
              <div key={name} className="flex gap-3 text-[12px]">
                <span className="w-6 shrink-0 text-center text-[16px]">{icon}</span>
                <span className="flex flex-col">
                  <span className="text-text-primary">{name}</span>
                  <span className="text-text-muted">{desc}</span>
                </span>
              </div>
            ));
          })()}
        </Sheet>
      )}

      {sheet === "tech" && (
        <Sheet onClose={closeSheet} title="🔮 기술을 마을에 풀어 보기">
          <p className="text-[11px] text-text-muted">
            모두가 위험하다 해도 누군가는 만들어요. 퍼지면 무슨 일이 생기고, 무엇으로 막을 수 있는지 시험해 보세요.
          </p>
          {(lv.techs ?? []).map((t) => {
            const rate = P?.techRates[t.spec.id] ?? 0;
            const POL: { k: keyof TechPolicy; icon: string; label: string }[] = [
              { k: "ban", icon: "🚫", label: "금지" },
              { k: "indicator", icon: "🔴", label: "작동 표시 의무" },
              { k: "freeZone", icon: "🕳️", label: "기술 없는 구역" },
              { k: "dataOwnership", icon: "🔐", label: "데이터는 개인 소유" },
              { k: "subsidy", icon: "💸", label: "보급 지원" },
            ];
            return (
              <div key={t.spec.id} className="flex flex-col gap-1.5 rounded-2xl bg-violet-400/[0.08] p-3">
                <span className="text-[14px] text-text-primary">
                  {t.spec.emoji} {t.spec.name} <span className="text-[11px] text-text-muted">· {t.introduced}년차에 풀림</span>
                </span>
                <span className="text-[12px] text-text-secondary">
                  보급 {pctS(rate)} · 감시 {pctS(P?.surveillance ?? 0)} · 쓰지 않는 사람의 피해 {pctS(t.spec.externality * rate * 10)}
                </span>
                <span className="flex flex-wrap gap-1">
                  {POL.map((po) => (
                    <button
                      key={po.k}
                      type="button"
                      onClick={() => {
                        const on = !t.policy[po.k];
                        setLv((l) => ({
                          ...l,
                          techs: (l.techs ?? []).map((x) => (x.spec.id === t.spec.id ? { ...x, policy: { ...x.policy, [po.k]: on } } : x)),
                        }));
                        chron(year, po.icon, `${t.spec.name}: ${po.label} ${on ? "시행" : "해제"}`);
                        pushToast(po.icon, `${t.spec.name}: ${po.label} ${on ? "시행" : "해제"} — 내년부터 적용`);
                      }}
                      className={`rounded-full px-2.5 py-1 text-[12px] ${t.policy[po.k] ? "bg-violet-300/30 text-violet-100" : "bg-white/[0.06] text-text-secondary"}`}
                    >
                      {po.icon} {po.label}
                    </button>
                  ))}
                </span>
                {t.spec.hypothesis.length > 0 && (
                  <span className="text-[11px] text-amber-200/80">
                    ⚠ 가정: {t.spec.hypothesis.map((h) => TECH_FX_LABEL[h] ?? h).join(", ")}
                  </span>
                )}
                {onInvent && (
                  <button
                    type="button"
                    onClick={() =>
                      invent(
                        `${t.spec.name} 대응`,
                        `${t.spec.name}: ${t.spec.desc} 보급 ${pctS(rate)}, 감시 ${pctS(P?.surveillance ?? 0)}. 금지하지 않고도 쓰지 않는 사람의 피해와 권력 집중을 막을 방법은?`,
                      )
                    }
                    className="self-start rounded-full bg-amber-300/15 px-3 py-1 text-[12px] text-amber-200"
                  >
                    💡 이 기술에 대한 새 규범 발명하기
                  </button>
                )}
              </div>
            );
          })}
          <p className="text-[12px] text-text-muted">풀 수 있는 기술</p>
          {[...TECH_PRESETS, ...techLibrary.filter((t) => !TECH_PRESETS.some((p2) => p2.id === t.id))]
            .filter((t) => !(lv.techs ?? []).some((x) => x.spec.id === t.id))
            .map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setLv((l) => ({ ...l, techs: [...(l.techs ?? []), { spec: t, introduced: year, policy: NO_TECH_POLICY }] }));
                  setTechLibrary((lib) => (lib.some((x) => x.id === t.id) ? lib : [...lib, t]));
                  chron(year, t.emoji, `${t.name}을(를) 마을에 풀었어요`);
                  pushToast(t.emoji, `${t.name}을(를) 풀었어요 — ${year}년차부터 퍼지기 시작해요`);
                  setSheet(null);
                }}
                className="flex gap-3 rounded-2xl bg-white/[0.06] px-3 py-3 text-left hover:bg-white/[0.12]"
              >
                <span className="text-[26px]">{t.emoji}</span>
                <span className="flex flex-col gap-0.5">
                  <span className="text-[14px] text-text-primary">{t.name}</span>
                  <span className="text-[11px] text-text-muted">{t.desc}</span>
                </span>
              </button>
            ))}
          <div className="flex flex-col gap-2 rounded-2xl bg-white/[0.04] p-3">
            <textarea
              value={techDraft}
              onChange={(e) => setTechDraft(e.target.value)}
              rows={2}
              placeholder="직접 쓰기 — 예: 생각만으로 메시지를 보내는 뇌 이식 칩"
              className="w-full resize-none rounded-xl bg-black/60 px-3 py-2 text-[13px] text-text-primary placeholder:text-text-muted focus:outline-none"
            />
            <button
              type="button"
              disabled={!techDraft.trim() || techLoading}
              onClick={async () => {
                setTechLoading(true);
                try {
                  const res = await fetch(apiPath("/api/tech-spec"), {
                    method: "POST",
                    headers: apiHeaders(),
                    body: JSON.stringify({ idea: techDraft }),
                  });
                  const data = (await res.json()) as { tech?: TechSpec; error?: string };
                  if (!res.ok || !data.tech) throw new Error(data.error ?? `요청 실패 (${res.status})`);
                  setTechLibrary((lib) => [...lib, data.tech!]);
                  setTechDraft("");
                  pushToast(data.tech.emoji, `「${data.tech.name}」을(를) 만들었어요 — 위 목록에서 풀 수 있어요`);
                } catch (e) {
                  pushToast("⚠️", `기술 만들기 실패: ${e instanceof Error ? e.message : String(e)}`);
                } finally {
                  setTechLoading(false);
                }
              }}
              className="rounded-full bg-violet-300/25 py-2 text-[13px] text-violet-100 disabled:opacity-40"
            >
              {techLoading ? "기술 만드는 중…" : "이 기술 만들기"}
            </button>
          </div>
        </Sheet>
      )}

      {sheet === "dilemma" && dilemma && needDilemma && (
        <Sheet onClose={closeSheet} title={`⚖️ ${dilemma.title}`}>
          <p className="text-[13px] leading-relaxed text-text-secondary">{dilemma.story}</p>
          {(() => {
            const prev = verdicts.filter((v) => v.kind === dilemma.kind).at(-1);
            return prev ? (
              <p className="rounded-xl bg-white/[0.05] px-3 py-2 text-[12px] text-text-muted">
                📚 판례: {prev.year}년차 같은 일에서 &ldquo;{prev.choice}&rdquo;를 골랐어요 ({prev.principle})
              </p>
            ) : null;
          })()}
          {onInvent && (
            <button
              type="button"
              onClick={() =>
                invent(
                  `딜레마: ${dilemma.title}`,
                  `[딜레마] ${dilemma.story} 선택지: ${dilemma.options.map((o) => o.label).join(" / ")}. 공리주의, 칸트의 의무론, 돌봄 윤리, 롤스의 정의론, 자유주의로 보면 각각 무엇이 옳은가? 이 선택지들 밖의 길은 없을까?`,
                )
              }
              className="rounded-2xl border border-dashed border-amber-300/40 px-4 py-3 text-left text-[13px] text-amber-200"
            >
              💭 철학 렌즈로 먼저 생각해보기 — 사고확장기
              <span className="block text-[11px] text-text-muted">공리주의·칸트·돌봄 윤리·롤스·자유주의로 같은 사건을 다르게 봐요.</span>
            </button>
          )}
          {dilemma.options.map((o) => (
            <button
              key={o.key}
              type="button"
              onClick={() => {
                setLv((l) => ({ ...l, incidents: [...(l.incidents ?? []), o.incident] }));
                const v: Verdict = { year: played, kind: dilemma.kind, title: dilemma.title, choice: o.label, principle: o.principle, outcome: o.outcome };
                setVerdicts((vs) => [...vs, v]);
                chron(played, "⚖️", `${dilemma.title}: ${o.label}`);
                pushToast("⚖️", o.outcome);
                pushToast("📚", `판례가 됐어요 — '${o.principle}': ${PRINCIPLE_DESC[o.principle]}`);
                setDilemmaDone(true);
                setSheet(null);
              }}
              className="rounded-2xl bg-white/[0.06] px-4 py-3 text-left text-[13px] text-text-primary hover:bg-white/[0.12]"
            >
              {o.label}
            </button>
          ))}
          <p className="text-[11px] text-text-muted">고르면 결과가 마을에 남고, 다음 해 사람들의 삶과 여론에 반영돼요.</p>
        </Sheet>
      )}

      {sheet === "chronicle" && (
        <Sheet onClose={closeSheet} title="📜 마을 연대기">
          {chronicle.length === 0 && <p className="text-[12px] text-text-muted">아직 기록이 없어요.</p>}
          {[...chronicle].reverse().map((c, i) => (
            <p key={i} className="text-[12px] text-text-secondary">
              <span className="text-text-muted">{c.year}년차 </span>
              {c.icon} {c.text}
            </p>
          ))}
        </Sheet>
      )}

      {sheet === "menu" && (
        <Sheet onClose={closeSheet} title="메뉴">
          {onExit && (
            <button type="button" onClick={onExit} className="rounded-2xl bg-white/[0.06] px-4 py-3 text-left text-[14px] text-text-primary">
              🏠 처음 화면으로
            </button>
          )}
          {onSandbox && (
            <button type="button" onClick={onSandbox} className="rounded-2xl bg-white/[0.06] px-4 py-3 text-left text-[14px] text-text-primary">
              🧪 자유 실험 (레버를 직접 만지는 분석 화면)
            </button>
          )}
          {phase === "play" && (
            <button
              type="button"
              onClick={() => setPhase("value")}
              className="rounded-2xl bg-white/[0.06] px-4 py-3 text-left text-[14px] text-text-primary"
            >
              ↺ 처음부터 다시
            </button>
          )}
          {onClose && (
            <button type="button" onClick={onClose} className="rounded-2xl bg-white/[0.06] px-4 py-3 text-left text-[14px] text-text-secondary">
              ✕ 가상검증 닫기
            </button>
          )}
        </Sheet>
      )}
    </div>
  );
}
