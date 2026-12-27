// 공간 모드 공용: 공간 카드 타입, 장면별 카드 합치기.
// 서버(/api/scan-space)와 카메라 화면이 같이 쓴다.

export type SpaceItem = {
  id: string;
  name: string;
  where: { frame: number; x: number; y: number };
  note: string;
  traits: string[];
};
export type SpaceCondition = {
  kind: string;
  detail: string;
  frame: number | null;
};
export type SpaceUnknown = {
  question: string;
  ask: "tell" | "show";
};
export type SpaceCard = {
  summary: string;
  items: SpaceItem[];
  conditions: SpaceCondition[];
  unknowns: SpaceUnknown[];
};

export const CONDITION_KINDS = [
  "넓이·바닥",
  "벽·면",
  "빛",
  "전기",
  "물",
  "공기·온도",
  "소리",
  "동선",
];

// 이름 비교용: 개수·괄호·공백·색 같은 수식어를 떼어 같은 사물을 묶는다.
//   "머그컵 3개" / "머그컵" → "머그컵",  "검은 커튼" / "커튼(검정)" → "커튼"
const COLOR_WORDS =
  /^(흰|하얀|검은|검정|까만|빨간|붉은|파란|푸른|노란|초록|갈색|회색|분홍|금색|은색|크림색|베이지|투명한?|작은|큰|긴|낮은|높은)\s*/;
export function itemKey(name: string): string {
  let s = name
    .replace(/\(.*?\)/g, "")
    .replace(/\d+\s*(개|장|대|권|병|켤레)/g, "")
    .trim();
  for (let i = 0; i < 3; i++) s = s.replace(COLOR_WORDS, "");
  return s.replace(/\s+/g, "");
}

// ── 라이브 카메라용: 톡 한 번 = 장면 하나 → 화면 위 점들 ──────────────
// 점은 이름과 위치만 빠르게 받고(생각 끔, 3~5초), 재질·쓰임새는 점을
// 눌렀을 때 /api/space-detail 로 따로 받는다.

export type SpotKind = "item" | "cond";
export type Spot = {
  id: string;
  kind: SpotKind;
  // item: 사물 이름 / cond: 조건 종류(빛·전기…)
  name: string;
  // cond만: 짧은 설명
  detail?: string;
  // 장면 사진 안 위치(0~1)
  x: number;
  y: number;
};
// 적용할 곳: 고칠 만한 자리(불편이 생기는 곳, 또는 하고 싶은 일을 할 자리). 장면 안 구간.
export type SpotTarget = { id: string; label: string; box: [number, number, number, number] };
export type SpotsResult = { spots: Spot[]; targets?: SpotTarget[] };

export type SpotDetail = { note: string; traits: string[] };

// ── 해결책 스케치 (카메라 위 분필 그림) ───────────────────
// 좌표는 장면 사진 기준 0~1. at/from/to 는 점 ref("장면:id") 또는 좌표.
export type SketchPt = [number, number];
export type SketchAnchor = string | SketchPt;
export type SketchShape =
  | { t: "ring"; at: SketchAnchor; r?: number; label?: string }
  | { t: "arrow"; from: SketchAnchor; to: SketchAnchor; label?: string; dash?: boolean }
  | { t: "path"; pts: SketchPt[]; dash?: boolean; closed?: boolean; hatch?: boolean; label?: string }
  | { t: "note"; at: SketchPt; text: string }
  | { t: "step"; n: number; at: SketchAnchor }
  // 원인·효과의 흐름(찬 공기, 바람, 빛, 물, 소리, 열). blocked면 끝에서 막힌다.
  | { t: "flow"; pts: SketchPt[]; kind: SketchFlowKind; blocked?: boolean; label?: string }
  // 다른 곳에서 가져오는 재료: 화면 가장자리에서 놓일 자리로.
  | { t: "bring"; to: SketchAnchor; text: string }
  // 치수선
  | { t: "dim"; from: SketchPt; to: SketchPt; text: string };
export type SketchFlowKind = "cold" | "wind" | "warm" | "light" | "water" | "sound";
