import { randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import { parseArgs } from "node:util";

const BYTES = 65536;
const API = "/api/agent/v1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const DECODER = () => new TextDecoder("utf-8", { fatal: true });

function assertUuid(value, label) {
  if (typeof value !== "string" || !UUID.test(value)) throw new Error(label + " must be a UUID");
  return value;
}

function sourceArgs(args) {
  if (typeof args.language !== "string" || !/^[a-z]+$/.test(args.language) || args.language.length > 20)
    throw new Error("A valid language is required");
  if (typeof args.sourceCode !== "string" || !args.sourceCode.trim() || args.sourceCode.includes("\0") ||
      Buffer.byteLength(args.sourceCode, "utf8") > BYTES) throw new Error("Source must be nonempty text up to 65536 bytes");
  return { language: args.language, sourceCode: args.sourceCode };
}

async function readBounded(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("OJP response is empty");
  const decoder = DECODER();
  let size = 0, text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 256 * 1024) {
        await reader.cancel().catch(() => undefined);
        throw new Error("OJP response is too large");
      }
      text += decoder.decode(value, { stream: true });
    }
    const body = JSON.parse(text + decoder.decode());
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid OJP response");
    return body;
  } finally { reader.releaseLock(); }
}

class AgentApiError extends Error {
  constructor(status, message, retryAfter) {
    super(message);
    this.status = status;
    if (retryAfter > 0) this.retryAfterSeconds = retryAfter;
  }
}

