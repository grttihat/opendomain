// 제도 다시 짜기 — 클라이언트와 /api/institution 이 함께 쓰는 타입.
// 흐름: 지금 구조(고리) → 사실과 지금 방식 나누기(표) → 당연한 것 빼기(질문이 바뀜)
// → 바뀐 질문을 사고확장(facet 트리)으로 넘긴다.

// 표 한 줄: 요소 이름 · 바꿀 수 없는 사실 · 지금 방식(사람이 정한 것)
export type SplitRow = { element: string; fact: string; now: string };

// 당연하게 여긴 것 하나와, 그걸 뺐을 때 바뀌는 질문
export type Assumption = { text: string; question: string };

export type InstitutionSplit = {
  // 사용자 문장을 질문 하나로
  question: string;
  // 지금 구조의 고리 3~5개(마지막 고리가 처음으로 돌아가면 loop)
  chain: string[];
  loop: boolean;
  rows: SplitRow[];
  assumptions: Assumption[];
};

export type InstitutionResponse = { split?: InstitutionSplit; error?: string };
