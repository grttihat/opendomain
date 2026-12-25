import { NextResponse } from "next/server";
import { callLLM, pickProvider, type ImagePart } from "@/lib/llm";
import { modelFor } from "@/lib/constants";

export const runtime = "nodejs";

// 공간 모드 해결책: 카메라로 찾은 것(사물·공간 조건)만으로
//  - 하고 싶은 일이 있으면 → 그 일을 해내는 방법 3개
//  - 없으면 → 이 공간으로 해 볼 만한 일 3개를 추천
//  - picks(작업대에서 고른 재료)가 있으면 → 그 재료를 모두 함께 쓰는 방법 3개
//    (사고확장기 작업대 결합과 같은 규칙: 조각을 나열하지 말고 맞물리게.
//    기존 /api/combine 은 Haiku 5.5에서 예시 주제로 새는 문제가 있어 따로 둔다.)
// 각 해결책은 실제로 쓰는 점(ref)을 돌려줘서 카메라 위에서 빛나게 한다.
// 사용자가 "고칠 곳" 장면을 정했으면 그 사진을 함께 보내, 다른 장면의
// 물건은 가져다 쓰는 재료로 다룬다. 기준은 적정기술(원인을 끊는 가장
// 단순하고 싼 방법)이다.

type Place = "target" | "other";
type InItem = { ref: string; name: string; note?: string; traits?: string[]; place?: Place };
type InCond = { ref: string; kind: string; detail: string; place?: Place };
type Pick = { ref: string; trait?: string };
// 추천 종류: 없으면 섞어서.
type Flavor = "invent" | "fix" | "play" | "space";
type Body = {
  goal?: string | null;
  flavor?: Flavor | null;
  picks?: Pick[];
  items?: InItem[];
  conds?: InCond[];
  // 고칠 곳 장면 사진(있으면).
  targetImage?: { mediaType?: string; data?: string } | null;
  // have = 찾은 재료로(기본), free = 재료 상관없이 최적·창의 해결책
  scope?: "have" | "free";
  // 해결 조건·사고확장에서 고른 방향("공기를 가둬 감싸기 — 이글루처럼 …")
  hint?: string | null;
};

const MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_IMAGE_B64 = 4_000_000;

export type SpaceSolution = {
  title: string;
  summary: string;
  steps: string[];
  uses: string[];
  // 이 해결책의 핵심 조합 재료(2~3개) — "A + B" 로 보여 준다.
  core: string[];
  // 어떤 원리를 빌렸는지 한 줄("냄비 뚜껑의 둥근 금속면 → 소리를 모음")
  principle: string;
  // 어떤 불편·바람을 푸는지("겉옷이 의자에 쌓여 앉을 자리가 없을 때")
  need: string;
  // 그 불편이 생기는 물리적 원인 한 줄("창 유리에 식은 공기가 침대로 흘러내림")
  cause: string;
  // 만들고 나면 무엇이 달라지는지 한 줄
  effect: string;
  buy: string[];
  caution: string;
  // 재료 상관없이 모드: 정석 · 간단 · 창의
  tag?: string;
};

