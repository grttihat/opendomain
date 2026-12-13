"use client";

import { useState } from "react";
import { useIdea } from "../state/IdeaContext";
import {
  encodeCondition,
  kTunerKinds,
  parseCondition,
  type TunerKind,
} from "@/lib/tuner";

// 조절기 네 종류의 색·아이콘. 인풋바 태그와 하단 조절기가 같이 쓴다.
export const kTunerTone: Record<TunerKind | "free", string> = {
  target: "border-sky-400/40 bg-sky-400/[0.12] text-sky-200",
  situation: "border-violet-400/40 bg-violet-400/[0.12] text-violet-200",
  constraint: "border-amber-400/40 bg-amber-400/[0.12] text-amber-200",
  viewpoint: "border-emerald-400/40 bg-emerald-400/[0.12] text-emerald-200",
  free: "border-transparent bg-white/[0.1] text-text-primary",
};

export function TunerIcon({
  kind,
  className = "h-3.5 w-3.5",
}: {
  kind: TunerKind | null;
  className?: string;
}) {
  const p = { stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className}>
      {kind === "target" && (
        <>
          <circle cx="12" cy="8" r="3.5" {...p} />
          <path d="M5 20c1-3.5 3.8-5.5 7-5.5s6 2 7 5.5" {...p} />
        </>
      )}
      {kind === "situation" && (
        <>
          <circle cx="12" cy="12" r="8" {...p} />
          <path d="M12 8v4l3 2" {...p} />
        </>
      )}
      {kind === "constraint" && (
        <>
          <path d="M4 7h10M18 7h2M4 17h4M12 17h8" {...p} />
          <circle cx="16" cy="7" r="2" {...p} />
          <circle cx="10" cy="17" r="2" {...p} />
        </>
      )}
      {kind === "viewpoint" && (
        <>
          <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" {...p} />
          <circle cx="12" cy="12" r="2.5" {...p} />
        </>
      )}
      {kind === null && <path d="M12 6v12M6 12h12" {...p} />}
    </svg>
  );
}

// 하단 컨트롤러 "조절기" 탭 본문: [대상 상황 제약 관점] 고르고,
// 예시를 눌러 켜고 끄거나 직접 적는다. 고른 조건은 지금 보고 있는
// 범위(원리 > 축 > 주제, 주제가 없으면 기본 조건)에 태그로 붙는다.
// pks: 조건이 이어받아지는 범위들(기본 → 주제 → 지금 범위). 마지막이
// 새 조건을 저장할 곳이고, 위 범위에서 이어받은 조건도 켜진 것으로 보이며
// 끄면 그 조건이 있던 범위에서 지운다.
export default function TunerControls({ pks }: { pks: string[] }) {
  const { principleCustomContext, setPrincipleCustomContext } = useIdea();
  const [kind, setKind] = useState<TunerKind>("target");
  const [draft, setDraft] = useState("");
  const [typing, setTyping] = useState(false);

  const linesOf = (k: string) =>
    (principleCustomContext[k] ?? "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
  const target = pks[pks.length - 1];
  const lines = pks.flatMap(linesOf);
  const has = (text: string) => lines.includes(encodeCondition(kind, text));
  const toggle = (text: string) => {
    const enc = encodeCondition(kind, text);
    const owner = pks.find((k) => linesOf(k).includes(enc));
    if (owner) {
      setPrincipleCustomContext(owner, linesOf(owner).filter((l) => l !== enc).join("\n"));
    } else {
      setPrincipleCustomContext(target, [...linesOf(target), enc].join("\n"));
    }
  };
  const addDraft = () => {
    const t = draft.trim();
    if (t && !has(t)) toggle(t);
    setDraft("");
    setTyping(false);
  };

  const meta = kTunerKinds.find((k) => k.id === kind)!;
  // 직접 적은 조건도 예시 줄에 같이 보여 켜고 끌 수 있게 한다.
  const custom = lines
    .map(parseCondition)
    .filter((c) => c.kind === kind && !meta.presets.includes(c.text))
    .map((c) => c.text);

  const PILL =
    "shrink-0 inline-flex items-center gap-1 rounded-full border px-4 py-1.5 text-[13px] transition-colors whitespace-nowrap md:px-3 md:py-1 md:text-[11px]";

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex gap-1 overflow-x-auto whitespace-nowrap">
        {kTunerKinds.map((k) => {
          const on = k.id === kind;
          const count = lines.map(parseCondition).filter((c) => c.kind === k.id).length;
          return (
            <button
              key={k.id}
              type="button"
              onClick={() => {
                setKind(k.id);
                setTyping(false);
              }}
              className={`${PILL} ${on ? kTunerTone[k.id] : "border-transparent bg-white/[0.04] text-text-muted hover:text-text-primary"}`}
            >
              <TunerIcon kind={k.id} />
              {k.label}
              {count > 0 && <span className="opacity-70">{count}</span>}
            </button>
          );
        })}
      </div>
      <div className="flex gap-1 overflow-x-auto whitespace-nowrap">
        {[...custom, ...meta.presets].map((t) => {
          const on = has(t);
          return (
            <button
              key={t}
              type="button"
              onClick={() => toggle(t)}
              className={`${PILL} ${on ? kTunerTone[kind] : "border-transparent bg-black text-text-muted hover:bg-white/[0.1] hover:text-text-primary"}`}
            >
              {t}
            </button>
          );
        })}
        {typing ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              addDraft();
            }}
            className={`${PILL} border-white/20 bg-white/[0.04]`}
          >
            <input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={addDraft}
              placeholder={`${meta.label} 직접 쓰기`}
              className="w-28 bg-transparent text-text-primary placeholder:text-text-muted focus:outline-none"
            />
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setTyping(true)}
            className={`${PILL} border-dashed border-white/20 text-text-muted hover:text-text-primary`}
          >
            + 직접
          </button>
        )}
      </div>
    </div>
  );
}
