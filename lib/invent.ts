// 발명 작업대 — 클라이언트와 /api/invent 가 함께 쓰는 타입.
// 엔진 순서와 규칙은 docs/axis-cards.md.

export type BlockKind = "topic" | "target" | "fix" | "part" | "dir" | "out";
// auto: AI가 채운 것(점선, AI만 바꿈) · mine: 사용자가 놓거나 바꾼 것(AI가 안 바꿈)
// ai: 방금 AI가 바꾼 것 · fixed: 자기 반박이 만든 고정 조건
export type BlockState = "auto" | "mine" | "ai" | "fixed" | "plain";

export type Block = {
  id: string;
  kind: BlockKind;
  name: string;
  // 부품: 어느 분야에서 왔는지 · 입력 → 출력
  domain?: string;
  io?: string;
  // 주제 블록 안 핵심 말
  core?: string;
  state: BlockState;
};

export type Memo = { kind: "con" | "grow"; text: string };

export type ResultCard = {
  title: string;
  desc: string;
  // 빌린 사례 한 줄
  from?: string;
  // 유지 부담: 한 번 / 가끔 / 매일
  upkeep?: string;
  memos?: Memo[];
};

export type Trace = {
  weakness?: string;
  cause?: string;
  neutral?: string;
  axis?: string;
  flip?: string;
  caseText?: string;
  cost?: string;
  check?: string;
};

export type Hidden = { title: string; reason: string; fixed: string };

export type Question = {
  text: string;
  yes: string;
  no: string;
  factYes: string;
  factNo: string;
};

export type Inference = {
  topic: string;
  core: string;
  target: string;
  tried: string[];
  chronic: boolean;
  verbs: string[];
  weakness: string;
  keep: string[];
  weakWord: string;
  keepWord: string;
};

export type PartLite = { name: string; domain: string; io: string };

export type Change = {
  block: string | null;
  name: string;
  domain?: string;
  io?: string;
  reason: string;
};

export type RoundResponse = {
  trace?: Trace;
  hidden?: Hidden[];
  change?: Change | null;
  newParts?: PartLite[];
  cards?: ResultCard[];
  alts?: Record<string, PartLite[]>;
  question?: Question | null;
  done?: boolean;
  error?: string;
};

export type Element = { name: string; now: string; alts: string[] };

export const OUTPUTS = [
  { id: "idea", label: "아이디어" },
  { id: "test", label: "오늘 해볼 실험" },
] as const;
export type OutputId = (typeof OUTPUTS)[number]["id"];
