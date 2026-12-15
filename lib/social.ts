import { randomUUID, randomInt } from "node:crypto";
import { prisma } from "./db/prisma";
import { graph, permits, type Graph } from "./social-graph";
import { deliveryEnabled, withDeliveryLock } from "./delivery-store";
import { deliveryRulesForMap } from "./delivery-game";
import {
  findUser,
  getContestStatus,
  listContestsForListView,
  listPublicProblems,
  listSubmissionsForViewer,
  HttpError,
} from "./store";

const day = 86400000;
export function activityDays(now = Date.now()) {
  return Array.from({ length: 364 }, (_, i) =>
    new Date(now + 32400000 - (363 - i) * day).toISOString().slice(0, 10),
  );
}
export const noticeKinds = [
  "follow",
  "mutual",
  "problem",
  "contest",
  "reminder",
  "passed",
  "invite",
  "accepted",
  "best",
] as const;
const visibility = ["public", "followers", "mutual", "private"];
export function active(id: string) {
  return findUser(id)?.status === "active";
}
export async function socialAction(id: string, body: Record<string, unknown>) {
  const { action, target } = body;
  const invalid = () => new HttpError("Invalid social request", 400);
  return withDeliveryLock(async (tx) => {
    if (!active(id)) throw new HttpError("User account is not active", 403);
    if (action === "read") {
      const readAt = new Date();
      await tx.socialPreference.upsert({
        where: { userId: id },
        create: { userId: id, readAt },
        update: { readAt },
      });
      return;
    }
    if (action === "settings") {
      const { lists, activity, invites, disabled } = body;
      if (
        typeof lists !== "string" ||
        typeof activity !== "string" ||
        typeof invites !== "string" ||
        ![lists, activity, invites].every((v) => visibility.includes(v)) ||
        !Array.isArray(disabled) ||
        disabled.length > noticeKinds.length ||
        disabled.some((k) => !noticeKinds.includes(k))
      )
        throw invalid();
      const data = { lists, activity, invites, disabled, showHandle: body.showHandle === true };
      await tx.socialPreference.upsert({
        where: { userId: id },
        create: { userId: id, ...data },
        update: data,
      });
      return;
    }
    if (action === "invite" || action === "accept" || action === "decline") {
      if (!deliveryEnabled()) throw invalid();
      if (action === "invite") {
        const others = body.players;
        if (
          !Array.isArray(others) ||
          !others.length ||
          others.length > 3 ||
          others.some((v) => typeof v !== "string" || !active(v)) ||
          new Set([...others, id]).size !== others.length + 1
        )
          throw invalid();
        const players: string[] = [id, ...others];
        const host = await graph(id, tx);
        for (const other of others) {
          const g = await graph(other, tx);
          if (
            !host.following.has(other) ||
            !permits(g, id, "invites") ||
            players.some((p) => g.blocked.has(p)) ||
            (others.length > 1 && !host.mutual.has(other))
          )
            throw new HttpError("Invitation unavailable", 403);
        }
        const recent = await tx.socialRoom.count({
          where: {
            host: id,
            createdAt: { gte: new Date(Date.now() - 3600000) },
          },
        });
        if (recent >= 6) throw new HttpError("Invitation limit reached", 429);
        const bots = await tx.deliveryLadderEntry.findMany({
          where: {
            userId: { in: players },
            state: "rated",
            activeVersionId: { not: null },
          },
          select: { userId: true, activeVersionId: true },
        });
        if (bots.length !== players.length)
          throw new HttpError("All players need rated bots", 409);
        await tx.socialRoom.create({
          data: {
            id: randomUUID(),
            host: id,
            players,
            accepted: [id],
            status: "pending",
            versions: Object.fromEntries(
              bots.map((b) => [b.userId, b.activeVersionId]),
            ),
          },
        });
        return;
      }
      if (typeof target !== "string") throw invalid();
      const room = await tx.socialRoom.findFirst({
        where: {
          id: target,
          players: { has: id },
          status: "pending",
          createdAt: { gt: new Date(Date.now() - day) },
        },
      });
      if (!room) throw new HttpError("Invitation unavailable", 404);
      if (action === "decline") {
        await tx.socialRoom.update({
          where: { id: target },
          data: { status: "cancelled" },
        });
        return;
      }
      if (room.accepted.includes(id)) return;
      const accepted = [...room.accepted, id];
      const ready = accepted.length === room.players.length;
      const versions = room.versions as Record<string, string>;
      if (ready) {
        const host = await graph(room.host, tx);
        for (const player of room.players) {
          const g = await graph(player, tx);
          if (
            !active(player) ||
            room.players.some((p) => g.blocked.has(p)) ||
            (player !== room.host &&
              (!permits(g, room.host, "invites") ||
                !host.following.has(player) ||
                (room.players.length > 2 && !host.mutual.has(player))))
          )
            throw new HttpError("Invitation unavailable", 403);
          const bot = await tx.deliveryLadderEntry.findUnique({
            where: { userId: player },
          });
          if (
            !bot ||
            bot.state !== "rated" ||
            bot.activeVersionId !== versions[player]
          )
            throw new HttpError("Bot version changed", 409);
        }
        const games = room.players.flatMap((a, i) =>
          room.players
            .slice(i + 1)
            .map((b) => ({ id: randomUUID(), roomId: room.id, a, b })),
        );
        const busy = await tx.deliveryMatch.count({
          where: { evaluationId: null, status: { in: ["queued", "running"] } },
        });
        if (busy + games.length > 8)
          throw new HttpError("Delivery trial queue is full", 429);
        const seed = randomInt(0, 2147483647);
        await tx.socialGame.createMany({ data: games });
        await tx.deliveryMatch.createMany({
          data: games.map((game, ordinal) => ({
            id: game.id,
            ordinal,
            versionA: versions[game.a],
            versionB: versions[game.b],
            seed,
            rules: deliveryRulesForMap("short"),
            flipped: !!randomInt(2),
            status: "queued",
          })),
        });
      }
      await tx.socialRoom.update({
        where: { id: target },
        data: { accepted, status: ready ? "playing" : "pending" },
      });
      return;
    }
    if (
      typeof target !== "string" ||
      !active(target) ||
      id === target ||
      typeof action !== "string" ||
      !["follow", "unfollow", "mute", "unmute", "block", "unblock"].includes(
        action,
      )
    )
      throw invalid();
    const g = await graph(id, tx);
    if (action.startsWith("un")) {
      await tx.socialEdge.deleteMany({
        where: { actor: id, target, kind: action.slice(2) },
      });
      return;
    }
    if (action !== "block" && g.blocked.has(target))
      throw new HttpError("Relationship unavailable", 403);
    if (action === "block") {
      await tx.socialEdge.deleteMany({
        where: {
          kind: "follow",
          OR: [
            { actor: id, target },
            { actor: target, target: id },
          ],
        },
      });
      await tx.socialRoom.updateMany({
        where: { players: { hasEvery: [id, target] }, status: "pending" },
        data: { status: "cancelled" },
      });
    }
    const edge = { actor: id, target, kind: action };
    await tx.socialEdge.upsert({
      where: { actor_target_kind: edge },
      create: edge,
      update: {},
    });
  });
}

