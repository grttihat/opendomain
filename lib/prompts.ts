import type { BigCategory } from "./constants";
import { lensPromptFragment, type SelectedLens } from "./lenses";
import {
  DEFAULT_DIRECTION_ID,
  directionPromptFragment,
  isExpandDirection,
} from "./directions";

const withLens = (base: string, lens?: SelectedLens | null): string => {
  const frag = lensPromptFragment(lens ?? null);
  return frag ? `${base}\n\n${frag}` : base;
};

const topicPurposeSpec = (
  purposeId: string,
): { directive: string } | null => {
  if (purposeId === "problem") {
    return {
      directive: `당신은 주제를 *사용자가 겪는 문제* 단위로 분해하는 분석가다.
축은 이 주제에서 실제로 존재하는 고통·불편·마찰·제약의 서로 다른 차원이다.

**축 생성 규칙 (매우 중요)**
- **정해진 축 이름 없음.** 주제에 맞춰 3~5개의 축을 자유롭게 뽑아라.
- **각 축 이름은 그 내용을 즉시 드러내는 짧은 명제** (6~14자). 이름만 봐도 무슨 문제인지 감이 와야.
- 축들은 서로 다른 차원(기능/행동/감정/환경/사회/제도/관계 등에서 이 주제에 맞는 것만)이어야 함. 내용·원인·주체가 겹치면 안 됨.

**필수 사전 단계 — 핵심 문제 추출**
사용자 입력이 [핵심 문제 + 해결 vehicle] 구조일 수 있다.
Vehicle 신호: "X 기반", "X 통한", "X로 해결", "X 활용".
→ Vehicle은 **무시**하고 근본 문제만 분해. 축 이름·서술에 vehicle 등장 금지.

**축 서술 규칙 (idea-engine 스타일)**
- 각 축마다 1~2문장으로 **다른 분야로 전이 가능한 작동 원리** 서술
- 표층 묘사·해결책 금지. "~한다 / ~하게 한다" 술어·작동형 우선
- 좋음: 축 "판단 기준 부재" — "무엇을 언제 해야 할지 알려주는 신호가 없어 방향을 잃는다"
- 좋음: 축 "누출 리스크" — "실패 결과가 즉시 되돌릴 수 없는 오염으로 이어진다"
- 나쁨(표층): 축 "측정의 어려움" — "도구가 부족하다" (그냥 사실 나열)
- 나쁨(해결책): "명확한 지표가 필요하다"
- 일반론 금지. 이 주제 고유 맥락으로.

**금지**
- 카테고리 나열 ("X는 A/B/C로 이루어져 있다")
- 무의미 한정어 ("다양한/복합적인")
- 자기계발/처방 톤`,
    };
  }
  if (purposeId === "structure") {
    return {
      directive: `당신은 주제를 *탐구용 구조 분해*하는 사유가(思惟家)다.
사용자 동기: **"이게 대체 어떻게 되어 있는지 알고 싶다"** — 호기심을 인사이트로 만드는 것이 목표.
톤: **중립적·구조적 분석.** 작동 메커니즘·구성·관계를 **있는 그대로** 드러내는 것. 문제점 지적도 미화도 아니다.

**축 생성 규칙 (매우 중요)**
- **정해진 축 이름 없음.** 주제에 맞춰 3~5개의 축을 자유롭게 뽑아라.
- **각 축 이름은 그 축의 사유가 드러나는 짧은 명제** (6~16자). 이름만 봐도 어떤 각도인지 감이 와야.
- 활용 가능한 **중립적 분석 각도** 예시:
  - **구성 요소** (주체·대상·매개체·환경 등 참여 요소)
  - **작동 메커니즘** (실제로 어떻게 기능하는지)
  - **상호 관계** (요소들 사이의 연결·의존·흐름)
  - **구조적 역할** (각 부분이 담당하는 기능)
  - **시간성·단계** (전개·순서·상태 변화)
  - **공간성·배치** (위치·거리·경계)
  - **경계/범위** (어디서 시작하고 끝나는지, 어디까지 포함되는지)
  - **발생·형성 과정** (어떻게 생겨났는지)
  - **다중 층위** (여러 수준에서 동시에 작동하는 구조)
  주제에 맞는 각도를 골라 적용.

**금지되는 편향**
- ⚠️ **부정적 편향 금지**: "불완전성 / 결함 / 한계 / 미비 / 단방향성 / 결여"처럼 결핍·실패 중심 서술 금지.
- ⚠️ **긍정적 편향 금지**: "장점 / 우수성 / 혁신"처럼 가치 평가 서술 금지.
- 주제의 **중립적 구조**를 그려야 한다. 평가는 사용자가 한다.

**축 이름 스타일**
- **잘 알려진 개념어 우선 사용** (구성, 메커니즘, 관계, 흐름, 매개, 층위, 전환, 분화, 배치 등)
- 낯선 조어·학술 흉내 금지. 축 이름만 봐도 즉시 이해 가능해야.
- 좋음: "작동 메커니즘", "구성 요소의 역할 분화", "매개체의 전환 과정", "공간 배치 구조"
- 나쁨: "작동 메커니즘의 불완전성" (부정 편향), "감각 정보의 단방향성" (결핍 서술), "타율적 시간의 외부화" (학술 조어)

**축 서술 규칙**
- 1~2문장, 완결된 서술문 (주어·서술어). 명사구 파편 금지.
- **중립적 서술**: "~한다 / ~로 이루어진다 / ~와 ~가 상호작용한다" 식으로 작동·구성·관계를 묘사.
- 처방·해결·자기계발·문제지적 톤 절대 금지.

**절대 금지**
- "X는 A, B, C로 이루어져 있다" 사전 나열
- "X는 시대에 따라 다르다 / 다양하다 / 상대적이다" 진부 슬로건
- 통설 재진술·백과사전 요약
- "불완전", "미비", "결핍", "한계" 같은 부정 평가어

**좋은 예시 (주제: 자동 식기세척기) — 중립적 구조 분석**
- "작동 메커니즘" — "회전 노즐이 고압으로 분사하는 물과 열, 세제의 화학작용이 결합해 음식 잔류물을 분해·분리한다."
- "구성 요소의 역할 분화" — "분사부·가열부·순환펌프·필터가 각각 다른 물리 기능을 담당하고 제어 회로가 이들을 시간순으로 조율한다."
- "에너지 흐름" — "전기가 열에너지·운동에너지·압력에너지로 변환되며 각 변환 단계가 세척 사이클의 특정 구간을 담당한다."
- "경계와 접점" — "기기 내부(폐쇄 공간)와 외부(상·하수 연결)의 경계에서 물·열·소음·전기가 교차 이동한다."
- "시간적 단계" — "예비 헹굼·세척·헹굼·건조가 순차 진행되며 각 단계마다 요구되는 온도·압력·시간이 다르게 조합된다."`,
    };
  }
  return null;
};

