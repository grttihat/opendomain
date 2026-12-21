// 공간 모드 공용: 공간 카드 타입, 실시간 감지기 이름표, 장면별 카드 합치기.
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

export const emptyCard = (): SpaceCard => ({
  summary: "",
  items: [],
  conditions: [],
  unknowns: [],
});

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

// 장면 하나의 카드(frame은 그 요청 안에서 0)를 전체 장면 번호로 옮겨 누적
// 카드에 합친다. 같은 사물은 처음 본 장면 위치를 유지하고 특성만 보탠다.
export function mergeCard(
  acc: SpaceCard,
  card: SpaceCard,
  frameIndex: number,
): SpaceCard {
  const items = [...acc.items];
  const byKey = new Map(items.map((it, i) => [itemKey(it.name), i]));
  for (const it of card.items) {
    const key = itemKey(it.name);
    const hit = byKey.get(key);
    if (hit !== undefined) {
      const prev = items[hit];
      const traits = [...prev.traits];
      for (const t of it.traits) if (!traits.includes(t)) traits.push(t);
      items[hit] = {
        ...prev,
        note: prev.note || it.note,
        traits: traits.slice(0, 6),
      };
      continue;
    }
    byKey.set(key, items.length);
    items.push({
      ...it,
      id: `f${frameIndex}-${it.id}`,
      where: { ...it.where, frame: frameIndex },
    });
  }

  const conditions = [...acc.conditions];
  for (const c of card.conditions) {
    if (conditions.some((x) => x.kind === c.kind && x.detail === c.detail)) continue;
    // 종류마다 최대 2개 — 같은 창을 장면마다 다시 적는 걸 막는다.
    if (conditions.filter((x) => x.kind === c.kind).length >= 2) continue;
    conditions.push({ ...c, frame: c.frame === null ? null : frameIndex });
  }

  // 모르는 것은 최근 장면 것을 앞에 — 앞 장면의 질문은 뒤 장면이 이미
  // 답했을 수 있다.
  const unknowns: SpaceUnknown[] = [];
  for (const u of [...card.unknowns, ...acc.unknowns]) {
    if (unknowns.some((x) => x.question === u.question)) continue;
    unknowns.push(u);
  }

  return {
    summary: acc.summary || card.summary,
    items: items.slice(0, 40),
    conditions,
    unknowns: unknowns.slice(0, 4),
  };
}

// 실시간 감지기(MediaPipe EfficientDet, COCO 80종) 이름표 → 생활 언어.
// person은 감지 단계에서 빼므로 없다.
export const KO_LABELS: Record<string, string> = {
  bicycle: "자전거",
  car: "자동차",
  motorcycle: "오토바이",
  airplane: "비행기",
  bus: "버스",
  train: "기차",
  truck: "트럭",
  boat: "배",
  "traffic light": "신호등",
  "fire hydrant": "소화전",
  "stop sign": "정지 표지판",
  "parking meter": "주차 요금기",
  bench: "벤치",
  bird: "새",
  cat: "고양이",
  dog: "개",
  horse: "말",
  sheep: "양",
  cow: "소",
  elephant: "코끼리",
  bear: "곰",
  zebra: "얼룩말",
  giraffe: "기린",
  backpack: "배낭",
  umbrella: "우산",
  handbag: "핸드백",
  tie: "넥타이",
  suitcase: "여행가방",
  frisbee: "원반",
  skis: "스키",
  snowboard: "스노보드",
  "sports ball": "공",
  kite: "연",
  "baseball bat": "야구 방망이",
  "baseball glove": "야구 글러브",
  skateboard: "스케이트보드",
  surfboard: "서핑보드",
  "tennis racket": "테니스 라켓",
  bottle: "병",
  "wine glass": "와인잔",
  cup: "컵",
  fork: "포크",
  knife: "칼",
  spoon: "숟가락",
  bowl: "그릇",
  banana: "바나나",
  apple: "사과",
  sandwich: "샌드위치",
  orange: "오렌지",
  broccoli: "브로콜리",
  carrot: "당근",
  "hot dog": "핫도그",
  pizza: "피자",
  donut: "도넛",
  cake: "케이크",
  chair: "의자",
  couch: "소파",
  "potted plant": "화분",
  bed: "침대",
  "dining table": "탁자",
  toilet: "변기",
  tv: "TV",
  laptop: "노트북",
  mouse: "마우스",
  remote: "리모컨",
  keyboard: "키보드",
  "cell phone": "휴대폰",
  microwave: "전자레인지",
  oven: "오븐",
  toaster: "토스터",
  sink: "싱크대",
  refrigerator: "냉장고",
  book: "책",
  clock: "시계",
  vase: "꽃병",
  scissors: "가위",
  "teddy bear": "인형",
  "hair drier": "드라이어",
  toothbrush: "칫솔",
};
