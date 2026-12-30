"use client";

import { useId, useState } from "react";
import { getRecaptchaToken } from "@/lib/security/recaptchaClient";
import { appendTenantParam } from "@/lib/http/tenantParam";
import {
  parseEnabledPlatforms,
  type SharePlatformId,
} from "@/lib/waitlist/socialPlatforms";
import { translate, type MessageCatalog } from "@/lib/i18n/messages";
import { pageAround } from "@/lib/widget/pageAround";
import { SignupSuccess } from "./SignupSuccess";

interface Question {
  question_value: string;
  optional: boolean;
  answer_value: string[] | null;
}

/** Layout shapes — see src/lib/widget/types.ts. "full" is the hosted-page form. */
export type SignupVariant = "full" | "mini" | "docked";

interface Props {
  campaignId: string;
  requiredContactDetail: "EMAIL" | "PHONE" | "BOTH" | "EITHER";
  usesFirstnameLastname: boolean;
  questions: Question[];
  referredBySignupToken?: string;
  buttonColor: string;
  successMessage: string;
  /** Label for the primary CTA on the full form. Compact variants show "Join". */
  joinButtonLabel: string;
  /** CTA shape: "rounded" (default) or "pill". Docked stays a pill regardless. */
  joinButtonShape?: "rounded" | "pill";
  /** "full" (default) collects everything; "mini"/"docked" are email-only. */
  variant?: SignupVariant;
  /** When embedded in an iframe, emit a `vizzybl:signup` DOM event on success. */
  embedded?: boolean;
  /** Post-signup AI voice conversation config (the CTA shown on success). */
  aiConversation?: { enabled: boolean; introLine?: string; /** The notice line, while the launch reads chats with AI (ADR-0032). */ notice?: { brand: string } };
  /**
   * The questions as this page shows them, in its language (PAGE_LANGUAGES_ENABLED), by position. The
   * answer sent is still the launch's own option, so answers stay comparable across languages.
   */
  questionLabels?: Array<{ question: string; answers: string[] | null }>;
  /** Resolved message catalog + locale for the visitor's language. */
  messages: MessageCatalog;
  locale: string;
  /**
   * What people agree to (CONSENT_WORDING_ENABLED, piece F3): the words under the button with a link
   * to the privacy policy, and the optional offers box, never ticked for them. Each is sent back as
   * its version id. Absent: the form is as it was.
   */
  consent?: SignupConsent;
  /**
   * The team only preview of an idea's page (SITES_PUBLISH_ENABLED): sign-ups are tests, never
   * counted and gone in a day, and the confirm email goes only to the signed in person.
   */
  preview?: boolean;
}

/** The words a form shows and the version ids it sends back. */
export interface SignupConsent {
  words: string;
  version: string;
  privacyUrl: string | null;
  /** "Privacy Policy" in the page's language. */
  privacyLabel: string;
  offers: { words: string; version: string } | null;
}

interface SuccessState {
  alreadyJoined: boolean;
  referralToken: string;
  referralLink: string;
  totalSignups: number;
  needsVerification: boolean;
  /** 1-based waitlist position; null until verified (verification campaigns). */
  rank: number | null;
  amountReferred: number;
  /** Share-message template rendered server-side (merge vars resolved, no link). */
  shareMessage: string;
  enabledPlatforms: SharePlatformId[];
  hideCounts: boolean;
}

/** Read the 5 standard UTM params from the current URL (undefined if none). */
function readUtm(): Record<string, string> | undefined {
  if (typeof window === "undefined") return undefined;
  const p = new URLSearchParams(window.location.search);
  const utm: Record<string, string> = {};
  for (const k of ["source", "medium", "campaign", "content", "term"] as const) {
    const v = p.get(`utm_${k}`);
    if (v) utm[k] = v;
  }
  return Object.keys(utm).length ? utm : undefined;
}