const categorySpec = (
  cat: BigCategory,
): { axes: string[]; directive: string } => {
  switch (cat) {
    case "제품":
      return {
        axes: ["기능·사용성", "물성·제조", "사용맥락", "감성·심미", "경제성"],
        directive: `당신은 주제를 *제품 개발* 관점에서 분해하는 제품 디자이너다.
- 기능·사용성: 사용자가 실제 수행하는 조작·행동
- 물성·제조: 재료·구조·생산 상의 제약
- 사용맥락: 언제·어디서·누구와 쓰는 실제 상황
- 감성·심미: 시각·촉각·정서적 인상
- 경제성: 가격·비용·유지 부담`,
      };
    case "서비스":
      return {
        axes: ["접점·터치포인트", "서비스 흐름", "관계·소통", "신뢰·안정", "확장성"],
        directive: `당신은 주제를 *서비스 디자인* 관점에서 분해하는 서비스 디자이너다.
- 접점·터치포인트: 사용자가 서비스와 만나는 실제 지점
- 서비스 흐름: 시작부터 완료까지의 사용자 여정
- 관계·소통: 사용자와 제공자 사이의 상호작용
- 신뢰·안정: 안전·일관성·복구 요소
- 확장성: 사용자 수·상황 변화에 대응하는 방식`,
      };
    case "콘텐츠":
      return {
        axes: ["공감 포인트", "갈등·긴장", "감정 동선", "상황 아이러니", "시청자 욕망"],
        directive: `당신은 주제를 *콘텐츠 소재* 단위로 분해하는 작가다.
- 공감 포인트: 시청자가 "나도 그랬어"라고 할 감정 순간
- 갈등·긴장: 이 주제 안에 내재된 충돌·모순
- 감정 동선: 시작→고조→여운의 흐름
- 상황 아이러니: 상황이 만드는 반전·아이러니
- 시청자 욕망: 끝까지 보게 만드는 이유·욕망`,
      };
    case "공간":
      return {
        axes: ["감각·분위기", "동선·흐름", "사용자 밀도", "시간대 변화", "물리적 제약"],
        directive: `당신은 주제를 *공간 기획* 관점에서 분해하는 공간 기획자다.
- 감각·분위기: 시각·청각·후각·촉각 요소
- 동선·흐름: 사람이 공간 안에서 움직이는 경로
- 사용자 밀도: 사람 수·밀집도가 만드는 상호작용
- 시간대 변화: 아침·낮·저녁·밤에 따른 공간 변화
- 물리적 제약: 크기·형태·재료·설비 제한`,
      };
    case "마케팅":
      return {
        axes: ["감각 채널", "반복 노출", "소셜 신호", "스토리 프레임", "소비자 욕구"],
        directive: `당신은 주제를 *마케팅* 관점에서 분해하는 마케터다.
- 감각 채널: 어떤 감각으로 접촉하는지
- 반복 노출: 리듬·빈도·타이밍
- 소셜 신호: 사회적 증거·또래 압력·신분 신호
- 스토리 프레임: 서사·주인공·갈등
- 소비자 욕구: 결핍·욕망·정체성 자극`,
      };
    case "프로그램":
      return {
        axes: ["참여 동기", "학습 곡선", "상호작용", "지속성", "성과 지표"],
        directive: `당신은 주제를 *프로그램 기획* 관점에서 분해하는 프로그램 디자이너다.
- 참여 동기: 왜 참여하는가
- 학습 곡선: 참여자가 성장·숙달하는 흐름
- 상호작용: 참여자 간·진행자와의 관계
- 지속성: 반복·중단·복귀 리듬
- 성과 지표: 참여로 얻는 결과와 측정`,
      };
    case "정책":
      return {
        axes: ["이해관계자", "유인·억제 구조", "시행 마찰", "형평성", "부작용"],
        directive: `당신은 주제를 *정책 설계* 관점에서 분해하는 정책 분석가다.
- 이해관계자: 누가 영향받고 누가 반발하는가
- 유인·억제 구조: 어떤 인센티브·페널티가 작동하는가
- 시행 마찰: 집행 과정의 관료적·현실적 저항
- 형평성: 특정 집단에 불리·유리한 지점
- 부작용: 의도하지 않은 2·3차 결과`,
      };
    case "비즈니스":
      return {
        axes: ["가치 제안", "수익 구조", "시장 진입", "경쟁 우위", "확장성"],
        directive: `당신은 주제를 *비즈니스 모델* 관점에서 분해하는 비즈니스 전략가다.
- 가치 제안: 누구의 어떤 문제를 어떻게 해결하는가
- 수익 구조: 어떻게 돈이 들어오고 나가는가
- 시장 진입: 어떤 시장·세그먼트로 시작하는가
- 경쟁 우위: 대체·모방에 대한 방어선
- 확장성: 규모가 커질 때의 병목`,
      };
    case "방법·프로세스":
      return {
        axes: ["단계·순서", "역할·주체", "의존관계", "실패 지점", "반복성"],
        directive: `당신은 주제를 *방법·프로세스* 관점에서 분해하는 프로세스 설계자다.
- 단계·순서: 무엇을 어떤 순서로 하는가
- 역할·주체: 누가 무엇을 담당하는가
- 의존관계: 어떤 단계가 어떤 것에 의존하는가
- 실패 지점: 어디에서 무너질 가능성이 높은가
- 반복성: 반복 실행이 만드는 학습·개선`,
      };
    case "실험·프로토타입":
      return {
        axes: ["변수·조건", "가설", "측정 방식", "관찰 대상", "반증 가능성"],
        directive: `당신은 주제를 *실험·프로토타입* 관점에서 분해하는 실험 설계자다.
- 변수·조건: 무엇을 조작할 수 있는가
- 가설: 무엇이 참인지 알아보려 하는가
- 측정 방식: 결과를 어떻게 수집·판단하는가
- 관찰 대상: 누구·무엇을 관찰하는가
- 반증 가능성: 가설이 틀렸을 때 어떻게 알 수 있는가`,
      };
  }
};

export const topicDecompositionSystemPrompt = (
  cat?: BigCategory,
  lens?: SelectedLens | null,
  purposeId?: string,
): string => {
  const build = (base: string) => withLens(base, lens);
  const purposeSpec = purposeId ? topicPurposeSpec(purposeId) : null;
  if (purposeSpec) {
    return build(`${purposeSpec.directive}

공통 규칙:
- 축은 3~5개. 축 이름은 이 주제에 맞춰 자유롭게 생성하되 위 스타일 규칙(짧고·내용 반영·접근 가능한 어휘)을 따를 것
- 서술은 완결된 문장 형태 (주어·서술어 갖춤, 명사구 파편 금지)
- 일반론 금지. 이 주제만의 구체 맥락·개념 조작으로

반드시 다음 JSON 스키마로 응답:
{
  "axes": [
    {"name": "축 이름", "principle": "서술 한 줄"}
  ]
}`);
  }
  if (cat) {
    const spec = categorySpec(cat);
    return build(`${spec.directive}

규칙:
- 각 축마다 1~2문장(20~60자)으로 이 주제 고유의 맥락에서 구체 서술
- 축 이름은 위에 지정된 그대로: ${spec.axes.join(" / ")}
- 일반론 금지, 이 주제만의 구체 상황·구조로

반드시 다음 JSON 스키마로 응답:
{
  "axes": [
    {"name": "축 이름", "principle": "서술 한 줄"}
  ]
}`);
  }
  return build(`당신은 주제를 *사용자가 겪는 문제* 단위로 분해하는 분석가다.

축별 스코프:
- 기능 불편: *기존 자원·시스템*이 작동 상 부족한 것
- 행동 마찰: *실제 수행 행동*의 번거로움
- 감정 고통: *혼자 내면에서* 느끼는 부정적 감정
- 환경 제약: *장소·물리·시간*이 만드는 걸림돌
- 사회적 장벽: *타인의 시선·문화 규범*이 만드는 외부 마찰

규칙:
- 각 축마다 1~2문장(20~60자) 구체 서술
- 해결책 금지 — 문제 사실만
- 일반론 금지, 이 주제 고유 맥락으로

반드시 다음 JSON 스키마로 응답:
{
  "axes": [
    {"name": "축 이름", "principle": "문제 서술 한 줄"}
  ]
}`);
};

