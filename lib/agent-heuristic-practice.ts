import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { executePackageJudge } from "./judge-runtime";
import { getJudgeSandboxMode } from "./judge-sandbox";
import { createLazyProblemPackageSourceFromStorageRef } from "./problem-package-lazy";
import type { ProblemPackageExtracted } from "./problem-package";
import { revisionById } from "./problem-revisions";
import { scoreDecimal, scoreString } from "./heuristic-score";
import type { Language, SubmissionTestResult } from "./types";

export const AGENT_HEURISTIC_JOB = "agent-heuristic-comparison-v1";
export const MAX_AGENT_HEURISTIC_SAMPLES = 5;
const MAX_SAMPLE_DATA_BYTES = 64 * 1024;
type Source = { language: Language; sourceCode: string };
export type AgentHeuristicPayload = { revisionId: string; baseline: Source; sampleIndices: number[] | null };

function comparisonSummary(direction: "maximize" | "minimize", samples: { sampleIndex: number; name: string }[],
  baseline: SubmissionTestResult[], candidate: SubmissionTestResult[]) {
  function scores(results: SubmissionTestResult[]) {
    return new Map(results.map(r => [r.testCaseName, {
      verdict: r.verdict, score: r.verdict === "accepted" ? r.rawScore ?? null : null,
    }]));
  }
  const before = scores(baseline), after = scores(candidate);
  const missing = { verdict: "not_run", score: null };
  const cases = samples.map(sample => {
    const key = "sample-" + sample.sampleIndex;
    const a = before.get(key) ?? missing, b = after.get(key) ?? missing;
    const delta = a.score !== null && b.score !== null ? scoreDecimal(b.score).minus(scoreDecimal(a.score)) : null;
    const change = delta === null ? undefined : delta.gt(0) ? 1 : delta.lt(0) ? -1 : 0;
    const outcome = change === undefined ? (a.score !== null ? "worse" : b.score !== null ? "better" : "unscored")
      : change === 0 ? "equal" : (direction === "maximize" ? change > 0 : change < 0) ? "better" : "worse";
    return { ...sample, baseline: a, candidate: b, scoreDelta: delta ? scoreString(delta) : null, outcome };
  });
  function aggregate(side: "baseline" | "candidate") {
    const valid = cases.flatMap(c => c[side].score === null ? [] : [scoreDecimal(c[side].score)]);
    return { validSamples: valid.length, averageValidScore: valid.length ? scoreString(
      valid.reduce((total, n) => total.plus(n), new Prisma.Decimal(0)).div(valid.length)) : null };
  }
  const paired = cases.flatMap(c => c.scoreDelta === null ? [] : [new Prisma.Decimal(c.scoreDelta)]);
  return { direction, cases, baseline: aggregate("baseline"), candidate: aggregate("candidate"),
    pairedSamples: paired.length, averagePairedDelta: paired.length ? scoreString(
      paired.reduce((total, n) => total.plus(n), new Prisma.Decimal(0)).div(paired.length)) : null };
}

export async function runPublicHeuristicComparison(problemId: string | null, raw: unknown, candidate: Source) {
  if (!problemId || getJudgeSandboxMode() !== "bubblewrap") throw new Error("An isolated worker is required");
  const payload = raw as AgentHeuristicPayload;
  const revision = await revisionById(problemId, payload.revisionId);
  const config = revision?.problem.heuristic;
  if (!revision || revision.problem.visibility !== "public" || !config || config.game || config.simulation ||
      revision.problem.judgeType === "interactive") throw new Error("Public numeric practice is unavailable");
  const stored = revision.storageRef ? await createLazyProblemPackageSourceFromStorageRef({
    ref: revision.storageRef, fileName: "practice.zip",
  }) : undefined;
  let practice: ProblemPackageExtracted;
  let samples: { sampleIndex: number; name: string }[];
  try {
    const metadata = stored?.manifest ?? revision.inlinePackage;
    const checkerSourceCode = stored?.checkerSourceCode ?? revision.inlinePackage?.checkerSourceCode;
    if (!metadata || metadata.checkerType !== "heuristic" || !checkerSourceCode || !metadata.checkerLanguage)
      throw new Error("Numeric scorer unavailable");
    // Never turn provisional or final judge groups into practice cases.
    const published = revision.problem.sampleCases.length ? revision.problem.sampleCases :
      stored?.manifest.sampleCases ?? revision.inlinePackage?.samples ?? [];
    const indices = payload.sampleIndices ?? published.slice(0, MAX_AGENT_HEURISTIC_SAMPLES).map((_, i) => i + 1);
    if (!indices.length || indices.length > MAX_AGENT_HEURISTIC_SAMPLES || new Set(indices).size !== indices.length ||
        indices.some(index => !Number.isSafeInteger(index) || index < 1 || index > published.length)) {
      return { problemId, revisionId: payload.revisionId, error: "Select up to five available public sample indices" };
    }
    const selected = indices.map(sampleIndex => ({ sampleIndex, sample: published[sampleIndex - 1] }));
    if (selected.reduce((n, item) => n + Buffer.byteLength(item.sample.input) + Buffer.byteLength(item.sample.output), 0) >
        MAX_SAMPLE_DATA_BYTES)
      return { problemId, revisionId: payload.revisionId, error: "Selected public sample data exceeds 64 KiB" };
    samples = selected.map(({ sampleIndex, sample }) => ({ sampleIndex, name: sample.name.slice(0, 200) }));
    practice = {
      validation: metadata.validation, scoringType: "heuristic", checkerType: "heuristic",
      checkerLanguage: metadata.checkerLanguage, checkerSourceCode, compareMode: metadata.compareMode,
      heuristic: { ...config, evaluation: "absolute", finalGroups: [], seeds: {} }, samples: [],
      groups: [{ name: "public-samples", score: 100, orderIndex: 0, tests: selected.map(({ sampleIndex, sample }) =>
        ({ name: "sample-" + sampleIndex, input: sample.input, output: sample.output })) }],
    };
  } finally { await stored?.cleanup(); }
  const judge = (s: Source) => executePackageJudge({ ...s, packageData: practice,
    timeLimitMs: Math.min(revision.problem.timeLimitMs, 5000), memoryLimitMb: Math.min(revision.problem.memoryLimitMb, 256),
    nextTestResultId: randomUUID });
  const baseline = await judge(payload.baseline);
  const attempted = await judge(candidate);
  return { problemId, revisionId: payload.revisionId, baselineVerdict: baseline.status, candidateVerdict: attempted.status,
    ...comparisonSummary(config.direction, samples, baseline.testResults, attempted.testResults) };
}
