export const MATCHMAKING_MODE = "matchmaking-v1";
export const MATCHMAKING_TURNS = 200;
export const MATCHMAKING_ARRIVAL_TURNS = 180;
export const MATCHMAKING_MAX_WAIT = 20;
export const MATCHMAKING_MAX_PAIRS = 3;
export const MATCHMAKING_MAX_ARRIVALS = 12;
export const MATCHMAKING_MAX_RATING = 3000;
export const MATCHMAKING_MAX_GAP = 400;
export const MATCHMAKING_WAIT_COST = 10;
export const MATCHMAKING_LEAVE_COST = 1000;
export const MATCHMAKING_INPUT_BYTES = 16 * 1024;

export type MatchmakingSchedule = readonly (readonly number[])[];
export type MatchmakingArrival = { id: number; rating: number };
export type MatchmakingPlayer = MatchmakingArrival & { arrival: number };
export type MatchmakingPair = [number, number];
export type MatchmakingFrame = {
  turn: number;
  arrivals: MatchmakingArrival[];
  expired: number[];
  pairs: MatchmakingPair[];
  queueSize: number;
  cost: number;
};
export type MatchmakingMetrics = {
  players: number; matched: number; left: number; ratingGap: number; wait: number; cost: number;
};
export type MatchmakingReplay = { frames: MatchmakingFrame[]; metrics: MatchmakingMetrics; complete: boolean; message: string };

export function parseMatchmakingSchedule(input: string): MatchmakingSchedule {
  if (new TextEncoder().encode(input).length > MATCHMAKING_INPUT_BYTES) throw Error("Matchmaking scenario is too large");
  const rows: unknown = JSON.parse(input);
  if (!Array.isArray(rows) || rows.length !== MATCHMAKING_ARRIVAL_TURNS ||
      rows.some(row => !Array.isArray(row) || row.length > MATCHMAKING_MAX_ARRIVALS ||
        row.some(rating => typeof rating !== "number" || !Number.isInteger(rating) || rating < 0 || rating > MATCHMAKING_MAX_RATING)) ||
      !rows.some(row => row.length))
    throw Error("Invalid matchmaking arrival schedule");
  return rows as MatchmakingSchedule;
}

export class MatchmakingGame {
  turn = 0;
  private nextId = 1;
  private readonly queue = new Map<number, MatchmakingPlayer>();
  private readonly frames: MatchmakingFrame[] = [];
  private readonly metrics: MatchmakingMetrics = { players: 0, matched: 0, left: 0, ratingGap: 0, wait: 0, cost: 0 };
  private current!: MatchmakingFrame;
  constructor(private readonly schedule: MatchmakingSchedule) { this.beginTurn(); }

  get finished() { return this.turn >= MATCHMAKING_TURNS; }
  waiting(): MatchmakingPlayer[] { return [...this.queue.values()]; }

  private beginTurn() {
    const expired: number[] = [];
    for (const p of this.queue.values()) {
      if (this.turn - p.arrival < MATCHMAKING_MAX_WAIT) continue;
      expired.push(p.id);
      this.queue.delete(p.id);
    }
    this.metrics.left += expired.length;
    this.metrics.cost += expired.length * MATCHMAKING_LEAVE_COST;
    const arrivals = (this.schedule[this.turn] ?? []).map(rating => ({ id: this.nextId++, rating }));
    for (const item of arrivals) this.queue.set(item.id, { ...item, arrival: this.turn });
    this.metrics.players += arrivals.length;
    this.current = { turn: this.turn, arrivals, expired, pairs: [], queueSize: this.queue.size, cost: this.metrics.cost };
    this.frames.push(this.current);
  }

  observation() {
    if (this.finished) return "END\n";
    return `TURN ${this.turn} ${this.queue.size}\n` +
      this.waiting().map(p => `${p.id} ${p.rating} ${this.turn - p.arrival}\n`).join("");
  }

