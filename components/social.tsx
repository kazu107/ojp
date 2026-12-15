import Link from "next/link";
import { getI18n } from "@/lib/i18n/server";
import { findUser } from "@/lib/store";
import { formatDate } from "@/lib/presentation";
import { socialFeed } from "@/lib/social";
import type { Graph } from "@/lib/social-graph";
import { SocialForm } from "./social-controls";

export const noticeLabels = {
  follow: "New follower",
  mutual: "Mutual follow",
  problem: "Published a problem",
  contest: "Created a contest",
  reminder: "Contest starts soon",
  passed: "Overtook you in Delivery Duel",
  invite: "Match invitation",
  accepted: "First AC",
  best: "Personal best",
};

export function PlayerLink({ id }: { id: string }) {
  const u = findUser(id);
  return u?.status === "active" ? (
    <Link className="link" href={"/users/" + encodeURIComponent(id)}>
      {u.displayName}
    </Link>
  ) : (
    <>{id}</>
  );
}

export async function SocialNav() {
  const { t } = await getI18n();
  return (
    <nav className="button-row">
      {[
        ["/users", "Players"],
        ["/friends", "Friends"],
        ["/notifications", "Notifications"],
        ["/friends/settings", "Social settings"],
      ].map(([href, label]) => (
        <Link className="button button-secondary" key={href} href={href}>
          {t(label)}
        </Link>
      ))}
    </nav>
  );
}

export async function FriendsToggle({
  base,
  selected,
}: {
  base: string;
  selected: boolean;
}) {
  const { t } = await getI18n();
  return (
    <nav className="button-row">
      <Link
        className={
          "button " + (!selected ? "button-primary" : "button-secondary")
        }
        href={base}
      >
        {t("All")}
      </Link>
      <Link
        className={
          "button " + (selected ? "button-primary" : "button-secondary")
        }
        href={base + (base.includes("?") ? "&" : "?") + "friends=1"}
      >
        {t("Following and me")}
      </Link>
    </nav>
  );
}

export async function ActivityList({
  g,
  notifications = false,
}: {
  g: Graph;
  notifications?: boolean;
}) {
  const { t, locale } = await getI18n();
  const rows = await socialFeed(g, notifications);
  return (
    <section className="panel stack">
      {notifications && rows.some((r) => r.at > Number(g.preference.readAt)) ? (
        <SocialForm action="read" label="Mark all as read" />
      ) : null}
      {!rows.length ? <p className="empty">{t("No recent activity")}</p> : null}
      {rows.map((row, i) => (
        <div className="social-event" key={i}>
          <span>
            {notifications && row.at > Number(g.preference.readAt) ? (
              <span className="badge badge-blue">{t("Unread")}</span>
            ) : null}{" "}
            <PlayerLink id={row.actor} />
          </span>
          <Link href={row.href} className="link">
            {t(noticeLabels[row.kind])} {row.title}
          </Link>
          <time>{formatDate(new Date(row.at).toISOString(), locale)}</time>
        </div>
      ))}
    </section>
  );
}
