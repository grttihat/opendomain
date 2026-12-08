import { FEWSHOT_DATA } from "./fewshotData";

// The thinking expander runs on Haiku 5.5 (about 1/8 the cost of Haiku 4.5).
// On our prompts 5.5 only matches 4.5's quality when it is shown a couple of
// answers 4.5 wrote for other topics under the same instructions, so each
// request carries two random examples for its button (and direction).
// Keys without examples (e.g. user-made directions) get no addendum.
export type FewShotKey = string;

// Keys whose answers should read as buildable design principles; the blind
// test that 5.5 won used this wording for them. Other keys only match tone.
const DESIGN_KEYS = new Set([
  "topic:design",
  "facet:design",
  "recommend-chips",
  "verify-facet",
]);

// Keys for the philosophical 원리 direction: 5.5 tends toward bare concept
// names and aphorisms there, so it gets explicit readability rules.
const PHILO_KEYS = new Set(["facet:principle"]);

export const facetKey =(directionId: string): FewShotKey => `facet:${directionId}`;

// FEWSHOT_OFF=1 turns the examples off (used to measure the 4.5 baseline).
export const hasFewShot = (key: FewShotKey | undefined): key is FewShotKey =>
  process.env.FEWSHOT_OFF !== "1" && !!key && (FEWSHOT_DATA[key]?.length ?? 0) >= 2;

const pickTwo = <T,>(arr: readonly T[]): T[] => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, 2);
};

export function fewShotAddendum(key: FewShotKey): string {
  const examples = pickTwo(FEWSHOT_DATA[key] ?? []);
  const rules = DESIGN_KEYS.has(key)
    ? `- 각 항목은 문제 묘사나 일상 장면이 아니라, 해결책이 갖춰야 할 설계 원칙(무엇을 어떻게 만들거나 바꿀지)이다.
- 만들 요소, 수치·기준, 단계처럼 실제로 만들 수 있게 구체적으로 쓰고, 문장은 짧고 압축적으로 끝낸다.
- 가운뎃점 나열이나 화살표 단계는 내용에 맞을 때만 쓴다. 모든 항목을 같은 틀로 쓰지 않는다.`
    : PHILO_KEYS.has(key)
      ? `- name: 이 주제의 핵심 긴장을 8~12자 명사구로. 읽자마자 뜻이 통해야 한다(예: "신뢰와 재고의 시간차", "퇴근 없는 하루").
  · "~의 역설", "~의 비대칭", "~의 역전", "~의 이중성"처럼 어느 주제에나 붙는 꼴은 금지. 이 주제의 단어가 이름에 들어가야 한다.
  · "검색 대체성", "구조적 우발성"처럼 한자어를 억지로 붙인 조어, 명사를 셋 넘게 이은 이름은 금지.
- principle: 2문장, 85자 안팎. 어떤 항목도 110자를 넘기지 않는다.
  · 첫 문장은 주장이다. 이 주제에서 무엇이 무엇과 부딪히는지 "A이지만 B" 식으로 날카롭게 말한다. 구체적 대상은 짧게 하나만 끼운다.
  · 둘째 문장은 결론이다. 그래서 무엇이 성립하거나 깨지는지 말한다. 장면 묘사나 같은 말 반복으로 끝내지 않는다.
  · 경구·잠언체, 뜻이 흐린 말("표상", "밀도", "맞물린다")은 쓰지 않는다. 중학생도 한 번에 이해할 단어로 쓴다.
- 모든 항목이 같은 수준을 유지한다. 약한 항목을 끼워 개수를 채우지 않는다.
- 예시의 문장 틀이나 표현을 그대로 반복하지 않는다.`
      : `- 결이란 각 항목이 무엇을 말하는지(관점과 깊이), 얼마나 구체적인지, 문장의 길이와 끝맺음이다.
- 예시의 문장 틀이나 표현을 그대로 반복하지 않는다. 모든 항목을 같은 틀로 쓰지 않는다.`;
  return `

[결 맞추기 예시]
아래는 같은 지시를 받고 다른 주제에 대해 잘 쓴 답이다. 내용은 가져오지 말고, 결만 맞춘다.
${rules}
- 형식·개수·필드는 위 지시를 따른다.
${examples
  .map(([input, output]) => `\n예시 입력: ${input}\n예시 출력: ${JSON.stringify(output)}`)
  .join("\n")}`;
}
