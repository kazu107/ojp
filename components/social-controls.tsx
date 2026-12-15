"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useI18n } from "./i18n-provider";

export function SocialForm({
  action,
  target,
  children,
  label,
  primary = false,
}: {
  action: string;
  target?: string;
  children?: React.ReactNode;
  label: string;
  primary?: boolean;
}) {
  const { t } = useI18n(),
    router = useRouter();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [saved, setSaved] = useState(false);
  return (
    <form
      className={children ? "stack" : "social-action"}
      onChange={() => setSaved(false)}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const form = new FormData(e.currentTarget);
        setBusy(true);
        setError("");
        setSaved(false);
        try {
          const result = await fetch("/api/social", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action,
              target,
              players: form.getAll("players"),
              disabled: Array.from(
                e.currentTarget.querySelectorAll<HTMLInputElement>(
                  'input[name="enabled"]:not(:checked)',
                ),
                (field) => field.value,
              ),
              invites: form.get("invites"),
              lists: form.get("lists"),
              showHandle: form.has("showHandle"),
              activity: form.get("activity"),
            }),
          });
          if (!result.ok) throw Error((await result.json()).error);
          setSaved(true);
          window.dispatchEvent(new Event("ojp-social"));
          router.refresh();
        } catch (err) {
          setError(
            t(
              err instanceof Error
                ? err.message
                : "Unable to update social settings",
            ),
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
      <button
        className={
          "button " + (primary ? "button-primary" : "button-secondary")
        }
        disabled={busy}
      >
        {t(label)}
      </button>
      {error ? (
        <span role="alert">{error}</span>
      ) : saved && children ? (
        <span role="status">{t("Saved")}</span>
      ) : null}
    </form>
  );
}

export function NotificationBell() {
  const { t } = useI18n();
  const [count, setCount] = useState(0);
  useEffect(() => {
    let disposed = false,
      sequence = 0;
    const check = async () => {
      if (document.hidden) return;
      const ticket = ++sequence;
      try {
        const res = await fetch("/api/social", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!disposed && sequence === ticket) setCount(data.unread);
      } catch {
        /* Keep the most recent known count until the next poll. */
      }
    };
    void check();
    const timer = setInterval(check, 90000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("ojp-social", check);
    return () => {
      disposed = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("ojp-social", check);
    };
  }, []);
  return (
    <Link
      href="/notifications"
      className="button button-secondary"
      aria-label={t("Notifications") + ": " + count}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        aria-hidden="true"
      >
        <path d="M5 10a7 7 0 0 1 14 0v4l2 4H3l2-4zM9 21q3 3 6 0" />
      </svg>
      {count > 0 ? <span>{count}</span> : null}
    </Link>
  );
}
