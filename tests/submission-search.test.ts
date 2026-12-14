import assert from "node:assert/strict";
import test from "node:test";
import { columns, readQuery, searchSubmissions, sortSettings, type SearchRow, type Query } from "../lib/submission-search";

function row(id: string, score: string, submittedAt: string): SearchRow {
  return { user: "Kazu", username: "player01", title: "Sum", difficulty: 700, kind: "batch", score,
    submission: { id, userId: "u1", problemId: "p1", contestId: null, language: "python", sourceCode: "",
      status: "accepted", score: 100, totalTimeMs: 24, peakMemoryKb: 400, submittedAt,
      judgeStartedAt: null, judgedAt: null, judgeEnvironmentVersion: null, testResults: [] } };
}

const first = row("s2", "1000000000000000000.000000000002", "2026-10-10T15:00:00Z");
const last = row("s10", "1000000000000000000.000000000001", "2026-10-11T14:59:59.999Z");
last.kind = "heuristic";
last.submission.contestId = "c1";
last.submission.virtualParticipationId = "v1";
last.submission.totalTimeMs = 150;
const waiting = row("s15", "WJ", "2026-10-11T15:00:00Z");
waiting.submission.status = "running";
waiting.difficulty = null;
const search = (query: Query) => searchSubmissions([waiting, last, first], query, "ja");
const ids = (query: Query) => search(query).items.map(r => r.submission.id);

test("sort links preserve filters, reset pages and toggle each column", () => {
  for (const sort of Object.keys(columns)) {
    const options = sortSettings(readQuery({ sort, dir: "asc", page: "7", problemId: "p1", userName: "A & B" }));
    const params = new URL(options.href(options.column), "https://example.org").searchParams;
    assert.equal(params.get("dir"), "desc");
    assert.equal(params.has("page"), false);
    assert.equal(params.get("userName"), "A & B");
    assert.equal(params.get("problemId"), "p1");
  }
  assert.equal(sortSettings(readQuery({ sort: ["constructor", "time"] })).column, "submitted");
});

test("numeric IDs, pending-last sorting, decimal precision and pagination", () => {
  assert.deepEqual(ids({ sort: "id", dir: "asc" }), ["s2", "s10", "s15"]);
  assert.deepEqual(ids({ sort: "time", dir: "desc" }), ["s10", "s2", "s15"]);
  assert.deepEqual(ids({ sort: "score", dir: "desc", limit: "1" }), ["s2"]);
  assert.deepEqual(ids({ sort: "score", dir: "asc", limit: "1", page: "2" }), ["s2"]);
  assert.deepEqual(ids({ scoreMax: last.score! }), ["s10"]);
  assert.deepEqual(ids({ sort: "difficulty", dir: "asc" }), ["s10", "s2", "s15"]);
});

test("advanced filters intersect, include the full last JST day and reject invalid ranges", () => {
  assert.deepEqual(ids({ from: "2026-10-11", to: "2026-10-11" }), ["s10", "s2"]);
  assert.deepEqual(ids({ userName: "PLAYER", problemTitle: "su", participation: "virtual",
    kind: "heuristic", timeMin: "150", memoryMax: "400", difficultyMin: "700" }), ["s10"]);
  assert.deepEqual(ids({ phase: "waiting" }), ["s15"]);
  assert.equal(search({ scoreMin: "50", scoreMax: "30" }).invalid, true);
  assert.equal(search({ to: "2026-02-30" }).invalid, true);
  assert.equal(search({ scoreMin: "NaN" }).invalid, true);
});
