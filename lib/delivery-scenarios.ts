import { DELIVERY_OFFICIAL_MAPS, deliveryMapForRules, type DeliveryMap } from "./delivery-game";

export type DeliveryScenario = { map: DeliveryMap; seed: number; flipped: boolean };
export const DELIVERY_TRIAL_MAPS = ["classic", ...DELIVERY_OFFICIAL_MAPS] as const;
export const DELIVERY_TRIAL_SEED_MAX = 0x7fffffff; // Stored as a signed PostgreSQL integer.
export const MAX_DELIVERY_COMPARISON_SCENARIOS = 2;
export const DEFAULT_DELIVERY_TRIAL: Readonly<DeliveryScenario> = { map: "classic", seed: 11, flipped: false };
export const DEFAULT_DELIVERY_COMPARISON: readonly Readonly<DeliveryScenario>[] = [
  DEFAULT_DELIVERY_TRIAL,
  { map: "short", seed: 23, flipped: true },
];

export function parseDeliveryScenario(raw: unknown): DeliveryScenario | null {
  if (raw === undefined) return { ...DEFAULT_DELIVERY_TRIAL };
  if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
      Object.keys(raw).some(key => key !== "map" && key !== "seed" && key !== "flipped")) return null;
  const { map = DEFAULT_DELIVERY_TRIAL.map, seed = DEFAULT_DELIVERY_TRIAL.seed,
    flipped = DEFAULT_DELIVERY_TRIAL.flipped } = raw as Record<string, unknown>;
  const knownMap = DELIVERY_TRIAL_MAPS.find(item => item === map);
  if (!knownMap || typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed > DELIVERY_TRIAL_SEED_MAX ||
      typeof flipped !== "boolean") return null;
  return { map: knownMap, seed, flipped };
}

export function readDeliveryScenario({ rules, seed, flipped }: { rules: string; seed: number; flipped: boolean }) {
  return { map: deliveryMapForRules(rules) ?? null, seed, flipped };
}

export function parseDeliveryComparisonScenarios(raw: unknown): readonly DeliveryScenario[] | null {
  if (raw === undefined) return DEFAULT_DELIVERY_COMPARISON;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_DELIVERY_COMPARISON_SCENARIOS) return null;
  const selected: DeliveryScenario[] = [];
  for (const item of raw) {
    const scenario = item === undefined ? null : parseDeliveryScenario(item);
    if (!scenario || selected.some(previous => sameDeliveryScenario(previous, scenario))) return null;
    selected.push(scenario);
  }
  return selected;
}

export function sameDeliveryScenario(a: ReturnType<typeof readDeliveryScenario>, b: DeliveryScenario) {
  return a.map === b.map && a.seed === b.seed && a.flipped === b.flipped;
}