export async function roomsFor(g: Graph) {
  const rooms = await prisma.socialRoom.findMany({
    where: {
      players: { has: g.id },
      OR: [
        { status: "pending", createdAt: { gt: new Date(Date.now() - day) } },
        { status: "playing" },
      ],
    },
    include: { games: true },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const visible = rooms.filter((room) =>
    room.players.every((p) => active(p) && !g.blocked.has(p)),
  );
  const ids = visible.flatMap((room) => room.games.map((game) => game.id));
  const results = ids.length
    ? await prisma.$queryRaw<
        { id: string; status: string; winner: string | null }[]
      >`
    SELECT id,status,result->>'winner' AS winner FROM "DeliveryMatch" WHERE id=ANY(${ids}::text[])`
    : [];
  const byId = new Map(results.map((row) => [row.id, row]));
  return visible.map((room) => ({
    ...room,
    games: room.games.map((game) => ({ ...game, ...byId.get(game.id) })),
  }));
}

export function publicActivity(ids: Set<string>) {
  const problems = listPublicProblems();
  const byId = new Map(problems.map((p) => [p.id, p]));
  const contests = listContestsForListView("guest").filter(
    (c) => c.visibility === "public",
  );
  const finished = new Set(
    contests.filter((c) => getContestStatus(c) === "ended").map((c) => c.id),
  );
  const submissions = ids.size
    ? listSubmissionsForViewer("guest").filter(
        (s) =>
          ids.has(s.userId) &&
          byId.has(s.problemId) &&
          !s.virtualParticipationId &&
          (!s.contestId || finished.has(s.contestId)),
      )
    : [];
  return { problems, byId, contests, submissions };
}

export type FeedEvent = {
  at: number;
  actor: string;
  kind: (typeof noticeKinds)[number];
  href: string;
  title: string;
};
export async function socialFeed(g: Graph, notifications = false) {
  const events: FeedEvent[] = [];
  const allowed = (actor: string) =>
    active(actor) && !g.blocked.has(actor) && !g.muted.has(actor);
  const since = new Map(
    g.edges
      .filter((e) => e.actor === g.id && e.kind === "follow")
      .map((e) => [e.target, +e.createdAt]),
  );
  const ids = [...g.following].filter(allowed);
  const preferences = await prisma.socialPreference.findMany({
    where: { userId: { in: ids } },
  });
  const visible = new Set(
    ids.filter((id) => {
      const v = preferences.find((p) => p.userId === id)?.activity ?? "public";
      return (
        v === "public" ||
        v === "followers" ||
        (v === "mutual" && g.mutual.has(id))
      );
    }),
  );
  const { problems, byId, contests, submissions } = publicActivity(visible);
  for (const p of problems)
    if (visible.has(p.authorId))
      events.push({
        at: Date.parse(p.createdAt),
        actor: p.authorId,
        kind: "problem",
        href: "/problems/" + p.id,
        title: p.title,
      });
  for (const c of contests) {
    if (visible.has(c.organizerId))
      events.push({
        at: Date.parse(c.createdAt),
        actor: c.organizerId,
        kind: "contest",
        href: "/contests/" + c.id,
        title: c.title,
      });
    const reminder = Date.parse(c.startAt) - 15 * 60000;
    if (
      notifications &&
      c.participantUserIds.includes(g.id) &&
      reminder <= Date.now() &&
      Date.now() < Date.parse(c.startAt)
    )
      events.push({
        at: reminder,
        actor: g.id,
        kind: "reminder",
        href: "/contests/" + c.id,
        title: c.title,
      });
  }
  const solved = new Set<string>();
  const numeric = submissions
    .filter((s) => s.heuristic && s.status === "accepted")
    .map((s) => s.id);
  const runs = [];
  for (let start = 0; start < numeric.length; start += 500) {
    runs.push(
      ...(await prisma.heuristicRun.findMany({
        where: {
          submissionId: { in: numeric.slice(start, start + 500) },
          phase: "provisional",
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        distinct: ["submissionId"],
        select: {
          submissionId: true,
          revisionId: true,
          score: true,
          status: true,
        },
      })),
    );
  }
  const scores = new Map(runs.map((r) => [r.submissionId, r]));
  const best = new Map<string, NonNullable<(typeof runs)[number]["score"]>>();
  for (const s of submissions.reverse()) {
    if (s.status !== "accepted") continue;
    const p = byId.get(s.problemId)!;
    const key = s.userId + ":" + s.problemId;
    const run = scores.get(s.id);
    let record = false;
    if (run?.score && run.status === "completed" && p.heuristic) {
      const k = key + ":" + run.revisionId,
        old = best.get(k);
      if (
        !old ||
        (p.heuristic.direction === "maximize"
          ? run.score.gt(old)
          : run.score.lt(old))
      ) {
        best.set(k, run.score);
        record = !!old;
      }
    }
    if (solved.has(key) && !record) continue;
    solved.add(key);
    events.push({
      at: Date.parse(s.judgedAt ?? s.submittedAt),
      actor: s.userId,
      kind: record ? "best" : "accepted",
      title: p.title + (record ? " · " + run!.score!.toString() : ""),
      href: "/submissions/" + s.id,
    });
  }
  if (notifications) {
    for (const e of g.edges)
      if (e.kind === "follow" && e.target === g.id && allowed(e.actor)) {
        events.push({
          at: +e.createdAt,
          actor: e.actor,
          kind: "follow",
          href: "/users/" + e.actor,
          title: "",
        });
        if (g.mutual.has(e.actor))
          events.push({
            at: Math.max(+e.createdAt, since.get(e.actor)!),
            actor: e.actor,
            kind: "mutual",
            href: "/users/" + e.actor,
            title: "",
          });
      }
    const notices = await prisma.socialNotice.findMany({
      where: { recipient: g.id },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    for (const n of notices)
      if (
        visible.has(n.actor) &&
        +n.createdAt >= (since.get(n.actor) ?? Infinity)
      )
        events.push({
          at: +n.createdAt,
          actor: n.actor,
          kind: "passed",
          href: "/games/delivery",
          title: "",
        });
    const pending = await prisma.socialRoom.findMany({
      where: {
        players: { has: g.id },
        status: "pending",
        createdAt: { gt: new Date(Date.now() - day) },
      },
      select: { host: true, accepted: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    for (const room of pending)
      if (!room.accepted.includes(g.id) && allowed(room.host))
        events.push({
          at: +room.createdAt,
          actor: room.host,
          kind: "invite",
          href: "/friends",
          title: "",
        });
  }
  return events
    .filter(
      (e) =>
        !notifications ||
        (!g.preference.disabled.includes(e.kind) &&
          (!["accepted", "best", "problem", "contest"].includes(e.kind) ||
            e.at >= (since.get(e.actor) ?? Infinity))),
    )
    .sort((a, b) => b.at - a.at)
    .slice(0, 100);
}
