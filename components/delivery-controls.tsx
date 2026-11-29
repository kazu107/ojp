"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CodeEditor } from "@/components/code-editor";
import { useI18n } from "@/components/i18n-provider";
import { DELIVERY_PYTHON_TEMPLATE } from "@/lib/delivery-templates";
import { SUBMISSION_LANGUAGES, type SubmissionLanguage } from "@/lib/languages";
import { languageLabel } from "@/lib/presentation";
import type { DeliveryTrialOpponent } from "@/lib/delivery-opponents";
import { deliveryMapLabels, type DeliveryMap } from "@/lib/delivery-game";
import { DEFAULT_DELIVERY_TRIAL, DELIVERY_TRIAL_MAPS, DELIVERY_TRIAL_SEED_MAX,
  parseDeliveryScenario, type DeliveryScenario } from "@/lib/delivery-scenarios";

export function DeliveryRefresh({ pending, watch = false }: { pending: boolean; watch?: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!pending && !watch) return;
    const refresh = () => { if (!document.hidden) router.refresh(); };
    const timer = setInterval(refresh, pending ? 2000 : 8000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [pending, router, watch]);
  return null;
}

function useDeliveryAction() {
  const router = useRouter(), { t } = useI18n();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const send = async (action: string, data: object = {}) => {
    setPending(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/games/delivery", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...data }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(typeof result.error === "string" ? t(result.error) : t("Unable to process delivery request"));
        return;
      }
      setNotice(action === "trial" ? t("Delivery trial queued") :
        action === "trial-consent" ? t("Trial preference saved") :
        action === "register" ? t("Delivery bot registered") :
        action === "withdraw" ? t("Delivery registration withdrawn") : t("Delivery evaluation queued"));
      router.refresh();
    } catch {
      setError(t("Unable to process delivery request"));
    } finally {
      setPending(false);
    }
  };
  return { send, notice, error, pending };
}

export function DeliveryTrialConsent({ enabled }: { enabled: boolean }) {
  const { t } = useI18n(), { send, pending, notice, error } = useDeliveryAction();
  return <div className="stack">
    <label className="button-row">
      <input type="checkbox" checked={enabled} disabled={pending}
        onChange={event => void send("trial-consent", { enabled: event.target.checked })} />
      {t("Allow other players to run private trials against my published bot")}
    </label>
    {notice ? <p role="status">{notice}</p> : null}
    {error ? <p role="alert">{error}</p> : null}
  </div>;
}

type ScenarioFields = { map: DeliveryMap; seedText: string; flipped: boolean };

function DeliveryTrialForm({ opponents, initial, fields, setFields, disabled, run }: {
  opponents: readonly DeliveryTrialOpponent[]; initial: string; fields: ScenarioFields;
  setFields: (fields: ScenarioFields) => void; disabled: boolean;
  run: (scenario: DeliveryScenario, opponentVersionId?: string) => void;
}) {
  const { t } = useI18n();
  const [opponent, setOpponent] = useState(initial);
  const unavailable = Boolean(opponent && !opponents.some(item => item.opponentVersionId === opponent));
  const scenario = /^[0-9]*$/.test(fields.seedText) ? parseDeliveryScenario({
    map: fields.map, flipped: fields.flipped, seed: fields.seedText ? Number(fields.seedText) : DEFAULT_DELIVERY_TRIAL.seed,
  }) : null;
  return <form id="delivery-trial" className="stack" onSubmit={event => {
    event.preventDefault();
    if (!disabled && !unavailable && scenario) run(scenario, opponent || undefined);
  }}>
    {opponents.length || unavailable ? <label className="field">{t("Trial opponent")}
      <select value={opponent} onChange={event => setOpponent(event.target.value)}>
        {unavailable ? <option value={opponent} disabled>{t("This opponent is not available for trials")}</option> : null}
        <option value="">{t("Standard delivery bot")}</option>
        {opponents.map(item => <option key={item.opponentVersionId} value={item.opponentVersionId}>
          {item.botName} (@{item.username})
        </option>)}
      </select>
    </label> : null}
    <fieldset className="stack">
      <legend>{t("Trial conditions")}</legend>
      <div className="form-grid">
        <label className="field">{t("Map")}
          <select value={fields.map} onChange={event => setFields({ ...fields, map: event.target.value as DeliveryMap })}>
            {DELIVERY_TRIAL_MAPS.map(map => <option key={map} value={map}>{t(deliveryMapLabels[map])}</option>)}
          </select>
        </label>
        <div className="field">
          <label className="field">{t("Seed")}
            <input inputMode="numeric" autoComplete="off" value={fields.seedText} placeholder={String(DEFAULT_DELIVERY_TRIAL.seed)}
              maxLength={10} aria-invalid={!scenario} aria-describedby={scenario ? undefined : "delivery-seed-error"}
              onChange={event => setFields({ ...fields, seedText: event.target.value })} />
          </label>
          <div className="button-row"><button type="button" className="button button-secondary"
            onClick={() => setFields({ ...fields,
              seedText: String(crypto.getRandomValues(new Uint32Array(1))[0] & DELIVERY_TRIAL_SEED_MAX) })}>
            {t("Random seed")}
          </button></div>
          {!scenario ? <small id="delivery-seed-error" role="alert">{t("Enter a whole-number seed from 0 to {max}.",
            { max: DELIVERY_TRIAL_SEED_MAX })}</small> : null}
        </div>
        <label className="field">{t("Starting positions")}
          <select value={fields.flipped ? "swapped" : "original"}
            onChange={event => setFields({ ...fields, flipped: event.target.value === "swapped" })}>
            <option value="original">{t("Original")}</option>
            <option value="swapped">{t("Swapped")}</option>
          </select>
        </label>
      </div>
    </fieldset>
    <div className="button-row">
      <button className="button button-secondary" type="submit" disabled={disabled || unavailable || !scenario}>
        {t(opponents.length || unavailable ? "Run private trial" : "Try against the standard bot")}
      </button>
    </div>
  </form>;
}

