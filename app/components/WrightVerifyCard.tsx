"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useIdea, principleKey } from "../state/IdeaContext";
import { CombinedIdeasBoardSection } from "./DecompositionTree";
import type { RequirementPart, VerifyReport } from "@/lib/verify";
import type { SelectedLens } from "@/lib/lenses";
import { apiPath } from "@/lib/apiPath";

// 증명 결과 카드 — 라이트 형제 표 방식. 조건(요건)마다 두 줄:
//   1줄 조건 이름, 2줄 빌려온 도메인 · 해결책(▾), 오른쪽에 상태 배지.
// 줄을 누르면 아래에서 시트가 올라와 도메인별로 다른 해결책을 고르고
// "이걸로 바꾸기"로 확정한다(확정하면 그 조건에 조합이 붙는다).
type AutoRec = {
  domain: string;
  chipText: string;
  reason: string;
  coreFunction?: string;
  priorArt?: string;
};

// 받침이 있으면 "을", 없으면 "를".
function eul(word: string): string {
  const ch = word.charCodeAt(word.length - 1) - 0xac00;
  if (ch < 0 || ch > 11171) return "를";
  return ch % 28 === 0 ? "를" : "을";
}

export default function WrightVerifyCard({
  report,
  genKey,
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
    memos,
  } = useIdea();
  const [autoRecs, setAutoRecs] = useState<Record<string, AutoRec[] | null>>({});
  const autoRecAttempted = useRef<Set<string>>(new Set());
  // 시트를 연 조건(요건 id), 그 시트의 도메인 필터, 펼친 후보.
  const [sheetReq, setSheetReq] = useState<string | null>(null);
  const [domainFilter, setDomainFilter] = useState<string | null>(null);
  const [openCand, setOpenCand] = useState<string | null>(null);
  const [memoPick, setMemoPick] = useState(false);

  const ensureAutoRecs = (key: string, principleName: string) => {
    if (autoRecAttempted.current.has(key)) return;
    autoRecAttempted.current.add(key);
    setAutoRecs((prev) => ({ ...prev, [key]: null }));
    void fetch(apiPath("/api/recommend-chips"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ topicText, axis, principle: principleName, perCategory: 5 }),
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          recommendations?: Record<
            string,
            Array<{ chipText?: string; reason?: string; coreFunction?: string; priorArt?: string }>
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
        setAutoRecs((prev) => ({ ...prev, [key]: flat }));
      })
      .catch(() => {
        setAutoRecs((prev) => ({ ...prev, [key]: [] }));
      });
  };

  const tierOrder: Record<string, number> = { 기반: 0, 결합: 1, 완성: 2 };
  const orderedReqs = [...report.requirements].sort(
    (a, b) => (tierOrder[a.tier] ?? 9) - (tierOrder[b.tier] ?? 9),
  );
  const dangling = new Set(report.danglingNeeds.map((d) => d.requirementId));

  // 조건마다 지금 쓰는 해결책 — 사용자가 확정한 것 > 1차 추천.
  const current = (r: RequirementPart) => {
    const attached = attachedChips[principleKey(axis, r.name)] ?? [];
    const names = new Set([r.name, ...r.provides.map((p) => `${p} 공급원`)]);
    const combined = combinedIdeas.filter(
      (ci) => ci.topicAxis === axis && !!ci.topicName && names.has(ci.topicName),
    );
    const chosen =
      attached[0]
        ? { domain: attached[0].kindOrCategory, solution: attached[0].chipText }
        : combined[0]
          ? { domain: "", solution: combined[0].chipText }
          : null;
    const domain = chosen?.domain || r.recommendedDomain || "";
    const solution = chosen?.solution || r.recommendedSolution || "";
    const blocked =
      !chosen && (r.feasibility !== "feasible" || dangling.has(r.id) || !solution);
    return { domain, solution, chosen: !!chosen, blocked };
  };

  const rows = orderedReqs.map((r) => ({ r, cur: current(r) }));
  const okCount = rows.filter((x) => !x.cur.blocked).length;

  const reqNames = new Set(report.requirements.map((r) => r.name));
  const cardCombines = combinedIdeas.filter(
    (c) => c.topicAxis === axis && !!c.topicName && reqNames.has(c.topicName),
  );

  const openSheet = (r: RequirementPart) => {
    setSheetReq(r.id);
    setDomainFilter(null);
    setOpenCand(null);
    setMemoPick(false);
    ensureAutoRecs(`${genKey}::${r.id}`, r.name);
  };
  const closeSheet = () => setSheetReq(null);
  const sheetRow = rows.find((x) => x.r.id === sheetReq) ?? null;

  const confirm = async (r: RequirementPart, chipText: string, domain: string, reason?: string) => {
    closeSheet();
    try {
      await runCombine({
        chipText,
        chipCategory: domain,
        chipReason: reason || undefined,
        topicFacet: { axis, principle: r.description || r.name },
        topicName: r.name,
      });
    } catch {
      // 조용히 실패 — 상태는 그대로
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-[18px] border border-white/10 bg-[#141414] p-4">
        {report.target && (
          <div className="text-[19px] font-bold leading-[26px] text-text-primary md:text-[15px] md:leading-5">
            {report.target}
          </div>
        )}
        {report.baselineLimitation && (
          <div className="mt-1 text-[13px] leading-5 text-[#c8c8c8] md:text-[11.5px] md:leading-4">
            {report.baselineLimitation}
          </div>
        )}
        {status === "loading" && <div className="mt-2 text-[12px] text-text-muted">증명 중…</div>}
        {status === "error" && <div className="mt-2 text-[12px] text-red-400">증명 실패</div>}

        {rows.length > 0 && (
          <>
            {/* 블록 머리: [증명] · 실제로 되려면? · 채운 부품 수 */}
            <div className="mt-3.5 flex items-center gap-2">
              <span className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold text-white ring-1 ring-inset ring-white/60">
                증명
              </span>
              <span className="flex-1 text-[12px] font-bold text-[#d4d4d4] md:text-[11px]">
                실제로 되려면?
              </span>
              <span className="text-[12px] text-[#a0a0a0] md:text-[11px]">
                부품 {okCount} / {rows.length}
              </span>
            </div>
            <div className="mt-2 flex flex-col gap-1.5">
              {rows.map(({ r, cur }) => {
                const on = sheetReq === r.id;
                const empty = cur.blocked;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => (on ? closeSheet() : openSheet(r))}
                    aria-label={`${r.name} 해결책 고르기`}
                    className={`flex min-h-[44px] items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-left ${
                      empty
                        ? "border-[1.5px] border-dashed border-white/60"
                        : on
                          ? "bg-white/[0.12] ring-1 ring-inset ring-white/50"
                          : "bg-white/[0.06]"
                    }`}
                  >
                    {empty ? (
                      <span aria-hidden className="h-[18px] w-[18px] shrink-0 rounded-full ring-[1.5px] ring-inset ring-white" />
                    ) : (
                      <span
                        aria-hidden
                        className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-white text-[11px] font-bold text-black"
                      >
                        ✓
                      </span>
                    )}
                    <span
                      className={`w-[88px] shrink-0 text-[12.5px] leading-[17px] md:w-[80px] md:text-[11.5px] ${
                        empty ? "font-semibold text-white" : "text-[#a0a0a0]"
                      }`}
                    >
                      {r.name}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      {cur.solution ? (
                        <>
                          {cur.domain && (
                            <span className="truncate text-[11px] text-[#8a8a8a] md:text-[10px]">{cur.domain}</span>
                          )}
                          <span
                            className={`line-clamp-2 text-[13.5px] leading-[19px] md:text-[12px] md:leading-[17px] ${
                              empty ? "text-[#a0a0a0]" : "font-medium text-text-primary"
                            }`}
                          >
                            {cur.solution}
                          </span>
                        </>
                      ) : (
                        <span className="text-[12.5px] text-[#a0a0a0] md:text-[11.5px]">비어 있음 · 눌러서 채우기</span>
                      )}
                      {empty && cur.solution && (
                        <span className="text-[11px] text-[#a0a0a0] md:text-[10px]">확인 필요 · 눌러서 바꾸기</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>

      {sheetRow &&
        typeof document !== "undefined" &&
        createPortal(
          <ProofSheet
            r={sheetRow.r}
            cur={sheetRow.cur}
            pool={autoRecs[`${genKey}::${sheetRow.r.id}`] ?? null}
            domainFilter={domainFilter}
            setDomainFilter={(d) => {
              setDomainFilter(d);
              setOpenCand(null);
            }}
            openCand={openCand}
            setOpenCand={setOpenCand}
            memoPick={memoPick}
            setMemoPick={setMemoPick}
            memos={memos}
            onClose={closeSheet}
            onConfirm={(chipText, domain, reason) => void confirm(sheetRow.r, chipText, domain, reason)}
          />,
          document.body,
        )}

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

function ProofSheet({
  r,
  cur,
  pool,
  domainFilter,
  setDomainFilter,
  openCand,
  setOpenCand,
  memoPick,
  setMemoPick,
  memos,
  onClose,
  onConfirm,
}: {
  r: RequirementPart;
  cur: { domain: string; solution: string; blocked: boolean };
  pool: AutoRec[] | null;
  domainFilter: string | null;
  setDomainFilter: (d: string | null) => void;
  openCand: string | null;
  setOpenCand: (k: string | null) => void;
  memoPick: boolean;
  setMemoPick: (v: boolean) => void;
  memos: Array<{ id: string; text: string; createdAt: number }>;
  onClose: () => void;
  onConfirm: (chipText: string, domain: string, reason?: string) => void;
}) {
  const domains = pool ? Array.from(new Set(pool.map((c) => c.domain))) : [];
  const list = pool ? (domainFilter ? pool.filter((c) => c.domain === domainFilter) : pool) : null;
  const pill = (on: boolean) =>
    `h-[34px] shrink-0 whitespace-nowrap rounded-full px-3 text-[13px] md:h-7 md:text-[12px] ${
      on ? "bg-white font-bold text-black" : "border border-white/15 text-text-secondary"
    }`;
  const sub = cur.blocked
    ? r.rationale || "아직 확인이 필요해요. 분야를 골라 다른 방법을 볼 수 있어요."
    : "고르면 나머지 조건은 그대로 두고 다시 따져요.";
  return (
    <div className="fixed inset-0 z-[60] flex flex-col justify-end">
      <button type="button" aria-label="닫기" onClick={onClose} className="absolute inset-0 bg-black/50" />
      <div className="relative mx-auto flex max-h-[78vh] w-full flex-col gap-2.5 overflow-hidden rounded-t-[24px] border-t border-white/10 bg-[#141414] px-3.5 pb-[calc(env(safe-area-inset-bottom,0px)+16px)] pt-2.5 md:max-w-[560px]">
        <button type="button" onClick={onClose} aria-label="닫기" className="mx-auto h-1 w-9 shrink-0 rounded-full bg-white/20" />
        <div className="flex shrink-0 flex-col gap-0.5">
          <span className="text-[14px] font-bold text-text-primary">
            &quot;{r.name}&quot;{eul(r.name)} 해낼 방법
          </span>
          <span className="text-[11.5px] leading-[17px] text-text-muted">{sub}</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex flex-col gap-2">
            {cur.solution && (
              <div className="flex min-h-[50px] items-center gap-2.5 rounded-[14px] border border-white/75 bg-[#1f1f1f] px-3 py-1.5">
                <div className="flex w-[78px] shrink-0 flex-col">
                  <span className="truncate text-[13.5px] font-bold text-text-primary">{cur.domain || "지금"}</span>
                </div>
                <span className="min-w-0 flex-1 text-[14px] text-[#e5e5e5]">{cur.solution}</span>
                <span className="shrink-0 text-[11.5px] text-[#e5e5e5]">지금</span>
              </div>
            )}
            <span className="text-[11px] text-[#9a9a9a]">도메인</span>
            {pool === null ? (
              <p className="py-2 text-[12px] text-text-muted">다른 분야에서 찾는 중…</p>
            ) : pool.length === 0 ? (
              <p className="py-2 text-[12px] text-text-muted">추천을 찾지 못했어요.</p>
            ) : (
              <>
                <div className="-mr-3.5 flex gap-1.5 overflow-x-auto pr-3.5">
                  <button type="button" onClick={() => setDomainFilter(null)} className={pill(domainFilter === null)}>
                    모두 <span className="opacity-60">{pool.length}</span>
                  </button>
                  {domains.map((d) => (
                    <button key={d} type="button" onClick={() => setDomainFilter(d)} className={pill(domainFilter === d)}>
                      {d} <span className="opacity-60">{pool.filter((c) => c.domain === d).length}</span>
                    </button>
                  ))}
                </div>
                {(list ?? []).map((c) => {
                  const k = `${c.domain}::${c.chipText}`;
                  const open = openCand === k;
                  return (
                    <div
                      key={k}
                      className={`flex flex-col gap-2 rounded-[14px] px-3 py-2 ${
                        open ? "border border-white/75 bg-[#1f1f1f]" : "border border-white/[0.12] bg-black"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setOpenCand(open ? null : k)}
                        className="flex items-center gap-2.5 text-left"
                      >
                        <div className="flex w-[78px] shrink-0 flex-col gap-px">
                          <span className="line-clamp-2 text-[13.5px] font-bold leading-[18px] text-text-primary">{c.chipText}</span>
                          <span className="truncate text-[11px] text-[#8f8f8f]">{c.domain}</span>
                        </div>
                        <span className="line-clamp-2 min-w-0 flex-1 text-[13.5px] leading-[19px] text-[#e5e5e5]">
                          {c.coreFunction || c.reason}
                        </span>
                      </button>
                      {open && (
                        <div className="flex flex-col gap-2 border-t border-white/10 pt-2">
                          {c.reason && (
                            <div className="flex flex-col gap-0.5">
                              <span className="text-[11px] text-[#9a9a9a]">왜 맞나</span>
                              <span className="text-[13px] leading-[19px] text-text-primary">{c.reason}</span>
                            </div>
                          )}
                          {c.priorArt && (
                            <span className="text-[11px] text-text-muted">쓰이는 곳: {c.priorArt}</span>
                          )}
                          <button
                            type="button"
                            onClick={() => onConfirm(c.chipText, c.domain, c.reason)}
                            className="h-10 rounded-[10px] bg-white text-[13.5px] font-bold text-black"
                          >
                            이걸로 바꾸기
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            )}
            {memoPick ? (
              <div className="flex flex-col rounded-[14px] border border-white/15 px-3 py-1">
                {memos.length === 0 ? (
                  <p className="py-2 text-[12px] text-text-muted">아직 메모가 없어요.</p>
                ) : (
                  [...memos]
                    .sort((a, b) => b.createdAt - a.createdAt)
                    .slice(0, 10)
                    .map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onConfirm(m.text, "메모")}
                        className="border-b border-white/[0.07] py-2 text-left text-[13px] leading-[19px] text-text-primary last:border-b-0"
                      >
                        {m.text}
                      </button>
                    ))
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setMemoPick(true)}
                className="h-10 rounded-[14px] border border-dashed border-white/20 text-[13px] text-text-muted"
              >
                + 내 메모에서 고르기
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