const RULES = `기준은 적정기술이다: 그 자리의 사람이 가진 것으로, 돈·전기·전문 도구 없이, 스스로 만들고 고칠 수 있으면서 문제의 원인을 실제로 끊는 가장 단순한 방법.

생각 순서(속으로 한다):
1. 원인부터: 불편이 왜 생기는지 물리적으로 짚는다. 예) 누우면 얼굴이 시림 → 창틀 틈으로 바람이 새거나, 차가운 유리에 식은 공기가 아래로 흘러 침대 머리맡에 고임. 원인이 둘 이상이면 각각 따로 본다.
2. 원인을 끊는 방법: 틈 막기, 공기층 만들기, 흐름 돌리기·가두기, 열·빛 반사, 무게·마찰 늘리기처럼 그 원인에 직접 듣는 원리를 고른다.
3. 재료 성질 확인: 고른 재료가 그 원리를 실제로 해낼 성질인지 따진다. 구멍 숭숭한 천(모기장, 망)은 바람을 못 막고, 얇은 비닐은 볕을 못 막고, 가벼운 것은 받치지 못한다. 성질이 안 맞으면 그 재료는 쓰지 않는다. 이름만 그럴듯한 조합은 탈락.
4. 후보를 6개 이상 떠올리고 아래 기준을 모두 통과한 것 중 3개만 낸다.

통과 기준:
- 원인에 직접 듣는다: 증상을 가리는 게 아니라 원인을 줄인다. 효과를 부풀리지 않는다. 확실하지 않으면 버린다.
- 단순함: 손 덜 가는 방법이 이기면 그게 답이다(수건을 말아 틈을 막는 것이 복잡한 장치보다 낫다). 세 개는 손이 덜 가는 순서로.
- 싸고 오래감: 새로 사는 것 0개가 가장 좋다. 하루 쓰고 무너지는 구조, 매번 다시 만들어야 하는 것은 탈락.
- 스스로 고침: 망가지면 같은 재료로 바로 다시 할 수 있다.
- 차이가 분명: effect에 무엇이 어떻게 달라지는지 한 문장으로 말할 수 있다.
- 오늘 해 볼 수 있음: 10~30분 안에 손으로.

규칙:
- "쓰는 것(uses)"에는 아래 목록에 있는 것만, 목록의 코드(s1, c2 …)로 적는다. 공간 조건(c…)도 활용했으면 넣는다.
- core: uses 중 이 해결책을 만드는 핵심 조합 재료 2~3개(사물 s… 위주).
- need: 이 해결책이 푸는 불편이나 바람을 "~할 때" 꼴로 한 줄(25자 안팎). 이 공간에서 보이는 단서에서 나온 것이어야 한다.
- cause: 불편의 물리적 원인 한 줄(30자 안팎, 예: "차가운 창 유리에 식은 공기가 머리맡으로 흘러내림").
- principle: 원인을 끊는 원리와 그걸 해내는 재료 성질 한 줄("두툼한 담요 → 찬 공기 흐름을 막는 벽").
- effect: 만들고 나면 달라지는 것 한 줄(30자 안팎, 예: "얼굴 쪽으로 오던 찬 바람이 거의 안 느껴짐").
- 목록에 없는데 꼭 필요한 것은 buy에. 적을수록 좋다. 0개가 가장 좋다. steps에 목록에 없는 물건(수건, 집게 등)을 쓰면 반드시 buy에도 적는다.
- 하고 싶은 일이 있으면 세 해결책의 effect 모두 그 일에 직접 답해야 한다(얼굴이 시리다면 얼굴 쪽이 달라져야지, 발끝이 따뜻해지는 건 탈락).
- 서로 다른 접근 3개. 같은 물건을 조금 바꾼 변형 3개가 아니라, 다른 재료 조합·다른 자리·다른 방식이어야 한다.
- steps: 손으로 바로 할 수 있는 구체 행동 3~5개. 각 30자 안팎. 물건 이름을 넣어 쓴다("접이식 테이블을 창턱 높이에 맞춰 붙인다").
- summary: 무엇을 어떻게 하는지 한 줄(40자 안팎).
- caution: 안전·고장·불편 위험 한 줄. 없으면 빈 문자열.
- 전기·불·무거운 것 매달기·화학약품 섞기는 위험하면 쓰지 말고, 쓰면 caution에 꼭 적는다.
- 절대 금지(아예 내지 않는다):
  · 뜨거워지는 것(난로, 스토브, 히터, 전등·램프 갓, 다리미) 가까이에 천·종이·이불·비닐·쿠션을 두거나 씌우는 것.
  · 물이나 젖은 것을 콘센트·멀티탭·전기 제품 위나 옆에 두는 것.
  · 전선을 자르거나 이어 붙이는 것.
- 생활 언어로. 전문 용어 금지.

JSON으로만 답한다:
{"solutions":[{"title":"...","need":"...","cause":"...","summary":"...","principle":"...","effect":"...","core":["s1","s4"],"steps":["..."],"uses":["s1","s4","c2"],"buy":["..."],"caution":"..."}]}`;

const GOAL_SYSTEM = `너는 사용자가 지금 서 있는 공간에 실제로 있는 것만으로 하고 싶은 일을 해내는 방법을 찾는다. 새로 사지 않고, 있는 것을 다르게 쓰는 게 핵심이다(뒤집기, 펴기, 잘라 쓰기, 다른 자리로 옮기기, 둘을 합치기).
title: 해결책 이름(12자 안팎, 예: "창턱 확장 책상").

${RULES}`;