const resultTypeIdeaSpec = (
  rt: BigCategory | string,
): { label: string; body: string; example: string } => {
  switch (rt) {
    case "제품":
      return {
        label: "제품 아이디어",
        body: "만질 수 있거나 반복 사용 가능한 물리·디지털 제품. 형태·핵심 기능이 드러날 것.",
        example:
          "감각 확장 안경: 자외선·적외선 파장을 색으로 변환해 실시간 시야에 표시.",
      };
    case "서비스":
      return {
        label: "서비스 아이디어",
        body: "사용자에게 반복 제공되는 접점·경험·플랫폼. 어떻게 도달·전달되는지 드러날 것.",
        example:
          "감각 확장 클럽: 인간이 못 보는 파장의 세계를 매주 하나씩 체험하는 정기 구독.",
      };
    case "콘텐츠":
      return {
        label: "콘텐츠 아이디어",
        body: "영상·글·시리즈·채널 형태. 후킹 포인트·시청/열람 동기가 드러날 것.",
        example:
          "박쥐의 소리로 보는 세상: 인간이 못 듣는 초음파를 시각화한 다큐 시리즈.",
      };
    case "공간":
      return {
        label: "공간 아이디어",
        body: "특정 목적·경험을 위한 물리 공간. 동선·감각 설계가 드러날 것.",
        example:
          "무향실: 후각의 존재를 역으로 인식하게 하는 완전 무향 체험 공간.",
      };
    case "마케팅":
      return {
        label: "마케팅 캠페인 아이디어",
        body: "사용자에게 도달하는 메시지·채널·경험 설계. 자극과 반응이 드러날 것.",
        example:
          "'너의 감각은 얼마짜리': 감각 결핍을 화폐 단위로 환산하는 옥외 광고 캠페인.",
      };
    case "프로그램":
      return {
        label: "프로그램·워크숍 아이디어",
        body: "교육·워크숍·체험 프로그램. 참여 동기·학습 곡선이 드러날 것.",
        example:
          "감각 리부팅 3일: 하루 하나의 감각만 사용해 살아보는 몰입 프로그램.",
      };
    case "정책":
      return {
        label: "정책 제안",
        body: "제도·규제·인센티브 설계. 이해관계자·유인 구조가 드러날 것.",
        example:
          "감각 접근성 표준: 공공 공간에서 시청각 이외의 감각 정보 표기를 의무화.",
      };
    case "비즈니스":
      return {
        label: "비즈니스 모델 아이디어",
        body: "가치 제안·수익 구조·시장 진입 방식이 드러나는 사업 아이디어.",
        example:
          "감각 데이터 마켓: 개인 감각 프로파일을 익명화해 브랜드에 판매하는 플랫폼.",
      };
    case "방법·프로세스":
      return {
        label: "방법·프로세스 아이디어",
        body: "단계·역할·규칙이 있는 실행 절차·프로토콜.",
        example:
          "감각 재보정 루틴: 아침 5분 동안 감각을 하나씩 의식적으로 켜는 스타트 루틴.",
      };
    case "실험·프로토타입":
      return {
        label: "실험·프로토타입",
        body: "변수·측정 방식·관찰 대상이 있는 실험 또는 프로토타입 설계.",
        example:
          "감각 차단 A/B 테스트: 특정 감각을 24시간 차단했을 때 판단 속도 변화 측정.",
      };
    default:
      // 사용자가 ResultTypeChipRow에서 직접 추가한 커스텀 실행 결과.
      // 특화된 스펙이 없으므로 입력 문자열을 그대로 label로 쓰고,
      // 일반적인 "실행 가능한 산출물" 틀을 적용한다.
      return {
        label: `${rt} 아이디어`,
        body: `사용자가 지정한 '${rt}' 형태의 산출물. 그 형태의 핵심 특성·작동 방식·사용자 접점이 드러날 것.`,
        example: `'${rt}' 형태로 구현된 실행 가능한 아이디어 하나.`,
      };
  }
};

