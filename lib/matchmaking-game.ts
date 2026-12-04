export const MATCHMAKING_MODE = "matchmaking-v1";
export const TEAM_MATCHMAKING_MODE = "matchmaking-team-v1";
export type MatchmakingMode = typeof MATCHMAKING_MODE | typeof TEAM_MATCHMAKING_MODE;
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
export const TEAM_MATCHMAKING_MAX_ARRIVALS = 24;
export const TEAM_MATCHMAKING_MAX_MATCHES = 2;
export const TEAM_MATCHMAKING_ROLES = ["A", "D", "S"] as const;
export const teamMatchmakingRoleLabels = { A: "Attack role", D: "Defense role", S: "Support role" } as const;
export type MatchmakingRole = (typeof TEAM_MATCHMAKING_ROLES)[number];
export type TeamMatchmakingEntrant = [number, MatchmakingRole];

export type MatchmakingSchedule = readonly (readonly (number | TeamMatchmakingEntrant)[])[];
export type MatchmakingArrival = { id: number; rating: number; role?: MatchmakingRole };
export type MatchmakingPlayer = MatchmakingArrival & { arrival: number };
export type MatchmakingPair = [number, number];
type MatchmakingTeam = [number, number, number];
export type MatchmakingTeamMatch = { teams: [MatchmakingTeam, MatchmakingTeam]; ratingDifference: number };
export type MatchmakingFrame = {
  turn: number;
  arrivals: MatchmakingArrival[];
  expired: number[];
  pairs: MatchmakingPair[];
  teamMatches?: MatchmakingTeamMatch[];
  queueSize: number;
  cost: number;
};
export type MatchmakingMetrics = {
  players: number; matched: number; left: number; ratingGap: number; wait: number; cost: number;
};
export type MatchmakingReplay = { frames: MatchmakingFrame[]; metrics: MatchmakingMetrics; complete: boolean; message: string };

export function matchmakingInputLimit(mode: MatchmakingMode) {
  return mode === TEAM_MATCHMAKING_MODE ? 64 * 1024 : MATCHMAKING_INPUT_BYTES;
}

