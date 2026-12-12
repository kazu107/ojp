import { mkdir, readFile, rename, writeFile, appendFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const HEALTH_URL = "https://ojp.kazu107.xyz/api/health/db";
const STATES = new Set(["up", "suspect", "down"]);
const MAX_HEALTH_BYTES = 8192;
const timeout = () => AbortSignal.timeout(8000);

export async function probeHealth(fetcher = fetch, now = Date.now()) {
  let response;
  try {
    const url = new URL(HEALTH_URL);
    url.searchParams.set("monitor_check", String(now));
    response = await fetcher(url.href, { redirect: "error", cache: "no-store", signal: timeout() });
  } catch {
    return { ok: false, reason: "接続に失敗、またはタイムアウトしました" };
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    return { ok: false, reason: `HTTP ${response.status}` };
  }
  const reader = response.body?.getReader();
  if (!reader) return { ok: false, reason: "ヘルスチェックに本文がありません" };
  const decoder = new TextDecoder();
  let size = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_HEALTH_BYTES) {
        await reader.cancel();
        return { ok: false, reason: "ヘルスチェックの応答が大きすぎます" };
      }
      body += decoder.decode(value, { stream: true });
    }
    if (JSON.parse(body + decoder.decode())?.ok === true) {
      return { ok: true };
    }
    return { ok: false, reason: "ヘルスチェックが ok: true を返しませんでした" };
  } catch {
    return { ok: false, reason: "有効なヘルスチェック応答を読み取れませんでした" };
  } finally {
    reader.releaseLock();
  }
}

export function transition(previous, healthy) {
  if (!STATES.has(previous)) throw new Error("Invalid monitor state");
  if (healthy) return { state: "up", alert: previous === "down" ? "recovered" : null };
  if (previous === "up") return { state: "suspect", alert: null };
  return { state: "down", alert: previous === "suspect" ? "outage" : null };
}

export function messageFor(kind, reason = "", date = new Date()) {
  const when = date.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", hour12: false }) + " JST";
  const lines = {
    outage: ["【OJP 障害】Web・DBの確認に2回連続で失敗しました。", `検知結果: ${reason}`],
    recovered: ["【OJP 復旧】Web・DBの応答が正常に戻りました。"],
    test: ["【OJP 通知テスト】Discordへの通知設定を確認しています。障害ではありません。"],
  };
  return { content: [...lines[kind], when, `<${HEALTH_URL}>`].join("\n"), allowed_mentions: { parse: [] } };
}

export async function sendDiscord(webhook, message, fetcher = fetch) {
  let endpoint;
  try { endpoint = new URL(webhook); }
  catch { throw new Error("DISCORD_WEBHOOK_URL is not a valid Discord webhook URL."); }
  if (endpoint.origin !== "https://discord.com" || endpoint.username || endpoint.password ||
      endpoint.search || endpoint.hash || !/^\/api\/(?:v10\/)?webhooks\/[0-9]+\/[A-Za-z0-9_.-]+$/.test(endpoint.pathname)) {
    throw new Error("DISCORD_WEBHOOK_URL must be a Discord text-channel webhook URL.");
  }
  endpoint.searchParams.set("wait", "true");
  let response;
  try {
    response = await fetcher(endpoint.href, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(message),
      signal: timeout(),
    });
  } catch {
    // Fetch and Discord error bodies may include the secret URL. Do not relay them.
    throw new Error("Discord webhook request failed or timed out.");
  }
  await response.body?.cancel().catch(() => {});
  if (!response.ok) throw new Error(`Discord rejected the webhook (HTTP ${response.status}).`);
}

async function readStatus(dir) {
  let value;
  try { value = await readFile(path.join(dir, "status"), "utf8"); }
  catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  const status = value.trim();
  if (!STATES.has(status)) throw new Error("Monitor state file is invalid.");
  return status;
}

export async function check({ dir, observe = probeHealth, notify }) {
  const previous = notify ? await readStatus(dir) : null;
  const observation = await observe();
  if (!notify) return { observation, changed: false, configured: false };
  const next = transition(previous ?? "up", observation.ok);
  if (next.alert) await notify(messageFor(next.alert, observation.reason));
  const changed = previous !== next.state;
  if (changed) {
    await mkdir(dir, { recursive: true });
    const pending = path.join(dir, "status.next");
    await writeFile(pending, next.state + "\n");
    await rename(pending, path.join(dir, "status"));
  }
  return { observation, changed, configured: true, ...next };
}

async function main() {
  const dir = process.argv[2];
  const mode = process.env.MONITOR_MODE ?? "check";
  const webhook = process.env.DISCORD_WEBHOOK_URL?.trim();
  if (mode === "test") {
    if (!webhook) throw new Error("Set the repository secret DISCORD_WEBHOOK_URL before running a notification test.");
    await sendDiscord(webhook, messageFor("test"));
    console.log("Discord accepted the test notification.");
    return;
  }
  if (mode !== "check" || !dir) throw new Error("Supply a monitor state directory and a valid mode.");
  const result = await check({ dir, notify: webhook ? (message) => sendDiscord(webhook, message) : undefined });
  const health = result.observation.ok ? "up" : "down";
  console.log(result.observation.ok ? "OJP health check is up." : `OJP health check failed: ${result.observation.reason}`);
  if (!result.configured) console.log("Discord notifications disabled: repository secret DISCORD_WEBHOOK_URL is not set.");
  if (result.alert) console.log(`Discord notification delivered: ${result.alert}.`);
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, `health=${health}\nstate_changed=${result.changed}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
