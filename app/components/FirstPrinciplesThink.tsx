"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { apiPath } from "@/lib/apiPath";
import { useIdea } from "../state/IdeaContext";
import { kBuiltinDirections } from "@/lib/directions";
import { AUTO_LENS, kBuiltinLenses, type SelectedLens } from "@/lib/lenses";
import { kBigCategories, type BigCategory } from "@/lib/constants";
import type { Branch, Combo, InstitutionSplit, ThinkNode, VerifyState, WordBlock } from "@/lib/institution";
import type { VerifyReport } from "@/lib/verify";

// 제1원리 홈의 사고 단계.
// 위: 블록 작업대(갈래 탭 · 주제 블록 · 조합 블록 · 사고방향 블록 · [+ 조합])
// 아래: facet 트리(한 열이 화면 너비를 채우는 문장 카드)
// facet 열은 좌우 스와이프로 앞·뒤 열 이동, 오른쪽 위 점으로 위치 표시
// 쪼개기는 작업대의 버튼 하나: 카드를 골랐으면 그 카드를 한 단계 더(그 카드의 새 낱말이 "축" 블록으로 올라감), 안 골랐으면 지금 열을 다시.
// 카드: [새 갈래] = 그 카드를 주제로 새 갈래 · 증명하기. 카드를 고르면 작업대가 화면 위에 붙어 따라온다(풀면 제자리).
// 조합 칩은 아래서 올라오는 시트에서 고르고, 고르면 바로 그 갈래의 결과가 조합으로 다시 펼쳐진다.
// 검증은 증명 표를 보여 주고, 막힘이 있으면 그 막힘을 주제로 새 갈래를 만들어 다시 사고로 돌아간다.

const DIRS = kBuiltinDirections.filter((d) => !d.retired);
const dirLabel = (id: string) => DIRS.find((d) => d.id === id)?.label ?? "원리";
const uid = () => Math.random().toString(36).slice(2, 10);
const LENSES: { label: string; value: SelectedLens | null }[] = [
  { label: "없음", value: null },
  { label: "자동", value: AUTO_LENS },
  ...kBuiltinLenses.map((l) => ({ label: l.discipline, value: { discipline: l.discipline, scholar: null } })),
];
const lensName = (l: SelectedLens | null | undefined) => (l ? l.discipline : "없음");
const RESULTS: (BigCategory | null)[] = [null, ...kBigCategories];
const resultName = (r: BigCategory | null | undefined) => r ?? "인사이트";
type Sel = "dir" | "lens" | "result";

// 블록 사이 연결 부호. 칩이 있으면 "+", 없으면(렌즈 없음 등) "-". 꺼진 블록 앞 부호는 흐리게.
function Plus({ sign = "+", faded = false }: { sign?: "+" | "-"; faded?: boolean }) {
  return (
    <span aria-hidden className={`text-[13px] text-[#6b6b6b] ${faded ? "opacity-35" : ""}`}>
      {sign}
    </span>
  );
}