export function DeliveryBotEditor({ bot, trialPending, opponents, selectedOpponent, invalidOpponent }: {
  bot: { name: string; language: SubmissionLanguage; sourceCode: string } | null; trialPending: boolean;
  opponents: readonly DeliveryTrialOpponent[]; selectedOpponent?: string; invalidOpponent: boolean;
}) {
  const { t } = useI18n();
  const { send, pending, notice, error } = useDeliveryAction();
  const [language, setLanguage] = useState<SubmissionLanguage>(bot?.language ?? "python");
  const [drafts, setDrafts] = useState<Partial<Record<SubmissionLanguage, string>>>({
    python: DELIVERY_PYTHON_TEMPLATE, pypy: DELIVERY_PYTHON_TEMPLATE,
    ...(bot ? { [bot.language]: bot.sourceCode } : {}),
  });
  const [name, setName] = useState(bot?.name ?? "");
  const [scenarioFields, setScenarioFields] = useState<ScenarioFields>({
    map: DEFAULT_DELIVERY_TRIAL.map, seedText: String(DEFAULT_DELIVERY_TRIAL.seed), flipped: DEFAULT_DELIVERY_TRIAL.flipped,
  });
  const sourceCode = drafts[language] ?? "";
  const initialOpponent = selectedOpponent ?? (invalidOpponent ? "unavailable" : "");
  return <div className="stack">
    <label className="field">{t("Language")}
      <select value={language} onChange={e => setLanguage(e.target.value as SubmissionLanguage)}>
        {SUBMISSION_LANGUAGES.map(lang => <option key={lang} value={lang}>{languageLabel(lang)}</option>)}
      </select>
    </label>
    <CodeEditor language={language} value={sourceCode} minHeight={260}
      ariaLabel={t("Bot source code")} onChange={code => setDrafts(previous => ({ ...previous, [language]: code }))} />
    <DeliveryTrialForm key={initialOpponent} initial={initialOpponent} opponents={opponents}
      fields={scenarioFields} setFields={setScenarioFields}
      disabled={pending || trialPending || !sourceCode.trim()}
      run={(scenario, opponentVersionId) => void send("trial", { language, sourceCode, opponentVersionId, scenario })} />
    <label className="field">{t("Bot name")}
      <input value={name} onChange={e => setName(e.target.value)} maxLength={40} autoComplete="off" />
    </label>
    <div className="button-row">
      <button className="button button-primary" type="button" disabled={pending || !sourceCode.trim() || !name.trim()}
        onClick={() => void send("register", { language, sourceCode, name })}>
        {bot ? t("Replace registered bot") : t("Register for evaluation")}
      </button>
      {bot ? <button className="button button-secondary" type="button" disabled={pending}
        onClick={() => void send("withdraw")}>{t("Withdraw bot")}</button> : null}
    </div>
    {notice ? <p role="status">{notice}</p> : null}
    {error ? <p role="alert">{error}</p> : null}
  </div>;
}

export function DeliveryAdmin({ evaluationId, failed, busy }: { evaluationId?: string; failed: boolean; busy: boolean }) {
  const { t } = useI18n();
  const { send, pending, notice, error } = useDeliveryAction();
  return <div className="stack">
    <div className="button-row">
      {failed ? <button className="button button-secondary" type="button" disabled={pending}
        onClick={() => void send("retry", { id: evaluationId })}>{t("Retry failed delivery matches")}</button> :
        <button className="button button-secondary" type="button" disabled={pending || busy}
          onClick={() => void send("start")}>{t("Start manual evaluation")}</button>}
    </div>
    {notice ? <p role="status">{notice}</p> : null}
    {error ? <p role="alert">{error}</p> : null}
  </div>;
}
