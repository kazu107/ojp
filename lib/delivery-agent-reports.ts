import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "./db/prisma";
import { DELIVERY_TURNS, deliveryMapForRules, deliveryRulesForMap, type DeliveryResult, type DeliveryRules } from "./delivery-game";
import { deliveryLadderEnabled, DELIVERY_PLACEMENT_SETS } from "./delivery-ladder";
import { deliveryTrialOpponentsForVersions, isDeliveryVersionId } from "./delivery-opponents";
import { DeliveryError, parseDeliveryBotSource, readDeliveryMatch, withDeliveryLock } from "./delivery-store";
import { parseDeliveryComparisonScenarios, readDeliveryScenario, sameDeliveryScenario } from "./delivery-scenarios";

export async function publishedDeliveryStanding(ownerId: string, db: Prisma.TransactionClient = prisma) {
  if (!deliveryLadderEnabled()) return null;
  const row = await db.deliveryLadderEntry.findUnique({ where: { userId: ownerId },
    select: { state: true, rankedVersionId: true, rankedRating: true, rankedScore: true, rankedDeviation: true } });
  if (!row?.rankedVersionId || !["rated", "pending"].includes(row.state)) return null;
  const rank = 1 + await db.deliveryLadderEntry.count({ where: {
    state: { in: ["rated", "pending"] }, rankedVersionId: { not: null }, rankedScore: { gt: row.rankedScore },
  } });
  return { versionId: row.rankedVersionId, rank, rating: row.rankedRating, rankScore: row.rankedScore,
    uncertainty: row.rankedDeviation };
}

const baselineKind = "delivery-standing";
export async function recordDeliveryStandingBaseline(tx: Prisma.TransactionClient, ownerId: string,
  versionId: string, standing: Awaited<ReturnType<typeof publishedDeliveryStanding>>) {
  if (!deliveryLadderEnabled()) return;
  await tx.agentOperation.create({ data: { id: versionId, ownerId, kind: baselineKind, requestKey: versionId,
    digest: "", payload: { standing } } });
}

export async function readAgentRegistration(ownerId: string, versionId?: string) {
  return withDeliveryLock(async tx => {
    const version = await tx.deliveryBotVersion.findFirst({
      where: { userId: ownerId, ...(versionId ? { id: versionId } : { validUntil: null }) },
      select: { id: true, name: true, language: true, createdAt: true, validUntil: true },
    });
    if (!version) throw new DeliveryError("Registered bot version not found", 404);
    const [lane, published, captured] = await Promise.all([
      deliveryLadderEnabled() ? tx.deliveryLadderEntry.findUnique({ where: { userId: ownerId },
        select: { activeVersionId: true, state: true, sets: true } }) : null,
      publishedDeliveryStanding(ownerId, tx),
      tx.agentOperation.findFirst({ where: { id: version.id, ownerId, kind: baselineKind }, select: { payload: true } }),
    ]);
    const baseline = (captured?.payload as { standing?: typeof published } | undefined)?.standing ?? null;
    const status = version.validUntil ? "superseded" : lane?.activeVersionId === version.id ? lane.state : "registered";
    const placed = status === "rated" && published?.versionId === version.id;
    return { versionId: version.id, name: version.name, language: version.language, registeredAt: version.createdAt,
      status, placement: lane?.activeVersionId === version.id && (status === "pending" || status === "rated" || status === "invalid")
        ? { completedSets: Math.min(lane.sets, DELIVERY_PLACEMENT_SETS), totalSets: DELIVERY_PLACEMENT_SETS } : null,
      published, baseline, delta: placed && published && baseline ? {
        rating: published.rating - baseline.rating, rankChange: baseline.rank - published.rank,
        rankScore: published.rankScore - baseline.rankScore,
      } : null, standingsPath: "/games/delivery" };
  });
}

