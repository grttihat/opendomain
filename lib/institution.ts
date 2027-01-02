// 제도 다시 짜기 — 클라이언트와 /api/institution 이 함께 쓰는 타입.
// 흐름: 지금 구조(고리) → 사실과 지금 방식 나누기(표) → 당연한 것 빼기(질문이 바뀜)
// → 바뀐 질문을 사고확장(facet 트리)으로 넘긴다.

// 표 한 줄: 요소 이름 · 바꿀 수 없는 사실 · 지금 방식(사람이 정한 것)
export type SplitRow = { element: string; fact: string; now: string };

// 당연하게 여긴 것 하나와, 그걸 뺐을 때 바뀌는 질문
// words: 그 질문의 핵심 낱말(작업대에 낱말 블록으로 올라간다)
export type Assumption = { text: string; question: string; words?: string[] };

// 주제 종류 — "지금 방식"이 무엇인지: 사회 제도 / 다들 믿는 통념 / 늘 해 오던 습관 / 지금 제품의 설계
export type SplitKind = "제도" | "통념" | "습관" | "설계";

export type InstitutionSplit = {
  kind: SplitKind;
  // 사용자 문장을 질문 하나로
  question: string;
  // 지금 구조의 고리 3~5개(마지막 고리가 처음으로 돌아가면 loop)
  chain: string[];
  loop: boolean;
  rows: SplitRow[];
  assumptions: Assumption[];
};

export type InstitutionResponse = { split?: InstitutionSplit; error?: string };

// ── 사고 단계 (갈래 작업대 + facet 트리 + 조합 + 검증) ──────────────────

// facet 카드 한 장. parent가 null이면 갈래 주제를 바로 쪼갠 첫 열.
// childKey: 이 카드를 쪼갤 때 쓴 설정(사고방향·렌즈·실행결과·켜진 낱말). 설정이 바뀌면 다시 쪼갠다.
// words: 이 카드를 고르면 작업대에 "축" 낱말 블록으로 올라가는 새 낱말(켜고 끈 상태 저장)
export type ThinkNode = { id: string; title: string; text: string; parent: string | null; children?: string[]; childKey?: string; words?: WordBlock[] };

// 조합 블록: 다른 분야 칩에서 가져다 쓴 특성(trait가 null이면 통째로)
// off: 작업대에서 눌러 끈 상태(쪼개기에 안 씀)
export type Combo = { name: string; trait: string | null; category?: string; off?: boolean };

// 주제 낱말 블록. on이 false면 쪼개기에 쓰지 않는다.
export type WordBlock = { text: string; on: boolean };

// 갈래 하나 = 주제 하나. 뺀 질문마다, [작업대에] 누른 카드마다, 검증의 막힘마다 생긴다.
export type Branch = {
  id: string;
  name: string;
  // text가 비어 있으면 질문(주제 분해), 있으면 카드·막힘(facet 분해)
  subject: { title: string; text: string };
  // 주제를 낱말 블록으로(처음부터 나뉘어 올라간다). 예전 저장본엔 없을 수 있다.
  words?: WordBlock[];
  direction: string;
  // 렌즈(없음 = null) · 실행결과(인사이트 = null). 예전 저장본엔 없을 수 있다.
  lens?: import("./lenses").SelectedLens | null;
  resultType?: import("./constants").BigCategory | null;
  combos: Combo[];
  nodes: Record<string, ThinkNode>;
  rootIds: string[];
  // 지금 보고 있는 열의 부모 카드(null = 첫 열)
  focus: string | null;
  // [‹ 위로]로 나온 더 깊은 열들(가까운 것부터). [다음 ›]으로 다시 들어간다.
  trail?: string[];
  selected: string | null;
  // 사회 1에서 뺀 당연한 것의 번호(그 질문에서 나온 갈래면)
  fromRemoved?: number;
};

export type VerifyState = {
  branchId: string;
  title: string;
  text: string;
  report: import("./verify").VerifyReport | null;
  error?: string;
};