// 하고 싶은 일이 없을 때: 공간 배치가 아니라 "주변 물건으로 하는 해결".
// 보이는 단서로 이 공간 사람의 불편을 먼저 추정하고, 물건을 원리로 쪼개
// 조합해 푼다. (유명 발명 사례를 본보기로 주면 그대로 베껴서 뺐다.)
const FLAVOR_RULE: Record<Flavor | "mix", string> = {
  mix: `- 세 아이디어는 서로 다른 불편을 푼다. 만들어 쓰는 도구·장치와 생활 문제 해결(빛·온도·물·소리·냄새·정리·고장 난 것 대신하기 등)이 섞이게 한다.
- 가구를 옮기거나 자리·코너를 꾸미기만 하는 공간 배치 아이디어는 넣지 않는다.`,
  invent: `- 세 아이디어 모두 "만들어 쓰는 도구·장치"다. 물건을 자르고 잇고 채우고 감아서 새 물건이 생겨야 한다(거치대, 깔때기, 확성기, 물 주는 장치, 렌즈 등).
- 가구 배치·자리 꾸미기는 넣지 않는다.`,
  fix: `- 세 아이디어 모두 "생활 문제 해결"이다. 이 공간에서 생길 만한 불편(어두움, 더위·추위, 건조함, 소음, 냄새, 정리 안 됨, 고장 난 물건 대신)을 하나씩 골라 있는 것으로 해결한다.
- 가구를 옮기기만 하는 해결은 넣지 않는다.`,
  play: `- 세 아이디어 모두 "놀이·선물·실험"이다. 아이·친구·반려동물과 노는 것, 손으로 만들어 주는 선물, 원리를 눈으로 보는 작은 실험 등.`,
  space: `- 세 아이디어 모두 "공간 꾸미기·활용"이다. 있는 것을 다르게 놓거나 합쳐서 새 자리·코너를 만든다.`,
};

const suggestSystem = (flavor: Flavor | null) => `너는 손재주 좋은 생활 해결사다. 사용자는 아직 하고 싶은 일을 정하지 않았다. 사용자가 지금 서 있는 공간의 물건만으로, 이 공간을 쓰는 사람에게 **진짜 쓸모 있는** 것을 만들어 준다.

순서(속으로 한다):
1. 목록을 단서로 이 공간을 쓰는 사람이 실제로 겪을 만한 불편·바람을 6개 이상 추정한다. 보이는 것에서 출발한다(예: 노트북과 머그컵 → 오래 앉아 일함, 겉옷 여러 벌 → 걸 데가 모자람, 케이블 → 엉킴, 창 → 볕이 눈부심).
2. 그중 있는 물건 2~3개를 조합해 확실히 나아지는 것을 고른다.
3. 물건을 원리(재질, 모양, 성질, 자르면·펴면·뒤집으면·겹치면)로 쪼개, 원래 용도와 다르게 맞물려 해결한다.

${FLAVOR_RULE[flavor ?? "mix"]}
- 유명한 발명 사례나 과학 놀이(물병 렌즈·프리즘 무지개·종이 확성기·해시계·그림자 극장)를 흉내 내지 않는다. 놀이 종류를 고른 경우가 아니면 이런 "신기한 실험"은 내지 않는다.
- title: 만들어지는 것(14자 안팎, 예: "옷걸이 케이블 정리대").
- summary: "A와 B를 ~해서 ~한다" 꼴로 조합이 드러나게 한 줄.

${RULES}`;

const PICKS_SYSTEM = `너는 사용자가 지금 서 있는 공간에서 직접 고른 재료 몇 개를 **모두 함께** 써서 무언가를 해내는 방법을 만든다.
- 고른 재료는 "## 고른 재료"에 있다. 세 해결책 모두 고른 재료를 **하나도 빠짐없이** uses에 넣고, 단계 안에서 실제로 쓴다.
- 재료를 나열만 하지 말고, 서로 맞물려 하나의 작동 방식이 되게 한다(하나가 다른 하나를 받치고, 가리고, 담고, 이어 주는 식).
- 재료에 특성이 붙어 있으면(예: "접으면 얇은 판") 그 특성을 살린다.
- 하고 싶은 일이 있으면 그 일을 위해, 없으면 이 재료 조합으로 생길 만한 쓸모 있는 일을 고른다. 이때 가구 배치에만 머물지 말고, 재료를 원리로 쪼개 도구·장치·생활 문제 해결·놀이로도 생각한다.
- 필요하면 목록의 다른 것도 더 쓸 수 있다.
title: 12자 안팎 이름.

${RULES}`;

