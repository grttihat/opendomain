"use client";

// 릴레이 저장소. 서버(Supabase) 테이블이 있으면 모두가 같은 판을 보고,
// 아직 없으면(SQL 실행 전) 이 기기 안에서 혼자 연습하는 판으로 돌아간다.

import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  HAIR_BARRIERS,
  HAIR_CHALLENGE,
  type Barrier,
  type Challenge,
  type Contribution,
  type Rebuttal,
  type RelayData,
} from "./model";

export type RelayMode = "shared" | "local";
const LOCAL = "opendomain.relay.local.v1";

type LocalStore = { contributions: Contribution[]; rebuttals: Rebuttal[] };

function readLocal(): LocalStore {
  try {
    const raw = window.localStorage.getItem(LOCAL);
    if (raw) return JSON.parse(raw) as LocalStore;
  } catch {
    /* 비공개 창 등 */
  }
  return { contributions: [], rebuttals: [] };
}
function writeLocal(s: LocalStore) {
  try {
    window.localStorage.setItem(LOCAL, JSON.stringify(s));
  } catch {
    /* 저장 실패해도 화면은 동작 */
  }
}
const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

type Row = Record<string, unknown>;
const toContribution = (r: Row): Contribution => ({
  id: String(r.id),
  challengeId: String(r.challenge_id),
  barrierId: String(r.barrier_id),
  parentId: (r.parent_id as string | null) ?? null,
  authorId: (r.author_id as string | null) ?? null,
  authorName: String(r.author_name ?? "누군가"),
  idea: String(r.idea ?? ""),
  level: Number(r.level ?? 0),
  reason: String(r.reason ?? ""),
  remains: String(r.remains ?? ""),
  createdAt: String(r.created_at),
});
const toRebuttal = (r: Row): Rebuttal => ({
  id: String(r.id),
  contributionId: String(r.contribution_id),
  authorId: (r.author_id as string | null) ?? null,
  authorName: String(r.author_name ?? "누군가"),
  text: String(r.text ?? ""),
  upheld: Boolean(r.upheld),
  penalty: Number(r.penalty ?? 0),
  reason: String(r.reason ?? ""),
  createdAt: String(r.created_at),
});

export async function loadRelay(challengeId = HAIR_CHALLENGE.id): Promise<{ mode: RelayMode; data: RelayData }> {
  try {
    const sb = createSupabaseBrowserClient();
    const ch = await sb.from("relay_challenges").select("*").eq("id", challengeId).maybeSingle();
    if (ch.error || !ch.data) throw ch.error ?? new Error("no challenge");
    const [bs, cs, rs] = await Promise.all([
      sb.from("relay_barriers").select("*").eq("challenge_id", challengeId).order("ord"),
      sb.from("relay_contributions").select("*").eq("challenge_id", challengeId).order("created_at"),
      sb.from("relay_rebuttals").select("*").eq("challenge_id", challengeId).order("created_at"),
    ]);
    if (bs.error || cs.error || rs.error) throw bs.error ?? cs.error ?? rs.error;
    const c = ch.data as Row;
    const challenge: Challenge = { id: String(c.id), emoji: String(c.emoji), title: String(c.title), goal: String(c.goal) };
    const barriers: Barrier[] = (bs.data as Row[]).map((b) => ({
      id: String(b.id),
      challengeId: String(b.challenge_id),
      ord: Number(b.ord),
      emoji: String(b.emoji),
      title: String(b.title),
      question: String(b.question),
    }));
    return {
      mode: "shared",
      data: {
        challenge,
        barriers,
        contributions: (cs.data as Row[]).map(toContribution),
        rebuttals: (rs.data as Row[]).map(toRebuttal),
      },
    };
  } catch {
    const s = readLocal();
    return {
      mode: "local",
      data: { challenge: HAIR_CHALLENGE, barriers: HAIR_BARRIERS, contributions: s.contributions, rebuttals: s.rebuttals },
    };
  }
}

export async function addContribution(
  mode: RelayMode,
  c: Omit<Contribution, "id" | "createdAt" | "authorId">,
): Promise<Contribution> {
  if (mode === "local") {
    const s = readLocal();
    const full: Contribution = { ...c, id: uid(), authorId: "me", createdAt: new Date().toISOString() };
    s.contributions.push(full);
    writeLocal(s);
    return full;
  }
  const sb = createSupabaseBrowserClient();
  const { data, error } = await sb
    .from("relay_contributions")
    .insert({
      challenge_id: c.challengeId,
      barrier_id: c.barrierId,
      parent_id: c.parentId,
      author_name: c.authorName,
      idea: c.idea,
      level: c.level,
      reason: c.reason,
      remains: c.remains,
    })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return toContribution(data as Row);
}

export async function addRebuttal(
  mode: RelayMode,
  challengeId: string,
  r: Omit<Rebuttal, "id" | "createdAt" | "authorId">,
): Promise<Rebuttal> {
  if (mode === "local") {
    const s = readLocal();
    const full: Rebuttal = { ...r, id: uid(), authorId: "me", createdAt: new Date().toISOString() };
    s.rebuttals.push(full);
    writeLocal(s);
    return full;
  }
  const sb = createSupabaseBrowserClient();
  const { data, error } = await sb
    .from("relay_rebuttals")
    .insert({
      challenge_id: challengeId,
      contribution_id: r.contributionId,
      author_name: r.authorName,
      text: r.text,
      upheld: r.upheld,
      penalty: r.penalty,
      reason: r.reason,
    })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return toRebuttal(data as Row);
}

export function resetLocal() {
  writeLocal({ contributions: [], rebuttals: [] });
}
