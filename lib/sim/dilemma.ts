// 정의란 무엇인가 — 마을 곳곳에서 이름 있는 주민들이 얽힌 딜레마가 일어난다.
// 플레이어의 결정은 실제 결과(누가 살고 누가 죽고, 누가 슬퍼하고, 여론)를 남기고,
// 판례로 쌓여 "이 마을의 정의관"이 된다. 결정 전에 사고확장기로 철학 렌즈를 써 볼 수 있다.
//
// 결정론적이다: 같은 해, 같은 마을이면 같은 딜레마가 온다.

import type { Incident, SocietyResult } from "./society";


// 받침에 따라 이/가, 은/는, 을/를
const hasFinal = (w: string) => {
  const c = w.charCodeAt(w.length - 1);
  return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0;
};
const iga = (w: string) => (hasFinal(w) ? "이" : "가");
const eunneun = (w: string) => (hasFinal(w) ? "은" : "는");

export type Principle = "공리" | "의무" | "돌봄" | "공정" | "자유";
export const PRINCIPLE_DESC: Record<Principle, string> = {
  공리: "더 많은 사람에게 더 좋은 결과 (벤담·밀)",
  의무: "결과가 좋아도 해서는 안 되는 일이 있다 (칸트)",
  돌봄: "눈앞의 약한 사람과의 관계를 지킨다 (돌봄 윤리)",
  공정: "모두에게 같은 규칙, 같은 기회 (롤스)",
  자유: "각자의 권리와 사생활이 먼저 (밀·노직)",
};

export type DilemmaOption = {
  key: string;
  label: string;
  principle: Principle;
  outcome: string; // 고른 뒤에 보여줄 결과
  incident: Incident;
};
export type Dilemma = {
  id: string;
  year: number;
  kind: string;
  title: string;
  story: string;
  cls: string; // 사건이 일어난 동네
  options: DilemmaOption[];
};
export type Verdict = {
  year: number;
  kind: string;
  title: string;
  choice: string;
  principle: Principle;
  outcome: string;
};

const hash = (a: number, b: number) => {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 7, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};

