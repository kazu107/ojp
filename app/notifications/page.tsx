import { notFound } from "next/navigation";
import { getOptionalCurrentUser } from "@/lib/store";
import { getI18n } from "@/lib/i18n/server";
import { graph } from "@/lib/social-graph";
import { ActivityList, SocialNav } from "@/components/social";

export default async function Notifications() {
  const me = await getOptionalCurrentUser();
  if (me?.status !== "active") notFound();
  const { t } = await getI18n();
  return (
    <div className="page stack">
      <h1 className="page-title">{t("Notifications")}</h1>
      <SocialNav />
      <ActivityList g={await graph(me.id)} notifications />
    </div>
  );
}
