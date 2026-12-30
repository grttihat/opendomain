"use client";

import { Fragment } from "react";
import type { SelectedLens } from "@/lib/lenses";

// P줄: 판마다 바뀐 말만 남색으로. 같은 자리(순서)의 이전 결과와 낱말 단위로 비교한다.
export function diffSegs(next: string, prev: string | undefined): { t: string; on: boolean }[] {
  if (!prev || prev === next) return [{ t: next, on: false }];
  const old = new Set(prev.split(/\s+/));
  const out: { t: string; on: boolean }[] = [];
  for (const tok of next.split(/(\s+)/)) {
    if (tok === "") continue;
    const space = /^\s+$/.test(tok);
    const on = !space && !old.has(tok);
    const last = out[out.length - 1];
    if (last && (last.on === on || space)) last.t += tok;
    else out.push({ t: tok, on });
  }
  return out;
}

export function Diff({ text, prev }: { text: string; prev?: string }) {
  return (
    <>
      {diffSegs(text, prev).map((s, i) =>
        s.on ? (
          <span key={i} className="rounded bg-indigo-400/25 px-0.5 text-indigo-50">
            {s.t}
          </span>
        ) : (
          <Fragment key={i}>{s.t}</Fragment>
        ),
      )}
    </>
  );
}

type GenLike = { directionId: string; lens: SelectedLens | null; resultType: string | null };

const lensName = (l: SelectedLens | null) => (l ? (l.scholar ? `${l.discipline}(${l.scholar})` : l.discipline) : "없음");

// "2판 · 렌즈만 니체 → 붓다 · 바뀐 곳은 남색"
export function genChangeNote(
  n: number,
  prev: GenLike | undefined,
  cur: GenLike,
  dirLabel: (id: string) => string,
  fallback: string,
): string {
  if (!prev) return `${n}판 · ${fallback}`;
  const changes: string[] = [];
  if (prev.directionId !== cur.directionId) changes.push(`사고방향 ${dirLabel(prev.directionId)} → ${dirLabel(cur.directionId)}`);
  if (lensName(prev.lens) !== lensName(cur.lens)) changes.push(`렌즈 ${lensName(prev.lens)} → ${lensName(cur.lens)}`);
  if ((prev.resultType ?? "인사이트") !== (cur.resultType ?? "인사이트"))
    changes.push(`실행결과 ${prev.resultType ?? "인사이트"} → ${cur.resultType ?? "인사이트"}`);
  if (!changes.length) return `${n}판 · 같은 블록으로 다시 · 바뀐 곳은 남색`;
  if (changes.length === 1) return `${n}판 · ${changes[0].replace(" ", "만 ")} · 바뀐 곳은 남색`;
  return `${n}판 · ${changes.join(" · ")} · 바뀐 곳은 남색`;
}
