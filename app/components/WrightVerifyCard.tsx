"use client";

import { useRef, useState } from "react";
import { useIdea, principleKey } from "../state/IdeaContext";
import { CombinedIdeasBoardSection } from "./DecompositionTree";
import { feasibilityPalette, type VerifyReport } from "@/lib/verify";
import { lensLabel, type SelectedLens } from "@/lib/lenses";
import { apiPath } from "@/lib/apiPath";

// 증명 결과 카드 — 라이트 형제 표 방식. 요건(가지)마다 "빌려올 도메인"과
// "그래서 가져올 해결책"을 짧은 말로 채우고, 칸을 눌러 추천 칩으로 바꿔
// 끼운다. 주제·축·원리 어디서 증명하든 같은 카드를 쓰며, `axis`는 그 증명이
// 걸린 자리(주제면 "주제")라 고른 칩과 조합 결과가 그 자리에 묶인다.
type AutoRec = {
  domain: string;
  chipText: string;
  reason: string;
  // 도메인 떼어낸 기능 설명 — "제트 도메인이라 안 어울려" 식의 도메인
  // 인접성 기각을 피하기 위해 chip 선택 시 함수 레벨 판단 근거로 노출.
  coreFunction?: string;
  // 실제 쓰이는 산업/제품 — 신뢰 보조 (판단 기준 아님, 작은 캡션으로).
  priorArt?: string;
};
type DropdownMode = "domain" | "solution";

