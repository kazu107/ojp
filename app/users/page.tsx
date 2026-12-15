import { getI18n } from "@/lib/i18n/server";
import { getOptionalCurrentUser, publicPlayers } from "@/lib/store";
import { graph, visibleHandles } from "@/lib/social-graph";
import { PlayerLink, SocialNav } from "@/components/social";
import { SocialForm } from "@/components/social-controls";

export default async function Players({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const { t } = await getI18n(),
    me = await getOptionalCurrentUser();
  const g = me?.status === "active" ? await graph(me.id) : null;
  const params = await searchParams;
  const q = String(params.q ?? "")
    .trim()
    .toLowerCase();
  const handles = await visibleHandles();
  const users = publicPlayers()
    .filter(
      (u) =>
        !g?.blocked.has(u.id) &&
        [u.displayName, u.id, handles.has(u.id) ? u.username : ""].some((s) => s.toLowerCase().includes(q)),
    )
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
  const pages = Math.max(1, Math.ceil(users.length / 30)),
    page = Math.max(1, Math.min(pages, Math.trunc(Number(params.page)) || 1));
  const link = (n: number) =>
    "/users?" + new URLSearchParams({ q, page: String(n) });
  return (
    <div className="page stack">
      <h1 className="page-title">{t("Players")}</h1>
      {g ? <SocialNav /> : null}
      <form className="panel button-row" method="GET">
        <input
          type="search"
          className="input"
          name="q"
          placeholder={t("Display name, ID or public username")}
          defaultValue={q}
        />
        <button type="submit" className="button button-primary">
          {t("Search")}
        </button>
      </form>
      <section className="panel stack">
        {users.slice((page - 1) * 30, page * 30).map((u) => (
          <div className="social-event" key={u.id}>
            <PlayerLink id={u.id} />
            <span>
              {handles.has(u.id) ? "@"+u.username : u.id} {g?.mutual.has(u.id) ? t("Mutual follow") : ""}
            </span>
            {g && u.id !== g.id ? (
              <SocialForm
                target={u.id}
                action={g.following.has(u.id) ? "unfollow" : "follow"}
                label={g.following.has(u.id) ? "Unfollow" : "Follow"}
                primary={!g.following.has(u.id)}
              />
            ) : null}
          </div>
        ))}
        {!users.length ? <p>{t("No players found")}</p> : null}
        {pages > 1 ? (
          <nav className="pagination">
            {page > 1 ? <a href={link(page - 1)}>{t("Previous")}</a> : null}
            {page} / {pages}
            {page < pages ? <a href={link(page + 1)}>{t("Next")}</a> : null}
          </nav>
        ) : null}
      </section>
    </div>
  );
}