export function parseMatchmakingSchedule(input: string, mode: MatchmakingMode = MATCHMAKING_MODE): MatchmakingSchedule {
  if (new TextEncoder().encode(input).length > matchmakingInputLimit(mode)) throw Error("Matchmaking scenario is too large");
  const rows: unknown = JSON.parse(input);
  const team = mode === TEAM_MATCHMAKING_MODE;
  const validRating = (rating: unknown) => typeof rating === "number" && Number.isInteger(rating) && rating >= 0 && rating <= MATCHMAKING_MAX_RATING;
  if (!Array.isArray(rows) || rows.length !== MATCHMAKING_ARRIVAL_TURNS ||
      rows.some(row => !Array.isArray(row) || row.length > (team ? TEAM_MATCHMAKING_MAX_ARRIVALS : MATCHMAKING_MAX_ARRIVALS) ||
        row.some(item => team ? !Array.isArray(item) || item.length !== 2 ||
          !validRating(item[0]) || !TEAM_MATCHMAKING_ROLES.some(role => role === item[1]) : !validRating(item))) ||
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
  constructor(private readonly schedule: MatchmakingSchedule, private readonly mode: MatchmakingMode = MATCHMAKING_MODE) {
    this.beginTurn();
  }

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
    const arrivals = (this.schedule[this.turn] ?? []).map(item => typeof item === "number"
      ? { id: this.nextId++, rating: item }
      : { id: this.nextId++, rating: item[0], role: item[1] });
    for (const item of arrivals) this.queue.set(item.id, { ...item, arrival: this.turn });
    this.metrics.players += arrivals.length;
    this.current = { turn: this.turn, arrivals, expired, pairs: [], queueSize: this.queue.size, cost: this.metrics.cost };
    this.frames.push(this.current);
  }

  observation() {
    if (this.finished) return "END\n";
    return `TURN ${this.turn} ${this.queue.size}\n` +
      this.waiting().map(p => `${p.id} ${p.rating} ${this.turn - p.arrival}${p.role ? " " + p.role : ""}\n`).join("");
  }

  step(line: string) {
    if (this.finished) throw Error("Unexpected action after END");
    const team = this.mode === TEAM_MATCHMAKING_MODE;
    const matchSize = team ? 6 : 2;
    const tokens = line.trim().split(/[ \t]+/);
    if (tokens.some(token => !/^\d{1,5}$/.test(token)))
      throw Error(team ? "Use K followed by six player IDs per match" : "Use K followed by K pairs of player IDs");
    const [count, ...ids] = tokens.map(Number);
    if (count > (team ? TEAM_MATCHMAKING_MAX_MATCHES : MATCHMAKING_MAX_PAIRS) || ids.length !== count * matchSize)
      throw Error(team ? "At most two team matches are permitted per turn" : "At most three pairs are permitted per turn");
    if (new Set(ids).size !== ids.length) throw Error("A player cannot be matched twice");
    const players = ids.map(id => this.queue.get(id));
    if (!players.every((p): p is MatchmakingPlayer => !!p)) throw Error("Pair contains a player who is not waiting");
    if (team && players.some((p, i) => p.role !== TEAM_MATCHMAKING_ROLES[i % 3]))
      throw Error("Each team must list attack, defense and support in order");
    for (let i = 0; !team && i < players.length; i += 2)
      if (Math.abs(players[i].rating - players[i + 1].rating) > MATCHMAKING_MAX_GAP)
        throw Error("Pair rating difference exceeds 400");
    for (let i = 0; i < players.length; i += matchSize) {
      const group = players.slice(i, i + matchSize);
      const sum = (side: MatchmakingPlayer[]) => side.reduce((total, p) => total + p.rating, 0);
      const split = matchSize / 2;
      const gap = Math.abs(sum(group.slice(0, split)) - sum(group.slice(split)));
      const wait = group.reduce((total, p) => total + this.turn - p.arrival, 0);
      this.metrics.matched += matchSize;
      this.metrics.ratingGap += gap;
      this.metrics.wait += wait;
      this.metrics.cost += gap + MATCHMAKING_WAIT_COST * wait;
      if (team) {
        const [a, b, c, d, e, f] = group.map(p => p.id);
        (this.current.teamMatches ??= []).push({ teams: [[a, b, c], [d, e, f]], ratingDifference: gap });
      } else this.current.pairs.push([group[0].id, group[1].id]);
      for (const p of group) this.queue.delete(p.id);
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

function seededRandom(seed: number) {
  let state = seed >>> 0;
  return (max: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 0x100000000 * max);
  };
}

export function generateMatchmakingSchedule(mode: MatchmakingPreset, seed: number): number[][] {
  const rows: number[][] = Array.from({ length: MATCHMAKING_ARRIVAL_TURNS }, () => []);
  if (mode === "tutorial") {
    rows[0] = [1500, 1700];
    rows[4] = [1510, 1690];
    rows[12] = [1000, 1300, 1400, 1700];
    rows[38] = [2550];
    return rows;
  }
  const random = seededRandom(seed);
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

export function generateTeamMatchmakingSchedule(mode: MatchmakingPreset, seed: number): TeamMatchmakingEntrant[][] {
  const rows: TeamMatchmakingEntrant[][] = Array.from({ length: MATCHMAKING_ARRIVAL_TURNS }, () => []);
  if (mode === "tutorial") {
    rows[0] = [[1200, "A"], [1800, "A"], [1400, "D"], [1600, "D"], [1300, "S"], [1700, "S"]];
    rows[8] = [[1490, "A"], [1530, "A"], [1500, "D"], [1580, "D"]];
    rows[14] = [[1520, "S"], [1600, "S"]];
    rows[38] = [[2550, "S"]];
    return rows;
  }
  const random = seededRandom(seed);
  for (let turn = 0; turn < rows.length; turn++) {
    const burst = mode === "bursts" && turn % 37 >= 19 && turn % 37 < 24;
    const count = mode === "sparse" ? random(5) : burst ? 13 + random(12) : random(9);
    for (let i = 0; i < count; i++) {
      const roll = random(100);
      const role = mode === "uneven" ? (roll < 13 ? "S" : roll < 60 ? "A" : "D") : TEAM_MATCHMAKING_ROLES[random(3)];
      const center = mode === "bursts" ? (turn % 74 < 37 ? 1350 : 1950) : role === "S" && mode === "uneven" ? 1850 : 1500;
      rows[turn].push([Math.max(0, Math.min(MATCHMAKING_MAX_RATING, center + random(1001) - 500)), role]);
    }
  }
  if (rows.every(row => !row.length)) rows[0] = [[1500, "A"]];
  return rows;
}

export function publicMatchmakingSchedule(id: unknown, mode: MatchmakingMode = MATCHMAKING_MODE) {
  const index = MATCHMAKING_PRESETS.findIndex(p => p.id === id);
  if (index < 0) throw Error("Choose an available public matchmaking scenario");
  const generate = mode === TEAM_MATCHMAKING_MODE ? generateTeamMatchmakingSchedule : generateMatchmakingSchedule;
  return generate(MATCHMAKING_PRESETS[index].id, 42 + index * 521);
}

function baselineTeamAction(waiting: readonly MatchmakingPlayer[]) {
  const pools = TEAM_MATCHMAKING_ROLES.map(role => waiting.filter(p => p.role === role));
  const count = Math.min(TEAM_MATCHMAKING_MAX_MATCHES, ...pools.map(pool => Math.floor(pool.length / 2)));
  const ids: number[] = [];
  for (let m = 0; m < count; m++) {
    // Fix one role on team A: the other four splits mirror these four.
    let bestGap = Infinity, best: number[] = [];
    for (let mask = 0; mask < 4; mask++) {
      const teams: [MatchmakingPlayer[], MatchmakingPlayer[]] = [[], []];
      for (let r = 0; r < 3; r++) {
        const flip = r === 0 ? 0 : (mask >> (r - 1)) & 1;
        teams[0].push(pools[r][2 * m + flip]);
        teams[1].push(pools[r][2 * m + 1 - flip]);
      }
      const total = teams.map(team => team.reduce((sum, p) => sum + p.rating, 0));
      const gap = Math.abs(total[0] - total[1]);
      if (gap < bestGap) { bestGap = gap; best = teams.flat().map(p => p.id); }
    }
    ids.push(...best);
  }
  return [count, ...ids].join(" ");
}

export function runMatchmakingBaseline(schedule: MatchmakingSchedule, mode: MatchmakingMode = MATCHMAKING_MODE) {
  const state = new MatchmakingGame(schedule, mode);
  while (!state.finished) {
    if (mode === TEAM_MATCHMAKING_MODE) {
      state.step(baselineTeamAction(state.waiting()));
      continue;
    }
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
