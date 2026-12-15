import Link from "next/link";
import { notFound } from "next/navigation";
import { getOptionalCurrentUser, findUser } from "@/lib/store";
import { getI18n } from "@/lib/i18n/server";
import { graph } from "@/lib/social-graph";
import { active, roomsFor } from "@/lib/social";
import { deliveryEnabled } from "@/lib/delivery-store";
import { deliveryTrialOpponentsForVersions } from "@/lib/delivery-opponents";
import { prisma } from "@/lib/db/prisma";
import { PlayerLink, SocialNav } from "@/components/social";
import { SocialForm } from "@/components/social-controls";
import { DeliveryRefresh } from "@/components/delivery-controls";

export default async function Friends() {
  const me = await getOptionalCurrentUser();
  if (me?.status !== "active") notFound();
  const { t } = await getI18n(),
    g = await graph(me.id);
  const ids = [...g.following].filter((id) => active(id) && !g.blocked.has(id));
  const bots = deliveryEnabled()
    ? await prisma.deliveryLadderEntry.findMany({
        where: { userId: { in: ids }, state: { in: ["rated", "pending"] } },
        select: {
          userId: true,
          rankedVersionId: true,
          rankedName: true,
          state: true,
        },
      })
    : [];
  const allowed = new Set(
    (
      await deliveryTrialOpponentsForVersions(
        me.id,
        bots.flatMap((b) => (b.rankedVersionId ? [b.rankedVersionId] : [])),
      )
    ).map((o) => o.opponentVersionId),
  );
  const rooms = deliveryEnabled() ? await roomsFor(g) : [];
  return (
    <div className="page stack">
      <h1 className="page-title">{t("Friends")}</h1>
      <SocialNav />
      <section className="panel stack">
        <div className="button-row">
          <Link className="link" href={"/users/" + g.id}>
            {t("Public profile")}
          </Link>
          <Link className="link" href="/submissions?mine=following">
            {t("Following submissions")}
          </Link>
          {deliveryEnabled() ? (
            <Link className="link" href="/games/delivery?friends=1">
              {t("Delivery standings")}
            </Link>
          ) : null}
        </div>
        {ids.length ? (
          <SocialForm action="invite" label="Send match invitations" primary>
            <p className="text-soft">
              {t(
                "Invite one followed player or up to three mutuals. All players must accept with rated bots. No rating changes.",
              )}
            </p>
            {ids.map((id) => {
              const bot = bots.find((b) => b.userId === id);
              return (
                <div key={id} className="button-row">
                  <input
                    type="checkbox"
                    name="players"
                    value={id}
                    disabled={bot?.state !== "rated"}
                    aria-label={findUser(id)?.displayName}
                  />
                  <PlayerLink id={id} />
                  {g.mutual.has(id) ? (
                    <span className="badge badge-blue">
                      {t("Mutual follow")}
                    </span>
                  ) : null}
                  {bot?.rankedName}
                  {bot?.rankedVersionId && allowed.has(bot.rankedVersionId) ? (
                    <Link
                      className="link"
                      href={
                        "/games/delivery?opponent=" +
                        bot.rankedVersionId +
                        "#delivery-trial"
                      }
                    >
                      {t("Try against this player")}
                    </Link>
                  ) : null}
                </div>
              );
            })}
          </SocialForm>
        ) : (
          <Link className="link" href="/users">
            {t("Find players")}
          </Link>
        )}
      </section>
      <DeliveryRefresh
        pending={rooms.some((r) =>
          r.games.some((m) => m.status === "running" || m.status === "queued"),
        )}
      />
      {rooms.map((room) => {
        const points = new Map(room.players.map((id) => [id, 0]));
        for (const game of room.games) {
          if (game.status !== "completed") continue;
          if (game.winner === null) {
            for (const p of [game.a, game.b]) points.set(p, points.get(p)! + 1);
          } else {
            const p = game.winner === "0" ? game.a : game.b;
            points.set(p, points.get(p)! + 3);
          }
        }
        return (
          <section key={room.id} className="panel stack">
            <h2 className="panel-title">
              {t(
                room.players.length > 2
                  ? "Friends tournament"
                  : "Match invitation",
              )}
            </h2>
            <div className="button-row">
              {[...points]
                .sort((a, b) => b[1] - a[1])
                .map(([id, score]) => (
                  <span key={id}>
                    <PlayerLink id={id} /> ·{" "}
                    {room.status === "pending"
                      ? t(room.accepted.includes(id) ? "Confirmed" : "Pending")
                      : score}
                  </span>
                ))}
            </div>
            {room.status === "pending" ? (
              <div className="button-row">
                {!room.accepted.includes(me.id) ? (
                  <SocialForm
                    primary
                    action="accept"
                    target={room.id}
                    label="Accept invitation"
                  />
                ) : null}
                <SocialForm
                  action="decline"
                  target={room.id}
                  label="Cancel invitation"
                />
              </div>
            ) : (
              room.games.map((game) => (
                <div key={game.id} className="button-row">
                  <PlayerLink id={game.a} /> / <PlayerLink id={game.b} />
                  <Link
                    className="link"
                    href={"/games/delivery/matches/" + game.id}
                  >
                    {t(
                      game.status === "completed"
                        ? "Match replays"
                        : game.status === "failed"
                          ? "Failed"
                          : "WJ",
                    )}
                  </Link>
                </div>
              ))
            )}
          </section>
        );
      })}
    </div>
  );
}
