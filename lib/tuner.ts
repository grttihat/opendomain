// 조절기 — 사고확장 결과를 "내 상황"에 맞추는 네 가지 조건.
// 하단 컨트롤러의 사고방향/렌즈/실행결과는 "어떻게 생각할지"를 고르고,
// 조절기는 "누구의 어떤 사정 안에서 생각할지"를 고른다.
//
// 저장은 기존 조건 태그(principleCustomContext)와 같은 줄 단위 글자에
// "대상: 1인 가구"처럼 종류 접두어를 붙여 둔다. 예전 태그(접두어 없음)도
// 그대로 읽히고, 서버는 접두어로 종류를 알아 규칙을 붙인다.

export type TunerKind = "target" | "situation" | "constraint" | "viewpoint";

export const kTunerKinds: {
  id: TunerKind;
  label: string;
  rule: string;
  presets: string[];
}[] = [
  {
    id: "target",
    label: "대상",
    rule: "모든 항목은 이 사람의 하루·형편 안에서 일어나는 일이어야 한다",
    presets: ["1인 가구", "맞벌이 부부", "어린 자녀 부모", "노인", "학생", "직장인", "소상공인", "장애인"],
  },
  {
    id: "situation",
    label: "상황",
    rule: "장면을 이 상황으로 고정하고, 그 상황에서만 생기는 문제를 우선한다",
    presets: ["원룸", "출퇴근길", "여름", "겨울", "밤늦게", "주말", "지방 소도시", "이사 직후"],
  },
  {
    id: "constraint",
    label: "제약",
    rule: "이 선을 넘는 항목은 내지 않는다. 지킬 수 없으면 왜 안 되는지를 결과에 드러낸다",
    presets: ["예산 10만원 이하", "혼자 운영", "공구 없이", "하루 10분", "초기 투자 없이", "법규 준수", "전기 없이"],
  },
  {
    id: "viewpoint",
    label: "관점",
    rule: "무엇이 더 나은지를 이 기준으로 판단한다",
    presets: ["수익", "친환경", "안전", "편리함", "공정함", "건강", "지속성"],
  },
];

export const tunerKindById = (id: TunerKind) =>
  kTunerKinds.find((k) => k.id === id)!;

// 주제를 정하기 전에 조절기에서 고른 조건은 모든 주제에 적용되는
// "기본 조건"으로 저장한다.
export const kBaseConditionPk = "__기본__";

export type ParsedCondition = { kind: TunerKind | null; text: string };

export const parseCondition = (line: string): ParsedCondition => {
  const m = line.match(/^(대상|상황|제약|관점)\s*:\s*(.+)$/);
  if (!m) return { kind: null, text: line.trim() };
  const kind = kTunerKinds.find((k) => k.label === m[1])!.id;
  return { kind, text: m[2].trim() };
};

export const encodeCondition = (kind: TunerKind, text: string) =>
  `${tunerKindById(kind).label}: ${text.trim()}`;

// 서버 프롬프트용 — 줄 단위 조건을 종류별 블록과 규칙으로 정리한다.
export const formatUserContext = (raw?: string | null): string => {
  const lines = (raw ?? "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  if (lines.length === 0) return "";
  const parsed = lines.map(parseCondition);
  const out: string[] = ["**사용자의 상황 (최우선 조건)**"];
  for (const k of kTunerKinds) {
    const vals = parsed.filter((p) => p.kind === k.id).map((p) => p.text);
    if (vals.length > 0) {
      out.push(`- ${k.label}: ${vals.join(", ")} — ${k.rule}`);
    }
  }
  const free = parsed.filter((p) => p.kind === null).map((p) => p.text);
  if (free.length > 0) out.push(`- 추가 지시: ${free.join(" / ")}`);
  out.push(
    "각 항목은 위 조건 중 하나 이상을 구체적인 장면·숫자·행동으로 녹여 반영한다. 조건 이름을 그대로 되풀이하지 말고, 조건이 없었다면 나오지 않았을 내용이어야 한다.",
  );
  return out.join("\n");
};