// 주제 문장을 낱말 블록으로(AI가 준 낱말이 없을 때의 규칙). 조사·이음말·의문사를 뗀다.
const STOP = new Set(["왜", "무엇", "무엇이", "무엇을", "어떻게", "아직", "꼭", "더", "그", "이", "저", "할까", "일까", "있을까", "없을까", "필요할까", "위해", "때", "것", "수"]);
const JOSA = /(으로서|으로써|에서는|에게서|이라는|라는|으로|에서|에게|까지|부터|처럼|보다|이나|이라|하고|과|와|은|는|이|가|을|를|의|에|도|만|로)$/;
export function toWords(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.replace(/[?!.,·“”"'()]/g, " ").split(/\s+/)) {
    let w = raw.trim();
    if (!w) continue;
    if (w.length > 2) w = w.replace(JOSA, "");
    if (w.length < 1 || STOP.has(w) || STOP.has(raw)) continue;
    if (!out.includes(w)) out.push(w);
  }
  return out.slice(0, 6);
}
const wordsOf = (b: Branch): WordBlock[] => b.words ?? toWords(b.subject.title).map((text) => ({ text, on: true }));
// 카드(축)의 새 낱말 — 주제 낱말과 겹치는 건 빼고 4개까지. 켜고 끈 상태는 카드에 저장된다.
const axisWordsOf = (b: Branch, n: ThinkNode | null | undefined): WordBlock[] => {
  if (!n) return [];
  if (n.words) return n.words;
  const have = new Set(wordsOf(b).map((w) => w.text));
  return toWords(`${n.title} ${n.text}`)
    .filter((w) => !have.has(w))
    .slice(0, 4)
    .map((text) => ({ text, on: true }));
};
// 쪼개기에 쓰는 설정 묶음(설정·켜진 낱말). 카드를 쪼갠 뒤 이 값이 바뀌었으면 다시 쪼갠다.
const settingsKey = (b: Branch, n?: ThinkNode | null) =>
  [
    b.direction,
    b.lens?.discipline ?? "-",
    b.resultType ?? "-",
    [...wordsOf(b), ...axisWordsOf(b, n)].filter((w) => w.on).map((w) => w.text).join(","),
  ].join("|");

export type ThinkState = { branches: Branch[]; active: string | null; verify: VerifyState | null };

export function newBranch(
  subject: { title: string; text: string },
  opts: { name?: string; direction?: string; lens?: SelectedLens | null; resultType?: BigCategory | null; fromRemoved?: number; words?: string[] } = {},
): Branch {
  return {
    id: uid(),
    name: opts.name ?? subject.title,
    subject,
    words: (opts.words?.length ? opts.words : toWords(subject.title)).map((text) => ({ text, on: true })),
    direction: opts.direction ?? "principle",
    lens: opts.lens ?? null,
    resultType: opts.resultType ?? null,
    combos: [],
    nodes: {},
    rootIds: [],
    focus: null,
    selected: null,
    fromRemoved: opts.fromRemoved,
  };
}

type ChipRec = { chipText: string; reason?: string; coreFunction?: string };

const GREEN_BOX = "flex min-h-[46px] items-center justify-between gap-2 rounded-xl border border-[#a7f3d0] bg-[#1f2a25] px-3.5";
const MAIN_BTN =
  "h-[54px] w-full shrink-0 rounded-[14px] bg-white text-[16px] font-bold text-black disabled:bg-white/20 disabled:text-white/60";

export default function FirstPrinciplesThink({
  split,
  think,
  setThink,
  apiHeaders,
  headerText,
  onBack,
}: {
  split: InstitutionSplit;
  think: ThinkState;
  setThink: (f: (t: ThinkState) => ThinkState) => void;
  apiHeaders: () => Record<string, string>;
  headerText: string;
  onBack: () => void;
}) {
  const [loading, setLoading] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sel, setSel] = useState<Sel | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const { addMemo } = useIdea();
  const [memoDone, setMemoDone] = useState<Set<string>>(new Set());
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const inflight = useRef<Set<string>>(new Set());

  const branch = think.branches.find((b) => b.id === think.active) ?? think.branches[0] ?? null;

  const post = useCallback(
    async <T,>(path: string, body: Record<string, unknown>): Promise<T> => {
      const res = await fetch(apiPath(path), { method: "POST", headers: apiHeaders(), body: JSON.stringify(body) });
      const json = (await res.json()) as T & { error?: string };
      if (!res.ok || json.error) throw new Error(json.error || `오류(${res.status})`);
      return json;
    },
    [apiHeaders],
  );

  const updateBranch = useCallback(
    (id: string, f: (b: Branch) => Branch) => setThink((t) => ({ ...t, branches: t.branches.map((b) => (b.id === id ? f(b) : b)) })),
    [setThink],
  );

  // 한 열 펼치기. parentId가 null이면 갈래 주제(조합이 있으면 조합 결과)를, 아니면 그 카드를 쪼갠다.
  const loadColumn = useCallback(
    async (b: Branch, parentId: string | null) => {
      const key = `${b.id}:${parentId ?? "root"}`;
      if (inflight.current.has(key)) return;
      inflight.current.add(key);
      setErrors((e) => ({ ...e, [key]: "" }));
      const combos = b.combos.filter((c) => !c.off);
      setLoading((l) => ({ ...l, [key]: combos.length && !parentId ? "조합해서 펼치는 중…" : "쪼개는 중…" }));
      try {
        let items: { title: string; text: string }[] = [];
        const removedText = typeof b.fromRemoved === "number" ? split.assumptions[b.fromRemoved]?.text : undefined;
        const direction = {
          directionId: b.direction,
          directionLabel: dirLabel(b.direction),
          lens: b.lens ?? null,
          resultType: b.resultType ?? null,
          userContext: undefined as string | undefined,
        };
        const words = [...wordsOf(b), ...axisWordsOf(b, parentId ? b.nodes[parentId] : null)];
        const onWords = words.filter((w) => w.on).map((w) => w.text);
        const offWords = words.filter((w) => !w.on).map((w) => w.text);
        const ctx = [
          removedText ? `원주제: ${split.question}\n뺀 것: "${removedText}"는 당연하지 않다고 보고 뺐다. 이 전제 없이 생각한다.` : "",
          offWords.length ? `중심 낱말: ${onWords.join(", ") || "(없음)"}\n쓰지 않을 낱말: ${offWords.join(", ")} — 이 말들은 빼고 생각한다.` : "",
        ]
          .filter(Boolean)
          .join("\n");
        direction.userContext = ctx || undefined;
        if (!parentId && combos.length) {
          const r = await post<{ ideas: { title: string; summary: string }[] }>("/api/combine", {
            topicText: b.subject.title,
            pieces: [
              { label: "주제", name: b.subject.title, text: b.subject.text },
              ...combos.map((c) => ({ label: "조합", name: c.trait ? `${c.name} · ${c.trait}` : c.name, text: c.trait ?? "" })),
            ],
            directionLabel: dirLabel(b.direction),
            lens: b.lens ?? null,
            resultType: b.resultType ?? null,
            userContext: direction.userContext,
          });
          items = r.ideas.map((i) => ({ title: i.title, text: i.summary }));
        } else if (!parentId && !b.subject.text) {
          const r = await post<{ axes: Record<string, string> }>("/api/decompose-topic", { topicText: b.subject.title, ...direction });
          items = Object.entries(r.axes).map(([title, text]) => ({ title, text }));
        } else {
          const node = parentId ? b.nodes[parentId] : null;
          const r = await post<{ subFacets: Record<string, string> }>("/api/decompose-facet", {
            parentAxis: node ? node.title : b.subject.title,
            parentPrinciple: node ? node.text : b.subject.text,
            rootTopic: node ? b.subject.title : split.question,
            ...direction,
          });
          items = Object.entries(r.subFacets).map(([title, text]) => ({ title, text }));
        }
        if (!items.length) throw new Error("카드를 만들지 못했어요.");
        updateBranch(b.id, (cur) => {
          const nodes = { ...cur.nodes };
          const ids = items.map((it) => {
            const id = uid();
            nodes[id] = { id, title: it.title, text: it.text, parent: parentId };
            return id;
          });
          if (parentId && nodes[parentId]) nodes[parentId] = { ...nodes[parentId], children: ids, childKey: settingsKey(b, b.nodes[parentId]) };
          return { ...cur, nodes, rootIds: parentId ? cur.rootIds : ids, focus: parentId, selected: null, trail: [] };
        });
      } catch (e) {
        setErrors((er) => ({ ...er, [key]: e instanceof Error ? e.message : "오류가 났어요." }));
      } finally {
        inflight.current.delete(key);
        setLoading((l) => {
          const n = { ...l };
          delete n[key];
          return n;
        });
      }
    },
    [post, updateBranch, split.question, split.assumptions],
  );

  // 갈래를 처음 열면 첫 열을 펼친다.
  useEffect(() => {
    if (!branch || branch.rootIds.length) return;
    const key = `${branch.id}:root`;
    if (inflight.current.has(key) || errors[key]) return;
    void loadColumn(branch, null);
  }, [branch, loadColumn, errors]);

  const startVerify = useCallback(
    async (b: Branch, node: ThinkNode) => {
      setThink((t) => ({ ...t, verify: { branchId: b.id, title: node.title, text: node.text, report: null } }));
      try {
        const r = await post<{ report: VerifyReport }>("/api/verify-facet", {
          parentAxis: node.title,
          parentPrinciple: node.text,
          rootTopic: b.subject.title,
          lens: b.lens ?? null,
        });
        setThink((t) => (t.verify && t.verify.title === node.title ? { ...t, verify: { ...t.verify, report: r.report } } : t));
      } catch (e) {
        setThink((t) => (t.verify ? { ...t, verify: { ...t.verify, error: e instanceof Error ? e.message : "오류가 났어요." } } : t));
      }
    },
    [post, setThink],
  );

  const addBranch = (subject: { title: string; text: string }, name?: string) =>
    setThink((t) => {
      const nb = newBranch(subject, { name, direction: branch?.direction, lens: branch?.lens, resultType: branch?.resultType });
      return { ...t, branches: [...t.branches, nb], active: nb.id, verify: null };
    });

  const setCombos = (b: Branch, combos: Combo[]) => {
    const next: Branch = { ...b, combos, nodes: {}, rootIds: [], focus: null, selected: null };
    updateBranch(b.id, () => next);
    void loadColumn(next, null);
  };

  const chip = (on: boolean) => `h-8 rounded-full px-3 text-[12.5px] ${on ? "bg-white font-bold text-black" : "border border-white/20 text-[#c8c8c8]"}`;

  // 사고방향·렌즈·실행결과를 바꾸면 지금 보고 있는 열을 다시 펼친다.
  const applySetting = (patch: Partial<Pick<Branch, "direction" | "lens" | "resultType">>) => {
    setSel(null);
    if (!branch) return;
    const next = { ...branch, ...patch };
    if (
      next.direction === branch.direction &&
      lensName(next.lens) === lensName(branch.lens) &&
      (next.resultType ?? null) === (branch.resultType ?? null)
    )
      return;
    // 바로 쪼개지 않는다. 바꾼 값은 다음 [쪼개기]부터 쓴다.
    updateBranch(branch.id, () => next);
  };

  // ── 검증 화면 ──
  if (think.verify) {
    return (
      <VerifyView
        verify={think.verify}
        branchName={think.branches.find((b) => b.id === think.verify?.branchId)?.name ?? ""}
        kind={split.kind}
        onBack={() => setThink((t) => ({ ...t, verify: null }))}
        onRetry={() => {
          const v = think.verify;
          const b = think.branches.find((x) => x.id === v?.branchId);
          if (v && b) void startVerify(b, { id: "", title: v.title, text: v.text, parent: null });
        }}
        onBlocked={(title, text) => addBranch({ title, text }, title)}
      />
    );
  }

  if (!branch) return null;

  const colKey = `${branch.id}:${branch.focus ?? "root"}`;
  const colIds = branch.focus ? branch.nodes[branch.focus]?.children ?? [] : branch.rootIds;
  // 다음 열: 왼쪽으로 밀면 들어간다(위로 나오기 전에 보던 더 깊은 열, 지금 열의 카드가 부모일 때만)
  let forward = 0;
  for (let parent = branch.focus, k = 0; k < (branch.trail ?? []).length; k++) {
    const id = (branch.trail ?? [])[k];
    const n = branch.nodes[id];
    if (!n || n.parent !== parent || !n.children?.length) break;
    forward++;
    parent = id;
  }
  const nextId = forward ? (branch.trail ?? [])[0] : null;
  const goUp = () => {
    if (!branch.focus) return;
    updateBranch(branch.id, (b) => ({
      ...b,
      focus: b.nodes[b.focus ?? ""]?.parent ?? null,
      selected: b.focus,
      trail: b.focus ? [b.focus, ...(b.trail ?? [])] : b.trail,
    }));
  };
  // 손가락·마우스를 50px 넘게 옆으로 밀면: 오른쪽 = 앞 열, 왼쪽 = 다음 열
  const endSwipe = (x: number, y: number) => {
    const st = swipe.current;
    swipe.current = null;
    if (!st) return;
    const dx = x - st.x;
    const dy = y - st.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx > 0) goUp();
    else goNext();
  };
  const goNext = () => {
    if (!nextId) return;
    updateBranch(branch.id, (b) => ({ ...b, focus: nextId, selected: null, trail: (b.trail ?? []).slice(1) }));
  };
  const path: ThinkNode[] = [];
  // 점 개수 = 지금까지 들어간 깊이 + 앞으로 갈 수 있는 열(아래 path 계산 뒤에 씀)
  for (let id = branch.focus; id; id = branch.nodes[id]?.parent ?? null) {
    const n = branch.nodes[id];
    if (!n) break;
    path.unshift(n);
  }
  // 작업대에 "축" 낱말이 올라가는 카드: 고른 카드, 없으면 지금 열의 부모 카드
  const target: ThinkNode | null = (branch.selected ? branch.nodes[branch.selected] : null) ?? (branch.focus ? branch.nodes[branch.focus] : null) ?? null;
  // 작업대의 [쪼개기] 하나로: 카드를 골랐으면 그 카드를 한 단계 더, 안 골랐으면 지금 열을 작업대 상태로 다시.
  const runSplit = () => {
    const sid = branch.selected;
    const n = sid ? branch.nodes[sid] : null;
    if (sid && n) {
      if (n.children?.length && n.childKey === settingsKey(branch, n)) updateBranch(branch.id, (b) => ({ ...b, focus: sid, selected: null, trail: [] }));
      else void loadColumn(branch, sid);
      return;
    }
    void loadColumn(branch, branch.focus);
  };
  const colIndex = path.length;
  const colCount = path.length + 1 + forward;

  return (
    <>
      <div className={GREEN_BOX}>
        <span className="min-w-0 flex-1 truncate text-[14px] leading-5 text-[#d4d4d4]">{headerText}</span>
        <button onClick={onBack} className="h-11 shrink-0 px-1 text-[13px] text-[#a7f3d0] hover:text-[#d1fae5]">
          다시 고르기
        </button>
      </div>

      {/* 블록 작업대 */}
      <div
        className={`flex flex-col gap-2.5 rounded-2xl border bg-[#181818] p-3 transition-colors ${
          branch.selected ? "sticky top-0 z-20 border-white/60 shadow-[0_8px_24px_rgba(0,0,0,0.6)]" : "border-white/10"
        }`}
      >
        <div className="flex items-center gap-1.5 overflow-x-auto">
          <span className="mr-0.5 shrink-0 text-[12px] text-[#8f8f8f]">작업대</span>
          {think.branches.map((b, i) => (
            <button
              key={b.id}
              onClick={() => setThink((t) => ({ ...t, active: b.id }))}
              className={`h-8 max-w-[180px] shrink-0 truncate rounded-full px-3 text-[12px] ${
                b.id === branch.id ? "bg-white font-bold text-black" : "border border-white/15 bg-[#222222] text-[#a3a3a3]"
              }`}
            >
              갈래 {i + 1} · {b.name}
            </button>
          ))}
        </div>
        {/* 재료 줄: 주제 낱말 + 조합 칩. 누르면 켜고 끔(끈 블록은 쪼개기에 안 씀) */}
        <div className="flex flex-wrap items-center gap-1.5">
          {wordsOf(branch).map((w, i) => (
            <Fragment key={`w${i}`}>
              {i > 0 && <Plus faded={!w.on} />}
              <button
                onClick={() =>
                  updateBranch(branch.id, (b) => ({ ...b, words: wordsOf(b).map((x, j) => (j === i ? { ...x, on: !x.on } : x)) }))
                }
                aria-pressed={w.on}
                className={`inline-flex flex-col rounded-[10px] border border-white/70 bg-[#262626] px-2.5 py-1 text-left ${w.on ? "" : "opacity-35"}`}
              >
                <span className="text-[10px] text-[#a0a0a0]">{w.on ? "주제" : "주제 · 꺼짐"}</span>
                <span className="text-[14px] font-bold leading-5">{w.text}</span>
              </button>
            </Fragment>
          ))}
          {target &&
            axisWordsOf(branch, target).map((w, i) => (
              <Fragment key={`a${target.id}${i}`}>
                <Plus faded={!w.on} />
                <button
                  onClick={() =>
                    updateBranch(branch.id, (b) => {
                      const n = b.nodes[target.id];
                      if (!n) return b;
                      const ws = axisWordsOf(b, n).map((x, j) => (j === i ? { ...x, on: !x.on } : x));
                      return { ...b, nodes: { ...b.nodes, [n.id]: { ...n, words: ws } } };
                    })
                  }
                  aria-pressed={w.on}
                  className={`inline-flex flex-col rounded-[10px] border border-white/40 bg-[#1f1f1f] px-2.5 py-1 text-left ${w.on ? "" : "opacity-35"}`}
                >
                  <span className="text-[10px] text-[#a0a0a0]">{w.on ? "축" : "축 · 꺼짐"}</span>
                  <span className="text-[14px] font-bold leading-5">{w.text}</span>
                </button>
              </Fragment>
            ))}
          {branch.combos.map((c, i) => (
            <Fragment key={`c${i}`}>
              <Plus faded={!!c.off} />
              <span className={`inline-flex items-center gap-1 rounded-[10px] border border-sky-400/60 bg-sky-400/10 py-1 pl-2.5 pr-1 ${c.off ? "opacity-35" : ""}`}>
                <button
                  onClick={() => setCombos(branch, branch.combos.map((x, j) => (j === i ? { ...x, off: !x.off } : x)))}
                  aria-pressed={!c.off}
                  className="flex flex-col text-left"
                >
                  <span className="text-[10px] text-sky-300">{c.off ? "조합 · 꺼짐" : "조합"}</span>
                  <span className="text-[13px] text-sky-50">{c.trait ? `${c.name} · ${c.trait}` : c.name}</span>
                </button>
                <button
                  aria-label={`${c.name} 빼기`}
                  onClick={() => setCombos(branch, branch.combos.filter((_, j) => j !== i))}
                  className="flex h-8 w-7 items-center justify-center text-sky-200 hover:text-white"
                >
                  ×
                </button>
              </span>
            </Fragment>
          ))}
          <button
            onClick={() => setSheetOpen(true)}
            className="ml-1 inline-flex min-h-[40px] items-center rounded-[10px] border border-dashed border-white/40 bg-[#222222] px-3 text-[13px] font-bold"
          >
            + 조합
          </button>
        </div>
        {/* 설정 줄: 사고방향·렌즈·실행결과. 칩이 없으면 앞 부호가 "-". (카드를 고르면 작업대 전체 테두리가 밝아진다) */}
        <div
          className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.08] pt-2.5"
        >
          {(
            [
              ["dir", "사고방향", dirLabel(branch.direction), true],
              ["lens", "렌즈", lensName(branch.lens), !!branch.lens],
              ["result", "실행결과", resultName(branch.resultType), !!branch.resultType],
            ] as [Sel, string, string, boolean][]
          ).map(([k, label, value, has], i) => (
            <Fragment key={k}>
              {i > 0 && <Plus sign={has ? "+" : "-"} />}
              <button
                onClick={() => setSel((o) => (o === k ? null : k))}
                aria-expanded={sel === k}
                className={`inline-flex flex-col rounded-[10px] border px-2.5 py-1 text-left ${
                  k === "lens" ? "bg-indigo-400/10" : "bg-[#1a1a1a]"
                } ${sel === k ? "border-white ring-2 ring-white" : k === "lens" ? "border-indigo-400/60" : "border-white/60"}`}
              >
                <span className={`text-[10px] ${k === "lens" ? "text-indigo-300" : "text-[#a0a0a0]"}`}>{label}</span>
                <span className={`text-[13px] ${k === "lens" ? "text-indigo-50" : ""}`}>{value}</span>
              </button>
            </Fragment>
          ))}
          <button
            onClick={runSplit}
            disabled={Boolean(loading[colKey]) || Boolean(branch.selected && loading[`${branch.id}:${branch.selected}`])}
            className="ml-auto h-10 shrink-0 rounded-[10px] bg-white px-4 text-[14px] font-bold text-black disabled:bg-white/20 disabled:text-white/60"
          >
            쪼개기
          </button>
        </div>
        {sel && (
          <div className="flex flex-col gap-2 border-t border-white/[0.08] pt-2.5">
            <span className="text-[12px] text-[#8f8f8f]">
              {sel === "dir" ? "사고방향" : sel === "lens" ? "렌즈" : "실행결과"} · 고르면 다음 쪼개기부터 적용돼요
            </span>
            <div className="flex flex-wrap gap-1.5">
              {sel === "dir" &&
                DIRS.map((d) => (
                  <button key={d.id} onClick={() => applySetting({ direction: d.id })} className={chip(d.id === branch.direction)}>
                    {d.label}
                  </button>
                ))}
              {sel === "lens" &&
                LENSES.map((l) => (
                  <button key={l.label} onClick={() => applySetting({ lens: l.value })} className={chip(lensName(branch.lens) === l.label)}>
                    {l.label}
                  </button>
                ))}
              {sel === "result" &&
                RESULTS.map((r) => (
                  <button key={resultName(r)} onClick={() => applySetting({ resultType: r })} className={chip((branch.resultType ?? null) === r)}>
                    {resultName(r)}
                  </button>
                ))}
            </div>
          </div>
        )}
      </div>

      {/* facet 트리 — 한 열. 좌우로 밀어 앞·뒤 열로 이동(버튼 없음), 오른쪽 위 점은 지금 몇 번째 열인지 */}
      <div
        className="flex flex-col gap-2"
        style={{ touchAction: "pan-y" }}
        onTouchStart={(e) => {
          const t = e.touches[0];
          swipe.current = { x: t.clientX, y: t.clientY };
        }}
        onTouchEnd={(e) => {
          const t = e.changedTouches[0];
          endSwipe(t.clientX, t.clientY);
        }}
        onMouseDown={(e) => {
          swipe.current = { x: e.clientX, y: e.clientY };
        }}
        onMouseUp={(e) => endSwipe(e.clientX, e.clientY)}
      >
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[12px] text-[#8f8f8f]">
            {[branch.combos.length ? `${branch.subject.title} + 조합` : branch.subject.title, ...path.map((p) => p.title)].join(" › ")} ›{" "}
            <span className="text-[#e8e8e8]">
              {dirLabel(branch.direction)} {colIds.length || ""}
            </span>
          </span>
          {colCount > 1 && (
            <span className="flex shrink-0 items-center gap-1" aria-label={`${colCount}개 열 중 ${colIndex + 1}번째`}>
              {Array.from({ length: colCount }, (_, i) => (
                <span key={i} className={`h-1.5 rounded-full ${i === colIndex ? "w-3.5 bg-[#e8e8e8]" : "w-1.5 bg-[#4a4a4a]"}`} />
              ))}
            </span>
          )}
        </div>
        {loading[colKey] && <div className="rounded-2xl bg-[#1a1a1a] px-4 py-5 text-[13px] text-[#8f8f8f]">{loading[colKey]}</div>}
        {errors[colKey] && !loading[colKey] && (
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-[#1a1a1a] px-4 py-3 text-[13px] text-[#fca5a5]">
            <span>{errors[colKey]}</span>
            <button onClick={() => void loadColumn(branch, branch.focus)} className="h-9 rounded-full border border-white/20 px-3 text-[12px] text-[#e8e8e8]">
              다시
            </button>
          </div>
        )}
        {!loading[colKey] &&
          colIds.map((id) => {
            const n = branch.nodes[id];
            if (!n) return null;
            const sel = branch.selected === id;
            return (
              <div
                key={id}
                className={`flex flex-col gap-1.5 rounded-[14px] bg-[#1a1a1a] px-4 py-3.5 ${sel ? "border-[1.5px] border-white" : "border border-transparent"}`}
              >
                <button onClick={() => updateBranch(branch.id, (b) => ({ ...b, selected: sel ? null : id }))} className="flex flex-col gap-1.5 text-left">
                  <span className="text-[15px] font-bold">{n.title}</span>
                  <span className={`text-[14px] leading-[1.55] ${sel ? "text-[#d4d4d4]" : "text-[#a3a3a3]"}`}>{n.text}</span>
                </button>
                {sel && (
                  <>
                    <div className="flex gap-2 pt-1">
                      <button
                        onClick={() => addBranch({ title: n.title, text: n.text }, n.title)}
                        className="h-[38px] flex-1 rounded-[10px] border border-indigo-300/80 bg-[#262626] text-[13px]"
                      >
                        새 갈래
                      </button>
                    </div>
                    <div className="flex gap-3.5 px-0.5">
                      <button onClick={() => void startVerify(branch, n)} className="h-8 text-[12.5px] text-[#d4d4d4] underline underline-offset-[3px]">
                        증명하기
                      </button>
                      <button
                        onClick={() => {
                          addMemo(`${n.title} — ${n.text}`);
                          setMemoDone((d) => new Set(d).add(id));
                        }}
                        disabled={memoDone.has(id)}
                        className="h-8 text-[12.5px] text-[#8f8f8f] hover:text-[#d4d4d4] disabled:hover:text-[#8f8f8f]"
                      >
                        {memoDone.has(id) ? "메모에 남겼어요" : "이 카드 메모로 남기기"}
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
      </div>

      {sheetOpen && (
        <CombineSheet
          branch={branch}
          branches={think.branches}
          post={post}
          onClose={() => setSheetOpen(false)}
          onPick={(c) => {
            setSheetOpen(false);
            setCombos(branch, [...branch.combos, c]);
          }}
        />
      )}
    </>
  );
}

// ── 조합 칩 시트 (아래서 올라옴) ───────────────────────────────────────
function CombineSheet({
  branch,
  branches,
  post,
  onClose,
  onPick,
}: {
  branch: Branch;
  branches: Branch[];
  post: <T>(path: string, body: Record<string, unknown>) => Promise<T>;
  onClose: () => void;
  onPick: (c: Combo) => void;
}) {
  const [tab, setTab] = useState<"similar" | "search" | "branch" | "memo">("similar");
  const { memos } = useIdea();
  const [recs, setRecs] = useState<Record<string, ChipRec[]> | null>(null);
  const [cat, setCat] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<{ name: string; category?: string; traits?: string[]; desc?: string } | null>(null);

  useEffect(() => {
    let alive = true;
    setBusy("비슷한 작동을 하는 칩을 찾는 중…");
    post<{ recommendations: Record<string, ChipRec[]> }>("/api/recommend-chips", {
      topicText: branch.subject.title,
      axis: branch.subject.title,
      principle: branch.subject.text || branch.subject.title,
      perCategory: 1,
    })
      .then((r) => alive && setRecs(r.recommendations))
      .catch((e) => alive && setErr(e instanceof Error ? e.message : "오류가 났어요."))
      .finally(() => alive && setBusy(null));
    return () => {
      alive = false;
    };
  }, [branch.id, branch.subject.title, branch.subject.text, post]);

  const openChip = async (name: string, category?: string) => {
    setOpen({ name, category });
    try {
      const r = await post<{ desc: string; traits: string[] }>("/api/chip-traits", { chipText: name, category: category ?? null, topicText: branch.subject.title });
      setOpen((o) => (o && o.name === name ? { ...o, traits: r.traits, desc: r.desc } : o));
    } catch {
      setOpen((o) => (o && o.name === name ? { ...o, traits: [] } : o));
    }
  };

  const search = async () => {
    const q = query.trim();
    if (!q) return;
    setBusy("찾는 중…");
    setErr(null);
    try {
      const r = await post<{ chips: string[] }>("/api/chip-search", { query: q, perQuery: 8 });
      setFound(r.chips);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "오류가 났어요.");
    } finally {
      setBusy(null);
    }
  };

  const cats = recs ? Object.keys(recs).filter((k) => recs[k]?.length) : [];
  const recList = recs ? (cat ? recs[cat] ?? [] : cats.flatMap((k) => recs[k])).map((r) => ({ ...r, cat: cats.find((k) => recs[k]?.includes(r)) })) : [];
  const others = branches.filter((b) => b.id !== branch.id);

  const chipRow = (name: string, sub: string, category?: string) => {
    const isOpen = open?.name === name;
    return (
      <div key={name} className={`flex flex-col gap-2 rounded-xl px-3 py-2.5 ${isOpen ? "border border-white/25 bg-[#262626]" : "bg-[#222222]"}`}>
        <button onClick={() => (isOpen ? setOpen(null) : void openChip(name, category))} className="flex items-center justify-between gap-2 text-left">
          <span className="min-w-0 text-[14px]">
            <b>{name}</b> {category && <span className="text-[11px] text-[#8f8f8f]">{category}</span>}
            {sub && <span className="text-[13px] text-[#a3a3a3]"> · {sub}</span>}
          </span>
          <span className="shrink-0 text-[12px] text-[#8f8f8f]">{isOpen ? "접기" : "+"}</span>
        </button>
        {isOpen && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] text-[#8f8f8f]">가져다 쓸 특성</span>
            {!open?.traits && <span className="text-[12.5px] text-[#8f8f8f]">특성을 뽑는 중…</span>}
            <div className="flex flex-wrap gap-1.5">
              {(open?.traits ?? []).map((t) => (
                <button key={t} onClick={() => onPick({ name, trait: t, category })} className="h-8 rounded-full border border-sky-400/60 bg-sky-400/10 px-3 text-[12.5px] text-sky-50">
                  {t}
                </button>
              ))}
              {open?.traits && (
                <button onClick={() => onPick({ name, trait: null, category })} className="h-8 rounded-full border border-white/25 px-3 text-[12.5px] text-[#c8c8c8]">
                  통째로
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-[80] flex flex-col justify-end bg-black/40" onClick={onClose}>
      <div
        className="flex max-h-[75vh] flex-col gap-3 rounded-t-[20px] border-t border-white/10 bg-[#1c1c1c] px-5 pb-6 pt-2.5"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 1.5rem)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto h-1 w-9 rounded-full bg-[#4a4a4a]" />
        <div className="flex items-baseline justify-between">
          <h3 className="text-[16px] font-bold">조합할 칩</h3>
          <span className="text-[12px] text-[#8f8f8f]">{branch.subject.title}과 붙일 것</span>
        </div>
        <div className="flex gap-4 border-b border-white/[0.08] text-[13px]">
          {(
            [
              ["similar", "유사칩"],
              ["search", "검색"],
              ["branch", "다른 갈래"],
              ["memo", "내 메모"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} onClick={() => setTab(k)} className={`pb-2 ${tab === k ? "border-b-2 border-white font-bold text-white" : "text-[#8f8f8f]"}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="flex min-h-0 flex-col gap-1.5 overflow-y-auto">
          {err && <span className="text-[13px] text-[#fca5a5]">{err}</span>}
          {tab === "similar" && (
            <>
              {cats.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pb-1">
                  <button onClick={() => setCat(null)} className={`h-7 rounded-full px-3 text-[12px] ${cat === null ? "bg-white font-bold text-black" : "border border-white/20 text-[#c8c8c8]"}`}>
                    모두
                  </button>
                  {cats.map((k) => (
                    <button key={k} onClick={() => setCat(k)} className={`h-7 rounded-full px-3 text-[12px] ${cat === k ? "bg-white font-bold text-black" : "border border-white/20 text-[#c8c8c8]"}`}>
                      {k}
                    </button>
                  ))}
                </div>
              )}
              {busy && !recs && <span className="text-[13px] text-[#8f8f8f]">{busy}</span>}
              {recList.map((r) => chipRow(r.chipText, r.coreFunction || r.reason || "", r.cat))}
            </>
          )}
          {tab === "search" && (
            <>
              <div className="flex gap-2">
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void search()}
                  placeholder="예: 물을 튕기는 것 · 나눠 쓰는 것"
                  className="h-10 min-w-0 flex-1 rounded-lg border border-white/15 bg-[#0f0f0f] px-3 text-[14px] text-white outline-none focus:border-white/40"
                />
                <button onClick={() => void search()} className="h-10 rounded-lg bg-white px-3 text-[13px] font-bold text-black">
                  찾기
                </button>
              </div>
              {busy && <span className="text-[13px] text-[#8f8f8f]">{busy}</span>}
              {(found ?? []).map((c) => chipRow(c, ""))}
            </>
          )}
          {tab === "memo" &&
            (memos.length ? (
              memos.slice(0, 30).map((m) => chipRow(m.text.length > 24 ? `${m.text.slice(0, 24)}…` : m.text, "", "내 메모"))
            ) : (
              <span className="text-[13px] text-[#8f8f8f]">아직 메모가 없어요. 카드의 “이 카드 메모로 남기기”로 남길 수 있어요.</span>
            ))}
          {tab === "branch" &&
            (others.length ? (
              others.map((b) => chipRow(b.subject.title, b.subject.text.slice(0, 30)))
            ) : (
              <span className="text-[13px] text-[#8f8f8f]">아직 다른 갈래가 없어요. 카드의 [작업대에]로 갈래를 만들 수 있어요.</span>
            ))}
        </div>
      </div>
    </div>
  );
}

// ── 검증 화면 ────────────────────────────────────────────────────────
function VerifyView({
  verify,
  branchName,
  kind,
  onBack,
  onRetry,
  onBlocked,
}: {
  verify: VerifyState;
  branchName: string;
  kind: InstitutionSplit["kind"];
  onBack: () => void;
  onRetry: () => void;
  onBlocked: (title: string, text: string) => void;
}) {
  const reqs = verify.report?.requirements ?? [];
  const okWord = kind === "제도" || kind === "통념" ? "근거 있음" : "해결책 있음";
  const count = (f: string) => reqs.filter((r) => r.feasibility === f).length;
  const blocked = reqs.find((r) => r.feasibility === "infeasible");
  return (
    <>
      <div className={GREEN_BOX}>
        <span className="min-w-0 flex-1 truncate text-[14px] leading-5 text-[#d4d4d4]">
          {branchName} · {verify.title}
        </span>
        <button onClick={onBack} className="h-11 shrink-0 px-1 text-[13px] text-[#a7f3d0] hover:text-[#d1fae5]">
          사고로 돌아가기
        </button>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] leading-[1.5] text-[#a3a3a3]">{verify.text}</span>
        <div className="flex items-baseline justify-between">
          <h2 className="text-[20px] font-bold">현실에서 될까?</h2>
          {verify.report && (
            <span className="text-[12px] text-[#a3a3a3]">
              <span className="text-[#a7f3d0]">{okWord.replace(" 있음", "")} {count("feasible")}</span> ·{" "}
              <span className="text-[#fde68a]">확인 {count("unknown")}</span> · 막힘 {count("infeasible")}
            </span>
          )}
        </div>
      </div>
      {!verify.report && !verify.error && <div className="rounded-2xl bg-[#1a1a1a] px-4 py-5 text-[13px] text-[#8f8f8f]">필요한 조건으로 나눠 증명하는 중…</div>}
      {verify.error && (
        <div className="flex items-center justify-between gap-2 rounded-2xl bg-[#1a1a1a] px-4 py-3 text-[13px] text-[#fca5a5]">
          <span>{verify.error}</span>
          <button onClick={onRetry} className="h-9 rounded-full border border-white/20 px-3 text-[12px] text-[#e8e8e8]">
            다시
          </button>
        </div>
      )}
      <div className="flex flex-col">
        {reqs.map((r) =>
          r.feasibility === "infeasible" ? (
            <div key={r.id} className="mt-1.5 flex flex-col gap-1 rounded-xl border-[1.5px] border-white bg-[#1c1c1c] px-3.5 py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13.5px] font-bold">{r.name}</span>
                <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-black">막힘</span>
              </div>
              <span className="text-[14px] leading-[1.5] text-[#d4d4d4]">{r.rationale || r.description}</span>
            </div>
          ) : (
            <div key={r.id} className="flex items-center gap-2.5 border-t border-white/[0.08] py-2.5">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-[13.5px] font-bold">{r.name}</span>
                <span className="text-[14px] leading-[1.45]">
                  {r.recommendedDomain && <span className="text-[#8f8f8f]">{r.recommendedDomain} · </span>}
                  <span className="text-[#c8c8c8]">{r.recommendedSolution || r.description}</span>
                </span>
              </div>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${
                  r.feasibility === "feasible" ? "bg-[#1f2a25] text-[#a7f3d0]" : "bg-[#3a3320] text-[#fde68a]"
                }`}
              >
                {r.feasibility === "feasible" ? okWord : "확인 필요"}
              </span>
            </div>
          ),
        )}
      </div>
      {verify.report && <p className="text-[12px] leading-[1.5] text-[#8f8f8f]">알려진 사례와 단순 추론으로 본 결과예요. 정답이 아니라 “이 조건이라면”의 결과예요.</p>}
      <div className="flex-1" />
      {blocked && (
        <button onClick={() => onBlocked(blocked.resolvedGoal || `${blocked.name} 풀기`, blocked.rationale || blocked.description)} className={MAIN_BTN}>
          “{blocked.name}” 막힘에서 다시
        </button>
      )}
    </>
  );
}