export default function WrightVerifyCard({
  report,
  genKey,
  lens,
  status,
  axis,
  topicText,
  showCombined = true,
}: {
  report: VerifyReport;
  genKey: string;
  lens: SelectedLens | null;
  status?: string;
  axis: string;
  topicText: string;
  // 주제 카드는 조합 결과를 별도 열에 모아 보여주므로 끈다.
  showCombined?: boolean;
}) {
  const {
    attachedChips,
    combinedIdeas,
    combineStatus,
    runCombine,
    clearCombined,
    focusedCombinedIdeaId,
    setFocusedCombinedIdeaId,
  } = useIdea();
  // 요건별 recommend-chips 결과. 키 = `${genKey}::${reqId}`.
  const [autoRecs, setAutoRecs] = useState<Record<string, AutoRec[] | null>>({});
  // 드롭다운 열림 상태 — 요건 블록 단위, "도메인" / "해결책" 두 모드.
  const [openDropdowns, setOpenDropdowns] = useState<
    Record<string, DropdownMode | null>
  >({});
  // 사용자가 고른 도메인 필터 — 해결책 드롭다운을 이 값으로 거른다.
  const [selectedDomain, setSelectedDomain] = useState<
    Record<string, string | null>
  >({});
  // "선택"만 한 chip(`${domain}::${chipText}`) — 확인을 눌러야 조합한다.
  const [selectedChipKey, setSelectedChipKey] = useState<
    Record<string, string>
  >({});
  const autoRecAttempted = useRef<Set<string>>(new Set());

  // 드롭다운을 처음 여는 순간에만 그 요건의 추천을 1회 받아온다.
  const ensureAutoRecs = (key: string, principleName: string) => {
    if (autoRecAttempted.current.has(key)) return;
    autoRecAttempted.current.add(key);
    setAutoRecs((prev) => ({ ...prev, [key]: null }));
    void fetch(apiPath("/api/recommend-chips"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        topicText,
        axis,
        principle: principleName,
        // 도메인 → 해결책 2단계 필터에서 도메인마다 선택지가 남도록 5개씩.
        perCategory: 5,
      }),
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          recommendations?: Record<
            string,
            Array<{
              chipText?: string;
              reason?: string;
              coreFunction?: string;
              priorArt?: string;
            }>
          >;
        };
        const flat: AutoRec[] = [];
        for (const [cat, arr] of Object.entries(data.recommendations ?? {})) {
          if (!Array.isArray(arr)) continue;
          for (const item of arr) {
            if (item?.chipText) {
              flat.push({
                domain: cat,
                chipText: item.chipText,
                reason: item.reason ?? "",
                coreFunction: item.coreFunction?.trim() || undefined,
                priorArt: item.priorArt?.trim() || undefined,
              });
            }
          }
        }
        if (flat.length > 0) setAutoRecs((prev) => ({ ...prev, [key]: flat }));
      })
      .catch(() => {
        // 조용히 실패 — 추천 없이 둔다.
      });
  };

  const tierOrder: Record<string, number> = { 기반: 0, 결합: 1, 완성: 2 };
  const orderedReqs = [...report.requirements].sort(
    (a, b) => (tierOrder[a.tier] ?? 9) - (tierOrder[b.tier] ?? 9),
  );
  const danglingByReq = new Map<string, string>();
  report.danglingNeeds.forEach((d) => {
    if (!danglingByReq.has(d.requirementId))
      danglingByReq.set(d.requirementId, d.token);
  });
  // 이 카드의 요건들에 묶인 조합 결과.
  const reqNames = new Set(report.requirements.map((r) => r.name));
  const cardCombines = combinedIdeas.filter(
    (c) => c.topicAxis === axis && !!c.topicName && reqNames.has(c.topicName),
  );

  return (
    <div className="flex flex-col gap-2">
      <span className="inline-flex w-fit items-center rounded-full border border-amber-400/70 bg-amber-500/25 px-2.5 py-0.5 text-[10px] font-medium text-amber-100">
        {lens ? `증명 · ${lensLabel(lens)}` : "증명"}
      </span>
      {status === "loading" && (
        <div className="text-[10px] text-text-muted">증명 중…</div>
      )}
      {status === "error" && (
        <div className="text-[10px] text-red-400">증명 실패</div>
      )}
      {report.target && (
        <div className="text-[13px] leading-5 text-text-primary md:text-[12px] md:leading-4">
          <span className="text-[10px] uppercase tracking-wider text-text-muted">
            목표
          </span>
          <div className="mt-0.5 font-semibold">{report.target}</div>
        </div>
      )}
      {(report.baselineProduct || report.baselineLimitation) && (
        <div className="rounded-md bg-white/[0.04] px-3 py-2 text-[11px] leading-5 md:text-[10px] md:leading-4">
          {report.baselineProduct && (
            <div className="text-text-secondary">
              <span className="text-[9px] uppercase tracking-wider text-text-muted">
                지금의 제품 ·{" "}
              </span>
              <span className="font-semibold text-text-primary">
                {report.baselineProduct}
              </span>
            </div>
          )}
          {report.baselineLimitation && (
            <div className="mt-0.5 text-text-secondary">
              <span className="text-[9px] uppercase tracking-wider text-rose-200/80">
                한계 ·{" "}
              </span>
              {report.baselineLimitation}
            </div>
          )}
        </div>
      )}
      {report.requirements.length > 0 && (
                  <div className="flex flex-col gap-3">
                    {/*
                      요건 블록 리스트. 각 블록:
                        - 가지 제목 (비활성, 클릭 불가)
                        - 도메인·해결책 두 보더 드롭다운 버튼이 가로로
                        - 둘 중 하나 클릭 시 동일한 inline 드롭다운 open
                      라이트 형제 표를 블록으로 세워 재구성한 포맷.
                    */}
                    {orderedReqs.map((r) => {
                      const pal = feasibilityPalette[r.feasibility];
                      const rpk = principleKey(axis, r.name);
                      const dropdownKey = `${genKey}::${r.id}`;
                      const openMode = openDropdowns[dropdownKey] ?? null;
                      const isDomainOpen = openMode === "domain";
                      const isSolutionOpen = openMode === "solution";
                      const isOpen = openMode !== null;
                      const domainFilter = selectedDomain[dropdownKey] ?? null;
                      // 이 요건에 꽂힌 칩: attachedChips 우선, 그다음 매트릭스
                      // 조합 결과(combinedIdeas, topicName이 요건명 또는
                      // "{provides} 공급원"에 걸린 것). chipText로 dedup.
                      const attached = attachedChips[rpk] ?? [];
                      const scopedTopicNames = new Set<string>([
                        r.name,
                        ...r.provides.map((p) => `${p} 공급원`),
                      ]);
                      const relatedCombined = combinedIdeas.filter(
                        (ci) =>
                          ci.topicAxis === axis &&
                          !!ci.topicName &&
                          scopedTopicNames.has(ci.topicName),
                      );
                      const seen = new Set<string>();
                      const solutions: Array<{
                        chipText: string;
                        domain?: string;
                      }> = [];
                      for (const a of attached) {
                        if (seen.has(a.chipText)) continue;
                        seen.add(a.chipText);
                        solutions.push({
                          chipText: a.chipText,
                          domain: a.kindOrCategory,
                        });
                      }
                      for (const ci of relatedCombined) {
                        if (seen.has(ci.chipText)) continue;
                        seen.add(ci.chipText);
                        solutions.push({ chipText: ci.chipText });
                      }
                      const primary = solutions[0];
                      const pool = autoRecs[dropdownKey] ?? null;
                      const topRec = pool?.[0] ?? null;
                      // 도메인 리스트 (pool에서 unique 추출, 등장 순서 유지).
                      // B안 도메인 pill 드롭다운이 이 리스트를 보여준다.
                      const uniqueDomains = pool
                        ? Array.from(new Set(pool.map((c) => c.domain)))
                        : [];
                      // 해결책 pill 드롭다운이 노출할 chip 리스트. 사용자가
                      // 도메인 필터를 명시했으면 그 도메인으로만, 아니면 전체.
                      const filteredPool = pool
                        ? domainFilter
                          ? pool.filter((c) => c.domain === domainFilter)
                          : pool
                        : null;
                      // 표시 우선순위 (도메인):
                      //   1. 사용자가 확인한 chip의 도메인 (primary)
                      //   2. 사용자가 명시 선택한 필터 도메인
                      //   3. LLM 1차 추천 (r.recommendedDomain)
                      //   4. recommend-chips 자동 추천 (topRec)
                      const displayDomain =
                        primary?.domain ??
                        domainFilter ??
                        r.recommendedDomain ??
                        topRec?.domain ??
                        null;
                      const domainIsDefault =
                        !primary?.domain &&
                        !domainFilter &&
                        (!!r.recommendedDomain || !!topRec?.domain);
                      const displaySolution =
                        primary?.chipText ??
                        r.recommendedSolution ??
                        topRec?.chipText ??
                        null;
                      const solutionIsDefault =
                        !primary &&
                        (!!r.recommendedSolution || !!topRec?.chipText);
                      const infeasibleWarn =
                        r.feasibility === "infeasible";
                      const danglingWarn = danglingByReq.has(r.id);
                      // 둘 중 하나의 모드로 드롭다운을 토글. 같은 모드 재
                      // 클릭 시 닫히고, 다른 모드 클릭 시 그 모드로 전환.
                      // 어느 쪽을 열든 pool이 공유되므로 양쪽 다 lazy fetch
                      // 트리거.
                      const openAs = (mode: DropdownMode) => {
                        setOpenDropdowns((prev) => {
                          const curr = prev[dropdownKey] ?? null;
                          return {
                            ...prev,
                            [dropdownKey]: curr === mode ? null : mode,
                          };
                        });
                        ensureAutoRecs(dropdownKey, r.name);
                      };
                      // 도메인 리스트에서 하나를 고르면 그 도메인으로 필터
                      // 세팅 + 해결책 모드로 자동 전환 (B안의 2단계 흐름:
                      // "먼저 분야 → 그 안에서").
                      const pickDomain = (domain: string | null) => {
                        setSelectedDomain((prev) => ({
                          ...prev,
                          [dropdownKey]: domain,
                        }));
                        setOpenDropdowns((prev) => ({
                          ...prev,
                          [dropdownKey]: "solution",
                        }));
                        // 필터가 바뀌면 이전에 선택된 chip이 보이지 않을
                        // 수 있으므로 선택 초기화.
                        setSelectedChipKey((prev) => {
                          const next = { ...prev };
                          delete next[dropdownKey];
                          return next;
                        });
                      };
                      const confirmChip = async (chip: AutoRec) => {
                        // 요건을 selectedPrinciple로 세팅 → runCombine의
                        // topicFacet이 이 요건을 가리킴 → combinedIdea가
                        // 생성되어 primary로 올라옴.
                        setOpenDropdowns((prev) => ({
                          ...prev,
                          [dropdownKey]: null,
                        }));
                        setSelectedChipKey((prev) => {
                          const next = { ...prev };
                          delete next[dropdownKey];
                          return next;
                        });
                        try {
                          await runCombine({
                            chipText: chip.chipText,
                            chipCategory: chip.domain,
                            chipReason: chip.reason || undefined,
                            topicFacet: { axis, principle: r.description || r.name },
                            topicName: r.name,
                          });
                        } catch {
                          // 조용히 실패 — 상태는 그대로
                        }
                      };
                      // 사용자가 어떤 chip을 "선택"만 한 상태 (아직 combine
                      // 실행 전). 식별자는 "${domain}::${chipText}"로, 필터
                      // 변화에 안정적.
                      const chipIdOf = (c: AutoRec) =>
                        `${c.domain}::${c.chipText}`;
                      const selChipId = selectedChipKey[dropdownKey] ?? null;
                      const selectedChip = filteredPool
                        ? (filteredPool.find(
                            (c) => chipIdOf(c) === selChipId,
                          ) ?? null)
                        : null;
                      const pillBase =
                        "inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-left transition-colors";
                      const domainPillClass = (() => {
                        if (primary?.domain)
                          return `${pillBase} border-white/20 bg-white/[0.06] text-text-primary hover:border-white/40`;
                        if (domainIsDefault)
                          return `${pillBase} border-white/15 bg-white/[0.03] italic text-text-muted hover:border-white/30 hover:text-text-primary`;
                        if (infeasibleWarn || danglingWarn)
                          return `${pillBase} border-dashed border-rose-300/60 text-rose-200 hover:border-rose-300`;
                        return `${pillBase} border-dashed border-white/25 text-text-muted hover:border-white/40 hover:text-text-primary`;
                      })();
                      const solutionPillClass = (() => {
                        if (primary)
                          return `${pillBase} border-white/20 bg-white/[0.06] text-text-primary hover:border-white/40`;
                        if (solutionIsDefault)
                          return `${pillBase} border-white/15 bg-white/[0.03] italic text-text-muted hover:border-white/30 hover:text-text-primary`;
                        if (infeasibleWarn || danglingWarn)
                          return `${pillBase} border-dashed border-rose-300/60 text-rose-200 hover:border-rose-300`;
                        return `${pillBase} border-dashed border-white/25 text-text-muted hover:border-white/40 hover:text-text-primary`;
                      })();
                      return (
                        <div
                          key={r.id}
                          className="flex flex-col gap-1.5"
                        >
                          {/* 가지 — 제목, 비활성 */}
                          <div
                            className={`text-[14px] font-semibold md:text-[13px] ${pal.text}`}
                            aria-disabled
                          >
                            {r.name}
                          </div>
                          {/* 도메인 + 해결책 — 각자 보더 가진 드롭다운형
                              버튼. B안: 도메인은 분야 필터 모드, 해결책은
                              필터된 chip 리스트 모드. */}
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openAs("domain")}
                              className={domainPillClass}
                              aria-expanded={isDomainOpen}
                            >
                              <span className="text-[9px] uppercase tracking-wider text-text-muted">
                                도메인
                              </span>
                              <span className="text-[13px] md:text-[12px]">
                                {displayDomain ?? "선택"}
                              </span>
                              <span className="text-text-muted">▾</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openAs("solution")}
                              className={solutionPillClass}
                              aria-expanded={isSolutionOpen}
                            >
                              <span className="text-[9px] uppercase tracking-wider text-text-muted">
                                해결책
                              </span>
                              {(infeasibleWarn || danglingWarn) &&
                                !primary && (
                                  <span className="text-rose-300">
                                    ⚠
                                  </span>
                                )}
                              <span className="text-[13px] md:text-[12px]">
                                {displaySolution ?? "선택"}
                              </span>
                              <span className="text-text-muted">▾</span>
                            </button>
                          </div>
                          {/* 도메인 모드 — pool에서 unique 도메인만 리스트.
                              클릭 시 selectedDomain 세팅 + 해결책 모드로 자동
                              전환. "모두" 옵션으로 필터 해제도 가능. */}
                          {isDomainOpen && (
                            <div className="mt-0.5 flex flex-col gap-0.5 rounded-md border border-white/[0.1] bg-white/[0.04] p-1.5">
                              {pool === null ? (
                                <div className="px-2 py-1.5 text-[11px] text-text-muted">
                                  추천 로딩…
                                </div>
                              ) : uniqueDomains.length === 0 ? (
                                <div className="px-2 py-1.5 text-[11px] text-text-muted">
                                  추천 없음
                                </div>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => pickDomain(null)}
                                    className={`flex items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-[12px] transition-colors ${
                                      domainFilter === null
                                        ? "bg-white/[0.1] text-text-primary"
                                        : "text-text-muted hover:bg-white/[0.06]"
                                    }`}
                                  >
                                    <span>모두 보기</span>
                                    <span className="shrink-0 text-[10px] text-text-muted">
                                      {pool.length}개
                                    </span>
                                  </button>
                                  {uniqueDomains.map((d) => {
                                    const count = pool.filter(
                                      (c) => c.domain === d,
                                    ).length;
                                    const isActive = domainFilter === d;
                                    return (
                                      <button
                                        key={`dom-${d}`}
                                        type="button"
                                        onClick={() => pickDomain(d)}
                                        className={`flex items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-[12px] transition-colors ${
                                          isActive
                                            ? "bg-white/[0.1] text-text-primary"
                                            : "text-text-primary hover:bg-white/[0.06]"
                                        }`}
                                      >
                                        <span className="truncate">{d}</span>
                                        <span className="shrink-0 text-[10px] text-text-muted">
                                          {count}개
                                        </span>
                                      </button>
                                    );
                                  })}
                                </>
                              )}
                            </div>
                          )}
                          {/* 해결책 모드 — domainFilter로 필터된 chip 리스트.
                              각 chip 클릭 = "선택"만 (combine은 아직). 선택
                              chip 바로 아래에 핵심 함수·priorArt·확인 버튼이
                              펼쳐지고, 확인에서 비로소 조합을 돌린다. */}
                          {isSolutionOpen && (
                            <div className="mt-0.5 flex flex-col gap-0.5 rounded-md border border-white/[0.1] bg-white/[0.04] p-1.5">
                              {domainFilter && (
                                <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-2 pb-1.5 pt-0.5 text-[10px] text-text-muted">
                                  <span>
                                    도메인:{" "}
                                    <span className="text-text-secondary">
                                      {domainFilter}
                                    </span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => pickDomain(null)}
                                    className="rounded text-text-muted hover:text-text-primary"
                                  >
                                    해제 ×
                                  </button>
                                </div>
                              )}
                              {pool === null ? (
                                <div className="px-2 py-1.5 text-[11px] text-text-muted">
                                  추천 로딩…
                                </div>
                              ) : !filteredPool || filteredPool.length === 0 ? (
                                <div className="px-2 py-1.5 text-[11px] text-text-muted">
                                  {domainFilter
                                    ? "이 도메인에 추천 없음"
                                    : "추천 없음"}
                                </div>
                              ) : (
                                filteredPool.map((chip) => {
                                  const chipId = chipIdOf(chip);
                                  const isSelected =
                                    selChipId === chipId &&
                                    selectedChip !== null;
                                  return (
                                    <div
                                      key={chipId}
                                      className="flex flex-col"
                                    >
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setSelectedChipKey((prev) =>
                                            prev[dropdownKey] === chipId
                                              ? (() => {
                                                  const next = { ...prev };
                                                  delete next[dropdownKey];
                                                  return next;
                                                })()
                                              : {
                                                  ...prev,
                                                  [dropdownKey]: chipId,
                                                },
                                          )
                                        }
                                        title={chip.reason || undefined}
                                        aria-expanded={isSelected}
                                        className={`flex items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-[12px] transition-colors ${
                                          isSelected
                                            ? "bg-white/[0.1] text-text-primary"
                                            : "hover:bg-white/[0.06]"
                                        }`}
                                      >
                                        <span className="truncate text-text-primary">
                                          {chip.chipText}
                                        </span>
                                        <span className="shrink-0 text-[10px] text-text-muted">
                                          {chip.domain}
                                        </span>
                                      </button>
                                      {isSelected && (
                                        <div className="mb-1 ml-2 mr-1 mt-1 flex flex-col gap-2 rounded-md border border-white/[0.14] bg-white/[0.05] px-2.5 py-2">
                                          {/* 핵심 함수 — 도메인/맥락 떼어낸
                                              기능 설명. 사용자가 "제트
                                              도메인이라 안 어울려" 식의 도메인
                                              기각을 피하고, 이 함수가 요건의
                                              needs/provides와 매칭되는지로
                                              판단할 수 있게 함. */}
                                          <div className="flex flex-col gap-0.5">
                                            <span className="text-[9px] uppercase tracking-wider text-text-muted">
                                              핵심 함수
                                            </span>
                                            <span className="text-[12px] leading-snug text-text-primary">
                                              {chip.coreFunction ||
                                                chip.reason ||
                                                "설명 없음"}
                                            </span>
                                          </div>
                                          {/* 요건 매칭 — 이 chip이 끼워질
                                              자리의 needs/provides 토큰 나열.
                                              LLM이 평가한 매칭 아님(그건
                                              매트릭스 패널에서 함). 여기선
                                              사용자가 핵심 함수와 토큰을 눈
                                              으로 매칭. */}
                                          {(r.needs.length > 0 ||
                                            r.provides.length > 0) && (
                                            <div className="flex flex-col gap-1">
                                              <span className="text-[9px] uppercase tracking-wider text-text-muted">
                                                이 요건의 매칭 지점
                                              </span>
                                              <div className="flex flex-wrap gap-1">
                                                {r.needs.map((t) => (
                                                  <span
                                                    key={`need-${t}`}
                                                    className="inline-flex items-center gap-1 rounded border border-white/[0.14] bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-text-secondary"
                                                  >
                                                    <span className="text-text-muted">
                                                      ←
                                                    </span>
                                                    {t}
                                                  </span>
                                                ))}
                                                {r.provides.map((t) => (
                                                  <span
                                                    key={`prov-${t}`}
                                                    className="inline-flex items-center gap-1 rounded border border-white/[0.14] bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-text-secondary"
                                                  >
                                                    <span className="text-text-muted">
                                                      →
                                                    </span>
                                                    {t}
                                                  </span>
                                                ))}
                                              </div>
                                            </div>
                                          )}
                                          {/* priorArt — 신뢰 보조. 작게,
                                              판단 기준으로 쓰지 않도록 격하. */}
                                          {chip.priorArt && (
                                            <div className="text-[10px] italic text-text-muted">
                                              쓰이는 곳: {chip.priorArt}
                                            </div>
                                          )}
                                          <div className="flex justify-end">
                                            <button
                                              type="button"
                                              onClick={() =>
                                                void confirmChip(chip)
                                              }
                                              className="rounded border border-white/30 bg-white/[0.08] px-3 py-1 text-[11px] font-medium text-text-primary transition-colors hover:bg-white/[0.14]"
                                            >
                                              확인
                                            </button>
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>      )}
      {showCombined && (cardCombines.length > 0 || combineStatus === "loading") && (
        <CombinedIdeasBoardSection
          combinedIdeas={cardCombines}
          combineStatus={combineStatus === "loading" ? "loading" : "idle"}
          clearCombined={clearCombined}
          focusedCombinedIdeaId={focusedCombinedIdeaId}
          setFocusedCombinedIdeaId={setFocusedCombinedIdeaId}
          parentAxis={axis}
        />
      )}
    </div>
  );
}
