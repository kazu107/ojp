import Link from "next/link";
import { notFound } from "next/navigation";
import { getI18n } from "@/lib/i18n/server";
import {
  getOptionalCurrentUser,
  getRatingStatistics,
  findUser,
  getContestLiveData,
  getContestStatus,
} from "@/lib/store";
import { graph, permits } from "@/lib/social-graph";
import { active, activityDays, publicActivity } from "@/lib/social";
import { PlayerLink, SocialNav } from "@/components/social";
import { SocialForm } from "@/components/social-controls";
import { prisma } from "@/lib/db/prisma";
import { languageLabel } from "@/lib/presentation";
import { deliveryEnabled } from "@/lib/delivery-store";

export default async function Player({
  params,
}: {
  params: Promise<{ userId: string }>;
}) {
  const { t } = await getI18n(),
    me = await getOptionalCurrentUser(),
    { userId: id } = await params;
  const user = findUser(id);
  if (user?.status !== "active") notFound();
  const owner = await graph(id),
    viewer = me?.status === "active" ? me.id : "guest",
    self = id === viewer;
  const g = self ? owner : viewer !== "guest" ? await graph(viewer) : null;
  if (owner.blocked.has(viewer)) notFound();
  const show = permits(owner, viewer, "activity"),
    compare = !!g && !self && show;
  const data = publicActivity(new Set(show ? [id, viewer] : []));
  const { ratings, history } = await getRatingStatistics();
  const records = history.filter((h) => h.userId === id);
  const rating = ratings.get(id);
  const mine = data.submissions.filter((s) => s.userId === id);
  const solved = (uid: string) =>
    new Set(
      data.submissions
        .filter((s) => s.userId === uid && s.status === "accepted")
        .map((s) => s.problemId),
    );
  const theirs = solved(id),
    yours = solved(viewer);
  const keys = new Map<string, number>(),
    languages = new Map<string, number>(),
    successes = new Map<string, number>();
  for (const s of mine) {
    const key = new Date(Date.parse(s.submittedAt) + 32400000)
      .toISOString()
      .slice(0, 10);
    keys.set(key, (keys.get(key) ?? 0) + 1);
    const lang = languageLabel(s.language);
    languages.set(lang, (languages.get(lang) ?? 0) + 1);
    if (s.status === "accepted")
      successes.set(lang, (successes.get(lang) ?? 0) + 1);
  }
  const days = activityDays();
  const bot = deliveryEnabled()
    ? await prisma.deliveryLadderEntry.findUnique({ where: { userId: id } })
    : null;
  const contests = show
    ? data.contests.filter(
        (c) =>
          getContestStatus(c) === "ended" && c.participantUserIds.includes(id),
      )
    : [];
  const results = await Promise.all(
    contests.slice(0, 30).map(async (c) => {
      const { rows } = await getContestLiveData(c.id, null);
      return {
        c,
        rank: rows.find((r) => r.userId === id)?.rank,
        other: rows.find((r) => r.userId === viewer)?.rank,
      };
    }),
  );
  const times = [
    ...new Set(
      history
        .filter((h) => h.userId === id || (compare && h.userId === viewer))
        .map((h) => h.endAt),
    ),
  ].sort();
  const values = history
    .filter((h) => h.userId === id || (compare && h.userId === viewer))
    .map((h) => h.rating);
  const min = Math.min(1500, ...values) - 30,
    max = Math.max(1500, ...values) + 30;
  const line = (uid: string) => {
    let cur = 1500;
    return [
      "0," + (104 - (100 * (cur - min)) / (max - min)),
      ...times.map((time, i) => {
        cur =
          history.find((h) => h.userId === uid && h.endAt === time)?.rating ??
          cur;
        return (
          ((i + 1) * 500) / times.length +
          "," +
          (104 - (100 * (cur - min)) / (max - min))
        );
      }),
    ].join(" ");
  };
  const games =
    compare && deliveryEnabled()
      ? await prisma.socialGame.findMany({
          where: {
            OR: [
              { a: id, b: viewer },
              { b: id, a: viewer },
            ],
          },
          select: { id: true, a: true, b: true },
        })
      : [];
  const scores = games.length
    ? await prisma.$queryRaw<{ id: string; winner: string | null }[]>`
    SELECT id,result->>'winner' AS winner FROM "DeliveryMatch"
    WHERE id=ANY(${games.map((x) => x.id)}::text[]) AND status='completed'`
    : [];
  const direct = games;
  const played = scores.filter((s) => direct.some((x) => x.id === s.id));
  const wins = played.filter((s) =>
    direct.some(
      (x) =>
        x.id === s.id &&
        (s.winner === "0" ? x.a : s.winner === "1" ? x.b : null) === id,
    ),
  ).length;
  const draw = played.filter((s) => s.winner === null).length;
  return (
    <div className="page stack">
      <section className="page-head">
        <div>
          <h1 className="page-title">{user.displayName}</h1>
          <p className="text-soft">{owner.preference.showHandle ? "@"+user.username : user.id}</p>
        </div>
        {g && !self ? (
          <div className="button-row">
            {g.mutual.has(id) ? (
              <span className="badge badge-blue">{t("Mutual follow")}</span>
            ) : null}
            <SocialForm
              action={g.following.has(id) ? "unfollow" : "follow"}
              target={id}
              label={g.following.has(id) ? "Unfollow" : "Follow"}
              primary
            />
            <SocialForm
              action={g.muted.has(id) ? "unmute" : "mute"}
              target={id}
              label={g.muted.has(id) ? "Unmute" : "Mute"}
            />
            <SocialForm action="block" target={id} label="Block" />
            {compare ? (
              <Link className="button" href="#rival">
                {t("Compare with me")}
              </Link>
            ) : null}
          </div>
        ) : null}
      </section>
      {g ? <SocialNav /> : null}
      {permits(owner, viewer, "lists") ? (
        <section className="panel form-grid">
          {(
            [
              ["Following", owner.following],
              ["Followers", owner.followers],
            ] as const
          ).map(([label, ids]) => {
            const list = [...ids].filter(
              (uid) => active(uid) && !g?.blocked.has(uid),
            );
            return (
              <details key={label}>
                <summary>
                  {t(label)} ({list.length})
                </summary>
                <ul>
                  {list.map((uid) => (
                    <li key={uid}>
                      <PlayerLink id={uid} />
                    </li>
                  ))}
                </ul>
              </details>
            );
          })}
        </section>
      ) : null}
      {show ? (
        <>
          <section className="panel stack">
            <div className="button-row">
              <strong>
                {t("Rating")}: {rating ?? "-"}
              </strong>
              <span>
                {t("Peak rating")}:{" "}
                {records.length
                  ? Math.max(...records.map((r) => r.rating))
                  : "-"}
              </span>
              <span>
                {t("Solved problems")}: {theirs.size}
              </span>
              {theirs.size > 0 ? (
                <span className="badge badge-blue">{t("First AC")}</span>
              ) : null}
              {records.length ? (
                <span className="badge badge-blue">{t("Rated contender")}</span>
              ) : null}
              {theirs.size >= 10 ? (
                <span className="badge badge-green">{t("AC")} 10</span>
              ) : null}
            </div>
            <h2 className="panel-title">{t("Activity")}</h2>
            <div className="social-heat">
              {days.map((day) => (
                <span
                  key={day}
                  title={day + ": " + (keys.get(day) ?? 0)}
                  data-level={Math.min(3, keys.get(day) ?? 0)}
                />
              ))}
            </div>
            <div className="button-row">
              {[...languages].map(([lang, n]) => (
                <span key={lang}>
                  {lang} · {Math.round((100 * n) / mine.length)}% ·{" "}
                  {successes.get(lang) ?? 0} {t("AC")}
                </span>
              ))}
            </div>
            {bot?.rankedVersionId &&
            ["pending", "rated"].includes(bot.state) ? (
              <Link className="link" href="/games/delivery">
                {t("Delivery Duel")}: {bot.rankedName} · {bot.rankedRating} ·{" "}
                {bot.rankedSets} {t("Evaluated sets")}
              </Link>
            ) : null}
            {compare ? (
              <p>
                {t("Head to head")}: {wins} / {draw} /{" "}
                {played.length - wins - draw}
              </p>
            ) : null}
          </section>
          <section id="rival" className="panel stack">
            <h2 className="panel-title">
              {t(compare ? "Rival comparison" : "Rating history")}
            </h2>
            {times.length ? (
              <>
                <svg
                  viewBox="0 0 500 110"
                  className="social-chart"
                  aria-label={t("Rating history")}
                  role="img"
                >
                  <polyline
                    points={line(id)}
                    stroke="var(--accent)"
                    fill="none"
                    strokeWidth="2"
                  />
                  {compare ? (
                    <polyline
                      points={line(viewer)}
                      stroke="var(--info)"
                      strokeWidth="2"
                      fill="none"
                    />
                  ) : null}
                </svg>
                <div className="button-row">
                  <span style={{ color: "var(--accent)" }}>
                    {user.displayName}
                  </span>
                  {compare ? (
                    <span style={{ color: "var(--info)" }}>{t("Mine")}</span>
                  ) : null}
                </div>
              </>
            ) : null}
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t("Difficulty")}</th>
                    <th>{user.displayName}</th>
                    {compare ? <th>{t("Mine")}</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {[...new Set(data.problems.map((p) => p.difficulty))]
                    .sort((a, b) => (a ?? -1) - (b ?? -1))
                    .map((d) => {
                      const count = (ids: Set<string>) =>
                        data.problems.filter(
                          (p) => p.difficulty === d && ids.has(p.id),
                        ).length;
                      return (
                        <tr key={String(d)}>
                          <td>{d ?? t("Unrated")}</td>
                          <td>{count(theirs)}</td>
                          {compare ? <td>{count(yours)}</td> : null}
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
            {compare
              ? (
                  [
                    ["Both solved", [...theirs].filter((p) => yours.has(p))],
                    [
                      "Only this player solved",
                      [...theirs].filter((p) => !yours.has(p)),
                    ],
                    ["Only I solved", [...yours].filter((p) => !theirs.has(p))],
                  ] as const
                ).map(([label, ids]) => (
                  <details key={label}>
                    <summary>
                      {t(label)} ({ids.length})
                    </summary>
                    <ul>
                      {ids.map((p) => (
                        <li key={p}>
                          <Link className="link" href={"/problems/" + p}>
                            {data.byId.get(p)?.title}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </details>
                ))
              : null}
            {results.map(({ c, rank, other }) => (
              <div key={c.id} className="button-row">
                <Link href={"/contests/" + c.id} className="link">
                  {c.title}
                </Link>
                {t("Rank")}: {rank ?? "-"}{" "}
                {compare && other ? " / " + other : null}
                {compare && rank && other
                  ? t(
                      rank === other
                        ? "Draws"
                        : rank < other
                          ? "Wins"
                          : "Losses",
                    )
                  : null}
                {records.find((h) => h.contestId === c.id)?.rating}
              </div>
            ))}
          </section>
        </>
      ) : (
        <p>{t("Activity is private")}</p>
      )}
      <section className="panel stack">
        <h2 className="panel-title">{t("Published work")}</h2>
        {data.problems
          .filter((p) => p.authorId === id)
          .map((p) => (
            <Link key={p.id} className="link" href={"/problems/" + p.id}>
              {p.title}
            </Link>
          ))}
        {data.contests
          .filter((c) => c.organizerId === id)
          .map((c) => (
            <Link key={c.id} className="link" href={"/contests/" + c.id}>
              {c.title}
            </Link>
          ))}
      </section>
    </div>
  );
}
