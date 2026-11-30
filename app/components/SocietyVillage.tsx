"use client";

import { useCallback, useMemo } from "react";
import type { Citizen, Levers, SocietyResult, SocietySpec } from "@/lib/sim/society";
import Village2D, { type CenterMood, type CivicView, type VillageStatus, type ZoneMood } from "./Village2D";
import { detectCrises, type Crisis } from "@/lib/sim/societyCrisis";

// 사회 시뮬 결과 → 2D 마을. 자유 실험 화면과 통치자 게임 엔딩이 함께 쓴다.

export const SUPPORT = "#4be08a";
export const OPPOSE = "#ff5a5a";
export const NEUTRAL = "#9a9a9a";

type Stance = "support" | "neutral" | "oppose" | "gone";
export const stanceAt = (c: Citizen, y: number): Stance =>
  c.emigratedYear !== null && c.emigratedYear <= y ? "gone" : c.stance[y - 1] ?? "neutral";

export default function SocietyVillage({
  spec,
  result,
  onPick,
  meId = null,
  live = false,
  fill = false,
  tint = null,
  markers = null,
  centerMarker = null,
  onZoneTap,
  levers = null,
  zoneTints = null,
}: {
  spec: SocietySpec;
  result: SocietyResult;
  onPick: (c: Citizen) => void;
  meId?: number | null;
  live?: boolean; // 통치 게임: 한 해씩 늘어나는 결과를 이어서 보여줌
  fill?: boolean; // 전체화면 게임
  tint?: string | null; // 계절 색감
  markers?: Record<string, string> | null; // 계층 이름 → 동네 위 아이콘 (위기)
  centerMarker?: string | null;
  onZoneTap?: (cls: string | "center" | "civic") => void;
  levers?: Levers | null; // 지금 제도 — 마을의 사물로 그린다
  zoneTints?: Record<string, string> | null; // 계층 이름 → 동네 색 (보기 모드·미리보기)
}) {
  // 사람·동네 구성은 같은 사회(spec)에서 바뀌지 않는다. live에선 이걸 고정해야
  // 해마다 마을이 처음부터 다시 그려지지 않는다.
  const nPeople = result.citizens.length;
  const people = useMemo(
    () => result.citizens.map((c) => ({ id: c.id, segment: c.cls })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    live ? [spec, nPeople] : [result],
  );
  const segments = useMemo(() => spec.classes.map((c) => c.name), [spec]);
  const priorityIds = useMemo(
    () => [...(meId !== null ? [meId] : []), ...(live ? [] : result.events.map((e) => e.citizenId))],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    live ? [meId] : [result, meId],
  );
  const village = useMemo(
    () => ({
      people,
      segments,
      priorityIds,
      events: result.events.map((e) => ({ tick: e.year, personId: e.citizenId, bubble: e.bubble })),
    }),
    [people, segments, priorityIds, result],
  );

  // 해마다 위기 판정 → 동네·시청 연출
  const crisesByYear = useMemo(() => {
    const m = new Map<number, Crisis[]>();
    for (let y = 1; y <= result.years; y++) m.set(y, detectCrises(result, spec, y));
    return m;
  }, [result, spec]);
  const zoneMood = useCallback(
    (i: number, y: number): ZoneMood => {
      const cls = spec.classes[i]?.name;
      const list = (crisesByYear.get(y) ?? []).filter((c) => c.cls === cls);
      const lv = (k: Crisis["kind"]) => list.find((c) => c.kind === k)?.level;
      const darkLv = lv("dark");
      const dark = darkLv === "erupt" ? 1 : darkLv === "warn" ? 0.6 : darkLv === "omen" ? 0.35 : 0;
      const mood: ZoneMood = { dark };
      if (lv("strike") === "erupt") Object.assign(mood, { picket: true, sign: "파업!", signColor: "#e0453a" });
      else if (lv("exodus") === "erupt") Object.assign(mood, { sign: "이주 행렬", signColor: "#3a7bd5" });
      else if (darkLv === "erupt") Object.assign(mood, { sign: "불 꺼진 거리", signColor: "#555a70" });
      else if (lv("trap") === "erupt") Object.assign(mood, { sign: "일해도 손해", signColor: "#8a7a5a" });
      else if (lv("rehire")) Object.assign(mood, { sign: "다시 일터로", signColor: "#2f9e5b" });
      const mk = cls ? markers?.[cls] : undefined;
      if (mk) Object.assign(mood, { marker: mk, highlight: true });
      const tint = cls ? zoneTints?.[cls] : undefined;
      if (tint) mood.tint = tint;
      return mood;
    },
    [crisesByYear, spec, markers, zoneTints],
  );
  const centerMood = useCallback(
    (y: number): CenterMood => {
      const P = result.policy[y - 1];
      if (!P) return {};
      return {
        treasury: Math.max(0, Math.min(1, (P.fiscalBalance + 0.08) / 0.12)),
        closed: P.fiscalBalance < -0.06,
        festival: P.support >= 0.6,
        notice: P.surveillance >= 0.5 ? "감시 사회" : P.shortage >= 0.3 ? "물자 부족 · 배급 줄" : undefined,
      };
    },
    [result],
  );
  // 제도의 모습 — 레버 값을 건물 크기·동전 흐름·성벽·깃발·가판대로
  const civic = useMemo<CivicView | null>(() => {
    if (!levers) return null;
    const lvl = (v: number, a: number, b: number, c: number) => (v >= c ? 3 : v >= b ? 2 : v >= a ? 1 : 0);
    const P = result.policy[result.years - 1];
    const poorest = spec.classes.reduce((m, c, i) => (c.income < spec.classes[m].income ? i : m), 0);
    const flows: CivicView["flows"] = [];
    spec.classes.forEach((_, i) => {
      flows.push({ from: i, to: "center", color: "#f6d365", amount: levers.taxRate / 40 });
      if (levers.basicIncome > 0) flows.push({ from: "center", to: i, color: "#4be08a", amount: levers.basicIncome / 80 });
    });
    flows.push({
      from: "center",
      to: poorest,
      color: "#8fd3ff",
      amount: (levers.minLiving + levers.unemployBenefit) / 160,
    });
    const hasAi = (P?.aiShare ?? 0) > 0.01;
    if (hasAi && levers.aiTax > 0) flows.push({ from: "factory", to: "center", color: "#c38bff", amount: levers.aiTax / 30 });
    return {
      buildings: [
        { emoji: "🏫", level: lvl(levers.reskill, 0.2, 0.8, 1.6) },
        { emoji: "🏢", level: lvl(levers.unemployBenefit, 20, 50, 75) },
        { emoji: "🏡", level: lvl(levers.pension, 15, 35, 55) },
        { emoji: "📦", level: lvl(levers.ration, 1, 40, 90) },
        { emoji: "🤖", level: hasAi ? lvl(P!.aiShare, 0.01, 0.15, 0.3) : 0 },
        // 발명한 제도는 새 건물로 선다
        ...(levers.programs ?? []).slice(0, 4).map((pr) => ({ emoji: pr.emoji, level: 2 })),
        // 풀린 기술 — 많이 퍼질수록 크게
        ...(levers.techs ?? []).slice(0, 3).map((t) => ({
          emoji: t.spec.emoji,
          level: lvl(P?.techRates[t.spec.id] ?? 0.01, 0.01, 0.3, 0.7),
        })),
      ],
      flows,
      wall: levers.exitBarrier / 100,
      flags: levers.stateOwnership / 100,
      stalls: levers.marketFreedom / 100,
      net: { zone: poorest, level: lvl(levers.minLiving, 40, 80, 130) },
    };
  }, [levers, result, spec]);

  const progEmoji = useMemo(
    () => new Map((levers?.programs ?? []).map((pr) => [pr.id, pr.emoji])),
    [levers],
  );
  const techEmoji = useMemo(() => new Map((levers?.techs ?? []).map((t) => [t.spec.id, t.spec.emoji])), [levers]);

  const statusAt = useCallback(
    (id: number, y: number): VillageStatus => {
      const c = result.citizens[id];
      if (!c) return { icon: null };
      const st = stanceAt(c, y);
      if (st === "gone" || (c.diedYear !== null && c.diedYear <= y)) return { icon: null, gone: true };
      const faded = c.unemployedYears.includes(y); // 일자리를 잃은 사람은 흐릿하게
      if (id === meId) return { icon: "★", iconColor: "#ffd84b", faded };
      // 발명한 제도에 참여한 사람은 그 제도의 아이콘을 머리 위에
      const joined = c.programs.find((pj) => pj.year === y);
      if (joined) return { icon: progEmoji.get(joined.id) ?? "🧪", faded };
      // 기술을 쓰는 사람은 그 기술의 아이콘을
      const used = Object.entries(c.techAdopted).find(([, yr]) => yr <= y);
      if (used) return { icon: techEmoji.get(used[0]) ?? "🔮", faded };
      if (st === "support") return { icon: "+", iconColor: SUPPORT, faded };
      if (st === "oppose") return { icon: "−", iconColor: OPPOSE, faded };
      return { icon: null, faded };
    },
    [result, meId, progEmoji, techEmoji],
  );
  const visitsAt = useCallback(
    (id: number, y: number) => Boolean(result.citizens[id]?.protestYears.includes(y)),
    [result],
  );
  const legend = useCallback(
    (y: number) => {
      const n = { support: 0, neutral: 0, oppose: 0, gone: 0 };
      for (const c of result.citizens) n[stanceAt(c, y)]++;
      return [
        { icon: "+", color: SUPPORT, label: "지지", n: n.support },
        { icon: "·", color: NEUTRAL, label: "중립", n: n.neutral },
        { icon: "−", color: OPPOSE, label: "반대", n: n.oppose },
        { icon: "→", color: "#8fd3ff", label: "떠남", n: n.gone },
      ];
    },
    [result],
  );

  return (
    <Village2D
      people={village.people}
      segments={village.segments}
      ticks={result.years}
      tickUnit="년차"
      centerName="시청"
      center="hall"
      statusAt={statusAt}
      visitsAt={visitsAt}
      events={village.events}
      legend={legend}
      priorityIds={village.priorityIds}
      footnote={`흐릿한 사람은 일자리를 잃은 사람, 어두운 동네는 실업이 번지는 곳, 시청 위 막대는 금고예요. 반대가 35%를 넘으면 시청 앞에 모여요.${meId !== null ? " ★는 당신이에요." : ""}`}
      live={live}
      zoneMood={zoneMood}
      centerMood={centerMood}
      fill={fill}
      tint={tint}
      centerMarker={centerMarker}
      civic={civic}
      onZoneTap={
        onZoneTap
          ? (z) => onZoneTap(z === "center" || z === "civic" ? z : spec.classes[z]?.name ?? "center")
          : undefined
      }
      onPick={(id) => {
        const c = result.citizens[id];
        if (c) onPick(c);
      }}
    />
  );
}