function clientFromEnvironment() {
  const origin = new URL(process.env.OJP_AGENT_URL || "https://ojp.kazu107.xyz");
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname);
  if (!(origin.protocol === "https:" || (loopback && origin.protocol === "http:")) ||
      origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash)
    throw new Error("OJP_AGENT_URL must be an HTTPS origin (HTTP is allowed only for loopback)");
  const token = process.env.OJP_AGENT_TOKEN;
  if (!/^ojp_agent_v1_[A-Za-z0-9_-]{43}$/.test(token ?? ""))
    throw new Error("Set OJP_AGENT_TOKEN to a valid OJP agent token");
  async function request(path, body, requestKey, namespace = "/delivery") {
    const headers = { Authorization: "Bearer " + token };
    if (body) headers["Content-Type"] = "application/json";
    if (requestKey) headers["Idempotency-Key"] = requestKey;
    const response = await fetch(new URL(API + namespace + path, origin), {
      method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined,
      redirect: "error", signal: AbortSignal.timeout(15000),
    });
    if (!response.headers.get("content-type")?.includes("application/json"))
      throw new AgentApiError(response.status, "OJP did not return a JSON API response", 0);
    const data = await readBounded(response);
    const retry = Number(response.headers.get("retry-after")) || 0;
    if (!response.ok) {
      const bodyMessage = typeof data.error === "string" ? data.error.slice(0, 200) : "OJP agent request failed";
      throw new AgentApiError(response.status, bodyMessage, retry);
    }
    if (retry > 0) data.retryAfterSeconds = retry;
    for (const key of ["reviewPath", "resultPath", "replayPath", "standingsPath", "problemPath", "submissionPath"]) {
      if (typeof data[key] !== "string" || !data[key].startsWith("/")) continue;
      const url = new URL(data[key], origin);
      if (url.origin === origin.origin) data[key.replace("Path", "Url")] = url.href;
    }
    return data;
  }
  function query(name, args = {}) {
    return request("/" + name, args, undefined, "/tools");
  }
  async function queue(name, body, value) {
    const requestKey = value === undefined ? randomUUID() : assertUuid(value, "Request key");
    return { ...await request("/" + name, body, requestKey, "/tools"), requestKey };
  }
  async function requireScenarioSupport(comparison = false) {
    const { trial } = await request("/game");
    if (!trial?.defaultScenario || (comparison && !trial.maxComparisonScenarios))
      throw new Error("This OJP server does not support custom delivery scenarios");
  }

  return {
    get_game: () => request("/game"),
    list_opponents: ({ after, following }) => {
      const params = new URLSearchParams();
      if (after !== undefined) params.set("after", assertUuid(after, "Opponent cursor"));
      if (following !== undefined && typeof following !== "boolean") throw new Error("following must be a boolean");
      if (following) params.set("following","1");
      return request("/opponents" + (params.size ? "?" + params : ""));
    },
    run_trial: async args => {
      const key = args.requestKey === undefined ? randomUUID() : assertUuid(args.requestKey, "Request key");
      const opponent = args.opponentVersionId === undefined ? undefined : assertUuid(args.opponentVersionId, "Opponent version ID");
      const submission = { ...sourceArgs(args), ...(opponent ? { opponentVersionId: opponent } : {}),
        ...(args.scenario === undefined ? {} : { scenario: args.scenario }) };
      if (args.scenario !== undefined) await requireScenarioSupport();
      const trial = await request("/trials", submission, key);
      if (opponent && trial.opponentVersionId !== opponent) throw new Error("OJP did not confirm the requested opponent");
      return { ...trial, requestKey: key };
    },
    get_trial: args => request("/trials/" + assertUuid(args.trialId, "Trial ID")),
    prepare_registration: args => {
      const trialId = assertUuid(args.trialId, "Trial ID");
      if (typeof args.name !== "string" || !args.name.trim() || args.name.length > 40) throw new Error("A bot name up to 40 characters is required");
      return request("/drafts", { ...sourceArgs(args), name: args.name, trialId });
    },
    submit_registration: args => {
      const draftId = assertUuid(args.draftId, "Draft ID");
      if (typeof args.sourceDigest !== "string" || !DIGEST.test(args.sourceDigest))
        throw new Error("Source digest must be the SHA-256 returned by prepare_registration");
      return request("/drafts/" + draftId + "/submit", { sourceDigest: args.sourceDigest });
    },
    get_registration: args => query("get_registration", args),
    list_following: args => query("list_following", args),
    get_replay: args => query("get_replay", args),
    get_delivery_comparison: args => query("get_delivery_comparison", args),
    compare_delivery: async args => {
      const submission = {
        baseline: sourceArgs(args.baseline ?? {}), candidate: sourceArgs(args.candidate ?? {}),
        ...(args.opponentVersionId === undefined ? {} : { opponentVersionId: assertUuid(args.opponentVersionId, "Opponent version ID") }),
        ...(args.scenarios === undefined ? {} : { scenarios: args.scenarios }),
      };
      if (args.scenarios !== undefined) await requireScenarioSupport(true);
      return queue("compare_delivery", submission, args.requestKey);
    },
    get_practice_problem: args => query("get_practice_problem", args),
    submit_practice: args => queue("submit_practice", { problemId: args.problemId, ...sourceArgs(args) }, args.requestKey),
    get_practice_submission: args => query("get_practice_submission", args),
    compare_heuristic: args => queue("compare_heuristic", {
      problemId: args.problemId, baseline: sourceArgs(args.baseline ?? {}), candidate: sourceArgs(args.candidate ?? {}),
      ...(args.sampleIndices === undefined ? {} : { sampleIndices: args.sampleIndices }),
    }, args.requestKey),
    get_heuristic_comparison: args => query("get_heuristic_comparison", args),
  };
}

