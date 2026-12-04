import assert from "node:assert/strict";
import { test } from "node:test";
import { MatchmakingGame, generateMatchmakingSchedule, parseMatchmakingSchedule, publicMatchmakingSchedule,
  runMatchmakingBaseline, TEAM_MATCHMAKING_MODE, type TeamMatchmakingEntrant } from "../lib/matchmaking-game";
import { createMatchmakingProblem } from "../lib/matchmaking-problem";
import { validateProblemPackage } from "../lib/problem-package";

test("simultaneous arrivals are visible but the next arrivals are not", () => {
  const game = new MatchmakingGame(publicMatchmakingSchedule("tutorial"));
  assert.equal(game.observation(), "TURN 0 2\n1 1500 0\n2 1700 0\n");
  for (let i = 0; i < 4; i++) game.step("0");
  assert.equal(game.observation(), "TURN 4 4\n1 1500 4\n2 1700 4\n3 1510 0\n4 1690 0\n");
  game.step("2 1 3 2 4");
  const replay = game.replay();
  assert.deepEqual(replay.frames[4].pairs, [[1, 3], [2, 4]]);
  assert.deepEqual(replay.metrics, { cost: 100, players: 4, matched: 4, left: 0, wait: 8, ratingGap: 20 });
});

test("illegal actions are atomic and the last arrival expires at turn 199", () => {
  const arrivals: number[][] = Array.from({ length: 180 }, () => []);
  arrivals[0] = [1000, 1300, 1400, 1700];
  arrivals[179] = [2500];
  const game = new MatchmakingGame(arrivals);
  for (const output of ["2 2 3 1 4", "2 1 2 1 3", "1 1 100", "4 1 2 3 4 5 6 7 8", "0 12"])
    assert.throws(() => game.step(output));
  assert.equal(game.turn, 0);
  game.step("2 1 2 3 4");
  while (!game.finished) game.step("0");
  const final = game.replay();
  assert.deepEqual(final.frames[199].expired, [5]);
  assert.equal(final.metrics.cost, 1600);
  assert.equal(game.observation(), "END\n");
});

test("six private cases compile into the minimizing package, with independent public scenarios", () => {
  const seedList = [17, 29, 90, 321, 789, 988];
  const { zip } = createMatchmakingProblem(seedList);
  const parsed = validateProblemPackage("matchmaking.zip", zip);
  assert.equal(parsed.heuristic?.simulation, "matchmaking-v1");
  assert.equal(parsed.heuristic?.direction, "minimize");
  assert.equal(parsed.heuristic?.aggregate, "mean");
  assert.equal(parsed.groups[0].tests.length, 6);
  for (const tc of parsed.groups[0].tests) assert.equal(parseMatchmakingSchedule(tc.input).length, 180);
  const bursts = generateMatchmakingSchedule("bursts", 11);
  assert.deepEqual(bursts, generateMatchmakingSchedule("bursts", 11));
  assert.ok(bursts.some(row => row.length > 6));
  assert.ok(runMatchmakingBaseline(bursts).complete);
  assert.throws(() => publicMatchmakingSchedule("official"));
});

test("3 vs 3 requires distinct players in role order and scores the team totals", () => {
  const game = new MatchmakingGame(publicMatchmakingSchedule("tutorial", TEAM_MATCHMAKING_MODE), TEAM_MATCHMAKING_MODE);
  assert.equal(game.observation(), "TURN 0 6\n1 1200 0 A\n2 1800 0 A\n3 1400 0 D\n4 1600 0 D\n5 1300 0 S\n6 1700 0 S\n");
  assert.throws(() => game.step("1 1 2 3 4 5 6"), /each team/i);
  assert.throws(() => game.step("1 1 3 5 1 4 6"), /twice/i);
  assert.equal(game.waiting().length, 6);
  game.step("0");
  game.step("1 1 4 6 2 3 5");
  assert.deepEqual(game.replay().frames[1].teamMatches, [{ teams: [[1, 4, 6], [2, 3, 5]], ratingDifference: 0 }]);
  assert.equal(game.replay().metrics.cost, 60);
});

test("a 24-player burst still supports at most two team matches per turn", () => {
  const schedule: TeamMatchmakingEntrant[][] = Array.from({ length: 180 }, () => []);
  schedule[0] = Array.from({ length: 24 }, (_, index) => [1200, (["A", "D", "S"] as const)[index % 3]]);
  const baseline = runMatchmakingBaseline(schedule, TEAM_MATCHMAKING_MODE);
  assert.equal(baseline.frames[0].teamMatches?.length, 2);
  assert.equal(baseline.frames[1].teamMatches?.length, 2);
  assert.equal(baseline.metrics.matched, 24);
  assert.equal(baseline.metrics.left, 0);
  assert.equal(baseline.metrics.cost, 120);
  assert.throws(() => parseMatchmakingSchedule(JSON.stringify(schedule)), /arrival schedule/);
  const parsed = validateProblemPackage("team-matchmaking.zip", createMatchmakingProblem([1, 2, 3, 4, 5, 6], TEAM_MATCHMAKING_MODE).zip);
  assert.equal(parsed.heuristic?.simulation, TEAM_MATCHMAKING_MODE);
  assert.equal(parsed.groups[0].tests.length, 6);
  for (const tc of parsed.groups[0].tests)
    assert.equal(parseMatchmakingSchedule(tc.input, TEAM_MATCHMAKING_MODE).length, 180);
});