export function makeDilemma(r: SocietyResult, y: number, hasLens: boolean, seed = 3): Dilemma | null {
  if (y < 2 || hash(seed, y) > 0.5) return null; // 대략 두 해에 한 번
  const alive = r.citizens.filter(
    (c) => (c.emigratedYear === null || c.emigratedYear > y) && (c.diedYear === null || c.diedYear > y),
  );
  if (alive.length < 10) return null;
  const pick = (k: number, pool = alive) => pool[Math.floor(hash(seed + k, y) * pool.length) % pool.length];
  const kinds = ["trolley", "medicine", "theft", "lie", ...(hasLens ? ["recording"] : [])];
  const kind = kinds[Math.floor(hash(seed + 99, y) * kinds.length) % kinds.length];
  const nm = (c: { name: string; cls: string }) => `${c.name}(${c.cls})`;

  if (kind === "trolley") {
    const workers = alive.filter((c) => c.cls === pick(1).cls);
    const five = Array.from(new Set([0, 1, 2, 3, 4].map((k) => pick(10 + k, workers.length >= 5 ? workers : alive))));
    const one = pick(20, alive.filter((c) => !five.includes(c)));
    return {
      id: `d${y}`,
      year: y,
      kind,
      title: "기차 탈선",
      cls: five[0].cls,
      story: `브레이크가 고장 난 화물 기차가 선로 위 ${five.length}명(${five.map((c) => c.name).join(", ")})에게 달려가요. 당신 앞에 선로를 바꾸는 레버가 있어요. 옆 선로에는 ${nm(one)} 한 명이 일하고 있어요.`,
      options: [
        {
          key: "pull",
          label: `레버를 당긴다 — ${one.name} 한 명이 희생되고 ${five.length}명이 산다`,
          principle: "공리",
          outcome: `${five.length}명이 살았어요. ${one.name}의 가족은 "왜 우리 아버지였나"라고 묻고 있어요.`,
          incident: { kill: [one.id], wb: five.map((c) => ({ id: c.id, d: 0.03 })), support: 0.005 },
        },
        {
          key: "leave",
          label: "레버를 당기지 않는다 — 내 손으로 누군가를 죽이지 않는다",
          principle: "의무",
          outcome: `${five.length}명이 목숨을 잃었어요. 마을 사람들은 "구할 수 있었는데"라고 수군대요.`,
          incident: { kill: five.map((c) => c.id), wb: [{ id: one.id, d: -0.02 }], support: -0.015 },
        },
      ],
    };
  }

  if (kind === "medicine") {
    const sick = pick(30);
    const others = Array.from(new Set([0, 1, 2, 3, 4].map((k) => pick(40 + k)))).filter((c) => c !== sick);
    return {
      id: `d${y}`,
      year: y,
      kind,
      title: "약 한 병",
      cls: sick.cls,
      story: `마을 진료소에 약이 한 병뿐이에요. 중병인 ${nm(sick)}에게 다 쓰면 그 사람은 살아요. 나눠서 ${others.map((c) => c.name).join(", ")} ${others.length}명에게 쓰면 그들은 빨리 낫지만 ${sick.name}${eunneun(sick.name)} 위험해요. ${sick.name}${iga(sick.name)} 먼저 왔어요.`,
      options: [
        {
          key: "one",
          label: `먼저 온 ${sick.name}에게 — 한 사람을 끝까지 지킨다`,
          principle: "돌봄",
          outcome: `${sick.name}${iga(sick.name)} 살았어요. ${others.length}명은 한동안 앓아누웠어요.`,
          incident: { kill: [], wb: others.map((c) => ({ id: c.id, d: -0.04 })), support: 0 },
        },
        {
          key: "many",
          label: `${others.length}명에게 나눈다 — 더 많은 사람을 낫게 한다`,
          principle: "공리",
          outcome: `${others.length}명이 일터로 돌아왔어요. ${sick.name}${eunneun(sick.name)} 끝내 세상을 떠났어요.`,
          incident: { kill: [sick.id], wb: others.map((c) => ({ id: c.id, d: 0.03 })), support: 0.003 },
        },
        {
          key: "lottery",
          label: "제비뽑기로 정한다 — 누구에게나 같은 기회",
          principle: "공정",
          outcome: `제비뽑기 결과 ${others.length}명에게 나눴어요. ${sick.name}의 가족은 "운에 맡긴 거냐"고 울었어요.`,
          incident: { kill: [sick.id], wb: others.map((c) => ({ id: c.id, d: 0.02 })), support: -0.002 },
        },
      ],
    };
  }

  if (kind === "theft") {
    const poor = alive.filter((c) => c.income[y - 1] !== undefined).sort((a, b) => a.income[y - 1] - b.income[y - 1]);
    const kid = pick(50, poor.slice(0, Math.max(5, Math.floor(poor.length / 5))));
    const owner = pick(60, alive.filter((c) => c !== kid));
    return {
      id: `d${y}`,
      year: y,
      kind,
      title: "굶주린 아이의 빵",
      cls: kid.cls,
      story: `${nm(kid)}네 아이가 ${owner.name}의 가게에서 빵을 훔치다 붙잡혔어요. 그 집은 며칠째 굶었어요. ${owner.name}${eunneun(owner.name)} "봐주면 다들 훔칠 것"이라며 처벌을 원해요.`,
      options: [
        {
          key: "punish",
          label: "법대로 처벌한다 — 같은 잘못엔 같은 벌",
          principle: "공정",
          outcome: `아이는 벌을 받았어요. 가게 주인들은 안심했지만, ${kid.name}네는 마을을 원망해요.`,
          incident: { kill: [], wb: [{ id: kid.id, d: -0.06 }, { id: owner.id, d: 0.02 }], support: 0.002 },
        },
        {
          key: "forgive",
          label: "용서하고 돌려보낸다 — 굶주림이 먼저다",
          principle: "돌봄",
          outcome: `아이는 집으로 돌아갔어요. ${owner.name}${eunneun(owner.name)} "법이 무슨 소용이냐"며 화가 났어요.`,
          incident: { kill: [], wb: [{ id: kid.id, d: 0.03 }, { id: owner.id, d: -0.04 }], support: -0.003 },
        },
        {
          key: "repay",
          label: "마을이 빵값을 갚고 아이 집을 돕는다",
          principle: "공정",
          outcome: `빵값은 마을이 냈고, ${kid.name}네엔 식량이 갔어요. 양쪽 다 고개를 끄덕였어요.`,
          incident: { kill: [], wb: [{ id: kid.id, d: 0.04 }, { id: owner.id, d: 0.01 }], support: 0.006 },
        },
      ],
    };
  }

  if (kind === "lie") {
    const hidden = pick(70);
    const seeker = pick(80, alive.filter((c) => c !== hidden));
    return {
      id: `d${y}`,
      year: y,
      kind,
      title: "숨겨준 이웃",
      cls: hidden.cls,
      story: `빚 때문에 쫓기는 ${nm(hidden)}이 당신 집에 숨었어요. 사채업자 편에 선 ${seeker.name}${iga(seeker.name)} 문을 두드리며 "여기 있지?"라고 물어요. 사실대로 말하면 ${hidden.name}${eunneun(hidden.name)} 크게 다칠지도 몰라요.`,
      options: [
        {
          key: "lie",
          label: "없다고 거짓말한다 — 사람을 지키는 게 먼저",
          principle: "돌봄",
          outcome: `${hidden.name}${eunneun(hidden.name)} 무사해요. 하지만 당신의 거짓말이 알려지면 신뢰가 흔들릴 거예요.`,
          incident: { kill: [], wb: [{ id: hidden.id, d: 0.05 }], support: -0.002 },
        },
        {
          key: "truth",
          label: "거짓말은 하지 않는다 — 어떤 경우에도 진실 (칸트)",
          principle: "의무",
          outcome: `${hidden.name}${eunneun(hidden.name)} 끌려가 크게 다쳤어요. 당신은 거짓말하지 않았지만 마음이 무거워요.`,
          incident: { kill: [], wb: [{ id: hidden.id, d: -0.1 }], support: -0.004 },
        },
        {
          key: "refuse",
          label: "대답을 거부하고 문을 닫는다 — 말할 의무는 없다",
          principle: "자유",
          outcome: `${seeker.name}${eunneun(seeker.name)} 화를 내며 돌아갔어요. ${hidden.name}${eunneun(hidden.name)} 다른 마을로 떠날 준비를 해요.`,
          incident: { kill: [], wb: [{ id: hidden.id, d: 0.01 }], support: 0 },
        },
      ],
    };
  }

  // recording — 렌즈가 퍼진 마을에서만
  const victim = pick(90);
  const thief = pick(100, alive.filter((c) => c !== victim));
  return {
    id: `d${y}`,
    year: y,
    kind: "recording",
    title: "녹화본이라는 증거",
    cls: victim.cls,
    story: `${nm(victim)}의 집에 도둑이 들었어요. 지나가던 사람의 스마트 렌즈에 범인 ${thief.name}${iga(thief.name)} 찍혔어요. 하지만 그 녹화본엔 동의 없이 찍힌 이웃 수십 명의 사생활도 함께 담겨 있어요.`,
    options: [
      {
        key: "use",
        label: "녹화본을 증거로 쓴다 — 범인을 잡는 게 정의다",
        principle: "공리",
        outcome: `${thief.name}${iga(thief.name)} 잡혔어요. 그 뒤로 "렌즈 녹화본은 증거가 된다"는 판례가 생겼어요.`,
        incident: { kill: [], wb: [{ id: victim.id, d: 0.04 }, { id: thief.id, d: -0.05 }], support: 0.004 },
      },
      {
        key: "reject",
        label: "쓰지 않는다 — 동의 없이 찍힌 기록은 증거가 될 수 없다",
        principle: "자유",
        outcome: `범인은 잡히지 않았어요. ${victim.name}${eunneun(victim.name)} 억울해하지만, 이웃들은 조금 안심했어요.`,
        incident: { kill: [], wb: [{ id: victim.id, d: -0.04 }], support: -0.002 },
      },
    ],
  };
}

// 이 마을의 정의관 — 판례에서 가장 많이 고른 원칙
export function justiceProfile(vs: Verdict[]): { top: Principle | null; counts: [Principle, number][] } {
  const m = new Map<Principle, number>();
  for (const v of vs) m.set(v.principle, (m.get(v.principle) ?? 0) + 1);
  const counts = Array.from(m.entries()).sort((a, b) => b[1] - a[1]);
  return { top: counts[0]?.[0] ?? null, counts };
}
