// 릴레이 도전 — 여러 사람이 하나의 목표를 향해 아이디어를 이어 붙인다.
// 목표는 "막힌 곳(barrier)"들로 나뉘고, 막힌 곳마다 실현 가능성 막대가 있다.
// 막대는 저장하지 않고 기여·반박 기록에서 매번 계산한다(누가 어떤 순서로 무엇을 했는지가 곧 증명).

export type Challenge = { id: string; emoji: string; title: string; goal: string };
export type Barrier = { id: string; challengeId: string; ord: number; emoji: string; title: string; question: string };
export type Contribution = {
  id: string;
  challengeId: string;
  barrierId: string;
  parentId: string | null; // 누구의 생각 위에 쌓았나
  authorId: string | null;
  authorName: string;
  idea: string;
  level: number; // 이 생각(과 그 아래 쌓인 생각들)로 막힌 곳이 얼마나 풀렸나 0~1
  reason: string;
  remains: string; // 아직 남은 문제
  createdAt: string;
};
export type Rebuttal = {
  id: string;
  contributionId: string;
  authorId: string | null;
  authorName: string;
  text: string;
  upheld: boolean; // 반박이 맞았나
  penalty: number; // 맞았다면 깎이는 정도
  reason: string;
  createdAt: string;
};
export type RelayData = {
  challenge: Challenge;
  barriers: Barrier[];
  contributions: Contribution[];
  rebuttals: Rebuttal[];
};

export const SOLVED = 0.8;

// 반박이 맞으면 그 생각의 점수가 깎인다
export function effectiveLevel(c: Contribution, rebuttals: Rebuttal[], until?: string): number {
  let lv = c.level;
  for (const r of rebuttals) {
    if (r.contributionId !== c.id || !r.upheld) continue;
    if (until && r.createdAt > until) continue;
    lv -= r.penalty;
  }
  return Math.max(0, lv);
}

// 막힌 곳의 지금 상태 = 가장 멀리 간 생각
export function barrierState(b: Barrier, d: RelayData, until?: string) {
  const mine = d.contributions.filter((c) => c.barrierId === b.id && (!until || c.createdAt <= until));
  let best: Contribution | null = null;
  let bestLv = 0;
  for (const c of mine) {
    const lv = effectiveLevel(c, d.rebuttals, until);
    if (lv > bestLv) {
      bestLv = lv;
      best = c;
    }
  }
  return { level: bestLv, best, count: mine.length };
}

// 성립 = 모든 막힌 곳이 SOLVED 이상. 시간 순서대로 다시 돌려 "마지막 조각"을 놓은 사람을 찾는다.
export function closure(d: RelayData): { closed: boolean; closer: Contribution | null; at: string | null } {
  const events = [...d.contributions.map((c) => c.createdAt), ...d.rebuttals.map((r) => r.createdAt)].sort();
  const allSolved = (until?: string) => d.barriers.every((b) => barrierState(b, d, until).level >= SOLVED);
  if (!allSolved()) return { closed: false, closer: null, at: null };
  // 지금 성립 상태가 마지막으로 시작된 시점
  let at: string | null = null;
  let prev = false;
  for (const t of events) {
    const now = allSolved(t);
    if (now && !prev) at = t;
    prev = now;
  }
  const closer = d.contributions.find((c) => c.createdAt === at) ?? null;
  return { closed: true, closer, at };
}

// 이 생각 아래로 이어진 사슬(뿌리 → 이 생각)
export function chainOf(c: Contribution, all: Contribution[]): Contribution[] {
  const out: Contribution[] = [];
  let cur: Contribution | undefined = c;
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.unshift(cur);
    cur = cur.parentId ? all.find((x) => x.id === cur!.parentId) : undefined;
  }
  return out;
}

export function overall(d: RelayData): number {
  if (d.barriers.length === 0) return 0;
  const s = d.barriers.reduce((a, b) => a + Math.min(1, barrierState(b, d).level / SOLVED), 0);
  return s / d.barriers.length;
}

// ── 첫 공식 도전 ─────────────────────────────────────────────
export const HAIR_CHALLENGE: Challenge = {
  id: "hair-washer",
  emoji: "🚿",
  title: "머리 감는 기계를 성립시켜라",
  goal: "사람이 고개만 대면 알아서 머리를 감겨 주는 가정용 기계. 막힌 곳을 모두 풀면 성립.",
};

export const HAIR_BARRIERS: Barrier[] = [
  ["water", "💧", "물 대고 빼기", "배관 공사 없이 따뜻한 물을 대고, 쓴 물을 빼려면?"],
  ["safety", "🧴", "두피 안전", "화상·눈에 물 들어감·두피 자극 없이 감기려면?"],
  ["clean", "💆", "제대로 감기기", "사람 손처럼 거품 내고 헹굼까지 깨끗하게? 긴 머리·곱슬도?"],
  ["hygiene", "🧼", "기계 위생", "머리카락·물때·세균이 기계 안에 쌓이지 않으려면?"],
  ["price", "💰", "30만원 이하", "부품과 제조를 이 가격 안에 맞출 수 있나?"],
  ["size", "📦", "욕실에 들어가는 크기", "보통 집 욕실·세면대에 놓고 치울 수 있나?"],
  ["buyer", "🛒", "살 사람", "누가, 왜 돈을 내고 이걸 쓸까? 그냥 손으로 감는 것보다 나은 이유는?"],
].map(([id, emoji, title, question], i) => ({
  id: `${HAIR_CHALLENGE.id}:${id}`,
  challengeId: HAIR_CHALLENGE.id,
  ord: i,
  emoji,
  title,
  question,
}));
