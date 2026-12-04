import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { encode } from "next-auth/jwt";
import { createMatchmakingProblem } from "../lib/matchmaking-problem";
import { MATCHMAKING_PYTHON_STARTER, TEAM_MATCHMAKING_PYTHON_STARTER } from "../lib/matchmaking-templates";
import { MATCHMAKING_MODE, TEAM_MATCHMAKING_MODE } from "../lib/matchmaking-game";

for (const mode of [MATCHMAKING_MODE, TEAM_MATCHMAKING_MODE] as const) test(mode + ": public replay and six private scored cases on the isolated worker", {
  skip: !process.env.GAME_TEST_ORIGIN, timeout: 120000,
}, async () => {
  const origin = process.env.GAME_TEST_ORIGIN!;
  const dbUrl = new URL(process.env.DATABASE_URL!);
  assert.equal(origin, "http://127.0.0.1:3108");
  assert.equal(dbUrl.hostname, "127.0.0.1");
  assert.equal(dbUrl.pathname, "/ojp_game_test");
  assert.equal(process.env.JUDGE_SANDBOX, "bubblewrap");
  const db = new PrismaClient();
  let worker: ReturnType<typeof spawn> | undefined, log = "";
  async function session(login: string) {
    const salt = "authjs.session-token";
    return salt + "=" + await encode({ salt, secret: "game-local-validation-only", maxAge: 600,
      token: { sub: login, oauthProvider: "github", oauthAccountId: login, oauthLogin: login, oauthName: login } });
  }
  const nonce = randomUUID().slice(0, 8);
  const team = mode === TEAM_MATCHMAKING_MODE;
  const starter = team ? TEAM_MATCHMAKING_PYTHON_STARTER : MATCHMAKING_PYTHON_STARTER;
  const [admin, player, other] = await Promise.all([session("game-test"), session("match-" + nonce), session("other-" + nonce)]);
  async function call(path: string, status: number, cookie?: string, body?: unknown) {
    const result = await fetch(origin + path, { method: body === undefined ? "GET" : "POST", redirect: "manual",
      headers: { ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json", Origin: origin } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    assert.equal(result.status, status, path + " " + (result.status === status ? "" : (await result.text()).slice(0, 500)));
    return result.headers.get("content-type")?.includes("application/json") ? result.json() : result.text();
  }
  async function completed<T>(read: () => Promise<T>, ready: (result: T) => boolean) {
    for (const deadline = Date.now() + 45000; Date.now() < deadline; await pause(300)) {
      assert.equal(worker?.exitCode, null);
      const result = await read();
      if (ready(result)) return result;
    }
    throw Error("Timed out waiting for matchmaking judge");
  }
  try {
    const example = createMatchmakingProblem([14, 23, 31, 46, 58, 62], mode);
    const { problem } = await call("/api/problems", 201, admin, { ...example.settings, slug: "matchmaking-" + nonce });
    const id = problem.id;
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(example.zip)]), "rank-match.zip");
    const uploaded = await fetch(origin + "/api/problems/" + id + "/package", {
      method: "POST", headers: { Cookie: admin }, body: form,
    });
    assert.equal(uploaded.status, 201, await uploaded.text());
    await call("/api/problems/" + id + "/publish", 200, admin, {});
    assert.match(await call("/games", 200), new RegExp("/games/" + id));
    assert.match(await call("/games/" + id, 200), /ランクマッチ管制室/);
    const page = await call("/games/" + id, 200, player + "; ojp_locale=en");
    assert.match(page, /Public matchmaking scenario/);
    assert.match(page, /Baseline matcher/);
    if (team) assert.match(page, /Support shortage/);
    const payload = { sourceCode: starter, language: "python", input: "tutorial" };
    await call("/api/problems/" + id + "/game-preview", 400, player, { ...payload, input: "official" });
    await call("/api/problems/" + id + "/game-preview", 401, undefined, payload);
    const { job } = await call("/api/problems/" + id + "/game-preview", 202, player, payload);
    await call("/api/package-jobs/" + job.id, 403, other);
    worker = spawn(process.execPath, ["--import", "tsx", "scripts/judge-worker.ts"], {
      env: { ...process.env, JUDGE_PROCESS_MODE: "worker", DYNO: "matchmaking-test" }, stdio: ["ignore", "pipe", "pipe"],
    });
    for (const stream of [worker.stdout, worker.stderr])
      stream?.on("data", chunk => { log = (log + chunk.toString()).slice(-4000); });
    const preview = await completed(async () => (await call("/api/package-jobs/" + job.id, 200, player)).job,
      job => job.status === "completed" || job.status === "failed");
    assert.equal(preview.status, "completed");
    const replay = preview.result.testResults[0].matchmakingReplay;
    assert.equal(replay.complete, true);
    assert.equal(replay.frames.length, 200);
    if (team) assert.deepEqual(replay.frames[0].teamMatches, [{ teams: [[1, 4, 6], [2, 3, 5]], ratingDifference: 0 }]);
    else assert.deepEqual(replay.frames[4].pairs, [[1, 3], [2, 4]]);
    const invalid = await call("/api/problems/" + id + "/game-preview", 202, player,
      { ...payload, sourceCode: team ? "print('1 1 2 3 4 5 6', flush=True)\n" : "print('2 1 2 1 2', flush=True)\n" });
    const rejection = await completed(async () => (await call("/api/package-jobs/" + invalid.job.id, 200, player)).job,
      job => job.status === "completed" || job.status === "failed");
    assert.equal(rejection.result.testResults[0].verdict, "wrong_answer");
    const { submission } = await call("/api/submissions", 201, player,
      { problemId: id, language: "python", sourceCode: starter });
    const official = await completed(() => db.heuristicRun.findFirst({
      where: { submissionId: submission.id }, include: { cases: true },
    }), run => run?.status === "completed" || run?.status === "failed");
    assert.equal(official?.status, "completed");
    assert.equal(official.cases.length, 6);
    assert.ok(official.cases.every(c => c.verdict === "accepted" && c.rawScore?.gt(0)));
    const runtime = await db.submissionRuntimeState.findUniqueOrThrow({ where: { submissionId: submission.id } });
    assert.equal(runtime.status, "accepted");
    assert.equal(runtime.judgeEnvironmentVersion, mode);
    const result = await call("/api/submissions/" + submission.id, 200, player);
    assert.ok(!JSON.stringify(result).includes("matchmakingReplay"));
    const standings = await call("/problems/" + id + "/standings", 200);
    assert.match(standings, new RegExp("match-" + nonce));
  } catch (error) {
    if (log) console.error(log);
    throw error;
  } finally {
    worker?.kill("SIGTERM");
    await db.$disconnect();
  }
});
