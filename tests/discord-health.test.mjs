import assert from "node:assert/strict";
import { mkdtemp, readFile, unlink, rmdir, access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { HEALTH_URL, check, messageFor, probeHealth, sendDiscord, transition } from "../ops/monitor/discord-health.mjs";

const webhook = "https://discord.com/api/webhooks/123456789012345678/mock-token";
const up = () => ({ ok: true });
const down = () => ({ ok: false, reason: "HTTP 503" });

async function stateDirectory(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ojp-monitor-"));
  t.after(async () => {
    await unlink(path.join(dir, "status")).catch(error => { if (error.code !== "ENOENT") throw error; });
    await rmdir(dir);
  });
  return dir;
}

test("the health probe requires a successful bounded JSON health response", async () => {
  assert.deepEqual(await probeHealth((url, options) => {
    assert.equal(url, HEALTH_URL + "?monitor_check=123");
    assert.equal(options.cache, "no-store");
    assert.equal(options.redirect, "error");
    return Response.json({ ok: true });
  }, 123), { ok: true });
  assert.deepEqual(await probeHealth(() => new Response("down", { status: 503 })), down());
  const invalid = [Response.json({ ok: false }), Response.json({ ok: "true" }), new Response("<html>wrong origin</html>"),
    new Response('{"ok":true,"pad":"' + "x".repeat(9000) + '"}')];
  for (const reply of invalid) assert.equal((await probeHealth(() => reply)).ok, false);
  assert.equal((await probeHealth(() => { throw new Error("unsafe response detail"); })).ok, false);
});

test("one failed check is not an incident", () => {
  assert.deepEqual(transition("up", false), { state: "suspect", alert: null });
  assert.deepEqual(transition("suspect", true), { state: "up", alert: null });
});

test("an outage and a recovery are each sent once", async t => {
  const dir = await stateDirectory(t);
  const messages = [];
  const notify = message => messages.push(message);
  const first = await check({ dir, observe: down, notify });
  assert.equal(first.state, "suspect");
  assert.equal(messages.length, 0);
  assert.equal((await check({ dir, observe: down, notify })).alert, "outage");
  assert.equal((await check({ dir, observe: down, notify })).changed, false);
  assert.equal((await check({ dir, observe: up, notify })).alert, "recovered");
  assert.equal((await check({ dir, observe: up, notify })).changed, false);
  assert.deepEqual(messages.map(({ content }) => content.split("\n")[0].slice(0, 8)), ["【OJP 障害】", "【OJP 復旧】"]);
  assert.equal(await readFile(path.join(dir, "status"), "utf8"), "up\n");
});

test("an unconfirmed Discord alert leaves the previous notification state for retry", async t => {
  const dir = await stateDirectory(t);
  await check({ dir, observe: down, notify: () => { throw new Error("not needed yet"); } });
  await assert.rejects(() => check({ dir, observe: down, notify: async () => { throw new Error("delivery failed"); } }));
  assert.equal(await readFile(path.join(dir, "status"), "utf8"), "suspect\n");
  assert.equal((await check({ dir, observe: down, notify: async () => {} })).alert, "outage");
});

test("missing secrets don't persist state or consume the first alert", async t => {
  const dir = await stateDirectory(t);
  const result = await check({ dir, observe: down });
  assert.equal(result.configured, false);
  assert.equal(result.changed, false);
  await assert.rejects(access(path.join(dir, "status")), { code: "ENOENT" });
});

test("Discord waits for acknowledgement, sends no mentions, and never follows redirects", async () => {
  const message = messageFor("test", "", new Date("2026-12-13T00:00:00Z"));
  await sendDiscord(webhook, message, async (url, options) => {
    assert.equal(url, webhook + "?wait=true");
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.deepEqual(JSON.parse(options.body).allowed_mentions, { parse: [] });
    assert.match(JSON.parse(options.body).content, /通知テスト/);
    return Response.json({ id: "test" });
  });
});

test("invalid endpoints and request errors don't expose a secret or response body", async () => {
  for (const url of ["http://discord.com/api/webhooks/1/secret", "https://example.com/api/webhooks/1/secret",
    webhook + "?wait=false", webhook + "/github"]) {
    await assert.rejects(sendDiscord(url, messageFor("test"), () => assert.fail("Unexpected HTTP request")), /must be a Discord/);
  }
  await assert.rejects(sendDiscord(webhook, messageFor("test"), () => { throw new Error(webhook); }),
    { message: "Discord webhook request failed or timed out." });
  await assert.rejects(sendDiscord(webhook, messageFor("test"), () => new Response(webhook, { status: 403 })),
    { message: "Discord rejected the webhook (HTTP 403)." });
});
