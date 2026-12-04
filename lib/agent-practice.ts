import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { AGENT_HEURISTIC_JOB, MAX_AGENT_HEURISTIC_SAMPLES, type AgentHeuristicPayload } from "./agent-heuristic-practice";
import { prisma } from "./db/prisma";
import { DeliveryError, parseDeliveryBotSource } from "./delivery-store";
import { SUBMISSION_LANGUAGES } from "./languages";
import { createLazyProblemPackageSourceFromStorageRef } from "./problem-package-lazy";
import { getJudgeProcessMode, getProblemPackageData, getProblemPackageStorageRef, getPublicAgentPracticeProblem,
  readAgentPracticeSubmission, recordCurrentProblemRevision } from "./store";

export async function readAgentPracticeProblem(problemId: string, sampleOffset: number) {
  const p = await getPublicAgentPracticeProblem(problemId);
  const ref = getProblemPackageStorageRef(p.id);
  let samples = p.sampleCases;
  if (!samples.length && ref && p.latestPackageSummary?.samplePairs !== 0) {
    const source = await createLazyProblemPackageSourceFromStorageRef({ ref, fileName: "public-samples.zip" });
    try { samples = source.manifest.sampleCases; }
    finally { await source.cleanup(); }
  } else if (!samples.length && !ref && p.latestPackageSummary?.samplePairs !== 0) {
    samples = (await getProblemPackageData(p.id))?.samples ?? [];
  }
  // Limit text by UTF-8 bytes, leaving room for JSON escaping in the MCP transport.
  let textBudget = 120 * 1024;
  function bounded(text: string) {
    const bytes = Buffer.byteLength(JSON.stringify(text));
    if (bytes > textBudget || bytes > 32 * 1024) return null;
    textBudget -= bytes;
    return text;
  }
  return { id: p.id, title: p.title.slice(0, 200), problemPath: "/problems/" + p.id, difficulty: p.difficulty,
    statement: { markdown: bounded(p.statementMarkdown), constraints: bounded(p.constraintsMarkdown),
      input: bounded(p.inputDescription), output: bounded(p.outputDescription) },
    timeLimitMs: p.timeLimitMs, memoryLimitMb: p.memoryLimitMb, languages: SUBMISSION_LANGUAGES,
    kind: p.heuristic ? "heuristic" : p.judgeType === "interactive" ? "interactive" : "batch",
    canComparePublicSamples: Boolean(p.heuristic && !p.heuristic.game && !p.heuristic.simulation && p.judgeType !== "interactive"),
    canSubmitAsPractice: !p.heuristic && p.judgeType !== "interactive",
    samples: samples.slice(sampleOffset, sampleOffset + MAX_AGENT_HEURISTIC_SAMPLES).map((s, i) => ({
      sampleIndex: sampleOffset + i + 1, name: s.name.slice(0, 200), description: (s.description ?? "").slice(0, 1000),
      input: bounded(s.input), output: bounded(s.output),
    })), sampleCount: samples.length, nextSampleOffset: sampleOffset + MAX_AGENT_HEURISTIC_SAMPLES < samples.length
      ? sampleOffset + MAX_AGENT_HEURISTIC_SAMPLES : null };
}

export async function readAgentPracticeResult(ownerId: string, submissionId: string) {
  const s = await readAgentPracticeSubmission(ownerId, submissionId);
  const verdictCounts: Record<string, number> = {};
  for (const row of s.testResults) verdictCounts[row.verdict] = (verdictCounts[row.verdict] ?? 0) + 1;
  return { submissionId: s.id, problemId: s.problemId, submissionPath: "/submissions/" + s.id,
    language: s.language, status: s.status, score: s.score, timeMs: s.totalTimeMs, memoryKb: s.peakMemoryKb,
    submittedAt: s.submittedAt, judgedAt: s.judgedAt, verdictCounts };
}