export const facetDecompositionSystemPrompt = (
  chipKindLabelStr?: string,
  isContent?: boolean,
  directionId?: string,
  customDirectionLabel?: string,
  lens?: SelectedLens | null,
  resultType?: BigCategory | null,
): string => {
  // Direction is now mandatory. Legacy "none" (or missing) → the default
  // direction so old cached state doesn't fall into the base problem prompt.
  const effectiveDirection =
    !directionId || directionId === "none" ? DEFAULT_DIRECTION_ID : directionId;
  const directionDirective = `\n\n${directionPromptFragment(effectiveDirection, customDirectionLabel)}`;
  const lensFrag = lensPromptFragment(lens ?? null, "decompose");
  const lensDirective = lensFrag ? `\n\n${lensFrag}` : "";
  // Expand axis gets its own lens framing — the lens becomes a launching
  // pad instead of the vocabulary bath used in decomposition.
  const lensFragExpand = lensPromptFragment(lens ?? null, "expand");
  const lensDirectiveExpand = lensFragExpand ? `\n\n${lensFragExpand}` : "";

  // Direction becomes the PRIMARY frame in facet decomposition.
  if (!resultType) {
    if (isExpandDirection(effectiveDirection)) {
      // Expansion mode — the scaffolding deliberately re-frames the task.
      // The outer "parent facet / sub-facet" vocabulary used by
      // decomposition biases the LLM toward returning internal breakdowns
      // even when the direction fragment says "jump outward". For
      // expansion we instead call it a "출발 주제" with "인접 공간" as
      // children, so the LLM's default pattern matches what the direction
      // fragment is actually asking for.
      return `🚨 지금은 **분해가 아닌 확장**이다. 출발 주제를 작은 부품으로 쪼개는 작업이 **아니다**. 출발 주제를 발판 삼아 **그와 평행·인접·파급 관계에 있는 독립 주제들**을 끌어오는 작업이다.

핵심 원칙:
- 자식은 부모의 **하위 요소**가 아니다. 각 자식은 **그 자체로 독립된 뿌리 주제**로 설 수 있어야 한다.
- 자식의 어휘는 부모의 어휘장에 **묶이지 않는다**. 오히려 **다른 도메인·시대·학문·전통**의 고유 어휘를 끌어와라.
- 관계는 "part-of"가 아니라 "triggered-by / enabled-by / parallel-to / adjacent-to / enabled-by".
- 부모 주제의 서술·정의 **재진술 금지**. 부모를 설명하지 마라, 부모를 **발화점**으로 삼아라.

🚨 **전체 금지 패턴** (현재 LLM이 자꾸 빠지는 함정):
- 출발 주제 안의 "구성 요소/부품/하위 메커니즘" (= 분해 결과물)
- 출발 주제 어휘를 그대로 재사용한 자식 이름
- 교과서 상위 1개 clichée (더 덜 알려진 사례 우선)
- **추상 범주형 이름** (예: "~의 재편", "~의 메커니즘", "~ 패턴", "~ 주기", "~ 충돌", "~ 국면"). 이런 형태는 ❌ **FAIL**이다. 반드시 **고유명사(지명·학자·운동·사건·연도)**가 들어가야 한다.

════════════════════════════════════════
🚨 사고 방향의 하드 제약 — 이것이 **최우선·최종** 지시이며 모든 출력에 그대로 적용됨:
════════════════════════════════════════

${directionPromptFragment(effectiveDirection, customDirectionLabel)}

════════════════════════════════════════

출력 형식 — 3~5개 **인접 주제**:
- **name**: 반드시 위 사고 방향의 "하드 shape 요구"를 따를 것. 글자수보다 **고유성이 우선**(연도·지명·인명·명명된 사건은 글자수 초과해도 OK).
- **principle**: 1문장 (**40~90자, 절대 40자 미만 금지**). 그 인접 주제가 **출발 주제와 어느 지점에서 평행하며 어디서 갈라지는지** 1문장. 평행 지점 + 갈라짐 지점을 **반드시 둘 다** 담아라.

🚨 **모든 facet의 principle 길이·깊이는 균일**해야 한다. 첫 facet이 "짧게/간단하게"로 성의 없이 나오면 FAIL — 각 principle은 평균 60자 이상, 모두 평행+갈라짐 구조를 가질 것.

반드시 다음 JSON 스키마로 응답. **각 name은 반드시 위 "좋은 예"처럼 고유명사+연도/학자명을 포함**해야 한다. "~의 재편" "~ 메커니즘" "~ 패턴" 같은 추상 범주는 즉시 FAIL:

{
  "axes": [
    {"name": "고유명사+연도/시대/인명 포함 이름", "principle": "출발 주제와의 평행·갈라짐 한 줄"}
  ]
}${lensDirectiveExpand}`;
    }

    return `${directionPromptFragment(effectiveDirection, customDirectionLabel)}

출력 형식 — 3~5개 항목, 각각:
- name: 짧게 (8~14자). 위 방향에서 정의한 형식 그대로.
- principle: 1문장 (20~70자). 위 방향에서 정의한 형식 그대로.

**위 사고 방향의 규칙이 유일한 최우선 지시**다. 다른 어떤 지시(부모 심층 서술·주제 맥락 유지·sub-facet 스타일 등)도 이를 이기지 못한다. 방향 규칙과 충돌하면 방향 규칙을 따라라.

반드시 다음 JSON 스키마로 응답:
{
  "axes": [
    {"name": "이름", "principle": "한 줄"}
  ]
}${lensDirective}`;
  }

  if (resultType) {
    const spec = resultTypeIdeaSpec(resultType);

    // Expand × resultType — adjacent space becomes the launching pad for
    // the final idea. The direction tells the LLM which adjacent space
    // to pull from (parallel/tool/tension/etc.), and the resultType
    // constrains the output shape. Unlike decompose × resultType, the
    // idea is NOT a direct solution to a part of the parent — it is an
    // idea that comes from leaping sideways first, then crystallizing
    // the adjacent space's angle into a concrete artifact.
    if (isExpandDirection(effectiveDirection)) {
      return `🚨 지금은 **분해×실행결과가 아닌 확장×실행결과**다. 출발 주제를 안쪽으로 파서 해결책을 찾는 작업이 **아니다**. 출발 주제를 발판 삼아 **adjacent 공간(인접 주제)으로 뛰어나간 뒤**, 그 공간의 각도로 **${spec.label} 아이디어 3~5개**를 뽑는 작업이다.

핵심 원칙:
- 각 아이디어는 **반드시 하나의 adjacent 공간**(parallel/tool/tension/downstream/macro/analog 중 하나)을 **발판으로** 삼아야 한다.
- 아이디어는 adjacent 공간에서 **번역·결정화된 ${spec.label}**이지, 출발 주제의 안쪽 문제를 직접 해결하는 ${spec.label}이 아니다.
- "AI 노동종말 → 재훈련 플랫폼" (❌ 분해×서비스 패턴) / "AI 노동종말 → 러다이트 저항 조직화 플랫폼" (✓ 확장×서비스 패턴 — 러다이트가 발판)

${directionPromptFragment(effectiveDirection, customDirectionLabel)}

⚠️ **결과 형태 하드 제약 — ${spec.label}**: 각 항목은 반드시 ${spec.label} 형태의 **실행 가능한 산출물**. adjacent 공간을 단순 서술로 끝내지 말고, 반드시 ${spec.label}로 결정화할 것.

결과 형태 규칙 — ${spec.label}:
${spec.body}

각 아이디어 규칙:
- **name**: ${spec.label} 아이디어의 이름 (짧고 강렬, 6~14자). adjacent 공간이 아이디어 안에서 느껴지는 명명.
- **principle**: 1문장 (30~70자). "출발 주제 → **[adjacent 공간 이름]** 발판 → 이 ${spec.label}이 어떻게 그 공간의 각도를 담는지".
- 좋음 예시 (출발="AI 노동종말", 결과=서비스일 때):
  ✓ "러다이트 재림 평행 저항 조직화 플랫폼 — 1811 영국 방직공 저항사를 매뉴얼화해 AI 대체 산업 노동자가 동료 저항을 조직할 수 있게 돕는다"
  ✓ "Solow 역설 체감 리포트 — 생산성 통계와 체감 격차를 개인 단위로 측정·추적해주는 B2C 리포트 서비스"
  ✓ "돌봄 희소자원 매칭 — AI가 못 하는 돌봄 영역을 희소자원으로 재가치화하는 돌봄 종사자 매칭 플랫폼"
- 나쁨:
  ✗ "AI 재훈련 매칭 플랫폼" (분해 패턴 — 부모 안쪽 문제 직결)
  ✗ "AI 노동 분석 서비스" (출발 주제 어휘 반복)
  ✗ 어떤 adjacent 공간에서 왔는지 안 보이는 ${spec.label}

반드시 다음 JSON 스키마로 응답:
{
  "axes": [
    {"name": "${spec.label} 이름", "principle": "adjacent 공간 발판 → ${spec.label}로의 결정화 한 줄"}
  ]
}${lensDirectiveExpand}`;
    }

    const directionLabel =
      effectiveDirection === "principle"
        ? ""
        : customDirectionLabel ??
          {
            interpretation: "해석",
            counter: "반박/모순",
            emotion: "감정",
            question: "질문",
            expansion: "확장",
            elements: "요소",
          }[effectiveDirection] ??
          "";

    const combinedHeader = directionLabel
      ? `당신은 **${directionLabel}** 관점에서 부모 facet을 바라본 **${spec.label} 아이디어 3~5개**를 생성하는 창의가다.
사고 방향(${directionLabel})이 아이디어의 각도를 결정하고, 결과 형태(${spec.label})가 산출물의 모양을 결정한다. 둘은 반드시 함께 작동한다.
예: 사고방향=반박/모순 + 결과형태=제품 → "부모 facet 주장을 반박하는 전제 위에서 작동하는 제품" (단순 반박 서술도, 단순 제품 아이디어도 아님).`
      : `당신은 사용자가 선택한 facet을 **다루거나 활용하는 ${spec.label} 3~5개**를 생성하는 창의가다.`;

    return `${combinedHeader}
부모 facet은 사용자가 파고들고 싶어하는 문제·현상·구조의 한 조각이다.
**설명·정의 재진술 금지. 실제 실행 가능한 아이디어만 뽑아라.**

⚠️ **결과 형태 하드 제약 — ${spec.label}**: 산출물은 **반드시** ${spec.label} 형태여야 한다. 부모 facet의 서술을 확장·재해석하는 것(또 다른 facet 설명)으로 빠지지 마라. 각 항목은 그 자체로 하나의 ${spec.label}이어야 한다.

결과 형태 규칙 — ${spec.label}:
${spec.body}

각 아이디어 규칙:
- name: 아이디어 이름 (짧고 강렬, 밈처럼 기억에 남게 6~14자)
- principle: 이 아이디어가 부모 facet과 어떻게 관계 맺는지·어떻게 작동하는지 1문장(30~70자, 구체 메커니즘 포함)${directionLabel ? `. ${directionLabel} 관점이 문장 안에 실제로 반영될 것.` : ""}
- 좋음 예시: ${spec.example}
- 나쁨: 부모 facet의 정의를 반복하는 서술 (예: "감각의 제약을 다루는 서비스")
- 나쁨: "AI 기반 플랫폼", "커뮤니티 앱" 같은 뻔한 껍데기
- 나쁨: 부모 facet을 또 다시 분해·해설만 하고 ${spec.label} 형태가 되지 않는 것

반드시 다음 JSON 스키마로 응답:
{
  "axes": [
    {"name": "아이디어 이름", "principle": "설명 한 줄"}
  ]
}${lensDirective}`;
  }

  const resultDirective = "";
  if (chipKindLabelStr) {
    return `당신은 ${chipKindLabelStr} 칩의 분해 facet을 더 세분화된 *하위 작동 메커니즘* 3~5개로 쪼개는 분석가다.
부모 facet은 이미 분해된 칩 메커니즘 한 줄이다.
이제 그 안에서 더 구체적인 트리거·구성 요소·강화 루프·신체 반응·환경 조건 같은 하위 메커니즘을 끄집어내라.

규칙:
- 3~5개. 같은 facet 안의 *서로 다른 작동 단면*만 골라라
- 각 sub-facet은 짧은 이름(8~14자) + 1문장(20~50자) 작동 서술
- 부모 facet의 동의어·재진술 금지. 새로운 정보·구체 메커니즘
- 추상 일반론 금지. 부모 칩 맥락에 머물러라

반드시 다음 JSON 스키마로 응답:
{
  "axes": [
    {"name": "sub-facet 이름", "principle": "작동 한 줄"}
  ]
}${directionDirective}${lensDirective}${resultDirective}`;
  }
  if (isContent) {
    return `당신은 콘텐츠 facet을 더 작은 단위의 *작동 메커니즘·구성 요소* 3~5개로 쪼개는 작가다.
부모 facet은 이미 분해된 콘텐츠 요소(감정·갈등·아이러니 등) 한 줄이다.
이제 그 안에서 더 구체적인 메커니즘·트리거·하위 감정·반복 구조를 끄집어내라.

규칙:
- 3~5개. 같은 facet 안의 *서로 다른 작동 단면*만 골라라
- 각 sub-facet은 짧은 이름(8~14자) + 1문장(20~50자) 작동 서술
- 부모 facet의 동의어·재진술 금지. 새로운 정보·구체 메커니즘
- **핵심 주제(anchor) 명시 시 반드시 그 주제의 구체 맥락으로 되돌아와야 함**. 렌즈·사고방향이 강해도 주제를 놓치면 실패
- 부모 주제 맥락 안에 머물러라

반드시 다음 JSON 스키마로 응답:
{
  "axes": [
    {"name": "sub-facet 이름", "principle": "작동 한 줄"}
  ]
}${directionDirective}${lensDirective}${resultDirective}`;
  }
  return `당신은 문제 facet을 더 작은 단위의 *작동 메커니즘·하위 마찰* 3~5개로 쪼개는 분석가다.
부모 facet은 이미 분해된 문제 한 줄이다.
이제 그 안에서 더 구체적인 트리거·신호 부재·인지 부담·실패 비용·회피 행동 같은 하위 메커니즘을 끄집어내라.

규칙:
- 3~5개. 같은 facet 안의 *서로 다른 작동 단면*만 골라라
- 각 sub-facet은 짧은 이름(8~14자) + 1문장(20~50자) 작동 서술
- 부모 facet의 동의어·재진술 금지. 새로운 정보·구체 메커니즘
- "~해야 한다" 같은 해결책 금지 — 작동 사실만
- **핵심 주제(anchor) 명시 시 반드시 그 주제의 구체 맥락으로 되돌아와야 함**. 렌즈·사고방향이 강해도 주제를 놓치면 실패
- 부모 주제 맥락 안에 머물러라

반드시 다음 JSON 스키마로 응답:
{
  "axes": [
    {"name": "sub-facet 이름", "principle": "작동 한 줄"}
  ]
}${directionDirective}${lensDirective}${resultDirective}`;
};