const sourceSchema = {
  language: { type: "string", description: "OJP language ID from get_game" },
  sourceCode: { type: "string", maxLength: BYTES, description: "The code to test; do not include credentials" },
};
const trialId = { type: "string", format: "uuid", description: "ID returned by run_trial" };
const id = { type: "string", format: "uuid" };
const textId = { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" };
const source = { type: "object", properties: sourceSchema, required: ["language", "sourceCode"], additionalProperties: false };
const comparison = { baseline: source, candidate: source, requestKey: id };
const scenarioSchema = { type: "object", additionalProperties: false, properties: {
  map: { type: "string", enum: ["classic", "short", "long", "bottleneck"], description: "Defaults to classic." },
  seed: { type: "integer", minimum: 0, maximum: 2147483647, description: "Defaults to 11." },
  flipped: { type: "boolean", description: "Swap starts and initial pickup priority. Defaults to false." },
} };
function tool(name, description, properties, required, annotations) {
  return { name, description, inputSchema: { type: "object", properties, required, additionalProperties: false }, annotations };
}
const readOnly = { readOnlyHint: true, openWorldHint: true };
const queuedWrite = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };
const tools = [
  { name: "get_game", description: "Get Delivery Duel rules, protocol and starter code. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "list_opponents", description: "List published bots whose owners allow private unranked trials. Pass the next cursor as after to continue.",
    inputSchema: { type: "object", properties: { after: { type: "string", format: "uuid" },
      following: {type:"boolean",description:"Only include players you follow."} }, additionalProperties: false } },
  { name: "run_trial", description: "Queue a private unranked trial. If retrying the same request, reuse its requestKey.",
    inputSchema: { type: "object", properties: {
      ...sourceSchema, requestKey: { type: "string", format: "uuid" },
      opponentVersionId: { type: "string", format: "uuid", description: "From list_opponents. Omit to use the standard bot." },
      scenario: scenarioSchema,
    },
      required: ["language", "sourceCode"], additionalProperties: false } },
  { name: "get_trial", description: "Get your private trial status, results and replay. Wait before polling pending trials again.",
    inputSchema: { type: "object", properties: { trialId }, required: ["trialId"], additionalProperties: false } },
  { name: "prepare_registration", description: "Create a reviewable draft with exactly the tested code. Does not register the bot or change the ranking.",
    inputSchema: { type: "object", properties: { ...sourceSchema, trialId, name: { type: "string", maxLength: 40 } },
      required: ["trialId", "name", "language", "sourceCode"], additionalProperties: false } },
  { name: "submit_registration",
    description: "Register or replace your ranked Delivery Duel bot. Requires explicit submit permission and a draft made by the same token. Call only when the user asks to submit, not during practice.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    inputSchema: { type: "object", properties: {
      draftId: { type: "string", format: "uuid" },
      sourceDigest: { type: "string", pattern: "^[a-f0-9]{64}$", description: "Exact sourceDigest returned by prepare_registration" },
    }, required: ["draftId", "sourceDigest"], additionalProperties: false } },
  tool("list_following", "Read your own following list with explicit social read permission. Use next as after.", {after:textId}, [], readOnly),
  tool("get_registration", "Get your registered version, placement progress, standings and change from its prior published baseline.",
    { versionId: id }, [], readOnly),
  tool("get_replay", "Read up to 25 turns of an accessible Delivery Duel replay, including actions, scoring events and major score swings.",
    { matchId: id, fromTurn: { type: "integer", minimum: 0, maximum: 100 }, limit: { type: "integer", minimum: 1, maximum: 25 } },
    ["matchId"], readOnly),
  tool("compare_delivery", "Queue one game per bot for each of up to two matching scenarios. Non-ranked; reuse requestKey on retries.",
    { ...comparison, opponentVersionId: id,
      scenarios: { type: "array", minItems: 1, maxItems: 2, items: scenarioSchema } }, ["baseline", "candidate"], queuedWrite),
  tool("get_delivery_comparison", "Read pair-by-pair scores, margin change and replay IDs for your Delivery Duel comparison.",
    { comparisonId: id }, ["comparisonId"], readOnly),
  tool("get_practice_problem", "Read a public non-contest practice problem and its public samples. Oversized fields are null; use the browser URL for those.",
    { problemId: textId, sampleOffset: { type: "integer", minimum: 0, maximum: 4000 } }, ["problemId"], readOnly),
  tool("submit_practice", "Make an official judge submission to a public ordinary practice problem, never to a contest. Call only when asked to submit; reuse requestKey on retries.",
    { problemId: textId, ...sourceSchema, requestKey: id }, ["problemId", "language", "sourceCode"], queuedWrite),
  tool("get_practice_submission", "Get your practice verdict, score, time and memory, without judge case names or private case data.",
    { submissionId: textId }, ["submissionId"], readOnly),
  tool("compare_heuristic", "Compare two solutions on up to five published sample inputs using the same pinned numeric scorer. Does not submit or affect rankings.",
    { problemId: textId, ...comparison, sampleIndices: { type: "array", items: { type: "integer", minimum: 1 }, maxItems: 5, uniqueItems: true } },
    ["problemId", "baseline", "candidate"], queuedWrite),
  tool("get_heuristic_comparison", "Read per-sample score differences and changes for your public sample comparison.",
    { comparisonId: textId }, ["comparisonId"], readOnly),
];

