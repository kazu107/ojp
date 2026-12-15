import { notFound } from "next/navigation";
import { getOptionalCurrentUser } from "@/lib/store";
import { getI18n } from "@/lib/i18n/server";
import { graph } from "@/lib/social-graph";
import { noticeKinds } from "@/lib/social";
import { noticeLabels, PlayerLink, SocialNav } from "@/components/social";
import { SocialForm } from "@/components/social-controls";

export default async function Settings() {
  const me = await getOptionalCurrentUser();
  if (me?.status !== "active") notFound();
  const g = await graph(me.id),
    { t } = await getI18n();
  return (
    <div className="page stack">
      <h1 className="page-title">{t("Social settings")}</h1>
      <SocialNav />
      <section className="panel stack">
        <SocialForm action="settings" primary label="Save">
          <label>
            <input type="checkbox" name="showHandle" defaultChecked={g.preference.showHandle} />{" "}
            {t("Show my username in player search and social profiles")} (@{me.username})
          </label>
          <div className="form-grid">
            {(
              [
                ["lists", "Follow lists"],
                ["activity", "Activity visibility"],
                ["invites", "Allow invitations"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="field">
                {t(label)}
                <select
                  name={key}
                  className="select"
                  defaultValue={g.preference[key]}
                >
                  {Object.entries({
                    public: "Everyone",
                    followers: "Followers",
                    mutual: "Mutual follows",
                    private: key === "invites" ? "Nobody" : "Only me",
                  }).map(([v, l]) => (
                    <option key={v} value={v}>
                      {t(l)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <h2 className="panel-title">{t("Notifications")}</h2>
          <div className="form-grid">
            {noticeKinds.map((k) => (
              <label key={k}>
                <input
                  type="checkbox"
                  name="enabled"
                  value={k}
                  defaultChecked={!g.preference.disabled.includes(k)}
                />{" "}
                {t(noticeLabels[k])}
              </label>
            ))}
          </div>
        </SocialForm>
      </section>
      {(
        [
          ["Blocked players", g.blocking, "unblock", "Unblock"],
          ["Muted players", g.muted, "unmute", "Unmute"],
        ] as const
      ).map(([label, ids, action, button]) =>
        ids.size ? (
          <section key={label} className="panel stack">
            <h2 className="panel-title">{t(label)}</h2>
            {[...ids].map((id) => (
              <div key={id} className="button-row">
                <PlayerLink id={id} />
                <SocialForm action={action} label={button} target={id} />
              </div>
            ))}
          </section>
        ) : null,
      )}
    </div>
  );
}