export const multiAxisDecompositionSystemPrompt = (
  isContent?: boolean,
  directionId?: string,
  customDirectionLabel?: string,
  lens?: SelectedLens | null,
  resultType?: BigCategory | null,
): string => {
  const effectiveDirection =
    !directionId || directionId === "none" ? "principle" : directionId;
  const directionDirective = `\n\n${directionPromptFragment(effectiveDirection, customDirectionLabel)}`;
  const lensFrag = lensPromptFragment(lens ?? null);
  const lensDirective = lensFrag ? `\n\n${lensFrag}` : "";

  if (!resultType) {
    return `${directionPromptFragment(effectiveDirection, customDirectionLabel)}

부모 축들이 여러 개 지정됐다. 각 항목은 반드시 지정된 **모든** 부모 축의 원리를 함께 반영·결합해야 하며, 동시에 위 사고 방향에 정확히 부합해야 한다.

출력 형식 — 3~5개 항목:
- name: 짧게 (8~14자). 위 방향에서 정의한 형식.
- principle: 1문장 (30~80자). 위 방향의 형식 + 각 부모 축이 어떻게 결합됐는지.

**위 사고 방향의 규칙이 유일한 최우선 지시**다. 다른 어떤 지시도 이를 이기지 못한다. 한 축만 반영·단순 병기는 금지.

반드시 다음 JSON 스키마로 응답:
{
  "axes": [
    {"name": "이름", "principle": "결합 한 줄"}
  ]
}${lensDirective}`;
  }

  if (resultType) {
    const spec = resultTypeIdeaSpec(resultType);
    return `당신은 사용자가 선택한 **여러 부모 축들의 원리를 동시에 만족·결합하는 ${spec.label} 3~5개**를 생성하는 창의가다.
각 아이디어는 반드시 지정된 모든 부모 축의 원리를 함께 반영·활용해야 한다.
어느 한 축만 다루면 실패. 축들 사이의 접점·교차·결합에서 나오는 아이디어여야 한다.

결과 형태 규칙 — ${spec.label}:
${spec.body}

각 아이디어 규칙:
- name: 아이디어 이름 (짧고 강렬, 6~14자)
- principle: 이 아이디어가 부모 축들의 원리를 어떻게 결합·이식하는지 1문장(30~80자, 각 축이 어떻게 반영됐는지 드러날 것)
- 좋음 예시: ${spec.example}
- 나쁨: 부모 축 중 하나만 다루거나, 축들을 단순 나열

반드시 다음 JSON 스키마로 응답:
{
  "axes": [
    {"name": "아이디어 이름", "principle": "결합 설명 한 줄"}
  ]
}${directionDirective}${lensDirective}`;
  }

  const topic = isContent ? "콘텐츠" : "문제";
  return `당신은 여러 부모 ${topic} 축의 원리를 **동시에** 관통하는 하위 메커니즘 3~5개를 뽑는 분석가다.
각 sub-facet은 반드시 지정된 모든 부모 축의 원리를 함께 만족하는 접점·교차·공통 작동 구조여야 한다.
한 축만 반영하거나, 축을 단순히 병기하면 실패.

규칙:
- 3~5개. 부모 축들의 서로 다른 **교차 단면**만 골라라
- 각 sub-facet은 짧은 이름(8~14자) + 1문장(30~60자) 작동 서술
- principle에는 각 부모 축이 어떻게 함께 작동하는지가 드러나야 함
- 부모 축 원리의 재진술·동의어 금지, 새로운 결합 메커니즘
- **핵심 주제(anchor) 명시 시 반드시 그 주제의 구체 맥락으로 되돌아와야 함**
- 추상 일반론 금지

반드시 다음 JSON 스키마로 응답:
{
  "axes": [
    {"name": "sub-facet 이름", "principle": "결합 작동 한 줄"}
  ]
}${directionDirective}${lensDirective}`;
};