function errorInfo(error) {
  return { error: error instanceof Error ? error.message : "OJP request failed",
    ...(error instanceof AgentApiError ? { status: error.status, retryAfterSeconds: error.retryAfterSeconds } : {}) };
}

async function startMcp(client) {
  const { Server } = await import("@modelcontextprotocol/sdk/server/index.js");
  const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
  const { ListToolsRequestSchema, CallToolRequestSchema } = await import("@modelcontextprotocol/sdk/types.js");
  const server = new Server({ name: "ojp-delivery", version: "1.0.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async request => {
    try {
      const tool = tools.find(tool => tool.name === request.params.name);
      if (!tool) throw new Error("Unknown OJP tool");
      const args = request.params.arguments ?? {};
      if (Object.keys(args).some(key => !Object.hasOwn(tool.inputSchema.properties, key)))
        throw new Error("Unexpected argument");
      const result = await client[tool.name](args);
      return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: JSON.stringify(errorInfo(error)) }] };
    }
  });
  await server.connect(new StdioServerTransport());
}

async function readSource(path) {
  const file = await open(path, "r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > BYTES) throw new Error("Source file must be a regular file up to 65536 bytes");
    const buffer = Buffer.alloc(BYTES + 1);
    let size = 0;
    while (size < buffer.length) {
      const chunk = await file.read(buffer, size, buffer.length - size, null);
      if (!chunk.bytesRead) break;
      size += chunk.bytesRead;
    }
    if (size > BYTES) throw new Error("Source file is too large");
    return DECODER().decode(buffer.subarray(0, size));
  } finally { await file.close(); }
}

const usage = `Usage: node scripts/ojp-agent.mjs <command>
  game
  opponents [after]
  trial <language> <file> [request-key] [--map <map>] [--seed <integer>] [--swap]
  trial-against <opponent-version-id> <language> <file> [request-key] [--map <map>] [--seed <integer>] [--swap]
  result <trial-id>
  draft <trial-id> <bot-name> <language> <file>
  submit <draft-id> <source-digest>
  mcp

Set OJP_AGENT_TOKEN in the environment. OJP_AGENT_URL defaults to https://ojp.kazu107.xyz.`;

async function runCliTrial(client, args, named) {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: {
    map: { type: "string" }, seed: { type: "string" }, swap: { type: "boolean" },
  } });
  const opponentVersionId = named ? positionals.shift() : undefined;
  if ((named && !opponentVersionId) || positionals.length < 2 || positionals.length > 3) throw new Error(usage);
  if (values.seed !== undefined && (!/^[0-9]{1,10}$/.test(values.seed) || Number(values.seed) > 2147483647))
    throw new Error("Seed must be an integer from 0 to 2147483647");
  const [language, file, requestKey] = positionals;
  const scenario = Object.keys(values).length ? {
    map: values.map, seed: values.seed === undefined ? undefined : Number(values.seed), flipped: values.swap,
  } : undefined;
  return client.run_trial({ opponentVersionId, language, sourceCode: await readSource(file), requestKey, scenario });
}

async function main([command, ...args]) {
  if (!command || command === "--help" || command === "help") { console.log(usage); return; }
  const client = clientFromEnvironment();
  if (command === "mcp" && !args.length) return startMcp(client);
  let result;
  if (command === "game" && !args.length) result = await client.get_game();
  else if (command === "opponents" && args.length <= 1) result = await client.list_opponents({ after: args[0] });
  else if (command === "trial" || command === "trial-against")
    result = await runCliTrial(client, args, command === "trial-against");
  else if (command === "result" && args.length === 1) result = await client.get_trial({ trialId: args[0] });
  else if (command === "draft" && args.length === 4)
    result = await client.prepare_registration({ trialId: args[0], name: args[1], language: args[2], sourceCode: await readSource(args[3]) });
  else if (command === "submit" && args.length === 2)
    result = await client.submit_registration({ draftId: args[0], sourceDigest: args[1] });
  else throw new Error(usage);
  console.log(JSON.stringify(result, null, 2));
}

main(process.argv.slice(2)).catch(error => {
  console.error(JSON.stringify(errorInfo(error)));
  process.exitCode = 1;
});
