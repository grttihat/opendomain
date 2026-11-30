// LLM이 만든 생각을 엔진에 넣기 전에 범위를 지킨다.
import { NEED_LABEL, type NeedKey, type Thought, type ThoughtMode } from "./engine";

const KEYS = Object.keys(NEED_LABEL) as NeedKey[];
const clamp01 = (x: unknown, d = 0) => {
  const n = Number(x);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : d;
};
const needMap = (raw: unknown, max: number) => {
  const r = (raw ?? {}) as Record<string, unknown>;
  const out: Partial<Record<NeedKey, number>> = {};
  for (const k of KEYS) {
    const v = clamp01(r[k]);
    if (v > 0) out[k] = v;
  }
  return Object.fromEntries(
    Object.entries(out)
      .sort((a, b) => (b[1] as number) - (a[1] as number))
      .slice(0, max),
  ) as Partial<Record<NeedKey, number>>;
};

export function normalizeThought(raw: unknown, prev?: Thought): Thought {
  const r = (raw ?? {}) as Record<string, unknown>;
  const mode = (["try", "rule", "place"].includes(String(r.mode)) ? r.mode : "try") as ThoughtMode;
  const ho = r.harmOthers as Record<string, unknown> | null | undefined;
  const se = r.sideEffect as Record<string, unknown> | null | undefined;
  const voicesRaw = (r.voices ?? {}) as Record<string, unknown>;
  const voices: Partial<Record<NeedKey, string>> = {};
  for (const k of KEYS) if (voicesRaw[k]) voices[k] = String(voicesRaw[k]).slice(0, 24);
  return {
    id: prev?.id ?? `t${Date.now().toString(36)}`,
    version: (prev?.version ?? 0) + 1,
    title: String(r.title ?? prev?.title ?? "새 생각").slice(0, 20),
    emoji: String(r.emoji ?? prev?.emoji ?? "💡").slice(0, 4),
    summary: String(r.summary ?? ""),
    mode,
    gives: needMap(r.gives, 4),
    asks: needMap(r.asks, 3),
    price: clamp01(r.price, 0.3),
    spread: clamp01(r.spread, 0.5),
    harmOthers:
      ho && KEYS.includes(ho.need as NeedKey)
        ? { need: ho.need as NeedKey, amount: clamp01(ho.amount, 0.5), text: String(ho.text ?? "") }
        : null,
    sideEffect: se && se.job ? { job: String(se.job).slice(0, 10), amount: clamp01(se.amount, 0.5), text: String(se.text ?? "") } : null,
    voices,
    praise: String(r.praise ?? "괜찮네").slice(0, 24),
    assumptions: Array.isArray(r.assumptions) ? r.assumptions.map(String).slice(0, 3) : [],
    rumors: Array.isArray(r.rumors) ? r.rumors.map((x) => String(x).slice(0, 24)).slice(0, 3) : prev?.rumors,
  };
}
