import Link from "next/link";
import { SUBMISSION_LANGUAGES as PROFILE_LANGUAGES } from "@/lib/languages";

import { getI18n } from "@/lib/i18n/server";
import { RatingSummary } from "@/components/rating-summary";
import { ProfileForm } from "@/components/profile-form";
import { LearningProfileSummary } from "@/components/learning-profile-summary";
import { formatDate, languageLabel, submissionStatusLabel } from "@/lib/presentation";
import {
  getCurrentUser,
  listContestsForListView,
  listProblemsForListView,
  listSubmissionsForViewer,
} from "@/lib/store";
import { SUBMISSION_STATUS_VALUES } from "@/lib/submission-status";
import { deliveryAgentEnabled } from "@/lib/delivery-agent-store";



function formatRate(value: number): string {
  return `${value.toFixed(1)}%`;
}

function formatAverage(value: number): string {
  if (Number.isInteger(value)) {
    return String(value);
  }
  return value.toFixed(1);
}

export const dynamic = "force-dynamic";

export default async function MePage() {
  const { t, locale } = await getI18n();
  const user = await getCurrentUser();
  const submissions = listSubmissionsForViewer(user.id, { userId: user.id });
  const problems = listProblemsForListView(user.id);
  const contests = listContestsForListView(user.id);

  const authoredProblems = problems.filter((problem) => problem.authorId === user.id);
  const publicAuthoredProblems = authoredProblems.filter((problem) => problem.visibility === "public");
  const packagedAuthoredProblems = authoredProblems.filter((problem) => problem.latestPackageSummary);
  const organizedContests = contests.filter((contest) => contest.organizerId === user.id);
  const joinedContests = contests.filter((contest) => contest.participantUserIds.includes(user.id));
  const contestSubmissions = submissions.filter((submission) => submission.contestId !== null && !submission.virtualParticipationId);
  const virtualSubmissions = submissions.filter((submission) => !!submission.virtualParticipationId);
  const practiceSubmissions = submissions.filter((submission) => submission.contestId === null);
  const acceptedSubmissions = submissions.filter((submission) => submission.status === "accepted");
  const judgedSubmissions = submissions.filter((submission) => submission.judgedAt);
  const solvedProblemIds = new Set(acceptedSubmissions.map((submission) => submission.problemId));
  const totalScore = submissions.reduce((acc, submission) => acc + submission.score, 0);
  const averageScore = submissions.length > 0 ? totalScore / submissions.length : 0;
  const totalTimeMs = judgedSubmissions.reduce((acc, submission) => acc + submission.totalTimeMs, 0);
  const averageTimeMs = judgedSubmissions.length > 0 ? totalTimeMs / judgedSubmissions.length : 0;
  const peakMemoryKb = submissions.reduce(
    (max, submission) => Math.max(max, submission.peakMemoryKb),
    0,
  );
  const firstSubmissionAt =
    submissions.length > 0 ? submissions[submissions.length - 1].submittedAt : null;
  const lastSubmissionAt = submissions.length > 0 ? submissions[0].submittedAt : null;

  const bestScoreByProblem = new Map<string, number>();
  for (const submission of submissions) {
    bestScoreByProblem.set(
      submission.problemId,
      Math.max(bestScoreByProblem.get(submission.problemId) ?? 0, submission.score),
    );
  }
  const bestScoreSum = [...bestScoreByProblem.values()].reduce((acc, score) => acc + score, 0);

  const languageStats = PROFILE_LANGUAGES.map((language) => {
    const scoped = submissions.filter((submission) => submission.language === language);
    const accepted = scoped.filter((submission) => submission.status === "accepted");
    return {
      language,
      submissions: scoped.length,
      accepted: accepted.length,
      rate: scoped.length > 0 ? (accepted.length / scoped.length) * 100 : 0,
    };
  });

  const verdictStats = SUBMISSION_STATUS_VALUES.map((status) => ({
    status,
    count: submissions.filter((submission) => submission.status === status).length,
  })).filter((entry) => entry.count > 0);

  return (
    <div className="page">
      <section className="page-head">
        <div>
          <h1 className="page-title">{t("Profile")}</h1>
        </div>
        {deliveryAgentEnabled() && user.status === "active" ?
          <Link href="/me/agent" className="button button-secondary">{t("Coding agent connection")}</Link> : null}
      </section>

      <section className="panel stack">
        <p className="text-soft">{t("Username: ")}{user.username}</p>
        <div className="button-row">
          <Link href={"/users/"+user.id} className="button button-secondary">{t("Public profile")}</Link>
          <Link href="/friends/settings" className="button button-secondary">{t("Social settings")}</Link>
        </div>
        <p className="text-soft">{t("Display Name: ")}{user.displayName}</p>
        <p className="text-soft">{t("Role: ")}{t(user.role)}</p>
        <p className="text-soft">{t("Status: ")}{t(user.status)}</p>
        <p className="text-soft">{t("Created: ")}{formatDate(user.createdAt, locale)}</p>
        <p className="text-soft">{t("Updated: ")}{formatDate(user.updatedAt, locale)}</p>
      </section>

      <section className="panel stack">
        <h2 className="panel-title">{t("Overview")}</h2>
        <div className="metric-grid">
          <article className="metric-card">
            <p className="metric-label">{t("Solved Problems")}</p>
            <p className="metric-value">{solvedProblemIds.size}</p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("Submissions")}</p>
            <p className="metric-value">{submissions.length}</p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("Accepted")}</p>
            <p className="metric-value">{acceptedSubmissions.length}</p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("Acceptance Rate")}</p>
            <p className="metric-value">
              {submissions.length > 0 ? formatRate((acceptedSubmissions.length / submissions.length) * 100) : "-"}
            </p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("Best Score Sum")}</p>
            <p className="metric-value">{bestScoreSum}</p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("Average Score")}</p>
            <p className="metric-value">{submissions.length > 0 ? formatAverage(averageScore) : "-"}</p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("Average Time")}</p>
            <p className="metric-value">{judgedSubmissions.length > 0 ? t("{value0} ms", { value0: formatAverage(averageTimeMs) }) : "-"}</p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("Peak Memory")}</p>
            <p className="metric-value">{peakMemoryKb > 0 ? t("{value0} KB", { value0: peakMemoryKb }) : "-"}</p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("Practice Submissions")}</p>
            <p className="metric-value">{practiceSubmissions.length}</p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("Contest Submissions")}</p>
            <p className="metric-value">{contestSubmissions.length}</p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("Virtual Submissions")}</p>
            <p className="metric-value">{virtualSubmissions.length}</p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("Joined Contests")}</p>
            <p className="metric-value">{joinedContests.length}</p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("Organized Contests")}</p>
            <p className="metric-value">{organizedContests.length}</p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("Authored Problems")}</p>
            <p className="metric-value">{authoredProblems.length}</p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("Public Problems")}</p>
            <p className="metric-value">{publicAuthoredProblems.length}</p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("Packaged Problems")}</p>
            <p className="metric-value">{packagedAuthoredProblems.length}</p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("First Submission")}</p>
            <p className="metric-value">{firstSubmissionAt ? formatDate(firstSubmissionAt, locale) : "-"}</p>
          </article>
          <article className="metric-card">
            <p className="metric-label">{t("Last Submission")}</p>
            <p className="metric-value">{lastSubmissionAt ? formatDate(lastSubmissionAt, locale) : "-"}</p>
          </article>
        </div>
      </section>

      <section className="grid-2">
        <article className="panel stack">
          <h2 className="panel-title">{t("Language Breakdown")}</h2>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("Language")}</th>
                  <th>{t("Submissions")}</th>
                  <th>{t("Accepted")}</th>
                  <th>{t("Rate")}</th>
                </tr>
              </thead>
              <tbody>
                {languageStats.map((entry) => (
                  <tr key={entry.language}>
                    <td>{languageLabel(entry.language)}</td>
                    <td>{entry.submissions}</td>
                    <td>{entry.accepted}</td>
                    <td>{entry.submissions > 0 ? formatRate(entry.rate) : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>

        <article className="panel stack">
          <h2 className="panel-title">{t("Verdict Breakdown")}</h2>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("Status")}</th>
                  <th>{t("Count")}</th>
                </tr>
              </thead>
              <tbody>
                {verdictStats.length === 0 ? (
                  <tr>
                    <td colSpan={2}>{t("No submissions yet.")}</td>
                  </tr>
                ) : (
                  verdictStats.map((entry) => (
                    <tr key={entry.status}>
                      <td>{t(submissionStatusLabel(entry.status))}</td>
                      <td>{entry.count}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </article>
      </section>

      <section className="panel">
        <ProfileForm user={user} />
      </section>
      <RatingSummary userId={user.id} />
      <LearningProfileSummary user={user} />
    </div>
  );
}