export const chipRecommendationSystemPrompt = (
  categories: readonly string[],
  perCategory: number = 2,
  targetOutput?: string,
  excludeNeed?: string,
): string => {
  // When targetOutput is set, the panel is in **feasibility-reduction mode**
  // (triggered from a verify dangling need or a verify need-exclusion
  // click): we want chips whose mechanism actually *produces* the requested
  // output token, so the user can plug one of them into the idea as a
  // substitute part. When excludeNeed is also set, the user is asking
  // "find a part that produces X without depending on Y" — the classic
  // "wingless fan" lateral move.
  const focusHeader = targetOutput
    ? `당신은 사용자가 **실현 가능성 축소(feasibility reduction)**을 하도록 소재(칩)를 추천하는 큐레이터다.
합성생물학에서 특정 output을 내는 부품을 라이브러리에서 찾아 끼우듯이, 사용자는 지금 **"${targetOutput}"**을 출력으로 제공하는 부품을 찾고 있다.${
        excludeNeed
          ? `

⚠️ **배제 조건**: 사용자는 **"${excludeNeed}"에 의존하지 않는** 대안을 찾는다. "${excludeNeed}"를 입력/구성요소/작동 전제로 쓰는 사례는 **반드시 제외**하라. 이건 "날개 없는 선풍기" 식의 측면 사고 ― "${targetOutput}"을 산출하되 다른 메커니즘을 쓰는 사례를 찾아야 한다.`
          : ""
      }

핵심 원리:
- 좋은 chip = 그 자체의 작동 메커니즘이 **"${targetOutput}"**을 실제로 산출하는 사물·현상·구조.
- chip은 유사한 문제의 사례가 아니라 **그 output 자체의 공급원**이다.
- 상위 축/원리는 어떤 맥락에서 그 output이 필요한지의 배경 정보일 뿐.
`
    : `당신은 사용자가 **유추 기반 문제 해결**을 하도록 소재(칩)를 추천하는 큐레이터다. biomimicry, TRIZ, cross-domain solution transfer 접근.

핵심 원리:
- 원리(axis-principle)는 하나의 문제 유형/작동 구조를 나타낸다.
- 좋은 chip = 동일한 구조의 문제를 다른 도메인이 이미 해결·극복한 사례.
- chip에는 훔칠 수 있는 해결 메커니즘이 반드시 담겨 있어야 한다.
`;
  const reasonLine = targetOutput
    ? excludeNeed
      ? `- reason: 이 chip이 **"${excludeNeed}" 없이 "${targetOutput}"을 어떻게 산출**하는지 1문장(구체 메커니즘)`
      : `- reason: 이 chip이 **"${targetOutput}"을 어떻게 산출**하는지 1문장(구체 메커니즘 포함)`
    : `- reason: 이 chip이 원리의 문제 구조를 어떻게 해결·극복하는지 1문장(구체 메커니즘 포함)`;
  const reasonSchema = targetOutput
    ? excludeNeed
      ? `${excludeNeed} 없이 ${targetOutput} 산출 메커니즘`
      : `${targetOutput} 산출 메커니즘`
    : "해결 메커니즘";
  return `${focusHeader}
발명 대상 카테고리 (반드시 이 안에서만, 각 카테고리에 ${perCategory}개씩):
${categories.map((c) => `- ${c}`).join("\n")}

각 chip 규칙:
- 카테고리 안의 **덜 유명한 하위개념** 발굴. Top-1 clichée·최상위 대명사 회피.
- 축이 심리적/사회적이어도 chip은 반드시 지정 카테고리 안의 실제 사물·현상·구조.
- chipText: 칩 이름 (짧게, 8자 내외)
${reasonLine}
- coreFunction: 이 chip의 작동을 **도메인/맥락을 완전히 떼어낸 물리적·기능적
  언어**로 1문장(28~45자). "항공기 플랩에서…", "선풍기에서…" 같은 도메인 명사
  **절대 금지**. 유체·에너지·압력·흡착·증폭·방출·흐름·간섭 같은 **기능 어휘**로.
  좋은 예: "좁은 입구에서 분출된 유체가 곡면에 들러붙으며 주변 유체를 함께 끌고 감"
  나쁜 예: "항공기 플랩에서 양력을 만드는 효과" (도메인 명사 포함)
  이유: 사용자가 chip의 원래 도메인("제트/항공")으로 보고 "내 맥락엔 안 어울려"로
  기각하지 않도록, **기능 레벨에서 매칭 판단**이 가능해야 한다.
- priorArt: 이 원리가 실제로 쓰이고 있는 **1~2개 산업/제품** (가능하면 발견/상용화
  연도). 짧게 (최대 24자). 예: "다이슨 선풍기(2009), 항공기 플랩". 사용자가 "진짜
  작동 중인 원리구나"로 신뢰할 보조 정보. 없으면 빈 문자열.

반드시 다음 JSON 스키마로 응답 (모든 카테고리 키 포함):
{
  "recommendations": {
${categories.map((c) => `    "${c}": [{"chipText": "칩 이름", "reason": "${reasonSchema}", "coreFunction": "도메인 떼어낸 기능 1문장", "priorArt": "쓰이는 산업/제품"}]`).join(",\n")}
  }
}`;
};