// 찾은 재료로 풀 때: 원인을 끊을 재료가 없으면 억지로 만들지 않는다.
const NOFIT_RULE = `
## 재료가 안 맞으면
- 하고 싶은 일이 있는데 목록 재료로는 원인을 제대로 끊을 수 없으면, 성질이 안 맞는 재료로 억지 해결책을 만들지 않는다. 그럴 땐 통과한 것만 낸다(0~2개도 된다).
- 하나도 통과하지 못하면 {"solutions":[],"noFit":"이유 한 줄(30자 안팎, 예: 바람을 막을 두꺼운 천이 안 보여요)"}로 답한다.`;

// 재료 상관없이: 이 문제에 가장 좋은 해결책 + 싸고 간단한 것 + 창의적 발상.
const FREE_SYSTEM = `너는 생활 문제 해결 전문가다. 지금 이 공간에 무엇이 있는지는 전혀 신경 쓰지 않는다. 오로지 "이 문제를 정말로 없애는 방법"에만 집중한다. 가진 물건으로 때우려는 생각을 버린다.

생각 순서(속으로):
1. 원인을 물리적으로 짚는다.
2. 해결의 범위를 넓게 본다. 원인을 막는 것만이 아니라 — 문제를 겪는 사람 쪽을 통째로 감싸기(예: 잠자리 전체를 덮는 구조), 원인 자체를 없애기, 자리·방향·시간을 바꾸기, 이미 이 문제를 풀려고 만들어진 제품, 다른 분야(캠핑, 등산, 병원, 축사, 온실, 차량 등)에서 같은 문제를 푼 방식까지.
3. 후보를 8개 이상 떠올리고, 각각 "이걸 하면 이 사람의 이 문제가 정말 사라지나?"를 묻는다. 반쯤만 줄어들거나 효과가 의심스러우면 버린다.
4. 아래 셋을 고른다.

세 해결책(tag로 표시, 이 순서로):
1. tag "확실": 문제가 가장 확실히 사라지는 방법. 제품·자재·간단 시공이어도 된다. 구체적인 제품 종류 이름으로(상표 말고 종류). buy에 가격대 "(3~5만 원)".
2. tag "간단": 오늘 바로 거의 돈 없이 할 수 있는 방법. 집에 흔히 있거나 동네에서 바로 사는 것으로.
3. tag "발상": 문제를 다른 각도로 뒤집는 방법. 다른 분야에서 빌려 온 원리여도 된다. 그럴듯함보다 실제로 작동하는 것.

규칙:
- 셋은 서로 다른 방식이어야 한다(같은 걸 크기만 바꾼 변형 금지).
- 효과를 부풀리지 않는다. 위험하면 caution에.
- uses는 항상 빈 배열 [].
- buy: steps에 쓰는 것을 하나도 빠짐없이(구체적 종류 이름). 집에 흔한 것이면 "(집에 있으면)", 사야 하면 가격대를 붙인다.
- title 14자 안팎, need·cause·principle·effect·summary·steps 규칙은 아래와 같다.
- 절대 금지: 뜨거워지는 것 가까이 천·종이·비닐, 물기를 전기 제품 옆에, 전선 자르기.
- 생활 언어로.

JSON으로만 답한다:
{"solutions":[{"tag":"확실","title":"...","need":"...","cause":"...","summary":"...","principle":"...","effect":"...","core":[],"steps":["..."],"uses":[],"buy":["..."],"caution":"..."}]}

필드 설명:
- need: 푸는 불편을 "~할 때" 꼴로 한 줄. cause: 물리적 원인 한 줄. principle: 원인을 끊는 원리 한 줄. effect: 달라지는 것 한 줄. summary: 무엇을 어떻게 하는지 40자 안팎. steps: 손으로 할 구체 행동 3~5개, 각 30자 안팎.`;

// 재료 상관없이 + 고칠 곳 사진: 사진은 문제를 이해하는 데만.
const FREE_TARGET_RULE = `
## 첨부 사진
- 문제가 일어나는 자리다. 원인의 단서(창·틈·문·누운 자리·햇빛 방향)와 해결이 들어설 크기·위치를 이해하는 데만 쓴다. 사진 속 물건을 재료로 쓰지 않는다.`;