export async function readAgentDeliveryReplay(ownerId: string, matchId: string, fromTurn: number, limit: number) {
  const match = await readDeliveryMatch(matchId, ownerId);
  if (!match) throw new DeliveryError("Delivery match not found", 404);
  const result = match.result, last = result?.frames.at(-1);
  const availableTurns = last?.turn ?? 0;
  const range = result?.frames.filter(frame => frame.turn >= fromTurn).slice(0, limit) ?? [];
  const swings = result?.frames.slice(1).map((frame, i) => {
    const prev = result.frames[i];
    return { turn: frame.turn, change: (frame.couriers[0].score - frame.couriers[1].score) -
      (prev.couriers[0].score - prev.couriers[1].score) };
  }).filter(row => row.change).sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.turn - b.turn).slice(0, 5) ?? [];
  return { matchId, status: match.status, replayPath: "/games/delivery/matches/" + matchId, scenario: match.scenario,
    names: match.names ?? ["Trial bot", match.trialOpponentName ?? "Standard delivery bot"],
    result: result ? { map: deliveryMapForRules(result.rules), seed: result.seed, flipped: result.flipped,
      availableTurns, winner: result.winner, outcome: result.outcome, totals: result.totals, faults: result.faults,
      biggestScoreSwings: swings, ...(fromTurn === 0 ? { board: result.board, orders: result.orders } : {}) } : null,
    turns: range.map(frame => ({ turn: frame.turn, couriers: frame.couriers, actions: frame.actions, active: frame.active,
      events: frame.events ?? [] })),
    nextTurn: range.length && range.at(-1)!.turn < availableTurns ? range.at(-1)!.turn + 1 : null,
  };
}

const compareKind = "delivery-comparison";
type ComparisonPayload = { opponentVersionId: string | null; opponentName: string | null;
  games: { baselineId: string; candidateId: string; rules: DeliveryRules; seed: number; flipped: boolean }[] };

export async function queueAgentDeliveryComparison(ownerId: string, key: string, body: Record<string, unknown>,
  authorize: (tx: Prisma.TransactionClient) => Promise<unknown>) {
  const baseline = parseDeliveryBotSource(body.baseline), candidate = parseDeliveryBotSource(body.candidate);
  const scenarios = parseDeliveryComparisonScenarios(body.scenarios);
  if (!scenarios) throw new DeliveryError("Use one or two distinct delivery scenarios");
  const opponentVersionId = body.opponentVersionId;
  if (opponentVersionId !== undefined && !isDeliveryVersionId(opponentVersionId)) throw new DeliveryError("Invalid delivery opponent");
  const digest = createHash("sha256").update(JSON.stringify([baseline, candidate, opponentVersionId ?? null])).digest("hex");
  return withDeliveryLock(async tx => {
    await authorize(tx);
    const existing = await tx.agentOperation.findUnique({ where: { ownerId_kind_requestKey: { ownerId, kind: compareKind, requestKey: key } } });
    if (existing) {
      const previous = (existing.payload as unknown as ComparisonPayload).games;
      if (existing.digest !== digest || previous.length !== scenarios.length ||
          previous.some((game, index) => !sameDeliveryScenario(readDeliveryScenario(game), scenarios[index])))
        throw new DeliveryError("Comparison request key was already used for a different comparison", 409);
      return { comparisonId: existing.id, scenarios };
    }
    const opponent = opponentVersionId ? (await deliveryTrialOpponentsForVersions(ownerId, [opponentVersionId], tx))[0] : null;
    if (opponentVersionId && !opponent) throw new DeliveryError("This opponent is not available for trials", 404);
    const active = { in: ["queued", "running"] };
    if (await tx.deliveryMatch.count({ where: { ownerId, status: active } }) ||
        await tx.deliveryMatch.count({ where: { ownerId, createdAt: { gte: new Date(Date.now() - 30000) } } }))
      throw new DeliveryError("Wait for your private trial or comparison, then retry", 429);
    if (await tx.deliveryMatch.count({ where: { evaluationId: null, status: active } }) + 2 * scenarios.length > 8)
      throw new DeliveryError("Delivery trial queue is full", 429);
    const payload: ComparisonPayload = { opponentVersionId: opponentVersionId ?? null, opponentName: opponent?.botName ?? null,
      games: scenarios.map(s => ({ rules: deliveryRulesForMap(s.map), seed: s.seed, flipped: s.flipped,
        baselineId: randomUUID(), candidateId: randomUUID() })) };
    const createdAt = new Date();
    await tx.deliveryMatch.createMany({ data: payload.games.flatMap((g, i) => [
      { id: g.baselineId, trialSource: baseline }, { id: g.candidateId, trialSource: candidate },
    ].map((item, seat) => ({ ...item, ownerId, createdAt, ordinal: i * 2 + seat, versionB: opponentVersionId ?? null,
      rules: g.rules, seed: g.seed, flipped: g.flipped, status: "queued" }))) });
    const id = randomUUID();
    await tx.agentOperation.create({ data: { id, ownerId, kind: compareKind, requestKey: key, digest, payload } });
    return { comparisonId: id, scenarios };
  });
}