  step(line: string) {
    if (this.finished) throw Error("Unexpected action after END");
    const tokens = line.trim().split(/[ \t]+/);
    if (tokens.some(token => !/^\d{1,5}$/.test(token))) throw Error("Use K followed by K pairs of player IDs");
    const [count, ...ids] = tokens.map(Number);
    if (count > MATCHMAKING_MAX_PAIRS || ids.length !== count * 2) throw Error("At most three pairs are permitted per turn");
    if (new Set(ids).size !== ids.length) throw Error("A player cannot be matched twice");
    const players = ids.map(id => this.queue.get(id));
    if (players.some(p => !p)) throw Error("Pair contains a player who is not waiting");
    for (let i = 0; i < players.length; i += 2)
      if (Math.abs(players[i]!.rating - players[i + 1]!.rating) > MATCHMAKING_MAX_GAP)
        throw Error("Pair rating difference exceeds 400");
    for (let i = 0; i < players.length; i += 2) {
      const a = players[i]!, b = players[i + 1]!;
      const gap = Math.abs(a.rating - b.rating), wait = this.turn * 2 - a.arrival - b.arrival;
      this.metrics.matched += 2;
      this.metrics.ratingGap += gap;
      this.metrics.wait += wait;
      this.metrics.cost += gap + MATCHMAKING_WAIT_COST * wait;
      this.current.pairs.push([a.id, b.id]);
      this.queue.delete(a.id);
      this.queue.delete(b.id);
    }
    this.current.cost = this.metrics.cost;
    this.turn++;
    if (!this.finished) this.beginTurn();
  }

  replay(message = ""): MatchmakingReplay {
    return { frames: this.frames, metrics: { ...this.metrics }, complete: this.finished && !message, message };
  }
}

export const MATCHMAKING_PRESETS = [
  { id: "tutorial", label: "Matching tutorial" },
  { id: "sparse", label: "Sparse queue" },
  { id: "bursts", label: "Burst traffic" },
  { id: "uneven", label: "Uneven ratings" },
] as const;
export type MatchmakingPreset = (typeof MATCHMAKING_PRESETS)[number]["id"];

export function generateMatchmakingSchedule(mode: MatchmakingPreset, seed: number): number[][] {
  const rows: number[][] = Array.from({ length: MATCHMAKING_ARRIVAL_TURNS }, () => []);
  if (mode === "tutorial") {
    rows[0] = [1500, 1700];
    rows[4] = [1510, 1690];
    rows[12] = [1000, 1300, 1400, 1700];
    rows[38] = [2550];
    return rows;
  }
  let state = seed >>> 0;
  function random(max: number) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 0x100000000 * max);
  }
  for (let t = 0; t < rows.length; t++) {
    const n = mode === "sparse" ? random(4) : mode === "bursts" && t % 37 >= 19 && t % 37 < 24 ? 8 + random(5) : random(7);
    for (let i = 0; i < n; i++) {
      const center = mode === "uneven" ? (random(10) === 0 ? 2580 : 1200) :
        mode === "bursts" ? (t % 74 < 37 ? 1350 : 1950) : 1550;
      rows[t].push(Math.max(0, Math.min(MATCHMAKING_MAX_RATING, center + random(1001) - 500)));
    }
  }
  if (rows.every(row => !row.length)) rows[0] = [1500];
  return rows;
}

export function publicMatchmakingSchedule(id: unknown) {
  const index = MATCHMAKING_PRESETS.findIndex(p => p.id === id);
  if (index < 0) throw Error("Choose an available public matchmaking scenario");
  return generateMatchmakingSchedule(MATCHMAKING_PRESETS[index].id, 42 + index * 521);
}

export function runMatchmakingBaseline(schedule: MatchmakingSchedule) {
  const state = new MatchmakingGame(schedule);
  while (!state.finished) {
    const waiting = state.waiting(), used = new Set<number>(), pairs: number[] = [];
    for (const first of waiting) {
      if (used.has(first.id)) continue;
      let second: MatchmakingPlayer | undefined, best = MATCHMAKING_MAX_GAP + 1;
      for (const other of waiting) {
        if (other.id === first.id || used.has(other.id)) continue;
        const diff = Math.abs(first.rating - other.rating);
        if (diff < best) { best = diff; second = other; }
      }
      if (second) {
        pairs.push(first.id, second.id);
        used.add(first.id); used.add(second.id);
        if (pairs.length === MATCHMAKING_MAX_PAIRS * 2) break;
      }
    }
    state.step([pairs.length / 2, ...pairs].join(" "));
  }
  return state.replay();
}
