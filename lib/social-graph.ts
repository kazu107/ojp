import type { Prisma } from "@prisma/client";
import { prisma } from "./db/prisma";

export const defaults = {
  showHandle: false,
  activity: "public",
  lists: "public",
  invites: "mutual",
  disabled: [] as string[],
  readAt: null,
};

export async function visibleHandles(ids?: string[]) {
  const rows = await prisma.socialPreference.findMany({
    where: { showHandle: true, ...(ids ? { userId: { in: ids } } : {}) },
    select: { userId: true },
  });
  return new Set(rows.map(row => row.userId));
}
export async function graph(id: string, db: Prisma.TransactionClient = prisma) {
  const edges = await db.socialEdge.findMany({
    where: { OR: [{ actor: id }, { target: id }] },
  });
  const blocked = new Set(
    edges
      .filter((e) => e.kind === "block")
      .map((e) => (e.actor === id ? e.target : e.actor)),
  );
  const outgoing = (kind: string) =>
    new Set(
      edges
        .filter((e) => e.kind === kind && e.actor === id)
        .map((e) => e.target),
    );
  const following = outgoing("follow");
  const followers = new Set(
    edges
      .filter((e) => e.kind === "follow" && e.target === id)
      .map((e) => e.actor),
  );
  const mutual = new Set(
    [...following].filter((other) => followers.has(other)),
  );
  const preference =
    (await db.socialPreference.findUnique({ where: { userId: id } })) ??
    defaults;
  return {
    id,
    blocked,
    following,
    followers,
    mutual,
    muted: outgoing("mute"),
    blocking: outgoing("block"),
    preference,
    edges,
  };
}
export type Graph = Awaited<ReturnType<typeof graph>>;
export function permits(
  owner: Graph,
  viewer: string,
  field: "lists" | "activity" | "invites",
) {
  if (owner.id === viewer) return true;
  if (owner.blocked.has(viewer)) return false;
  const mode = owner.preference[field];
  return (
    mode === "public" ||
    (mode === "followers" && owner.followers.has(viewer)) ||
    (mode === "mutual" && owner.mutual.has(viewer))
  );
}
export async function friendIds(id?: string) {
  if (!id) return [];
  const g = await graph(id);
  return [id, ...g.following].filter((uid) => !g.blocked.has(uid));
}
export function friendRanks<T extends { rank: number; userId: string }>(
  rows: T[],
  ids?: string[],
) {
  if (!ids) return rows;
  const allowed = new Set(ids);
  let last = -1,
    rank = 0;
  return rows
    .filter((row) => allowed.has(row.userId))
    .map((row, i) => {
      if (last !== row.rank) rank = i + 1;
      last = row.rank;
      return { ...row, rank: row.rank ? rank : 0 };
    });
}