export async function readAgentDeliveryComparison(ownerId: string, id: string) {
  const op = await prisma.agentOperation.findFirst({ where: { id, ownerId, kind: compareKind }, select: { payload: true } });
  if (!op) throw new DeliveryError("Delivery comparison not found", 404);
  const payload = op.payload as unknown as ComparisonPayload;
  const rows = await prisma.deliveryMatch.findMany({ where: { ownerId, evaluationId: null,
    id: { in: payload.games.flatMap(game => [game.baselineId, game.candidateId]) } },
    select: { id: true, status: true, result: true } });
  const byId = new Map(rows.map(row => [row.id, row]));
  function brief(matchId: string) {
    const row = byId.get(matchId);
    const result = row?.result as unknown as DeliveryResult | null;
    return { matchId, status: row?.status ?? "failed", replayPath: "/games/delivery/matches/" + matchId,
      result: result ? { winner: result.winner, outcome: result.outcome, turns: result.frames.at(-1)?.turn ?? 0,
        score: result.totals[0], opponentScore: result.totals[1], margin: result.totals[0] - result.totals[1], faults: result.faults } : null };
  }
  const games = payload.games.map(g => {
    const baseline = brief(g.baselineId), candidate = brief(g.candidateId);
    const valid = (x: typeof baseline) => x.result?.turns === DELIVERY_TURNS && x.result.faults.every(f => f === null);
    return { map: deliveryMapForRules(g.rules), seed: g.seed, flipped: g.flipped, baseline, candidate,
      marginImprovement: valid(baseline) && valid(candidate) ? candidate.result!.margin - baseline.result!.margin : null };
  });
  const finishedMatches = games.flatMap(g => [g.baseline, g.candidate]);
  const done = finishedMatches.filter(m => ["completed", "failed"].includes(m.status)).length;
  const paired = games.filter(g => g.marginImprovement !== null);
  function summary(side: "baseline" | "candidate") {
    const wins = paired.filter(g => g[side].result?.winner === 0).length;
    return { wins, winRate: paired.length ? wins / paired.length : null,
      averageScore: paired.length ? paired.reduce((sum, g) => sum + g[side].result!.score, 0) / paired.length : null };
  }
  return { comparisonId: id, ranked: false, status: done === finishedMatches.length
    ? finishedMatches.some(m => m.status === "failed") ? "failed" : "completed"
    : finishedMatches.some(m => m.status !== "queued") ? "running" : "queued",
  opponentVersionId: payload.opponentVersionId, opponentName: payload.opponentName, games,
  done, total: finishedMatches.length, comparedScenarios: paired.length, baseline: summary("baseline"), candidate: summary("candidate"),
  averageMarginImprovement: paired.length ? paired.reduce((sum, g) => sum + g.marginImprovement!, 0) / paired.length : null };
}