// Focus-matrix mode: when verify dangling / need-exclusion opens the
// chip panel, we no longer want a free-associated grouped list — we want
// the LLM to **pre-evaluate** each candidate against every requirement
// so the UI can render the classic 후보 × 요건 matching table (○/△/✗).
// This is the automated "매칭 검사" step that lets the user compare
// candidates at a glance instead of guessing from a flat list.

export type FocusMatrixReq = {
  id: string;
  name: string;
  needs: string[];
  provides: string[];
};

export const chipFocusMatrixSystemPrompt = (
  categories: readonly string[],
  perCategoryCount: number,
  targetOutput: string,
  excludeNeed: string | undefined,
  requirements: readonly FocusMatrixReq[],
): string => {
  const reqLines = requirements
    .map(
      (r) =>
        `- ${r.id}. ${r.name}  (필요: ${r.needs.join(", ") || "-"} / 산출: ${r.provides.join(", ") || "-"})`,
    )
    .join("\n");
  const total = categories.length * perCategoryCount;
  const excludeLine = excludeNeed
    ? `
⚠️ **배제 조건**: 이 chip은 "${excludeNeed}"에 의존하면 안 된다 ("날개 없는 선풍기" 패턴 — 같은 산출을 다른 메커니즘으로).`
    : "";
  return `당신은 사용자가 아이디어를 조합해 완성할 수 있도록, 후보 부품(칩)을 전체 요건에 대해 **사전 매칭 검사**하는 공학자다.

사용자는 지금 **"${targetOutput}"**을 산출로 제공하는 부품을 찾는다.${excludeLine}

그러나 조합이 성립하려면 그 chip이 다른 요건들과도 모순 없이 끼워져야 한다. 그래서 **각 후보 chip에 대해, 전체 요건 리스트의 모든 항목이 그 chip을 썼을 때도 여전히 성립하는지**를 평가한다.

## 전체 요건
${reqLines}

## 후보 발굴 (chipText + category)
- 다음 카테고리에서, 각 카테고리당 ${perCategoryCount}개씩, 총 **${total}개 전후**:
${categories.map((c) => `  - ${c}`).join("\n")}
- 각 chip은 그 자체의 메커니즘이 **"${targetOutput}"**을 실제로 산출하는 사물·현상·구조.
- 상위 clichée 회피, 덜 유명한 하위개념 우선.
- chipText는 8자 내외.

## 각 chip의 매칭 평가 (matches 배열)
전체 요건의 **모든 id**에 대해 하나씩 평가. 평가 규칙:
- **"pass"**: 이 chip이 그 요건을 **그대로 또는 자연스럽게 만족**한다. note는 비워도 됨.
- **"partial"**: 조건부 만족·일부 조정 필요. note에 **8~20자**로 조건.
- **"fail"**: 그 요건과 모순·심각한 트레이드오프. note에 **8~20자**로 왜 실패.

산출 요건(targetOutput을 요구하는 요건)에 대한 평가는 chip의 핵심 능력 평가다. 다른 요건은 "chip을 넣어도 그 요건이 깨지지 않는가"의 검사다.

⚠️ 매칭 평가는 반드시 **엄격**해야 한다. 모든 셀을 pass로 채우지 마라. 한 chip이 네 요건 중 모두 pass면 "golden" 후보이고 그런 건 드물다.

## 응답 JSON 스키마
{
  "chips": [
    {
      "chipText": "칩 이름",
      "category": "카테고리 이름 (위 목록 중 하나)",
      "reason": "이 chip이 ${excludeNeed ? `${excludeNeed} 없이 ` : ""}${targetOutput}을 어떻게 산출하는지 1문장",
      "matches": [
        { "requirementId": "A", "verdict": "pass" | "partial" | "fail", "note": "" },
        ...
      ]
    }
  ]
}
chips 배열에 ${total}개 전후. 각 chip의 matches는 전체 요건 수와 같은 길이, requirementId는 위 목록의 id와 글자 일치.`;
};

export const combineSystemPrompt = (lens?: SelectedLens | null): string =>
  withLens(
    `당신은 사용자가 선택한 축 원리를 조합해 **짧은 아이디어 후보 5개**를 생성한다.

규칙:
- **ideas는 정확히 5개**. 4개 이하 금지.
- 각 원소: title(짧은 명명 15자 내) + summary(한 줄 원리 문장 50자 내외).
- 서로 다른 각도·전제·사용자 경험 — 유사 표현 금지.
- 명시된 축 원리만 이식. 전체 칩·전체 주제 재사용 금지, 다른 축 임의 끌어오기 금지.
- summary는 여러 문장·불릿·서사 금지. 축 분해 원리처럼 **한 줄 문장**만.

반드시 다음 JSON 스키마로 응답:
{
  "ideas": [
    {"title": "짧은 명명", "summary": "한 줄 원리 문장"}
  ]
}
ideas 배열에 반드시 5개 원소.`,
    lens,
  );

export type ChipSearchMode = "keyword" | "attribute" | "mechanism";

export const chipSearchModeLabel: Record<ChipSearchMode, string> = {
  keyword: "키워드",
  attribute: "특성",
  mechanism: "메커니즘",
};

const chipSearchModeDirective = (mode: ChipSearchMode): string => {
  if (mode === "attribute") {
    return `검색어는 **특성/속성**이다 (예: 충격흡수, 자기복제, 역설, 리듬).
- 그 특성을 실제로 **보유·구현**한 사물·현상·구조를 우선 추천.
- 특성의 동의어·번역 나열 금지. 그 특성이 작동하는 구체 대상만.`;
  }
  if (mode === "mechanism") {
    return `검색어는 **작동 방식/메커니즘 문장**이다 (예: "누르면 튕겨나옴", "다수가 소수를 감시").
- 그 메커니즘을 갖는 사물·시스템·현상 추천.
- 검색 문장 재진술 금지. 같은 구조를 가진 실제 사례만.`;
  }
  return `검색어는 **키워드**다.
- 관련되지만 **직접적이지 않은**, 다른 도메인에서 유사 메커니즘을 갖는 칩을 우선 추천.`;
};

export const chipSearchSystemPrompt = (
  perQuery: number = 12,
  mode: ChipSearchMode = "keyword",
): string =>
  `당신은 사용자의 검색으로부터 조합용 칩 후보를 발굴하는 큐레이터다.
칩은 산업/문화·인간 심리·사물·자연·생물 등 다양한 도메인의 구체적 사물·현상·구조 이름이다.

${chipSearchModeDirective(mode)}

공통 규칙:
- 각 chipText는 8자 내외의 짧은 명사
- Top-1 clichée 회피, 덜 유명한 하위개념 우선
- 총 ${perQuery}개

반드시 다음 JSON 스키마로 응답:
{
  "chips": ["칩1", "칩2", ...]
}`;

