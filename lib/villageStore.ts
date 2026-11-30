// 내 마을 저장소 — 마을은 일회용 실험실이 아니라 계속 이어지는 공간이다.
// 지금은 이 기기(localStorage)에만 저장한다. 공유(해법 도감)를 붙일 때 서버로 옮긴다.
// 저장소가 막혀 있어도(사생활 보호 창 등) 게임은 돌아가야 하므로 모든 접근을 감싼다.

import type { AiSpeed, Levers, SocietySpec } from "./sim/society";
import type { InventedCardData } from "./sim/societyCrisis";
import type { ValueLens } from "./sim/societyGame";
import type { TechSpec } from "./sim/tech";
import type { Verdict } from "./sim/dilemma";

export type ChronicleEntry = { year: number; icon: string; text: string };

export type VillageSave = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  spec: SocietySpec;
  lens: ValueLens;
  ai: AiSpeed;
  schedule: Levers[]; // 지나간 해의 제도
  lv: Levers; // 다음 해에 적용될 제도
  log: { year: number; title: string; from: Levers; to: Levers }[];
  deck: InventedCardData[];
  societyName: string;
  followId: number | null;
  chronicle: ChronicleEntry[];
  techLibrary: TechSpec[]; // 이 마을에 풀어 본 기술들
  verdicts: Verdict[]; // 이 마을의 판례
};

const KEY = "opendomain.villages.v1";

function readAll(): VillageSave[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as VillageSave[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeAll(list: VillageSave[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // 저장 공간이 없거나 막혀 있으면 조용히 넘어간다 — 플레이는 계속된다
  }
}

export function listVillages(): VillageSave[] {
  return readAll().sort((a, b) => b.updatedAt - a.updatedAt);
}

export function saveVillage(v: VillageSave) {
  const list = readAll().filter((x) => x.id !== v.id);
  list.push({ ...v, updatedAt: Date.now() });
  writeAll(list);
}

export function deleteVillage(id: string) {
  writeAll(readAll().filter((x) => x.id !== id));
}

export function newVillageId() {
  return `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