// 고칠 곳 장면이 있을 때 덧붙이는 규칙.
const TARGET_RULE = `
## 고칠 곳이 정해져 있다
- 첨부한 사진이 고칠 곳이다. 해결은 반드시 이 자리에서 일어난다. 사진에서 원인의 단서(창·틈·문·누운 자리·햇빛 방향·물건 높이)를 먼저 찾아 cause에 쓴다.
- "고칠 곳에 있는 것"은 그 자리에 있는 것, "다른 곳에 있는 것"은 집 안 다른 데서 가져올 수 있는 재료다. 원인을 끊는 데 맞으면 다른 곳 재료를 옮겨 와 쓴다. 이때 steps 첫머리에 "(다른 곳의) ○○를 가져와"처럼 옮기는 걸 적는다.
- 다른 곳 재료는 들어 옮길 수 있는 것만 쓴다(벽에 붙은 것, 큰 가구, 전기 공사 필요한 것 제외).`;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const strList = (v: unknown, max: number) =>
  (Array.isArray(v) ? v : []).map(str).filter(Boolean).slice(0, max);

export async function POST(req: Request) {
  const choice = pickProvider(req.headers.get("x-user-gemini-key"));
  if ("error" in choice) {
    return NextResponse.json({ error: choice.error }, { status: 500 });
  }
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const items = (Array.isArray(body.items) ? body.items : [])
    .filter((x) => str(x?.ref) && str(x?.name))
    .slice(0, 60);
  const conds = (Array.isArray(body.conds) ? body.conds : [])
    .filter((x) => str(x?.ref) && str(x?.detail))
    .slice(0, 20);
  const free = body.scope === "free";
  if (items.length < (free ? 0 : 2)) {
    return NextResponse.json(
      { error: "찾은 것이 두 개 이상 있어야 해결책을 만들 수 있어요." },
      { status: 400 },
    );
  }

  // 고칠 곳 사진(선택).
  const tMedia = str(body.targetImage?.mediaType);
  const tData = str(body.targetImage?.data).replace(/^data:[^;]+;base64,/, "");
  const targetImage =
    MEDIA_TYPES.has(tMedia) && tData && tData.length <= MAX_IMAGE_B64
      ? { mediaType: tMedia as ImagePart["mediaType"], data: tData }
      : null;
  const hasTarget = Boolean(targetImage) && items.some((it) => it.place === "target");

  // 프롬프트에는 짧은 코드(s1, c1)로, 응답에서 원래 ref로 되돌린다.
  // 고칠 곳이 있으면 고칠 곳 → 다른 곳 순으로 나눠 적는다.
  const codeToRef = new Map<string, string>();
  const lines: string[] = [];
  const itemLine = (it: InItem, code: string) => {
    const traits = strList(it.traits, 6);
    return `- ${code} ${str(it.name)}${str(it.note) ? ` (${str(it.note)})` : ""}${
      traits.length ? ` — ${traits.join(", ")}` : ""
    }`;
  };
  const groups: Array<[string, (p?: Place) => boolean]> = hasTarget
    ? [
        ["## 고칠 곳에 있는 것 (사진)", (p) => p === "target"],
        ["## 다른 곳에 있는 것 (가져다 쓸 수 있음)", (p) => p !== "target"],
      ]
    : [["## 이 공간에 있는 것", () => true]];
  let n = 0;
  for (const [title, match] of groups) {
    const group = items.filter((it) => match(it.place));
    if (!group.length) continue;
    lines.push(`${lines.length ? "\n" : ""}${title}`);
    for (const it of group) {
      const code = `s${++n}`;
      codeToRef.set(code, it.ref);
      lines.push(itemLine(it, code));
    }
  }
  if (conds.length) {
    lines.push("\n## 공간 조건");
    conds.forEach((c, i) => {
      const code = `c${i + 1}`;
      codeToRef.set(code, c.ref);
      lines.push(`- ${code}${hasTarget ? (c.place === "target" ? " [고칠 곳]" : " [다른 곳]") : ""} ${str(c.kind)}: ${str(c.detail)}`);
    });
  }
  const picks = (Array.isArray(body.picks) ? body.picks : []).filter((p) => str(p?.ref)).slice(0, 6);
  const refToCode = new Map(Array.from(codeToRef.entries()).map(([c, r]) => [r, c]));
  if (picks.length) {
    lines.push("\n## 고른 재료 (모두 함께 쓴다)");
    for (const p of picks) {
      const code = refToCode.get(str(p.ref));
      if (!code) continue;
      lines.push(`- ${code}${str(p.trait) ? ` — 특성: ${str(p.trait)}` : ""}`);
    }
  }
  const goal = str(body.goal);
  const flavor: Flavor | null = (["invent", "fix", "play", "space"] as const).includes(
    body.flavor as Flavor,
  )
    ? (body.flavor as Flavor)
    : null;
  lines.push(goal ? `\n## 사용자가 하고 싶은 일\n${goal}` : "\n## 사용자가 하고 싶은 일\n(아직 없음)");

  // 재료 상관없이: 물건 목록은 재료로 넘기지 않는다(목록이 보이면 거기 끌려간다).
  // 문제와 그 자리 조건만. 하고 싶은 일도 사진도 없을 때만 물건 이름을 공간 단서로.
  const freeLines: string[] = [];
  if (goal) freeLines.push(`## 풀고 싶은 문제\n${goal}`);
  const ctxConds = conds.filter((c) => !hasTarget || c.place === "target");
  if (ctxConds.length) {
    freeLines.push(`\n## 그 자리 조건\n${ctxConds.map((c) => `- ${str(c.kind)}: ${str(c.detail)}`).join("\n")}`);
  }
  if (!goal && !targetImage) {
    freeLines.push(
      `## 공간 단서(재료 아님 — 어떤 공간인지 짐작하는 데만)\n${items.map((it) => str(it.name)).slice(0, 20).join(", ")}`,
      "\n이 공간 사람이 겪을 만한 가장 큰 불편 하나를 골라 그것을 푼다.",
    );
  }
  if (!freeLines.length) freeLines.push("## 풀고 싶은 문제\n사진 속 자리에서 겪을 만한 가장 큰 불편 하나를 골라 푼다.");
  const hint = str(body.hint).slice(0, 200);
  if (hint) {
    const h = `\n## 이 방향으로 푼다(세 해결책 모두 이 원리를 쓴다)\n${hint}`;
    lines.push(h);
    freeLines.push(h);
  }

  try {
    const content = await callLLM({
      provider: choice.provider,
      apiKey: choice.apiKey,
      // SPACE_SOLVE_MODEL로 Anthropic 모델만 바꿀 수 있다(예: claude-sonnet-5-5).
      model:
        choice.provider === "anthropic" && process.env.SPACE_SOLVE_MODEL
          ? process.env.SPACE_SOLVE_MODEL
          : modelFor(choice.provider, "flash"),
      effort: (process.env.SPACE_SOLVE_EFFORT as "low" | "medium" | "high" | undefined) ?? "low",
      temperature: 0.7,
      messages: [
        {
          role: "system",
          content: free
            ? FREE_SYSTEM + (targetImage ? FREE_TARGET_RULE : "")
            : (picks.length ? PICKS_SYSTEM : goal ? GOAL_SYSTEM + NOFIT_RULE : suggestSystem(flavor)) +
              (hasTarget ? TARGET_RULE : ""),
        },
        free
          ? targetImage
            ? { role: "user", content: freeLines.join("\n"), images: [targetImage] }
            : { role: "user", content: freeLines.join("\n") }
          : hasTarget && targetImage
            ? { role: "user", content: lines.join("\n"), images: [targetImage] }
            : { role: "user", content: lines.join("\n") },
      ],
    });
    const parsed = JSON.parse(content.replace(/^```(?:json)?|```$/g, "").trim()) as {
      solutions?: unknown;
      noFit?: unknown;
    };
    const solutions: SpaceSolution[] = (Array.isArray(parsed.solutions) ? parsed.solutions : [])
      .map((raw) => {
        const o = (raw ?? {}) as Record<string, unknown>;
        return {
          title: str(o.title),
          summary: str(o.summary),
          steps: strList(o.steps, 6),
          uses: strList(free ? [] : o.uses, 12)
            .map((c) => codeToRef.get(c.toLowerCase()))
            .filter((r): r is string => Boolean(r)),
          core: strList(free ? [] : o.core, 3)
            .map((c) => codeToRef.get(c.toLowerCase()))
            .filter((r): r is string => Boolean(r)),
          principle: str(o.principle),
          need: str(o.need),
          cause: str(o.cause),
          effect: str(o.effect),
          buy: strList(o.buy, 6),
          caution: str(o.caution),
          ...(free && str(o.tag) ? { tag: str(o.tag).slice(0, 4) } : {}),
        };
      })
      .filter((s) => s.title && (free || s.uses.length > 0))
      .slice(0, 3);
    const noFit = !free && !picks.length && goal ? str(parsed.noFit) : "";
    if (solutions.length === 0 && noFit) {
      return NextResponse.json({ solutions: [], noFit, mode: "goal" });
    }
    if (solutions.length === 0) throw new Error("해결책을 만들지 못했어요. 다시 눌러 주세요.");
    return NextResponse.json({
      solutions,
      mode: free ? "free" : picks.length ? "picks" : goal ? "goal" : "suggest",
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