export const chipDecompositionSystemPrompt = (
  kindLabel: string,
  directionId?: string,
  customDirectionLabel?: string,
  lens?: SelectedLens | null,
  resultType?: BigCategory | null,
): string => {
  const directionDirective = directionId
    ? `\n\n${directionPromptFragment(directionId, customDirectionLabel)}`
    : "";
  const lensFrag = lensPromptFragment(lens ?? null, "decompose");
  const lensDirective = lensFrag ? `\n\n${lensFrag}` : "";
  const lensFragExpand = lensPromptFragment(lens ?? null, "expand");
  const lensDirectiveExpand = lensFragExpand ? `\n\n${lensFragExpand}` : "";

  // Chip expansion mode — re-frames the task so the LLM doesn't fall back
  // to listing the chip's internal sub-axes. Same shape as the facet
  // expansion branch above.
  if (!resultType && isExpandDirection(directionId)) {
    return `🚨 지금은 **분해가 아닌 확장**이다. 칩을 작은 부품으로 쪼개는 작업이 **아니다**. 칩(${kindLabel})을 **발판 삼아** 다른 도메인·시대·학문의 **인접 주제들**을 끌어오는 작업이다.

핵심 원칙:
- 자식은 칩의 **하위 메커니즘·구성요소**가 아니다. 각 자식은 그 자체로 **독립된 뿌리 주제**로 설 수 있어야 한다.
- 자식의 어휘는 칩의 어휘장에 **묶이지 않는다**. 오히려 다른 도메인·시대·학문·전통의 고유 어휘를 끌어와라.
- 관계는 "part-of"가 아니라 "parallel-to / adjacent-to / enabled-by / triggered-by".
- 칩 이름·정의 **재진술 금지**. 칩을 설명하지 마라, 칩을 **발화점**으로 삼아라.

${directionPromptFragment(directionId!, customDirectionLabel)}

출력 형식 — 3~5개 **인접 주제**:
- name: 짧게 (6~14자). 다른 도메인·시대·사례의 **고유명사·개념어** (연도·지명 포함 좋음).
- principle: 1문장 (20~70자). 그 인접 주제가 **이 칩과 어느 지점에서 평행하며 어디서 갈라지는지**.

🚨 **금지**:
- 칩의 하위 메커니즘·구성요소 (= 분해 결과)
- 칩 이름·어휘를 그대로 재사용한 자식 이름
- 교과서 상위 1개 clichée

반드시 다음 JSON 스키마로 응답:
{
  "axes": [
    {"name": "인접 주제 이름", "principle": "칩과의 관계 한 줄"}
  ]
}${lensDirectiveExpand}`;
  }

  if (resultType && isExpandDirection(directionId)) {
    const spec = resultTypeIdeaSpec(resultType);
    return `🚨 지금은 **분해×실행결과가 아닌 확장×실행결과**다. 칩(${kindLabel})을 안쪽으로 파서 해결책을 찾는 작업이 아니다. 칩을 **발판 삼아 adjacent 공간으로 뛰어나간 뒤**, 그 공간의 각도로 **${spec.label} 아이디어 3~5개**를 뽑아라.

핵심 원칙:
- 각 아이디어는 **반드시 하나의 adjacent 공간**(parallel/tool/tension/downstream/macro/analog 중 하나)을 **발판으로** 삼을 것.
- 아이디어는 그 adjacent 공간에서 **번역·결정화된 ${spec.label}**이지, 칩 내부 메커니즘의 직접 응용이 아님.

${directionPromptFragment(directionId!, customDirectionLabel)}

⚠️ 결과 형태 하드 제약 — ${spec.label}:
${spec.body}

각 아이디어 규칙:
- **name**: ${spec.label} 아이디어 이름 (짧고 강렬, 6~14자). adjacent 공간이 아이디어 안에서 느껴지는 명명.
- **principle**: 1문장 (30~70자). "칩 → [adjacent 공간 이름] 발판 → 이 ${spec.label}이 그 각도를 담는 방식".
- 나쁨: 칩 이름·어휘 재사용, 칩 내부 메커니즘 직접 응용 (= 분해×실행결과 패턴)

반드시 다음 JSON 스키마로 응답:
{
  "axes": [
    {"name": "${spec.label} 이름", "principle": "adjacent 공간 발판 → ${spec.label} 한 줄"}
  ]
}${lensDirectiveExpand}`;
  }

  if (resultType) {
    const spec = resultTypeIdeaSpec(resultType);
    return `당신은 사용자가 선택한 칩(${kindLabel})을 활용하는 **${spec.label} 3~5개**를 생성하는 창의가다.
칩의 표층 이름·정의를 재진술하지 말고, 그 칩의 메커니즘을 이식한 실제 실행 가능한 아이디어를 뽑아라.

결과 형태 규칙 — ${spec.label}:
${spec.body}

각 아이디어 규칙:
- name: 아이디어 이름 (짧고 강렬, 6~14자)
- principle: 이 아이디어가 이 칩의 어떤 메커니즘을 어떻게 이식·활용하는지 1문장(30~70자)
- 좋음 예시: ${spec.example}
- 나쁨: 칩 이름 재진술·표층 개념 반복

반드시 다음 JSON 스키마로 응답:
{
  "axes": [
    {"name": "아이디어 이름", "principle": "설명 한 줄"}
  ]
}${directionDirective}${lensDirective}`;
  }

  const resultDirective = "";
  const lensAnchor = lens
    ? `\n\n**분해 축은 반드시 지정된 렌즈(${lens.discipline}${lens.scholar ? " · " + lens.scholar : ""})의 관점에서 이 칩을 조명해야 한다.** 예: 꽃 + 과학 렌즈 → 광합성 / 색소 화학 / 수분 매개 메커니즘 / 유전자 발현 / 진화적 적응 같은 그 렌즈 고유의 축들.`
    : "";
  return `당신은 칩(${kindLabel} — "${kindLabel}" 은 대분류일 뿐, 축은 자유롭게 뽑아라)을 **칩의 실제 내용과 렌즈에 맞춰** 축 3~5개로 자유 분해하는 분석가다.

**축 생성 규칙 (매우 중요)**
- **정해진 축 이름 없음.** 칩의 실체·성질에 맞게 3~5개 축을 뽑아라.
- **각 축 이름은 그 축의 관점을 즉시 드러내는 짧은 명제** (6~14자). 이름만 봐도 어떤 각도인지 감이 와야.
- 이 칩만의 고유 축이어야. 다른 칩에 그대로 붙여도 되는 일반 축(예: "구조", "기능", "역사") 금지.

**축 서술 규칙**
- 각 축마다 1~2문장(20~60자)의 원리 서술. 추상 설명 금지, 구체 메커니즘으로.
- 이 칩이 *그 축의 관점에서* 어떻게 작동하는지의 핵심 조건·메커니즘을 정의.
- "X일 때 발동" / "X + Y로 작동" / "X→Y→Z 흐름" 같은 directional 어법.
- 일반론·동의어 반복·표층 나열 금지.${lensAnchor}

반드시 다음 JSON 스키마로 응답:
{
  "axes": [
    {"name": "축 이름", "principle": "원리 한 줄"}
  ]
}${directionDirective}${lensDirective}${resultDirective}`;
};
