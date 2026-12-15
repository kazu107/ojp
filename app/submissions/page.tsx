import {scoreString} from "@/lib/heuristic-score";
import {prisma} from "@/lib/db/prisma";
import { friendIds, visibleHandles } from "@/lib/social-graph";
import { PlayerLink } from "@/components/social";
import { advancedKeys, columns, ranges, readQuery, searchSubmissions, sortSettings, type Column } from "@/lib/submission-search";
import { SUBMISSION_LANGUAGES as LANGUAGE_FILTER_VALUES } from "@/lib/languages";

import { getI18n } from "@/lib/i18n/server";
import Link from "next/link";
import { SubmissionLiveRefresh } from "@/components/submission-live-refresh";
import { StatusBadge } from "@/components/status-badge";
import {
  badgeClassForDifficulty,
  badgeClassForSubmission,
  difficultyLabel,
  formatDate,
  languageLabel,
  submissionStatusLabel,
} from "@/lib/presentation";
import {
  findUser,
  getOptionalCurrentUser,
  getProblemById,
  listSubmissionsForViewer,
} from "@/lib/store";
import { Language, SubmissionStatus } from "@/lib/types";
import {
  isWaitingSubmissionStatus,
  normalizeSubmissionStatus,
  SUBMISSION_STATUS_VALUES,
} from "@/lib/submission-status";

interface SubmissionsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const STATUS_FILTER_VALUES: SubmissionStatus[] = SUBMISSION_STATUS_VALUES;


function parseStatusFilter(raw?: string): SubmissionStatus | undefined {
  return normalizeSubmissionStatus(raw);
}

function parseLanguageFilter(raw?: string): Language | undefined {
  if (!raw) {
    return undefined;
  }
  return LANGUAGE_FILTER_VALUES.find((value) => value === raw);
}

export const dynamic = "force-dynamic";