export async function queueAgentHeuristicComparison(ownerId: string, problemId: string, requestKey: string, body: Record<string, unknown>,
  authorize: (tx: Prisma.TransactionClient) => Promise<unknown>) {
  if (getJudgeProcessMode() !== "web") throw new DeliveryError("Heuristic comparison requires a dedicated judge worker", 503);
  const baseline = parseDeliveryBotSource(body.baseline), candidate = parseDeliveryBotSource(body.candidate);
  const sampleIndices = body.sampleIndices ?? null;
  if (sampleIndices !== null && (!Array.isArray(sampleIndices) || !sampleIndices.length ||
      sampleIndices.length > MAX_AGENT_HEURISTIC_SAMPLES || new Set(sampleIndices).size !== sampleIndices.length ||
      sampleIndices.some(i => !Number.isSafeInteger(i) || i < 1 || i > 4000)))
    throw new DeliveryError("Select up to five distinct public sample indices");
  const digest = createHash("sha256").update(JSON.stringify([problemId, baseline, candidate, sampleIndices])).digest("hex");
  const id = "agent-h-" + createHash("sha256").update(JSON.stringify([ownerId, requestKey])).digest("hex").slice(0, 32);
  return prisma.$transaction(async tx => {
    // This queue is intentionally small and shared by all agents.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('ojp-agent-heuristic-practice-v1'))::text`;
    await authorize(tx);
    const p = await getPublicAgentPracticeProblem(problemId);
    if (!p.heuristic || p.heuristic.game || p.heuristic.simulation || p.judgeType === "interactive")
      throw new DeliveryError("This problem does not support public numeric comparison");
    const existing = await tx.packageJob.findUnique({ where: { id }, select: { requestedBy: true, previousRef: true } });
    if (existing) {
      if (existing.requestedBy !== ownerId || (existing.previousRef as { digest?: string } | null)?.digest !== digest)
        throw new DeliveryError("Comparison request key was already used for a different comparison", 409);
      return { comparisonId: id };
    }
    const active = { in: ["queued", "running"] };
    if (await tx.packageJob.count({ where: { fileName: AGENT_HEURISTIC_JOB, requestedBy: ownerId, status: active } }) ||
        await tx.packageJob.count({ where: { fileName: AGENT_HEURISTIC_JOB, requestedBy: ownerId,
          createdAt: { gte: new Date(Date.now() - 30000) } } }) ||
        await tx.packageJob.count({ where: { fileName: AGENT_HEURISTIC_JOB, status: active } }) >= 2)
      throw new DeliveryError("Public sample comparison queue is busy", 429);
    const revision = await recordCurrentProblemRevision(p, ownerId, "agent-practice");
    const payload: AgentHeuristicPayload = { revisionId: revision.id, baseline, sampleIndices };
    await tx.packageJob.create({ data: { id, type: "preview", fileName: AGENT_HEURISTIC_JOB, requestedBy: ownerId,
      problemId, status: "queued", sourceCode: candidate.sourceCode, language: candidate.language, previousRef: { digest },
      storageRef: payload as unknown as Prisma.InputJsonValue, timeLimitMs: p.timeLimitMs, memoryLimitMb: p.memoryLimitMb } });
    return { comparisonId: id };
  }, { maxWait: 5000, timeout: 30000 });
}

export async function readAgentHeuristicComparison(ownerId: string, id: string) {
  const row = await prisma.packageJob.findFirst({ where: { id, fileName: AGENT_HEURISTIC_JOB, requestedBy: ownerId },
    select: { status: true, problemId: true, result: true, error: true } });
  if (!row?.problemId) throw new DeliveryError("Heuristic comparison not found", 404);
  await getPublicAgentPracticeProblem(row.problemId);
  const invalid = (row.result as { error?: string } | null)?.error;
  return { comparisonId: id, problemId: row.problemId, ranked: false, status: invalid ? "failed" : row.status,
    result: invalid ? null : row.result, error: invalid ?? row.error };
}
