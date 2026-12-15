import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { test } from "node:test";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { PrismaClient } from "@prisma/client";
import { encode } from "next-auth/jwt";
import { deliveryTestBots as bots } from "./delivery-bots";
import { createHeuristicExample } from "../lib/heuristic-examples";
import AdmZip from "adm-zip";

const agent = "/api/agent/v1/delivery";
const browser = "/api/agent-access";
const toolsPath = "/api/agent/v1/tools/";
const origin = process.env.DELIVERY_TEST_ORIGIN;
const exec = promisify(execFile);

function toolData(result: Awaited<ReturnType<Client["callTool"]>>): Record<string, unknown> {
  assert.ok(!result.isError);
  const data = result.structuredContent;
  assert.ok(data && typeof data === "object" && !Array.isArray(data));
  return data as Record<string, unknown>;
}

test("MCP trials, registration, replay, paired comparisons and public practice judging", {
  skip: !origin, timeout: 100000,
}, async () => {
  assert.equal(origin, "http://127.0.0.1:3118");
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/ojp_delivery_test");
  assert.equal(process.env.JUDGE_SANDBOX, "bubblewrap");
  assert.equal(process.env.DELIVERY_AGENT_ENABLED, "1");
  const db = new PrismaClient();
  const suffix = randomUUID().slice(0, 8);
  const secret = "delivery-local-validation-only", salt = "authjs.session-token";
  const cookie = async (name: string) => {
    const login = name === "admin" ? "delivery-admin" : "agent-" + name + "-" + suffix;
    return `${salt}=${await encode({ secret, salt, maxAge: 3600, token: {
      sub: login, oauthProvider: "github", oauthAccountId: login, oauthLogin: login, oauthName: login,
    } })}; ojp_locale=en`;
  };
  const [alice, bob, charlie, admin] = await Promise.all(["alice", "bob", "charlie", "admin"].map(cookie));
  let worker: ReturnType<typeof spawn> | undefined;
  let mcp: Client | undefined;
  let submissionMcp: Client | undefined;
  let practiceMcp: Client | undefined;
  let log = "";

  async function request(path: string, expected: number, options: {
    cookie?: string; token?: string; body?: object; key?: string; origin?: string; method?: string;
  } = {}) {
    const headers: Record<string, string> = {};
    if (options.cookie) headers.Cookie = options.cookie;
    if (options.token) headers.Authorization = "Bearer " + options.token;
    if (options.key) headers["Idempotency-Key"] = options.key;
    if (options.body) {
      headers["Content-Type"] = "application/json";
      headers.Origin = options.origin ?? origin!;
    }
    const r = await fetch(origin + path, { headers, method: options.method ?? (options.body ? "POST" : "GET"),
      body: options.body ? JSON.stringify(options.body) : undefined, redirect: "manual", signal: AbortSignal.timeout(12000) });
    assert.equal(r.status, expected, path);
    return r;
  }
  async function json(path: string, expected: number, options: Parameters<typeof request>[2] = {}) {
    return (await request(path, expected, options)).json();
  }
  async function issue(auth: string, allowDrafts: boolean, allowSubmit?: boolean) {
    const response = await request(browser + "/tokens", 201, { cookie: auth, body: { label: "Test", allowDrafts, allowSubmit } });
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    return response.json();
  }
  const connect = (token: string) => ({ OJP_AGENT_URL: origin!, OJP_AGENT_TOKEN: token });
  function toolFor(client: Client, name: string, args: Record<string, unknown> = {}) {
    return client.callTool({ name, arguments: args }).then(toolData);
  }
  async function until(read: () => Promise<Record<string, unknown>>, stop: (r: Record<string, unknown>) => boolean) {
    for (const deadline = Date.now() + 30000; Date.now() < deadline; await pause(250)) {
      const value = await read();
      if (stop(value)) return value;
    }
    throw Error("Timed out waiting for the isolated worker");
  }
  async function upload(problemId: string, zip: Buffer) {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(zip)]), "agent-fixture.zip");
    const result = await fetch(origin + "/api/problems/" + problemId + "/package", {
      method: "POST", headers: { Cookie: admin }, body: form, signal: AbortSignal.timeout(12000),
    });
    assert.equal(result.status, 201, await result.text());
  }

  try {
    const { user } = await json("/api/me", 200, { cookie: alice });
    const { user: opponentUser } = await json("/api/me", 200, { cookie: bob });
    const { user: browserUser } = await json("/api/me", 200, { cookie: charlie });
    const social = (cookie:string,action:string,target:string,expected=200,extra:object={}) =>
      json("/api/social", expected, {cookie,body:{action,target,...extra}});
    await request("/users",200);
    await request("/users/"+user.id,200);
    await request("/api/social",403,{cookie:alice,origin:"https://example.invalid",body:{action:"follow",target:opponentUser.id}});
    await social(alice,"follow",user.id,400);
    await social(alice,"follow",opponentUser.id);
    await social(alice,"follow",opponentUser.id);
    assert.equal((await json("/api/social",200,{cookie:bob})).unread,1);
    await social(bob,"follow",user.id);
    await social(alice,"read","");
    assert.equal((await json("/api/social",200,{cookie:alice})).unread,0);
    await social(bob,"settings","",200,{activity:"mutual",lists:"private",invites:"mutual",disabled:[]});
    assert.match(await (await request("/users/"+opponentUser.id,200,{cookie:"ojp_locale=en"})).text(),/Activity is private/);
    assert.match(await (await request("/users/"+opponentUser.id,200,{cookie:alice})).text(),/Rival comparison/);
    await request("/friends/settings",200,{cookie:alice});
    await request("/notifications",200,{cookie:bob});
    await request("/?feed=following",200,{cookie:alice});
    await request("/submissions?mine=following",200,{cookie:alice});
    await request(browser + "/tokens", 403, { cookie: alice, origin: "https://other.invalid", body: { label: "Test", allowDrafts: true } });
    const basic = await issue(alice, false), other = await issue(bob, false);
    const capable = await json(browser+"/tokens",201,{cookie:alice,body:{label:"Social",allowDrafts:true,socialRead:true}});
    await request(toolsPath+"list_following",403,{token:basic.secret,body:{}});
    const ranked = await issue(alice, false, true), otherRanked = await issue(bob, false, true);
    assert.deepEqual(ranked.token.scopes, ["delivery:read", "delivery:trial", "delivery:prepare", "delivery:submit"]);
    assert.ok(!capable.token.scopes.includes("delivery:submit"));
    await request(browser + "/tokens", 400, { cookie: alice, body: { label: "Invalid", allowDrafts: true, allowSubmit: "true" } });
    assert.match(capable.secret, /^ojp_agent_v1_[A-Za-z0-9_-]{43}$/);
    assert.ok(!JSON.stringify(capable.token).includes(capable.secret));
    const dbToken = await db.agentAccessToken.findUniqueOrThrow({ where: { id: capable.token.id } });
    assert.ok(dbToken.digest === createHash("sha256").update(capable.secret).digest("hex"));
    const settings = await (await request("/me/agent", 200, { cookie: alice })).text();
    assert.match(settings, /Coding agent connection/);
    assert.match(settings, /Allow ranked bot submission from MCP/);
    assert.ok(!settings.includes(capable.secret) && !settings.includes(dbToken.digest));
    await request(agent + "/game", 401, { cookie: alice });
    await request(agent + "/game", 401, { token: "ojp_agent_v1_" + "a".repeat(43) });
    await request(browser + "/tokens", 401, { token: capable.secret, body: { label: "Test", allowDrafts: true } });
    await request(agent + "/drafts", 403, { token: basic.secret, body: { name: "Test", trialId: randomUUID(), ...bots.greedy } });
    await request("/api/games/delivery", 401, { token: capable.secret, body: { action: "register", name: "Forbidden", ...bots.greedy } });
    await request("/api/submissions", 401, { token: ranked.secret, body: { ...bots.greedy } });
    const gamePath = "/api/games/delivery", opponentPath = agent + "/opponents";
    const registered = await json(gamePath, 201, {
      cookie: bob, body: { action: "register", name: "Published quiet courier", ...bots.wait },
    });
    const opponentVersionId = String(registered.id);
    await db.deliveryLadderEntry.update({ where: { userId: opponentUser.id },
      data: { state: "rated", rankedVersionId: opponentVersionId, rankedName: registered.name } });
    const scenario = { map: "long", seed: 2147483647, flipped: true };
    const targetedSource = { ...bots.greedy, opponentVersionId, scenario };
    await request(opponentPath, 401, { cookie: alice });
    await request(opponentPath + "?after=garbage", 400, { token: basic.secret });
    assert.ok(!(await json(opponentPath, 200, { token: basic.secret })).opponents.some(
      (item: { opponentVersionId: string }) => item.opponentVersionId === opponentVersionId));
    await request(agent + "/trials", 404, { token: capable.secret, key: randomUUID(), body: targetedSource });
    for (const seed of [-1, 1.5, 2147483648]) {
      await request(agent + "/trials", 400, { token: capable.secret, key: randomUUID(),
        body: { ...targetedSource, scenario: { ...scenario, seed } } });
    }
    await request(gamePath, 403, { cookie: bob, origin: "https://other.invalid",
      body: { action: "trial-consent", enabled: true } });
    await request(gamePath, 401, { token: other.secret, body: { action: "trial-consent", enabled: true } });
    assert.deepEqual(await json(gamePath, 200, { cookie: bob, body: { action: "trial-consent", enabled: true } }), { enabled: true });
    await request(agent + "/trials", 404, { token: other.secret, key: randomUUID(), body: targetedSource });
    const standings = await (await request("/games/delivery?opponent=" + opponentVersionId, 200, { cookie: alice })).text();
    assert.match(standings, /Try against this player/);
    assert.match(standings, /Trial conditions/);
    assert.match(standings, /Long delivery city/);
    assert.match(standings, /Published quiet courier/);
    assert.ok(!standings.includes(bots.wait.sourceCode));

    const cli = await exec(process.execPath, ["scripts/ojp-agent.mjs", "game"], {
      env: { ...process.env, ...connect(capable.secret) }, timeout: 15000,
    });
    assert.equal(JSON.parse(cli.stdout).id, "delivery");
    const transport = new StdioClientTransport({
      command: process.execPath, args: ["scripts/ojp-agent.mjs", "mcp"], env: connect(capable.secret),
    });
    mcp = new Client({ name: "ojp-agent-test", version: "1.0.0" });
    await mcp.connect(transport);
    assert.deepEqual((await mcp.listTools()).tools.map(tool => tool.name).sort(),
      ["compare_delivery", "compare_heuristic", "get_delivery_comparison", "get_game", "get_heuristic_comparison",
        "get_practice_problem", "get_practice_submission", "get_registration", "get_replay", "get_trial",
      "list_following", "list_opponents", "prepare_registration", "run_trial", "submit_practice", "submit_registration"]);
    assert.deepEqual((await toolFor(mcp,"list_following")).players,[{id:opponentUser.id,username:null,mutual:true}]);
    await social(bob,"settings","",200,{activity:"mutual",lists:"private",invites:"mutual",disabled:[],showHandle:true});
    assert.deepEqual((await toolFor(mcp,"list_following")).players,[{id:opponentUser.id,username:opponentUser.username,mutual:true}]);
    const directory = toolData(await mcp.callTool({ name: "list_opponents", arguments: {} }));
    const following = await toolFor(mcp,"list_opponents",{following:true});
    assert.equal((following.opponents as unknown[]).length,1);
    const listed = (directory.opponents as Record<string, unknown>[]).find(item => item.opponentVersionId === opponentVersionId);
    assert.deepEqual(listed, { opponentVersionId, botName: registered.name, username: opponentUser.username });
    const key = randomUUID(), toolTrial = toolData(await mcp.callTool({ name: "run_trial", arguments: { ...targetedSource, requestKey: key } }));
    const trialId = String(toolTrial.id);
    assert.equal(toolTrial.status, "queued");
    assert.equal(toolTrial.opponentVersionId, opponentVersionId);
    assert.deepEqual(toolTrial.scenario, scenario);
    const browserScenario = { map: "bottleneck", seed: 0, flipped: false };
    const browserTrial = await json(gamePath, 202, { cookie: charlie,
      body: { action: "trial", ...targetedSource, scenario: browserScenario } });
    assert.equal(browserTrial.opponentVersionId, opponentVersionId);
    assert.deepEqual(browserTrial.scenario, browserScenario);
    await request(agent + "/trials", 409, { token: capable.secret, key,
      body: { ...targetedSource, scenario: { ...scenario, flipped: false } } });
    await request(agent + "/trials", 409, { token: capable.secret, key, body: bots.greedy });
    await request(agent + "/trials", 409, { token: capable.secret, key, body: { ...targetedSource, sourceCode: "print('different')" } });
    await request(agent + "/trials", 409, { token: capable.secret, key: randomUUID(), body: bots.greedy });
    await request(agent + "/trials/" + trialId, 404, { token: other.secret });
    await request("/games/delivery/matches/" + trialId, 404, { cookie: bob });
    await request(agent + "/drafts", 409, { token: capable.secret, body: { trialId, name: "Too early", ...bots.greedy } });

    const replacement = await json(gamePath, 201, {
      cookie: bob, body: { action: "register", name: "New courier", ...bots.vertical },
    });
    assert.notEqual(replacement.id, opponentVersionId);
    // Still the old published version during placement; the new version cannot be selected.
    await request(agent + "/trials", 404, { token: capable.secret, key: randomUUID(), body: {
      ...bots.greedy, opponentVersionId: replacement.id,
    } });
    await json(gamePath, 200, { cookie: bob, body: { action: "trial-consent", enabled: false } });
    await request(agent + "/trials", 404, { token: capable.secret, key: randomUUID(), body: targetedSource });
    assert.equal((await json(agent + "/trials", 202, { token: basic.secret, key, body: targetedSource })).id, trialId);

    worker = spawn(process.execPath, ["--import", "tsx", "scripts/judge-worker.ts"], {
      env: { ...process.env, JUDGE_PROCESS_MODE: "worker", DELIVERY_LIVE_ENABLED: "0", DYNO: "delivery-agent-test" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (const stream of [worker.stdout, worker.stderr])
      stream?.on("data", chunk => { log = (log + chunk.toString()).slice(-5000); });
    let result: Record<string, unknown> | undefined;
    for (const deadline = Date.now() + 40000; Date.now() < deadline; await pause(250)) {
      assert.equal(worker.exitCode, null);
      result = toolData(await mcp.callTool({ name: "get_trial", arguments: { trialId } }));
      if (result?.status === "completed") break;
    }
    assert.equal(result?.status, "completed");
    assert.equal((result?.result as { turns?: number })?.turns, 100);
    assert.deepEqual(result?.opponent, { opponentVersionId, botName: registered.name });
    assert.deepEqual(result?.scenario, scenario);
    assert.ok(!JSON.stringify(result).includes("from collections import deque"));
    const replay = await db.deliveryMatch.findFirstOrThrow({ where: { id: trialId,
      ownerId: user.id, attempts: 1, evaluationId: null, versionB: opponentVersionId } });
    const frames = (replay.result as unknown as { frames: { actions: string[] }[] }).frames;
    assert.equal(replay.rules, "delivery-v1-long");
    assert.equal(replay.seed, scenario.seed);
    assert.equal(replay.flipped, scenario.flipped);
    assert.ok(frames.slice(1).every(frame => frame.actions[1] === "WAIT"));
    const privatePage = "/games/delivery/matches/" + trialId;
    await request(privatePage, 404);
    await request(privatePage, 404, { cookie: bob });
    const ownerReplay = await (await request(privatePage, 200, { cookie: alice })).text();
    assert.match(ownerReplay, /Private trial against Published quiet courier/);
    assert.match(ownerReplay, /<code>2147483647<\/code>/);
    assert.ok(!ownerReplay.includes(bots.wait.sourceCode));
    const replayTool = await toolFor(mcp, "get_replay", { matchId: trialId, fromTurn: 4, limit: 3 });
    assert.deepEqual((replayTool.turns as { turn: number }[]).map(row => row.turn), [4, 5, 6]);
    assert.equal(replayTool.nextTurn, 7);
    assert.deepEqual(replayTool.scenario, scenario);
    await request(toolsPath + "get_replay", 404, { token: other.secret, body: { matchId: trialId } });
    await request(toolsPath + "get_replay", 400, { token: basic.secret, body: { matchId: trialId, limit: 26 } });
    for (const deadline = Date.now() + 15000; Date.now() < deadline; await pause(250)) {
      if (await db.deliveryMatch.count({ where: { id: browserTrial.id, ownerId: browserUser.id,
        status: "completed", evaluationId: null, versionB: opponentVersionId } })) break;
    }
    assert.equal(await db.deliveryMatch.count({ where: { id: browserTrial.id, ownerId: browserUser.id,
      status: "completed", evaluationId: null, versionB: opponentVersionId,
      rules: "delivery-v1-bottleneck", seed: 0, flipped: false } }), 1);
    const opponentRating = await db.deliveryLadderEntry.findUniqueOrThrow({ where: { userId: opponentUser.id } });
    assert.equal(opponentRating.activeVersionId, replacement.id);
    assert.equal(opponentRating.rankedVersionId, opponentVersionId);
    assert.equal(opponentRating.sets, 0);
    await request(agent + "/drafts", 409, { token: capable.secret,
      body: { ...bots.greedy, sourceCode: "print('untested')", trialId, name: "Different" } });

    const draftBody = { ...bots.greedy, trialId, name: "Approved courier" };
    const draft = toolData(await mcp.callTool({ name: "prepare_registration", arguments: draftBody }));
    assert.ok(typeof draft.id === "string" && typeof draft.reviewPath === "string" && typeof draft.sourceDigest === "string");
    const confirm = (id: string) => browser + "/delivery/drafts/" + id + "/confirm";
    assert.equal(await db.deliveryBotVersion.count({ where: { userId: user.id } }), 0);
    await request(draft.reviewPath, 404, { cookie: bob });
    assert.match(await (await request(draft.reviewPath, 200, { cookie: alice })).text(), /Approve and register bot/);
    await request(confirm(draft.id), 401, { token: capable.secret, body: { sourceDigest: draft.sourceDigest } });
    await request(confirm(draft.id), 404, { cookie: bob, body: { sourceDigest: draft.sourceDigest } });

    const existing = await json("/api/games/delivery", 201, { cookie: alice,
      body: { action: "register", name: "Existing bot", ...bots.wait } });
    await request(confirm(draft.id), 409, { cookie: alice, body: { sourceDigest: draft.sourceDigest } });
    const fresh = await json(agent + "/drafts", 201, { token: capable.secret, body: draftBody });
    const reviewed = await (await request(fresh.reviewPath, 200, { cookie: alice })).text();
    assert.match(reviewed, /Changes starting at line/);
    assert.match(reviewed, /from collections import deque/);
    await request(confirm(fresh.id), 409, { cookie: alice, body: { sourceDigest: "bad-digest" } });
    await request(confirm(fresh.id), 403, { cookie: alice, origin: "https://other.invalid", body: { sourceDigest: fresh.sourceDigest } });
    const attempts = await Promise.all([1, 2].map(() =>
      json(confirm(fresh.id), 200, { cookie: alice, body: { sourceDigest: fresh.sourceDigest } })));
    assert.equal(attempts[0].versionId, attempts[1].versionId);
    const active = await db.deliveryBotVersion.findFirstOrThrow({ where: { userId: user.id, validUntil: null } });
    assert.equal(active.id, attempts[0].versionId);
    assert.notEqual(active.id, existing.id);
    assert.equal(active.sourceCode, bots.greedy.sourceCode);
    assert.equal(await db.deliveryBotVersion.count({ where: { userId: user.id } }), 2);
    assert.equal((await db.agentDeliveryDraft.findUniqueOrThrow({ where: { id: fresh.id } })).sourceCode, null);

    await db.deliveryLadderEntry.update({ where: { userId: user.id }, data: {
      state: "rated", rankedVersionId: active.id, rankedRating: 1500, rankedScore: 1250, rankedDeviation: 250,
    } });
    const submit = (id: string) => agent + "/drafts/" + id + "/submit";
    await request(submit(fresh.id), 401, { cookie: alice, body: { sourceDigest: fresh.sourceDigest } });
    await request(submit(fresh.id), 403, { token: capable.secret, body: { sourceDigest: fresh.sourceDigest } });
    await request(submit(fresh.id), 404, { token: ranked.secret, body: { sourceDigest: fresh.sourceDigest } });
    const stale = await json(agent + "/drafts", 201, { token: ranked.secret, body: { ...draftBody, name: "Stale draft" } });
    const expired = await json(agent + "/drafts", 201, { token: ranked.secret, body: { ...draftBody, name: "Expired draft" } });
    await db.agentDeliveryDraft.update({ where: { id: expired.id }, data: { expiresAt: new Date(0) } });
    await request(submit(expired.id), 410, { token: ranked.secret, body: { sourceDigest: expired.sourceDigest } });
    submissionMcp = new Client({ name: "ojp-agent-submit-test", version: "1.0.0" });
    await submissionMcp.connect(new StdioClientTransport({
      command: process.execPath, args: ["scripts/ojp-agent.mjs", "mcp"], env: connect(ranked.secret),
    }));
    const registration = toolData(await submissionMcp.callTool({ name: "get_game" })).registration;
    assert.deepEqual(registration, { canPrepareDraft: true, canSubmit: true, requiresCompletedTrial: true });
    assert.deepEqual(toolData(await mcp.callTool({ name: "get_game" })).registration,
      { canPrepareDraft: true, canSubmit: false, requiresCompletedTrial: true });
    const direct = toolData(await submissionMcp.callTool({ name: "prepare_registration",
      arguments: { ...draftBody, name: "MCP courier" } }));
    const directId = String(direct.id), directDigest = String(direct.sourceDigest);
    await request(submit(directId), 404, { token: otherRanked.secret, body: { sourceDigest: directDigest } });
    await request(submit(directId), 409, { token: ranked.secret, body: { sourceDigest: "0".repeat(64) } });
    const directResults = await Promise.all([
      submissionMcp.callTool({ name: "submit_registration", arguments: { draftId: directId, sourceDigest: directDigest } }).then(toolData),
      json(submit(directId), 200, { token: ranked.secret, body: { sourceDigest: directDigest } }),
    ]);
    assert.equal(directResults[0].versionId, directResults[1].versionId);
    assert.notEqual(directResults[0].versionId, active.id);
    const newVersion = await db.deliveryBotVersion.findFirstOrThrow({ where: { userId: user.id, validUntil: null } });
    assert.equal(newVersion.id, directResults[0].versionId);
    assert.equal(newVersion.name, "MCP courier");
    assert.equal(newVersion.sourceCode, bots.greedy.sourceCode);
    assert.equal(await db.deliveryBotVersion.count({ where: { userId: user.id } }), 3);
    const entry = await db.deliveryLadderEntry.findUniqueOrThrow({ where: { userId: user.id } });
    assert.equal(entry.activeVersionId, newVersion.id);
    assert.equal(entry.state, "pending");
    const waitingStatus = await toolFor(submissionMcp, "get_registration", { versionId: newVersion.id });
    assert.equal(waitingStatus.status, "pending");
    assert.equal((waitingStatus.baseline as { rating: number }).rating, 1500);
    assert.equal(waitingStatus.delta, null);
    await db.deliveryLadderEntry.update({ where: { userId: user.id }, data: {
      state: "rated", rankedVersionId: newVersion.id, rankedRating: 1540, rankedScore: 1340, rankedDeviation: 200, sets: 6,
    } });
    const ratedStatus = await toolFor(submissionMcp, "get_registration", { versionId: newVersion.id });
    assert.equal(ratedStatus.status, "rated");
    assert.equal((ratedStatus.delta as { rating: number }).rating, 40);
    await request(toolsPath + "get_registration", 404, { token: other.secret, body: { versionId: newVersion.id } });
    assert.equal((await db.agentDeliveryDraft.findUniqueOrThrow({ where: { id: directId } })).sourceCode, null);
    await request(submit(stale.id), 409, { token: ranked.secret, body: { sourceDigest: stale.sourceDigest } });
    const revokedDraft = await json(agent + "/drafts", 201, { token: ranked.secret, body: { ...draftBody, name: "Revoked draft" } });
    await request(browser + "/tokens/" + ranked.token.id + "/revoke", 200, { cookie: alice, body: {} });
    await request(submit(revokedDraft.id), 401, { token: ranked.secret, body: { sourceDigest: revokedDraft.sourceDigest } });
    await request(submit(directId), 401, { token: ranked.secret, body: { sourceDigest: directDigest } });

    await db.deliveryMatch.update({ where: { id: trialId }, data: { createdAt: new Date(0) } });
    const scenarios = [{ map: "short", seed: 783, flipped: false }, { map: "short", seed: 783, flipped: true }];
    const comparisonArgs = { baseline: bots.wait, candidate: bots.greedy, requestKey: randomUUID(), scenarios };
    const deliveryCompare = await toolFor(mcp, "compare_delivery", comparisonArgs);
    assert.deepEqual(deliveryCompare.scenarios, scenarios);
    const options = { comparisonId: deliveryCompare.comparisonId };
    assert.equal((await toolFor(mcp, "compare_delivery", comparisonArgs)).comparisonId, options.comparisonId);
    await request(toolsPath + "compare_delivery", 409, { token: capable.secret, key: comparisonArgs.requestKey,
      body: { baseline: bots.wait, candidate: bots.greedy, scenarios: [{ seed: 88 }] } });
    await request(toolsPath + "compare_delivery", 400, { token: capable.secret, key: randomUUID(),
      body: { ...comparisonArgs, scenarios: [{ seed: 3 }, { seed: 3 }] } });
    await request(toolsPath + "get_delivery_comparison", 404, { token: other.secret, body: options });
    const compared = await until(() => toolFor(mcp!, "get_delivery_comparison", options), r => r.status === "completed");
    assert.equal(compared.total, 4);
    assert.equal(compared.comparedScenarios, 2);
    assert.equal(compared.ranked, false);
    assert.deepEqual((compared.games as typeof scenarios).map(({ map, seed, flipped }) => ({ map, seed, flipped })), scenarios);
    const comparisons = compared.games as { baseline: { matchId: string }; candidate: { matchId: string } }[];
    for (const pair of comparisons) {
      const matches = await db.deliveryMatch.findMany({ where: { id: { in: [pair.baseline.matchId, pair.candidate.matchId] } } });
      assert.equal(matches.length, 2);
      assert.deepEqual(matches.map(x => [x.rules, x.seed, x.flipped, x.ownerId, x.evaluationId]),
        Array(2).fill([matches[0].rules, matches[0].seed, matches[0].flipped, user.id, null]));
    }

    await db.deliveryLadderEntry.update({where:{userId:opponentUser.id},data:{state:"rated",rankedVersionId:replacement.id,rankedName:replacement.name}});
    await social(alice,"invite","",200,{players:[opponentUser.id]});
    const room=await db.socialRoom.findFirstOrThrow({where:{host:user.id}});
    await social(charlie,"accept",room.id,404);
    await social(bob,"accept",room.id);
    await social(bob,"accept",room.id,404);
    const games=await db.socialGame.findMany({where:{roomId:room.id}});
    assert.equal(games.length,1);
    const replayPath="/games/delivery/matches/"+games[0].id;
    await request(replayPath,404);
    await request(replayPath,404,{cookie:charlie});
    await until(async()=>({status:(await db.deliveryMatch.findUniqueOrThrow({where:{id:games[0].id}})).status}),r=>r.status==="completed");
    await request(replayPath,200,{cookie:bob});
    await request("/friends",200,{cookie:alice});
    const third=await json(gamePath,201,{cookie:charlie,body:{action:"register",name:"Third",...bots.wait}});
    await db.deliveryLadderEntry.update({where:{userId:browserUser.id},data:{state:"rated",rankedVersionId:third.id,rankedName:third.name}});
    await social(alice,"follow",browserUser.id);
    await social(charlie,"follow",user.id);
    await social(alice,"invite","",200,{players:[opponentUser.id,browserUser.id]});
    const tournament=await db.socialRoom.findFirstOrThrow({where:{host:user.id,status:"pending"}});
    await social(bob,"accept",tournament.id);
    assert.equal(await db.socialGame.count({where:{roomId:tournament.id}}),0);
    await social(charlie,"accept",tournament.id);
    const fixtures=await db.socialGame.findMany({where:{roomId:tournament.id}});
    assert.equal(fixtures.length,3);
    await until(async()=>({count:await db.deliveryMatch.count({where:{id:{in:fixtures.map(f=>f.id)},status:"completed",evaluationId:null}})}),r=>r.count===3);
    await social(alice,"unfollow",browserUser.id);
    await social(alice,"mute",opponentUser.id);
    await social(alice,"block",opponentUser.id);
    await request(replayPath,404,{cookie:bob});
    await social(bob,"follow",user.id,403);
    assert.equal(await db.socialEdge.count({where:{kind:"follow",actor:{in:[user.id,opponentUser.id]}}}),0);
    await social(alice,"unblock",opponentUser.id);
    const taskAccess = await json(browser + "/tokens", 201, { cookie: alice, body: { label: "Practice", allowDrafts: false,
      practiceSubmit: true, practiceCompare: true } });
    const readAccess = await json(browser + "/tokens", 201, { cookie: bob, body: { label: "Read practice", allowDrafts: false,
      practiceRead: true } });
    practiceMcp = new Client({ name: "ojp-agent-practice-test", version: "1.0.0" });
    await practiceMcp.connect(new StdioClientTransport({ command: process.execPath,
      args: ["scripts/ojp-agent.mjs", "mcp"], env: connect(taskAccess.secret) }));
    const fixture = (visibility: string, slug: string) => ({
      title: "Agent practice fixture", slug: slug + "-" + suffix, visibility, timeLimitMs: 1000, memoryLimitMb: 128,
      statementMarkdown: "Print twice the given integer.", inputDescription: "An integer", outputDescription: "Twice the integer",
    });
    const practice = (await json("/api/problems", 201, { cookie: admin, body: fixture("public", "agent-public") })).problem;
    const privateProblem = (await json("/api/problems", 201, { cookie: admin, body: fixture("private", "agent-private") })).problem;
    const zip = new AdmZip();
    zip.addFile("statement.md", Buffer.from("Print twice the given integer."));
    zip.addFile("config.json", Buffer.from(JSON.stringify({
      timeLimitMs: 1000, memoryLimitMb: 128, groups: ["hidden-agent-fixture"],
    })));
    zip.addFile("tests/hidden-agent-fixture/1.in", Buffer.from("731835\n"));
    zip.addFile("tests/hidden-agent-fixture/1.out", Buffer.from("1463670\n"));
    zip.addFile("samples/1.in", Buffer.from("4\n"));
    zip.addFile("samples/1.out", Buffer.from("8\n"));
    await upload(practice.id, zip.toBuffer());
    const problemPublic = await toolFor(practiceMcp, "get_practice_problem", { problemId: practice.id });
    assert.equal(problemPublic.sampleCount, 1);
    assert.match(JSON.stringify(problemPublic), /"input":"4\\n"/);
    assert.ok(!JSON.stringify(problemPublic).includes("731835"));
    await request(toolsPath + "get_practice_problem", 403, { token: basic.secret, body: { problemId: practice.id } });
    await request(toolsPath + "get_practice_problem", 404, { token: taskAccess.secret, body: { problemId: privateProblem.id } });
    const reserved = (await json("/api/problems", 201, { cookie: admin, body: fixture("public", "agent-reserved") })).problem;
    await json("/api/contests", 201, { cookie: admin, body: {
      title: "Scheduled contest fixture", slug: "agent-scheduled-" + suffix, visibility: "private",
      startAt: new Date(Date.now() + 300000).toISOString(), endAt: new Date(Date.now() + 600000).toISOString(),
      problems: [{ problemId: reserved.id, label: "A", score: 100, orderIndex: 0 }],
    } });
    await request(toolsPath + "get_practice_problem", 404, { token: taskAccess.secret, body: { problemId: reserved.id } });
    const submission = { problemId: practice.id, language: "python", sourceCode: "print(int(input())*2)\n" };
    await request(toolsPath + "submit_practice", 403, { token: readAccess.secret, key: randomUUID(), body: submission });
    await request(toolsPath + "submit_practice", 404, { token: taskAccess.secret, key: randomUUID(),
      body: { ...submission, problemId: reserved.id } });
    await request(toolsPath + "submit_practice", 400, { token: taskAccess.secret, key: randomUUID(),
      body: { ...submission, contestId: "c6000" } });
    const attempt = { ...submission, requestKey: randomUUID() };
    const results = await Promise.all([toolFor(practiceMcp, "submit_practice", attempt), toolFor(practiceMcp, "submit_practice", attempt)]);
    assert.equal(results[0].submissionId, results[1].submissionId);
    const submissionLookup = { submissionId: results[0].submissionId };
    await request(toolsPath + "get_practice_submission", 404, { token: readAccess.secret, body: submissionLookup });
    const judged = await until(() => toolFor(practiceMcp!, "get_practice_submission", submissionLookup), r => Boolean(r.judgedAt));
    assert.equal(judged.status, "accepted");
    assert.ok(!JSON.stringify(judged).includes("hidden-agent-fixture") && !JSON.stringify(judged).includes(submission.sourceCode));
    assert.equal(await db.judgeJob.count({ where: { submissionId: String(results[0].submissionId) } }), 1);
    const numeric = createHeuristicExample("knapsack", { provisional: 2, system: 2 });
    const hp = (await json("/api/problems", 201, { cookie: admin,
      body: { ...numeric.settings, visibility: "public", slug: "agent-heuristic-" + suffix } })).problem;
    await upload(hp.id, numeric.zip);
    const heuristicArgs = { problemId: hp.id, sampleIndices: [1, 2], requestKey: randomUUID(),
      baseline: { language: "python", sourceCode: numeric.solutions.baseline },
      candidate: { language: "python", sourceCode: numeric.solutions.optimal } };
    const comparison = await toolFor(practiceMcp, "compare_heuristic", heuristicArgs);
    const heuristicLookup = { comparisonId: comparison.comparisonId };
    assert.equal((await toolFor(practiceMcp, "compare_heuristic", heuristicArgs)).comparisonId, comparison.comparisonId);
    await request(toolsPath + "get_heuristic_comparison", 403, { token: readAccess.secret, body: heuristicLookup });
    const scored = await until(() => toolFor(practiceMcp!, "get_heuristic_comparison", heuristicLookup),
      r => r.status === "completed" || r.status === "failed");
    assert.equal(scored.status, "completed");
    const scores = scored.result as { pairedSamples: number; cases: { sampleIndex: number; outcome: string }[] };
    assert.equal(scores.pairedSamples, 2);
    assert.deepEqual(scores.cases.map(row => [row.sampleIndex, row.outcome]), [[1, "better"], [2, "better"]]);
    assert.equal(await db.heuristicRun.count({ where: { problemId: hp.id } }), 0);
    assert.equal((await db.packageJob.findUniqueOrThrow({ where: { id: String(comparison.comparisonId) } })).sourceCode, null);

    const pending = await json(agent + "/drafts", 201, { token: capable.secret, body: draftBody });
    await request(browser + "/tokens/" + capable.token.id + "/revoke", 200, { cookie: alice, body: {} });
    await request(agent + "/game", 401, { token: capable.secret });
    await request(confirm(pending.id), 410, { cookie: alice, body: { sourceDigest: pending.sourceDigest } });
    await json(gamePath, 200, { cookie: bob, body: { action: "trial-consent", enabled: true } });
    await db.deliveryLadderEntry.update({ where: { userId: opponentUser.id },
      data: { state: "rated", rankedVersionId: replacement.id, rankedName: replacement.name } });
    await request(agent + "/trials", 404, { token: basic.secret, key: randomUUID(), body: targetedSource });
    assert.ok((await json(opponentPath, 200, { token: basic.secret })).opponents.some(
      (item: { opponentVersionId: string }) => item.opponentVersionId === replacement.id));
    await request("/api/admin/users/" + opponentUser.id + "/freeze", 200, {
      cookie: admin, body: { reason: "Opponent status test" },
    });
    await request(submit(directId), 403, { token: otherRanked.secret, body: { sourceDigest: directDigest } });
    await request(agent + "/trials", 404, { token: basic.secret, key: randomUUID(),
      body: { ...bots.greedy, opponentVersionId: replacement.id } });
    assert.ok(!(await json(opponentPath, 200, { token: basic.secret })).opponents.some(
      (item: { opponentVersionId: string }) => item.opponentVersionId === replacement.id));
    await db.agentAccessToken.update({ where: { id: other.token.id }, data: { expiresAt: new Date(0) } });
    await request(agent + "/game", 401, { token: other.secret });
    await request("/api/admin/users/" + user.id + "/freeze", 200, { cookie: admin, body: { reason: "Agent token status test" } });
    await request(agent + "/game", 403, { token: basic.secret });
  } catch (error) {
    if (log) console.error(log);
    throw error;
  } finally {
    if (practiceMcp) await practiceMcp.close();
    if (submissionMcp) await submissionMcp.close();
    if (mcp) await mcp.close();
    worker?.kill("SIGTERM");
    await db.$disconnect();
  }
});
