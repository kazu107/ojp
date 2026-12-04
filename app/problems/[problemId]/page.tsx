import {loadHeuristicContestProblem} from "@/lib/heuristic-store";
import {loadPublicBoardSamples} from "@/lib/game-public-samples";
import {HeuristicPersonalBest} from "@/components/heuristic-personal-best";
import {listSubmissionsForViewer} from "@/lib/store";
import {HeuristicVisualizer} from "@/components/heuristic-visualizer";
import { problemTags, studyEntry } from "@/lib/problem-workspace-store";
import { ProblemStudy } from "@/components/problem-study";
import { ProblemResultLinks } from "@/components/problem-result-links";

import { getI18n } from "@/lib/i18n/server";
﻿import Link from "next/link";
import { notFound } from "next/navigation";
import { MarkdownBlock } from "@/components/markdown-block";
import { ProblemSamplesSection } from "@/components/problem-samples-section";
import { StatusBadge } from "@/components/status-badge";
import {
  badgeClassForDifficulty,
  badgeClassForVisibility,
  difficultyLabel,
  testCaseVisibilityLabel,
  visibilityLabel,
} from "@/lib/presentation";
import {
  canEditProblemByViewer,
  getOptionalCurrentUser,
  getProblemForViewer,
  getProblemForContestViewer,
} from "@/lib/store";
import { getJudgeEnvironmentVersion } from "@/lib/judge-config";
import { SubmissionForm } from "@/components/submission-form";

interface ProblemDetailPageProps {
  params: Promise<{
    problemId: string;
  }>;
  searchParams: Promise<{contestId?:string;virtualParticipationId?:string}>;
}