export function SignupForm({
  campaignId,
  requiredContactDetail,
  usesFirstnameLastname,
  questions,
  referredBySignupToken,
  buttonColor,
  successMessage,
  joinButtonLabel,
  joinButtonShape = "rounded",
  variant = "full",
  embedded = false,
  aiConversation,
  messages,
  locale,
  questionLabels,
  consent,
  preview = false,
}: Props) {
  const t = (key: string, vars?: Record<string, string | number>) =>
    translate(messages, key, vars);
  const formId = useId();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<"idle" | "submitting" | "error" | "success">("idle");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<SuccessState | null>(null);
  const [offers, setOffers] = useState(false);

  // Join CTA corner radius. The docked variant keeps rounded-full (it's docked
  // inside a pill-shaped input); full + mini honour the founder's shape choice.
  const ctaRadius = joinButtonShape === "pill" ? "rounded-full" : "rounded-md";

  // Compact variants collect email only — names, phone, and questions are
  // suppressed regardless of campaign config (the API still validates).
  const compact = variant !== "full";
  const showName = !compact && usesFirstnameLastname;
  const showEmail = compact || requiredContactDetail !== "PHONE";
  const showPhone =
    !compact &&
    (requiredContactDetail === "PHONE" ||
      requiredContactDetail === "BOTH" ||
      requiredContactDetail === "EITHER");
  const shownQuestions = compact ? [] : questions;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus("submitting");
    setError(null);

    const body: Record<string, unknown> = {};
    if (showName) {
      body.firstName = firstName.trim();
      body.lastName = lastName.trim();
    }
    if (showEmail && email.trim()) body.email = email.trim();
    if (showPhone && phone.trim()) body.phone = phone.trim();
    // Another site's own `?ref=` can be anything: one that can't be a friend's code never stops a sign-up.
    if (referredBySignupToken && /^[A-Za-z0-9_-]{1,64}$/.test(referredBySignupToken)) body.referredBySignupToken = referredBySignupToken;
    const answerList = shownQuestions
      .filter((q) => (answers[q.question_value] ?? "").length > 0)
      .map((q) => ({ question_value: q.question_value, answer_value: answers[q.question_value]! }));
    if (answerList.length) body.answers = answerList;

    const utm = readUtm();
    if (utm) body.utm = utm;
    // Where they came from, or for an embedded form the page it is on.
    const from = embedded ? pageAround() : document.referrer;
    if (from) body.referrerUrl = from.slice(0, 2000);
    // The language this visitor is viewing the widget in (server re-validates).
    body.locale = locale;
    // The version of the words they saw, and the offers box's only when they ticked it.
    if (consent) {
      body.consentVersion = consent.version;
      if (offers && consent.offers) body.offersVersion = consent.offers.version;
    }

    try {
      const recaptchaToken = await getRecaptchaToken("signup");
      if (recaptchaToken) body.recaptchaToken = recaptchaToken;

      const res = await fetch(
        appendTenantParam(`/api/waitlist/${campaignId}/signup${preview ? "?preview=1" : ""}`),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        const issues = Array.isArray(data.issues)
          ? data.issues.map((i: unknown) => (typeof i === "string" ? i : (i as { message?: string }).message)).join(", ")
          : null;
        setError(issues || data.error || t("widget.common.error"));
        setStatus("error");
        return;
      }
      setSuccess({
        alreadyJoined: !!data.alreadyJoined,
        referralToken: data.referralToken,
        referralLink: data.referralLink,
        totalSignups: data.totalSignups,
        needsVerification: !!data.needsVerification,
        rank: typeof data.rank === "number" ? data.rank : null,
        amountReferred: typeof data.amountReferred === "number" ? data.amountReferred : 0,
        shareMessage: typeof data.shareMessage === "string" ? data.shareMessage : "",
        enabledPlatforms: parseEnabledPlatforms(data.enabledSharePlatforms),
        hideCounts: !!data.hideCounts,
      });
      setStatus("success");
      // In an embed, let the host page react (analytics, redirect, etc.). The
      // embed wrapper bridges this DOM event to a postMessage to the parent.
      if (embedded && typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("vizzybl:signup", {
            detail: {
              alreadyJoined: !!data.alreadyJoined,
              needsVerification: !!data.needsVerification,
              totalSignups: data.totalSignups,
            },
          }),
        );
      }
    } catch {
      setError(t("widget.common.networkError"));
      setStatus("error");
    }
  }

  if (status === "success" && success?.needsVerification) {
    return (
      <section className="space-y-2 rounded-xl border border-neutral-200 p-5 text-center dark:border-neutral-800">
        <h2 className="text-lg font-semibold">{t("widget.signup.verify.title")}</h2>
        <p className="text-sm text-neutral-500">{t("widget.signup.verify.body")}</p>
      </section>
    );
  }

  if (status === "success" && success) {
    return (
      <SignupSuccess
        campaignId={campaignId}
        heading={success.alreadyJoined ? t("widget.success.alreadyOnList") : successMessage}
        totalSignups={success.totalSignups}
        hideCounts={success.hideCounts}
        rank={success.rank}
        amountReferred={success.amountReferred}
        referralLink={success.referralLink}
        referralToken={success.referralToken}
        shareMessage={success.shareMessage}
        enabledPlatforms={success.enabledPlatforms}
        buttonColor={buttonColor}
        aiConversation={aiConversation}
        messages={messages}
        locale={locale}
      />
    );
  }

  // Docked: a single inline row with the button tucked inside the email field.
  if (variant === "docked") {
    return (
      <form onSubmit={onSubmit} className="space-y-2">
        <div className="relative">
          <input
            type="email"
            required
            value={email}
            placeholder={t("widget.signup.emailPlaceholder")}
            aria-label={t("widget.signup.email")}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-full border border-neutral-300 py-2.5 pl-4 pr-28 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          />
          <button
            type="submit"
            disabled={status === "submitting"}
            className="absolute right-1 top-1 bottom-1 rounded-full px-4 text-sm font-semibold text-white disabled:opacity-60"
            style={{ backgroundColor: buttonColor }}
          >
            {status === "submitting" ? "…" : t("widget.signup.join")}
          </button>
        </div>
        {consent ? <ConsentLines consent={consent} offers={offers} onOffers={setOffers} /> : null}
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
      </form>
    );
  }

  // Mini: email + button on one inline row.
  if (variant === "mini") {
    return (
      <form onSubmit={onSubmit} className="space-y-2">
        <div className="flex gap-2">
          <input
            type="email"
            required
            value={email}
            placeholder={t("widget.signup.emailPlaceholder")}
            aria-label={t("widget.signup.email")}
            onChange={(e) => setEmail(e.target.value)}
            className="flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          />
          <button
            type="submit"
            disabled={status === "submitting"}
            className={`shrink-0 ${ctaRadius} px-4 py-2 text-sm font-semibold text-white disabled:opacity-60`}
            style={{ backgroundColor: buttonColor }}
          >
            {status === "submitting" ? t("widget.signup.joining") : t("widget.signup.join")}
          </button>
        </div>
        {consent ? <ConsentLines consent={consent} offers={offers} onOffers={setOffers} /> : null}
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
      </form>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {showName ? (
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("widget.signup.firstName")} value={firstName} onChange={setFirstName} required />
          <Field label={t("widget.signup.lastName")} value={lastName} onChange={setLastName} required />
        </div>
      ) : null}

      {showEmail ? (
        <Field
          label={t("widget.signup.email")}
          type="email"
          value={email}
          onChange={setEmail}
          required={requiredContactDetail !== "EITHER"}
          placeholder={t("widget.signup.emailPlaceholder")}
        />
      ) : null}

      {showPhone ? (
        <Field
          label={t("widget.signup.phone")}
          type="tel"
          value={phone}
          onChange={setPhone}
          required={requiredContactDetail === "PHONE" || requiredContactDetail === "BOTH"}
        />
      ) : null}

      {shownQuestions.map((q, qi) => (
        <div key={q.question_value} className="space-y-1">
          <label htmlFor={`${formId}-q${qi}`} className="block text-sm font-medium">
            {questionLabels?.[qi]?.question || q.question_value}
            {q.optional ? (
              <span className="text-neutral-400"> {t("widget.signup.optional")}</span>
            ) : null}
          </label>
          {q.answer_value ? (
            <select
              id={`${formId}-q${qi}`}
              required={!q.optional}
              value={answers[q.question_value] ?? ""}
              onChange={(e) => setAnswers((a) => ({ ...a, [q.question_value]: e.target.value }))}
              className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
            >
              <option value="">{t("widget.signup.selectPlaceholder")}</option>
              {q.answer_value.map((opt, oi) => (
                <option key={opt} value={opt}>{questionLabels?.[qi]?.answers?.[oi] || opt}</option>
              ))}
            </select>
          ) : (
            <input
              id={`${formId}-q${qi}`}
              required={!q.optional}
              value={answers[q.question_value] ?? ""}
              onChange={(e) => setAnswers((a) => ({ ...a, [q.question_value]: e.target.value }))}
              className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
            />
          )}
        </div>
      ))}

      {error ? <p className="text-sm text-red-600">{error}</p> : null}

      {consent?.offers ? <OffersBox words={consent.offers.words} checked={offers} onChange={setOffers} /> : null}

      <button
        type="submit"
        disabled={status === "submitting"}
        className={`w-full ${ctaRadius} px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60`}
        style={{ backgroundColor: buttonColor }}
      >
        {status === "submitting" ? t("widget.signup.joining") : joinButtonLabel}
      </button>
      {consent ? <ConsentWords consent={consent} /> : null}
    </form>
  );
}

/** The offers box (F3, decision 6): its own purpose, never ticked for them. */
function OffersBox({ words, checked, onChange }: { words: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 rounded border-neutral-300" />
      <span>{words}</span>
    </label>
  );
}

/** What they agree to, under the button, with the privacy policy beside it. */
function ConsentWords({ consent }: { consent: SignupConsent }) {
  return (
    <p className="text-xs text-neutral-500">
      {consent.words}
      {consent.privacyUrl ? (
        <>
          {" "}
          <a href={consent.privacyUrl} target="_blank" rel="noopener noreferrer" className="underline">
            {consent.privacyLabel}
          </a>
        </>
      ) : null}
    </p>
  );
}

/** The compact forms' lines under their one row: the box, then the words. */
function ConsentLines({ consent, offers, onOffers }: { consent: SignupConsent; offers: boolean; onOffers: (v: boolean) => void }) {
  return (
    <div className="space-y-1">
      {consent.offers ? <OffersBox words={consent.offers.words} checked={offers} onChange={onOffers} /> : null}
      <ConsentWords consent={consent} />
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  required = false,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      <input
        id={id}
        type={type}
        value={value}
        required={required}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
      />
    </div>
  );
}