export default async function SubmissionsPage({ searchParams }: SubmissionsPageProps) {
  const { t, locale } = await getI18n();
  const me = await getOptionalCurrentUser();
  const raw = readQuery(await searchParams);
  const { column, dir, href } = sortSettings(raw);
  const active = advancedKeys.filter(key => raw[key]).length;

  const mineRequested = raw.mine === "1";
  const effectiveMine = mineRequested && !!me;

  const following = raw.mine === "following" ? new Set((await friendIds(me?.id)).filter(id=>id!==me?.id)) : null;
  const submissions = listSubmissionsForViewer(me?.id ?? "guest", {
    userId: effectiveMine ? me?.id : raw.userId?.trim() || undefined,
    problemId: raw.problemId?.trim() || undefined,
    contestId: raw.contestId?.trim() || undefined,
    status: parseStatusFilter(raw.status),
    language: parseLanguageFilter(raw.language),
  }).filter(s=>!following || following.has(s.userId));

  const hasWaitingSubmission = submissions.some((submission) =>
    isWaitingSubmissionStatus(submission.status),
  );

  const problems = new Map([...new Set(submissions.map(s => s.problemId))].map(id => [id, getProblemById(id)]));
  const users = new Map([...new Set(submissions.map(s => s.userId))].map(id => [id, findUser(id)]));
  const handles = raw.userName ? await visibleHandles() : new Set<string>();
  const heuristicIds = submissions.filter(s => s.heuristic || problems.get(s.problemId)?.heuristic).map(s => s.id);
  const scores = new Map<string, string | null>();
  for (let i = 0; i < heuristicIds.length; i += 2000) {
    const runs = await prisma.heuristicRun.findMany({
      where: { submissionId: { in: heuristicIds.slice(i, i + 2000) }, phase: "provisional" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { submissionId: true, score: true, status: true },
    });
    for (const run of runs) {
      if (scores.has(run.submissionId)) continue;
      scores.set(run.submissionId, ["queued", "running"].includes(run.status) ? "WJ" : run.score ? scoreString(run.score) : null);
    }
  }
  const results = searchSubmissions(submissions.map(submission => {
    const user = users.get(submission.userId), problem = problems.get(submission.problemId);
    return { submission, user: user?.displayName ?? submission.userId,
      username: handles.has(submission.userId) || submission.userId===me?.id ? user?.username ?? "" : "",
      title: problem?.title ?? submission.problemId, difficulty: problem?.difficulty ?? null,
      kind: submission.heuristic || scores.has(submission.id) ? "heuristic" : problem?.judgeType ?? "batch",
      score: scores.has(submission.id) ? scores.get(submission.id) ?? null : String(submission.score) };
  }), raw, locale);
  return (
    <div className="page">
      <section className="page-head">
        <div>
          <h1 className="page-title">{t("Submissions")}</h1>
        </div>
      </section>

      <section className="panel stack">
        <h2 className="panel-title">{t("Filters")}</h2>
        {mineRequested && !me ? (
          <p className="badge badge-red">{t("Sign in is required to use \"Only me\" filter.")}</p>
        ) : null}

        <form method="GET" className="form" key={JSON.stringify(raw)}>
          <input type="hidden" name="sort" value={column} />
          <input type="hidden" name="dir" value={dir} />
          <div className="form-grid">
            <label className="field">
              <span className="field-label">{t("Mine")}</span>
              <select className="select" name="mine" defaultValue={following ? "following" : raw.mine === "1" ? "1" : "0"}>
                <option value="0">{t("All")}</option>
                <option value="1">{t("Only me")}</option>
                {me?<option value="following">{t("Following")}</option>:null}
              </select>
            </label>

            <label className="field">
              <span className="field-label">{t("User ID")}</span>
              <input className="input" name="userId" defaultValue={raw.userId ?? ""} placeholder={t("u2")} />
            </label>

            <label className="field">
              <span className="field-label">{t("Problem ID")}</span>
              <input
                className="input"
                name="problemId"
                defaultValue={raw.problemId ?? ""}
                placeholder={t("p1000")}
              />
            </label>

            <label className="field">
              <span className="field-label">{t("Contest ID")}</span>
              <input
                className="input"
                name="contestId"
                defaultValue={raw.contestId ?? ""}
                placeholder={t("c1000 or none")}
              />
            </label>

            <label className="field">
              <span className="field-label">{t("Status")}</span>
              <select
                className="select"
                name="status"
                defaultValue={normalizeSubmissionStatus(raw.status) ?? ""}
              >
                <option value="">{t("All")}</option>
                {STATUS_FILTER_VALUES.map((status) => (
                  <option key={status} value={status}>
                    {t(submissionStatusLabel(status))}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span className="field-label">{t("Language")}</span>
              <select className="select" name="language" defaultValue={raw.language ?? ""}>
                <option value="">{t("All")}</option>
                {LANGUAGE_FILTER_VALUES.map((language) => (
                  <option key={language} value={language}>
                    {languageLabel(language)}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span className="field-label">{t("Rows per page")}</span>
              <input className="input" type="number" min={1} max={200} name="limit" defaultValue={results.limit} />
            </label>
          </div>

          <details className="submission-advanced" open={active > 0}>
            <summary>{t("Advanced search")}{active ? <span className="badge badge-blue">{active}</span> : null}</summary>
            <div className="form-grid">
              {([["submissionId", "Submission ID"], ["userName", "Display name or username"], ["problemTitle", "Problem title"]] as const)
                .map(([name, label]) => <label key={name} className="field">
                  <span className="field-label">{t(label)}</span>
                  <input className="input" type="search" name={name} defaultValue={raw[name]} placeholder={t("Contains text")} />
                </label>)}
              {([
                ["participation", "Participation type", [["practice", "Practice submission"], ["official", "Contest submission"], ["virtual", "Virtual submission"]]],
                ["kind", "Problem type", [["batch", "Standard judge"], ["interactive", "Interactive"], ["heuristic", "Heuristic Scoring"]]],
                ["phase", "Judge progress", [["waiting", "Awaiting verdict"], ["finished", "Verdict available"]]],
              ] as const).map(([name, label, choices]) => <label key={name} className="field">
                <span className="field-label">{t(label)}</span>
                <select className="select" name={name} defaultValue={raw[name] ?? ""}>
                  <option value="">{t("All")}</option>
                  {choices.map(([value, text]) => <option key={value} value={value}>{t(text)}</option>)}
                </select>
              </label>)}
            </div>
            <div className="form-grid">
              {(["from", "to"] as const).map(name => <label key={name} className="field">
                <span className="field-label">{t(name === "from" ? "Submitted from (JST)" : "Submitted through (JST)")}</span>
                <input className="input" type="date" name={name} defaultValue={raw[name]} />
              </label>)}
            </div>
            <div className="form-grid">
              {ranges.map(([key, label]) => <div key={key} className="field">
                <span className="field-label">{t(label)}</span>
                <div className="submission-range">
                  {(["Min", "Max"] as const).map(side => <input key={side} className="input" type="text"
                    inputMode={key === "score" ? "decimal" : "numeric"}
                    name={key + side} defaultValue={raw[key + side]} placeholder={t(side === "Min" ? "Minimum" : "Maximum")}
                    aria-label={t(side === "Min" ? "Minimum {field}" : "Maximum {field}", { field: t(label) })} />)}
                </div>
              </div>)}
            </div>
            {results.invalid ? <p role="alert">{t("Check the date and numeric ranges. Minimum must not exceed maximum.")}</p> : null}
          </details>
          <div className="button-row">
            <button className="button button-primary" type="submit">
              {t("Apply")}</button>
            <Link href="/submissions" className="button button-secondary">
              {t("Reset")}</Link>
          </div>
        </form>
      </section>

      <section className="panel stack" id="results">
        <SubmissionLiveRefresh
          status={hasWaitingSubmission ? "queued" : "accepted"}
          message="Some submissions are waiting for judge. The list refreshes automatically."
        />
        <div className="list-summary">
          <span>{t("Showing {start}–{end} of {total}", { start: results.total ? results.offset + 1 : 0,
            end: results.offset + results.items.length, total: results.total })}</span>
        </div>
        {results.total === 0 ? (
          <p className="empty">{t("No submissions found for the current filter.")}</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  {(Object.keys(columns) as Column[]).map(key => (
                    <th key={key} scope="col" aria-sort={column === key ? (dir === "asc" ? "ascending" : "descending") : undefined}>
                      <Link className="submission-sort" href={href(key) + "#results"} prefetch={false}>
                        {t(columns[key])}
                        <span aria-hidden="true">{column !== key ? "↕" : dir === "asc" ? "↑" : "↓"}</span>
                      </Link>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {results.items.map(({ submission, score }) => {
                  const problem = problems.get(submission.problemId);
                  return (
                    <tr key={submission.id}>
                      <td>
                        <Link className="link" href={`/submissions/${submission.id}`}>
                          {submission.id}
                        </Link>
                      </td>
                      <td><PlayerLink id={submission.userId}/></td>
                      <td>
                        {problem ? (
                          <Link className="link" href={`/problems/${problem.id}`}>
                            {problem.title}
                          </Link>
                        ) : (
                          submission.problemId
                        )}
                      </td>
                      <td>
                        {problem ? (
                          <StatusBadge className={badgeClassForDifficulty(problem.difficulty)}>
                            {t(difficultyLabel(problem.difficulty))}
                          </StatusBadge>
                        ) : (
                          "-"
                        )}
                      </td>
                      <td>{languageLabel(submission.language)}</td>
                      <td>
                        <StatusBadge className={badgeClassForSubmission(submission.status)}>
                          {t(submissionStatusLabel(submission.status))}
                        </StatusBadge>
                      </td>
                      <td>{score ?? "-"}</td>
                      <td>{submission.totalTimeMs} {t(" ms")}</td>
                      <td>{submission.peakMemoryKb} {t(" KB")}</td>
                      <td>{formatDate(submission.submittedAt, locale)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {results.pages > 1 ? <nav className="pagination" aria-label={t("Submission pages")}>
          {results.page > 1 ? <Link className="button button-secondary" href={href(results.page - 1) + "#results"}>{t("Previous")}</Link> : null}
          <span>{results.page} / {results.pages}</span>
          {results.page < results.pages ? <Link className="button button-secondary" href={href(results.page + 1) + "#results"}>{t("Next")}</Link> : null}
        </nav> : null}
      </section>
    </div>
  );
}