export default async function ProblemDetailPage({ params, searchParams }: ProblemDetailPageProps) {
  const { t } = await getI18n();
  const { problemId } = await params;
  const {contestId,virtualParticipationId} = await searchParams;
  const contextQuery = contestId ? `?contestId=${encodeURIComponent(contestId)}${virtualParticipationId?`&virtualParticipationId=${encodeURIComponent(virtualParticipationId)}`:""}` : "";
  const me = await getOptionalCurrentUser();
  const viewerId = me?.id ?? "guest";
  const judgeEnvironmentVersion = getJudgeEnvironmentVersion();
  let problem = contestId ? getProblemForContestViewer(problemId,contestId,viewerId) : getProblemForViewer(problemId, viewerId);
  if (!problem) {
    notFound();
  }
  const fixed=contestId?await loadHeuristicContestProblem(contestId,problemId):null;
  if(fixed)problem=fixed.problem;
  if(!contestId)problem=await loadPublicBoardSamples(problem);

  const tags=fixed?.tags??(await problemTags([problem.id])).get(problem.id)??[];
  const study=me ? await studyEntry(me.id, problem.id) : null;
  const canEditProblem = me ? canEditProblemByViewer(problem, me.id) : false;
  const signInUrl = `/signin?callbackUrl=${encodeURIComponent(`/problems/${problem.id}${contextQuery}`)}`;

  return (
    <div className="page">
      <section className="page-head">
        <div>
          <h1 className="page-title">{problem.title}</h1>
        </div>
        <div className="button-row">
          <StatusBadge className={badgeClassForVisibility(problem.visibility)}>
            {t(visibilityLabel(problem.visibility))}
          </StatusBadge>
          <Link href={`/problems/${problem.id}/submit${contextQuery}`} className="button">
            {t("提出する")}</Link>
          <ProblemResultLinks problemId={problem.id} contestId={contestId} virtualParticipationId={virtualParticipationId} heuristic={!!problem.heuristic} />
          {problem.heuristic?.simulation ? <Link href={`/games/${problem.id}${contextQuery}`} className="button button-secondary">
            {t("Open game")}
          </Link> : null}
          <Link href={`/problems/${problem.id}/explanation${contextQuery}`} className="button button-secondary">
            {t("解説")}</Link>
          {canEditProblem ? (
            <Link href={`/problems/${problem.id}/edit`} className="button button-secondary">
              {t("編集")}</Link>
          ) : null}
          <Link
            href={`/reports/new?targetType=problem&targetId=${problem.id}`}
            className="button button-danger"
          >
            {t("通報")}</Link>
        </div>
      </section>

      {tags.length ? <div className="button-row">{tags.map(tag=><Link className="badge badge-blue" key={tag} href={`/problems?tag=${encodeURIComponent(tag)}`}>{tag}</Link>)}</div> : null}
      <section className="panel stack">
        <h2 className="panel-title">{t("Statement")}</h2>
        <MarkdownBlock text={problem.statementMarkdown} />
      </section>

      <section className="grid-2">
        <article className="panel stack">
          <h2 className="panel-title">{t("Input")}</h2>
          <MarkdownBlock text={problem.inputDescription} />
        </article>
        <article className="panel stack">
          <h2 className="panel-title">{t("Output")}</h2>
          <MarkdownBlock text={problem.outputDescription} />
        </article>
      </section>

      <section className="grid-2">
        <article className="panel stack">
          <h2 className="panel-title">{t("Constraints")}</h2>
          <MarkdownBlock text={problem.constraintsMarkdown} />
        </article>
        <article className="panel stack">
          <h2 className="panel-title">{t("Judge Settings")}</h2>
          {problem.heuristic?<div className="stack"><strong>{t("Heuristic Scoring")}</strong><p>{t(problem.heuristic.direction)} / {t(problem.heuristic.evaluation)} / {t(problem.heuristic.aggregate)}</p><p className="text-soft">{t("AC means a valid solution, not necessarily an optimal solution. Relative contest points are shown on the standings.")}</p></div>:null}
          <p className="text-soft">
            {t("Difficulty:")}{" "}
            <StatusBadge className={badgeClassForDifficulty(problem.difficulty)}>
              {t(difficultyLabel(problem.difficulty))}
            </StatusBadge>
          </p>
          <p className="text-soft">{t("Time Limit: ")}{problem.timeLimitMs} {t(" ms")}</p>
          <p className="text-soft">{t("Memory Limit: ")}{problem.memoryLimitMb} {t(" MB")}</p>
          <p className="text-soft">
            {t("Test Case Visibility: ")}{t(testCaseVisibilityLabel(problem.testCaseVisibility))}
          </p>
          <p className="text-soft">{t("Judge Environment: ")}{judgeEnvironmentVersion}</p>
        </article>
      </section>

      <ProblemSamplesSection
        initialSamples={problem.sampleCases}
        loadUrl={
          problem.sampleCases.length === 0 && (problem.latestPackageSummary?.samplePairs ?? 0) > 0
            ? `/api/problems/${problem.id}/samples${contextQuery}`
            : undefined
        }
        samplePairCount={problem.latestPackageSummary?.samplePairs ?? problem.sampleCases.length}
      />

      <section className="panel stack">
        <h2 className="panel-title">{t("Submit")}</h2>
        {me ? (
          <>
            <SubmissionForm gameConfig={problem.heuristic?.game || problem.heuristic?.simulation ? problem.heuristic : undefined} sampleInput={problem.sampleCases[0]?.input??""} interactive={problem.judgeType === "interactive"} problemId={problem.id} contestId={contestId ?? null} virtualParticipationId={virtualParticipationId ?? null}/>
          </>
        ) : (
          <>
            <p className="text-soft">
              {t("提出するにはログインが必要です。ログイン後、この問題ページに戻ります。")}</p>
            <div className="button-row">
              <Link href={signInUrl} className="button">
                {t("Sign In to Submit")}</Link>
            </div>
          </>
        )}
      </section>
      {me&&problem.heuristic?<HeuristicPersonalBest problemId={problem.id} submissionIds={listSubmissionsForViewer(me.id,{userId:me.id,problemId:problem.id}).map(s=>s.id)}/>:null}
      {problem.heuristic?.visualizer&&problem.heuristic.visualizer!=="none"?<HeuristicVisualizer key={problem.id} config={problem.heuristic} kind={problem.heuristic.visualizer} sampleInput={problem.sampleCases[0]?.input??""} sampleOutput={problem.sampleCases[0]?.output??""}/>:null}
      {me ? <ProblemStudy problemId={problem.id} initial={study ? {...study,reviewAt:study.reviewAt?.toISOString() ?? null} : null} /> : null}
    </div>
  );
}
