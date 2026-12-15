import { Prisma } from "@prisma/client";
import { prisma } from "./db/prisma";
import { deliveryLadderEnabled } from "./delivery-ladder";
import { activeDeliveryPlayerHandles } from "./store";

const PAGE_SIZE = 25;
export type DeliveryTrialOpponent = { opponentVersionId: string; botName: string; username: string };
type Candidate = { opponentVersionId: string; botName: string; userId: string };

export function isDeliveryVersionId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}

async function readCandidates(viewerId: string, filter: Prisma.Sql, db: Prisma.TransactionClient, limit: number) {
  return db.$queryRaw<Candidate[]>`
    SELECT v.id AS "opponentVersionId", v.name AS "botName", consent."userId"
    FROM "DeliveryTrialConsent" consent
    JOIN "DeliveryLadderEntry" ladder ON ladder."userId" = consent."userId"
    JOIN "DeliveryBotVersion" v ON v.id = ladder."rankedVersionId" AND v."userId" = consent."userId"
    WHERE consent."userId" <> ${viewerId} AND ladder.state IN ('pending', 'rated')
      AND NOT EXISTS (SELECT 1 FROM "SocialEdge" e WHERE e.kind='block' AND
        ((e.actor=${viewerId} AND e.target=consent."userId") OR (e.target=${viewerId} AND e.actor=consent."userId")))
      AND ladder."activeVersionId" IS NOT NULL AND ${filter}
    ORDER BY v.id
    LIMIT ${limit}
  `;
}

async function describe(candidates: Candidate[], db: Prisma.TransactionClient): Promise<DeliveryTrialOpponent[]> {
  const handles = await activeDeliveryPlayerHandles(candidates.map(row => row.userId), db);
  return candidates.flatMap(({ opponentVersionId, botName, userId }) => {
    const username = handles.get(userId);
    return username ? [{ opponentVersionId, botName, username }] : [];
  });
}

export async function listDeliveryTrialOpponents(viewerId: string, after?: string, following=false) {
  if (!deliveryLadderEnabled()) return { opponents: [], next: null };
  const candidates = await readCandidates(viewerId, Prisma.sql`v.id > ${after??""} AND
    (NOT ${following} OR EXISTS(SELECT 1 FROM "SocialEdge" e WHERE e.actor=${viewerId} AND e.target=consent."userId" AND e.kind='follow'))`, prisma, PAGE_SIZE + 1);
  const page = candidates.slice(0, PAGE_SIZE);
  return {
    opponents: await describe(page, prisma),
    next: candidates.length > PAGE_SIZE ? page[PAGE_SIZE - 1].opponentVersionId : null,
  };
}

export async function deliveryTrialOpponentsForVersions(viewerId: string, versions: string[], db: Prisma.TransactionClient = prisma) {
  if (!deliveryLadderEnabled() || !versions.length) return [];
  return describe(await readCandidates(viewerId, Prisma.sql`v.id IN (${Prisma.join(versions)})`, db, versions.length), db);
}
