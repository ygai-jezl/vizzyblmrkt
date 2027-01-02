"use client";

import { useState } from "react";
import { LaunchLanguages } from "./LaunchLanguages";
import { useRouter } from "next/navigation";
import { withStrategyPick, type CampaignSettings } from "@/lib/admin/campaignSettings";
import { buildSettingsPayload, questionErrors, toUiQuestion, type UiQuestion } from "@/lib/admin/campaignSettingsPayload";
import { QUESTION_COPY } from "@/lib/waitlist/questionWords";
import { QuestionAnswers } from "./ideas/QuestionAnswers";
import type { EmailSenderConfig } from "@/lib/types/tenant";
import { LOCALES, isLiveSupportedLocale, languageName } from "@/lib/i18n/locale";
import { place } from "@/lib/nav/places";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { ideaWord } from "@/lib/nav/terms";
import { useWords } from "./nav/WordsProvider";
import { READ_WITH_AI } from "@/lib/voiceInsights/words";
import type { Idea } from "@/lib/types/campaign";
import type { OwnWords } from "@/lib/ideas/audience";
import { OFFER_COPY, settingsTarget } from "@/lib/ideas/offerWords";
import { WHO_WORDS, peopleLine } from "@/lib/ideas/words";
import { BRAND_KIT_VOICE_ROUTE } from "@/lib/content/brandKit";
import { LaunchWhatsNew } from "./whatsNew/NewsletterWhatsNew";
import { NewsletterNote } from "./newsletter/NewsletterNote";
import { launchWhatsNewMoved, type LaunchNewsletterView } from "@/lib/newsletter/launchEnd";

const CONTACT_OPTIONS: { value: CampaignSettings["requiredContactDetail"]; label: string }[] = [
  { value: "EMAIL", label: "Email only" },
  { value: "PHONE", label: "Phone only" },
  { value: "BOTH", label: "Email and phone" },
  { value: "EITHER", label: "Email or phone" },
];

type Strategy = CampaignSettings["strategy"];
type AiConversation = CampaignSettings["aiConversation"];
type OffboardingEmail = CampaignSettings["offboardingEmail"];

const CAMPAIGN_GOAL_OPTIONS: { value: Strategy["campaignGoal"]; label: string }[] = [
  { value: "PRE_LAUNCH_WAITLIST", label: "Build Pre-Launch Waitlist" },
  { value: "ENTERPRISE_LEAD_GEN", label: "Enterprise Lead Generation" },
  { value: "COHORT_WAVE_RELEASE", label: "Cohort Access Wave Release" },
  { value: "GENERAL_AVAILABILITY", label: "Direct Product Launch / GA" },
  { value: "EVENT_REGISTRATION", label: "Event / Webinar Registration" },
];

const TARGET_AUDIENCE_OPTIONS: { value: NonNullable<Strategy["targetAudience"]> | ""; label: string }[] = [
  { value: "", label: WHO_WORDS.ownAudience },
  { value: "DEVELOPERS_TECHNICAL_FOUNDERS", label: "Developers & Technical Founders" },
  { value: "ENTERPRISE_DECISION_MAKERS", label: "Enterprise Decision Makers" },
  { value: "STARTUPS_INDIE_HACKERS", label: "Startups & Indie Hackers" },
  { value: "PRODUCT_GROWTH_TEAMS", label: "Product & Growth Teams" },
  { value: "GENERAL_CONSUMERS", label: "General Consumers" },
];

const BRAND_TONE_OPTIONS: { value: NonNullable<Strategy["brandTone"]> | ""; label: string }[] = [
  { value: "", label: WHO_WORDS.ownTone },
  { value: "TECHNICAL_PEER", label: "Developer-to-Developer" },
  { value: "BOLD_CHALLENGER", label: "Bold & Disruptive" },
  { value: "ENTERPRISE_TRUST", label: "Enterprise Polish" },
  { value: "PRODUCT_LED_CASUAL", label: "Product-Led Casual" },
  { value: "FOMO_EXCLUSIVE", label: "High-Scarcity FOMO" },
];

/** Content language the agents author copy + run the voice chat in. */
const LOCALE_OPTIONS: { value: string; label: string }[] = LOCALES.map((l) => ({
  value: l.code,
  label: l.liveCode ? l.name : `${l.name} (text only)`,
}));

/** Lenient single-address email check for the optional sender overrides. */
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Stable per-row id so React keys survive add/remove (no focus loss). */
const uid = () => crypto.randomUUID();

const toUiQuestions = (settings: CampaignSettings, price: string | null | undefined): UiQuestion[] => settings.questions.map((q) => toUiQuestion(q, uid(), price));

export function CampaignSettingsForm({
  campaignId,
  initial,
  senderConfig,
  ownWords,
  brandLanguages,
  pageLanguages,
  voiceInsights = false,
  confirmWhy = null,
  saysOnOverview = false,
  idea,
  newsletter = null,
  asksMore = false,
  price = null,
}: {
  campaignId: string;
  initial: CampaignSettings;
  senderConfig: EmailSenderConfig;
  /** What we use until a person picks who it's for and a tone, said under each. */
  ownWords: OwnWords;
  /**
   * The brand's one language list, default first (LANGUAGE_READERS_ENABLED). Given, the launch
   * offers it instead of a list of its own; languages it had of its own are shown so they can move.
   */
  brandLanguages?: string[];
  /** The launch page's own words in other languages (PAGE_LANGUAGES_ENABLED); absent: off. */
  pageLanguages?: { canAct: boolean };
  /** Read voice chats with AI shows (VOICE_INSIGHTS_ENABLED). Hidden, the saved value is kept as it is. */
  voiceInsights?: boolean;
  /**
   * Why confirming starts on for new ideas in this brand (CONSENT_WORDING_ENABLED, decision 9: its data
   * is in the EU), said under the toggle while it is on. Null: nothing is said, as before.
   */
  confirmWhy?: string | null;
  /**
   * The idea says who it's for and what a yes is on its Overview (IDEA_OFFER_ENABLED, Work task 87), so
   * the audience list and Target count leave here. What they hold is kept as it is.
   */
  saysOnOverview?: boolean;
  /**
   * The launch's idea: given, Communication shows the product its newsletter takes What's new from,
   * with that product's toggle (NEWSLETTER_WHATS_NEW_ENABLED, Work task 39). It saves on its own.
   */
  idea?: Idea | null;
  /**
   * The brand's one newsletter (NEWSLETTER_ONE_PER_BRAND_ENABLED, Work task 57): given, What's new is
   * chosen in its Settings, so a line pointing there takes the place of the launch's own picker.
   */
  newsletter?: LaunchNewsletterView | null;
  /** A question can take several answers or ask for a price (IDEA_SIGNALS_ENABLED, Work task 87). */
  asksMore?: boolean;
  /** What the idea says it costs: a new price question starts in its currency. */
  price?: string | null;
}) {
  const router = useRouter();
  // A launch is called an idea while the words are on.
  const w = ideaWord(useWords().ideas);
  const [form, setForm] = useState<CampaignSettings>(initial);
  const [questions, setQuestions] = useState<UiQuestion[]>(() => toUiQuestions(initial, price));
  // Probe topics edited as a one-per-line textarea (mirrors question options).
  const [probeTopicsText, setProbeTopicsText] = useState(
    () => initial.aiConversation.probeTopics?.join("\n") ?? "",
  );
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [errors, setErrors] = useState<string[]>([]);
  const [moveStatus, setMoveStatus] = useState<"idle" | "moving" | "moved" | "error">("idle");

  function set<K extends keyof CampaignSettings>(key: K, value: CampaignSettings[K]) {
    setForm((f) => ({ ...f, [key]: value }));
    setDirty(true);
    setStatus("idle");
  }
  function setStrategy<K extends keyof Strategy>(key: K, value: Strategy[K]) {
    setForm((f) => ({
      ...f,
      strategy: { ...f.strategy, [key]: value },
    }));
    setDirty(true);
    setStatus("idle");
  }
  // Who it's for and the tone: a pick is marked as a person's, and the first choice clears it.
  function setPick(field: "audience" | "tone", value: string) {
    setForm((f) => ({ ...f, strategy: withStrategyPick(f.strategy, field, value) }));
    setDirty(true);
    setStatus("idle");
  }
  // Content language: the launch's DEFAULT. Changing it preserves any additional
  // languages already offered and guarantees the default stays in the supported set.
  function setContentLanguage(code: string) {
    setForm((f) => {
      const extras = f.strategy.supportedLocales.filter(
        (c) => c !== f.strategy.defaultLocale && c !== code,
      );
      return {
        ...f,
        strategy: { ...f.strategy, defaultLocale: code, supportedLocales: [code, ...extras] },
      };
    });
    setDirty(true);
    setStatus("idle");
  }
  // Additional languages the launch is offered in (visitors get a switcher + are
  // auto-detected into these). The default is always kept in the set.
  function toggleSupportedLocale(code: string) {
    setForm((f) => {
      const has = f.strategy.supportedLocales.includes(code);
      const next = has
        ? f.strategy.supportedLocales.filter((c) => c !== code)
        : [...f.strategy.supportedLocales, code];
      if (!next.includes(f.strategy.defaultLocale)) next.unshift(f.strategy.defaultLocale);
      return { ...f, strategy: { ...f.strategy, supportedLocales: next } };
    });
    setDirty(true);
    setStatus("idle");
  }
  // One list (LANGUAGE_READERS_ENABLED): the languages this launch offers beyond the brand's list,
  // from before. They are added to the brand's list, then taken off the launch's own on its next Save.
  const ownLanguages = brandLanguages
    ? form.strategy.supportedLocales.filter((c) => c !== form.strategy.defaultLocale && !brandLanguages.includes(c))
    : [];
  async function moveToBrandList() {
    if (!brandLanguages?.length) return;
    setMoveStatus("moving");
    try {
      const res = await fetch("/api/admin/account/locale", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ defaultLocale: brandLanguages[0], supportedLocales: [...brandLanguages, ...ownLanguages] }),
      });
      if (!res.ok) throw new Error("move_failed");
      setForm((f) => ({ ...f, strategy: { ...f.strategy, supportedLocales: [f.strategy.defaultLocale] } }));
      setDirty(true);
      setStatus("idle");
      setMoveStatus("moved");
      router.refresh();
    } catch {
      setMoveStatus("error");
    }
  }
  function setAiConversation<K extends keyof AiConversation>(key: K, value: AiConversation[K]) {
    setForm((f) => ({
      ...f,
      aiConversation: { ...f.aiConversation, [key]: value },
    }));
    setDirty(true);
    setStatus("idle");
  }
  function setOffboardingEmail<K extends keyof OffboardingEmail>(
    key: K,
    value: OffboardingEmail[K],
  ) {
    setForm((f) => ({
      ...f,
      offboardingEmail: { ...f.offboardingEmail, [key]: value },
    }));
    setDirty(true);
    setStatus("idle");
  }
  function setProbeTopicsAndDirty(text: string) {
    setProbeTopicsText(text);
    setDirty(true);
    setStatus("idle");
  }
  function setQuestionsAndDirty(next: UiQuestion[]) {
    setQuestions(next);
    setDirty(true);
    setStatus("idle");
  }
  function updateQuestion(i: number, patch: Partial<UiQuestion>) {
    setQuestionsAndDirty(questions.map((q, idx) => (idx === i ? { ...q, ...patch } : q)));
  }

  /**
   * Client-side checks for the optional sender overrides so a malformed address
   * is caught inline rather than only by the server schema. Returns
   * human-readable errors; empty = ok. (Branding/colours now live in the Embed &
   * Design tab, which validates its own fields.)
   */
  function validate(): string[] {
    const errs: string[] = [];
    const addr = form.emailFromAddress?.trim();
    if (addr && !EMAIL_RE.test(addr)) {
      errs.push("From address must be a valid email like hello@mail.yourbrand.com.");
    }
    const reply = form.emailReplyTo?.trim();
    if (reply && !EMAIL_RE.test(reply)) {
      errs.push("Reply-to must be a valid email address.");
    }
    return [...errs, ...questionErrors(questions)];
  }

  /** Build the wire payload. The server schema re-validates and normalises. */
  function buildPayload(): CampaignSettings {
    return buildSettingsPayload(form, questions, probeTopicsText);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const clientErrors = validate();
    if (clientErrors.length > 0) {
      setErrors(clientErrors);
      setStatus("error");
      return;
    }
    setStatus("saving");
    setErrors([]);
    try {
      const res = await fetch(`/api/admin/campaigns/${campaignId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload()),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const issues = Array.isArray(data.issues)
          ? data.issues.map((i: unknown) =>
              typeof i === "string" ? i : `${(i as { path?: string }).path ?? ""}: ${(i as { message?: string }).message ?? ""}`,
            )
          : [data.error ?? "Save failed."];
        setErrors(issues);
        setStatus("error");
        return;
      }
      // Re-seed from the SERVER-NORMALISED settings so the editor shows exactly
      // what was persisted (e.g. an empty multiple-choice collapsed to free-text).
      if (data.settings) {
        const settings = data.settings as CampaignSettings;
        setForm(settings);
        setQuestions(toUiQuestions(settings, price));
        setProbeTopicsText(settings.aiConversation.probeTopics?.join("\n") ?? "");
      }
      setDirty(false);
      setStatus("saved");
      router.refresh();
    } catch {
      setErrors(["Network error — please try again."]);
      setStatus("error");
    }
  }

  // Domains the tenant can actually send from (verified at the provider). Only
  // these may back a custom From address — see resolveSender in lib/email.
  const verifiedDomains = (senderConfig.domains ?? [])
    .filter((d) => d.status === "verified")
    .map((d) => d.domain);

  return (
    // Save changes stays at the foot of the window: a field reached with Tab stops above its bar, which is
    // taller (max-h-32 of reasons) after a save that was turned down. The browser itself brings only the
    // caret of a text box into view, not the box.
    <form
      onSubmit={onSubmit}
      onKeyUp={(e) => e.key === "Tab" && (e.target as Element).scrollIntoView({ block: "nearest" })}
      className={`space-y-8 ${errors.length > 0 ? "[&_*]:scroll-mb-56" : "[&_*]:scroll-mb-20"}`}
    >
      <Section title="Basics" description="The waitlist name and what each signup must provide.">
        <TextField
          label="Waitlist name"
          value={form.waitlistName}
          onChange={(v) => set("waitlistName", v)}
          hint="Shown as the headline on your waitlist page."
          required
        />
        <TextField
          label="Product name"
          value={form.productName ?? ""}
          onChange={(v) => set("productName", v)}
          placeholder={form.waitlistName || "Your product"}
          hint="The plain name used inside email copy, share messages and the voice intro (e.g. “Thanks for joining Acme Pro”). Leave blank to use the waitlist name above — set it when your waitlist name is a headline like “Be the first to get access.”"
        />
        <ReadOnlyField
          label="Page slug (locked)"
          value={`/waitlist/${campaignId}`}
          hint={`Set when the ${w.one} was created and can't be changed. This is your default YouGrow.ai page.`}
        />
        <TextField
          label="Waitlist URL"
          value={form.waitlistUrlLocation ?? ""}
          onChange={(v) => set("waitlistUrlLocation", v)}
          placeholder="https://yourbrand.com/early-access (optional)"
          hint="Where your waitlist lives. Leave blank to use your YouGrow.ai page above. If you've embedded the widget on your own site, paste that page's full URL so referral links point to your domain."
        />
        <SelectField
          label="Required contact detail"
          value={form.requiredContactDetail}
          onChange={(v) => set("requiredContactDetail", v as CampaignSettings["requiredContactDetail"])}
          options={CONTACT_OPTIONS}
        />
        <Toggle
          label="Collect first & last name"
          checked={form.usesFirstnameLastname}
          onChange={(v) => set("usesFirstnameLastname", v)}
        />
        <Toggle
          label="Require email verification (double opt-in)"
          checked={form.usesSignupVerification}
          onChange={(v) => set("usesSignupVerification", v)}
        />
        {confirmWhy && form.usesSignupVerification ? <p className="pl-6 text-xs text-neutral-500">{confirmWhy}</p> : null}
      </Section>

      <Section
        title="Strategy & Context"
        description="The core objectives and brand-voice constraints your agents use."
      >
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-[16rem] flex-1">
            <SelectField
              label="Campaign goal"
              value={form.strategy.campaignGoal}
              onChange={(v) => setStrategy("campaignGoal", v)}
              options={CAMPAIGN_GOAL_OPTIONS}
            />
          </div>
          {saysOnOverview ? null : (
            <NumberField
              label="Target count"
              value={form.strategy.targetCount}
              onChange={(v) => setStrategy("targetCount", v)}
              min={0}
            />
          )}
        </div>
        {saysOnOverview ? (
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            {[OFFER_COPY.settingsMoved, settingsTarget(form.strategy.targetCount)].filter(Boolean).join(" ")} <HintLink href={`/admin/launches/${campaignId}`}>Open it</HintLink>
          </p>
        ) : (
          <SelectField
            label={WHO_WORDS.audience}
            value={form.strategy.targetAudience ?? ""}
            onChange={(v) => setPick("audience", v)}
            options={TARGET_AUDIENCE_OPTIONS}
            hint={form.strategy.targetAudience ? null : <OwnAudienceHint {...ownWords} />}
          />
        )}
        <SelectField
          label={WHO_WORDS.tone}
          value={form.strategy.brandTone ?? ""}
          onChange={(v) => setPick("tone", v)}
          options={BRAND_TONE_OPTIONS}
          hint={
            form.strategy.brandTone || ownWords.voice ? null : (
              <>
                {WHO_WORDS.noVoice} <HintLink href={BRAND_KIT_VOICE_ROUTE}>Write it</HintLink>, or pick a tone here.
              </>
            )
          }
        />
        <SelectField
          label="Content language"
          value={form.strategy.defaultLocale}
          onChange={setContentLanguage}
          options={LOCALE_OPTIONS}
        />
        {brandLanguages ? (
          <div className="space-y-1">
            <p className="block text-sm font-medium">Also offer in</p>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              Your brand&apos;s languages: {brandLanguages.map((c) => languageName(c)).join(", ")}.{" "}
              <a href="/admin/account/settings" className="text-sky-700 hover:underline dark:text-sky-400">
                Change them in Settings.
              </a>
            </p>
            {ownLanguages.length ? (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-neutral-600 dark:text-neutral-400">
                  Only on this {w.one}: {ownLanguages.map((c) => languageName(c)).join(", ")}.
                </span>
                <button
                  type="button"
                  onClick={moveToBrandList}
                  disabled={moveStatus === "moving"}
                  className="rounded-md border border-neutral-300 px-2 py-1 text-xs font-medium disabled:opacity-50 dark:border-neutral-700"
                >
                  {moveStatus === "moving" ? "Moving…" : "Move to your brand list"}
                </button>
              </div>
            ) : null}
            {moveStatus === "moved" ? (
              <p className="text-xs text-green-600">Added to your brand list. Save to take them off this {w.one}&apos;s own list.</p>
            ) : null}
            {moveStatus === "error" ? <p className="text-xs text-red-600">Couldn&apos;t add them to your brand list. Try again.</p> : null}
            {pageLanguages ? <LaunchLanguages campaignId={campaignId} canAct={pageLanguages.canAct} /> : null}
          </div>
        ) : (
        <div className="space-y-1">
          <label className="block text-sm font-medium">
            Also offer in{" "}
            <span className="font-normal text-neutral-400">
              (visitors auto-detect into these and can switch)
            </span>
          </label>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
            {LOCALES.filter((l) => l.code !== form.strategy.defaultLocale).map((l) => (
              <label key={l.code} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.strategy.supportedLocales.includes(l.code)}
                  onChange={() => toggleSupportedLocale(l.code)}
                />
                {l.liveCode ? l.name : `${l.name} (text only)`}
              </label>
            ))}
          </div>
        </div>
        )}
        <TextAreaField
          label="Custom instructions"
          value={form.strategy.customToneInstructions ?? ""}
          onChange={(v) => setStrategy("customToneInstructions", v)}
          placeholder={'Keep it short and friendly. Say "we", not our full name.'}
        />
      </Section>

      <Section
        title="AI Conversation"
        description="An optional post-signup voice chat (Gemini Live) that asks new signups why they joined — and boosts their queue position when they finish."
      >
        <Toggle
          label="Enable post-signup AI voice conversation"
          checked={form.aiConversation.enabled}
          onChange={(v) => setAiConversation("enabled", v)}
        />
        {form.aiConversation.enabled && !isLiveSupportedLocale(form.strategy.defaultLocale) ? (
          <p className="text-xs text-amber-600 dark:text-amber-500">
            The voice chat doesn&apos;t support {languageName(form.strategy.defaultLocale)} yet, so
            it will run in English. Email copy and the rest of the page stay in your chosen language.
          </p>
        ) : null}
        {form.aiConversation.enabled ? (
          <>
            <TextField
              label="Call-to-action line"
              value={form.aiConversation.introLine ?? ""}
              onChange={(v) => setAiConversation("introLine", v)}
              placeholder="Boost your spot — chat with us for 60 seconds about why you joined."
            />
            <TextAreaField
              label="Conversation goal"
              value={form.aiConversation.conversationGoal ?? ""}
              onChange={(v) => setAiConversation("conversationGoal", v)}
              placeholder="Understand the problem they're hoping this solves and how they'd use it."
            />
            <div className="space-y-1">
              <label className="block text-sm font-medium">Topics to probe (one per line)</label>
              <textarea
                value={probeTopicsText}
                onChange={(e) => setProbeTopicsAndDirty(e.target.value)}
                rows={4}
                placeholder={"What problem are you trying to solve?\nWhat do you use today?\nWhat would make this a must-have?"}
                className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
              />
              <p className="text-xs text-neutral-500">Up to 10. The AI covers them gently, one at a time.</p>
            </div>
            <NumberField
              label="Leaderboard boost on completion"
              value={form.aiConversation.leaderboardBonus}
              onChange={(v) => setAiConversation("leaderboardBonus", v)}
              min={0}
              max={1000}
            />
            <p className="text-xs text-neutral-500">
              Referral-equivalent boost to the user&apos;s queue position when they finish the chat. 0 = no boost.
            </p>
            {voiceInsights ? (
              <div className="space-y-1 rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
                <Toggle
                  label={READ_WITH_AI.label}
                  checked={form.aiConversation.readWithAi}
                  onChange={(v) => setAiConversation("readWithAi", v)}
                />
                <p className="pl-6 text-xs text-neutral-500">{READ_WITH_AI.hint}</p>
                <p className="pl-6 text-xs text-neutral-500">{READ_WITH_AI.plan}</p>
              </div>
            ) : null}
          </>
        ) : null}
      </Section>

      <Section title="Gamification" description="Referral rewards and the leaderboard.">
        <NumberField
          label="Spots skipped per referral"
          value={form.spotsToMoveUponReferral}
          onChange={(v) => set("spotsToMoveUponReferral", v)}
          min={0}
          max={1000}
        />
        <Toggle
          label="Show the referral leaderboard"
          checked={form.usesLeaderboard}
          onChange={(v) => set("usesLeaderboard", v)}
        />
        <NumberField
          label="Leaderboard length"
          value={form.leaderboardLength}
          onChange={(v) => set("leaderboardLength", v)}
          min={0}
          max={1000}
        />
        <Toggle
          label="Hide signup counts on the page"
          checked={form.hideCounts}
          onChange={(v) => set("hideCounts", v)}
        />
      </Section>

      <Section
        title="Communication"
        description={`Who ${w.one} emails come from, and referral notifications.`}
      >
        <SenderDefaultNote senderConfig={senderConfig} />
        <TextField
          label="From name"
          value={form.emailFromName ?? ""}
          onChange={(v) => set("emailFromName", v)}
          placeholder={senderConfig.senderName || "Your brand"}
          hint={`Display name shown on ${w.one} emails. Blank = account default.`}
        />
        <SenderAddressField
          verifiedDomains={verifiedDomains}
          value={form.emailFromAddress ?? ""}
          onChange={(v) => set("emailFromAddress", v)}
        />
        <TextField
          label="Reply-to"
          value={form.emailReplyTo ?? ""}
          onChange={(v) => set("emailReplyTo", v)}
          placeholder={senderConfig.replyTo || "replies@yourbrand.com"}
          hint="Where replies go. Blank = account default."
        />
        <Toggle
          label="Email congratulations on each referral"
          checked={form.sendEmailCongratulationsOnReferral}
          onChange={(v) => set("sendEmailCongratulationsOnReferral", v)}
        />

        <div className="space-y-3 rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
          <Toggle
            label="Send an offboarding email when a signup is offboarded"
            checked={form.offboardingEmail.enabled}
            onChange={(v) => setOffboardingEmail("enabled", v)}
          />
          {form.offboardingEmail.enabled ? (
            <>
              <TextField
                label="Subject"
                value={form.offboardingEmail.subject ?? ""}
                onChange={(v) => setOffboardingEmail("subject", v)}
                placeholder="You're off the waitlist for {{waitlist_name}} 🎉"
                hint="Blank = default copy."
              />
              <TextAreaField
                label="Body"
                value={form.offboardingEmail.body ?? ""}
                onChange={(v) => setOffboardingEmail("body", v)}
                placeholder={"Hi {{first_name}},\n\nGreat news — you're off the waitlist…"}
              />
              <p className="text-xs text-neutral-500">
                Tokens: {"{{first_name}}"}, {"{{last_name}}"}, {"{{waitlist_name}}"},{" "}
                {"{{referral_link}}"}. Plain text only.
              </p>
            </>
          ) : null}
        </div>

        {idea !== undefined ? (
          newsletter ? <NewsletterNote note={launchWhatsNewMoved(newsletter)} framed /> : <LaunchWhatsNew campaignId={campaignId} idea={idea} framed />
        ) : null}
      </Section>

      <Section title="Questions" description="Survey questions shown on the signup form.">
        <div className="space-y-4">
          {questions.length === 0 ? (
            <p className="text-sm text-neutral-500">No questions yet.</p>
          ) : null}
          {questions.map((q, i) => (
            <div
              key={q.id}
              className="space-y-3 rounded-md border border-neutral-200 p-4 dark:border-neutral-800"
            >
              <div className="flex items-start gap-3">
                <input
                  value={q.question_value}
                  onChange={(e) => updateQuestion(i, { question_value: e.target.value })}
                  placeholder="Question text"
                  className="w-full min-w-0 flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                />
                <button
                  type="button"
                  onClick={() => setQuestionsAndDirty(questions.filter((_, idx) => idx !== i))}
                  className="rounded-md border border-red-300 px-2.5 py-2 text-xs text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-400"
                >
                  Remove
                </button>
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                <Toggle
                  label="Optional"
                  checked={q.optional}
                  onChange={(v) => updateQuestion(i, { optional: v })}
                  inline
                />
                {/* One asked another way keeps its own editor, whatever the switch says now. */}
                {asksMore || q.how === "several" || q.how === "price" ? null : (
                  <Toggle
                    label="Multiple choice"
                    checked={q.how === "one"}
                    onChange={(v) => updateQuestion(i, { how: v ? "one" : "words" })}
                    inline
                  />
                )}
              </div>
              {asksMore || q.how === "several" || q.how === "price" ? (
                <QuestionAnswers question={q} more={asksMore} onChange={(patch) => updateQuestion(i, patch)} />
              ) : q.how === "one" ? (
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-neutral-500">
                    Options (one per line)
                  </label>
                  <textarea
                    value={q.optionsText}
                    onChange={(e) => updateQuestion(i, { optionsText: e.target.value })}
                    rows={3}
                    placeholder={"Option A\nOption B"}
                    className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                  />
                </div>
              ) : null}
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              setQuestionsAndDirty([
                ...questions,
                toUiQuestion(null, uid(), price),
              ])
            }
            className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
          >
            + Add question
          </button>
          {asksMore ? (
            <p className="text-xs text-neutral-500">
              {QUESTION_COPY.reworded} {QUESTION_COPY.health}
            </p>
          ) : null}
        </div>
      </Section>

      <div className="sticky bottom-0 border-t border-neutral-200 bg-white/80 py-4 backdrop-blur dark:border-neutral-800 dark:bg-neutral-950/80 [&_*]:!scroll-mb-0">
        {/* In the bar, so a save that is turned down says why wherever on the page it was pressed. */}
        {errors.length > 0 ? (
          <ul
            role="alert"
            className="mb-3 max-h-32 space-y-1 overflow-y-auto rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-400"
          >
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        ) : null}
        <div className="flex items-center gap-4">
          <button
            type="submit"
            disabled={status === "saving" || !dirty}
            className="rounded-md bg-neutral-900 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900"
          >
            {status === "saving" ? "Saving…" : "Save changes"}
          </button>
          {status === "saved" && !dirty ? (
            <span className="text-sm text-green-600 dark:text-green-400">Saved.</span>
          ) : dirty ? (
            <span className="text-sm text-neutral-500">Unsaved changes.</span>
          ) : null}
        </div>
      </div>
    </form>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="grid gap-4 md:grid-cols-[14rem_1fr]">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        {description ? <p className="mt-1 text-sm text-neutral-500">{description}</p> : null}
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

function TextField({
  label,
  value,
  onChange,
  placeholder,
  required,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  required?: boolean;
  hint?: string;
}) {
  return (
    <div className="space-y-1">
      <label className="block text-sm font-medium">{label}</label>
      <input
        value={value}
        required={required}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
      />
      {hint ? <p className="text-xs text-neutral-500">{hint}</p> : null}
    </div>
  );
}

/** Display-only field — used for immutable values like the locked page slug. */
function ReadOnlyField({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="space-y-1">
      <label className="block text-sm font-medium">{label}</label>
      <input
        readOnly
        value={value}
        onFocus={(e) => e.currentTarget.select()}
        className="w-full cursor-default rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900/50 dark:text-neutral-400"
      />
      {hint ? <p className="text-xs text-neutral-500">{hint}</p> : null}
    </div>
  );
}

function TextAreaField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="space-y-1">
      <label className="block text-sm font-medium">{label}</label>
      <textarea
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        rows={3}
        className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
      />
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
}) {
  // Hold the raw text so the field can be transiently empty while editing
  // (clear-and-retype) instead of snapping to 0. Coerce to a number on change.
  const [text, setText] = useState(String(value));
  const [seenValue, setSeenValue] = useState(value);
  if (value !== seenValue) {
    // External value changed (e.g. reset after save) — resync unless an
    // in-progress edit already parses to the same number.
    setSeenValue(value);
    if (Number(text) !== value) setText(String(value));
  }
  return (
    <div className="space-y-1">
      <label className="block text-sm font-medium">{label}</label>
      <input
        type="number"
        value={text}
        min={min}
        max={max}
        onChange={(e) => {
          const raw = e.target.value;
          setText(raw);
          if (raw === "") {
            onChange(0);
            return;
          }
          const n = Math.trunc(Number(raw));
          if (Number.isFinite(n)) onChange(n);
        }}
        onBlur={() => setText(String(value))}
        className="w-32 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
      />
    </div>
  );
}

/** A link inside a field's hint. */
function HintLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} className="text-sky-700 hover:underline dark:text-sky-400">
      {children}
    </a>
  );
}

/** Whose words stand in while nobody has picked who the idea is for, and where to change them. */
function OwnAudienceHint({ audience, unread, mapOn }: OwnWords) {
  const map = <HintLink href="/admin/brand-kit/map">your brand map</HintLink>;
  if (audience?.from === "brand_line") return <>Now: the sentence on {map}, “{audience.words[0]}”</>;
  if (audience) return <>Now: {peopleLine(audience)}, from {map}.</>;
  if (unread) return <>We couldn&apos;t read {map} just now, so what we write leaves out who it&apos;s for. Reload this page to try again, or pick one here.</>;
  if (mapOn) return <>Nobody has picked one, and {map} doesn&apos;t say, so what we write leaves it out. Add it there, or pick one here.</>;
  return <>Nobody has picked one, so what we write leaves it out. Pick one here if you know.</>;
}

function SelectField<T extends string>({
  label,
  value,
  onChange,
  options,
  hint,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  hint?: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <label className="block text-sm font-medium">{label}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {hint ? <p className="text-xs text-neutral-500">{hint}</p> : null}
    </div>
  );
}

/** Read-only summary of the tenant default sender (Account Settings → Domains). */
function SenderDefaultNote({ senderConfig }: { senderConfig: EmailSenderConfig }) {
  const w = ideaWord(useWords().ideas);
  const tenantFrom =
    senderConfig.fromLocalPart && senderConfig.fromDomain
      ? `${senderConfig.fromLocalPart}@${senderConfig.fromDomain}`
      : null;
  const hasDefault = Boolean(senderConfig.senderName || tenantFrom || senderConfig.replyTo);
  return (
    <p className="text-xs text-neutral-500">
      {hasDefault ? (
        <>
          Inherits{" "}
          {senderConfig.senderName ? <>“{senderConfig.senderName}” </> : null}
          {tenantFrom ? <>&lt;{tenantFrom}&gt; </> : null}
          {senderConfig.replyTo ? <>· reply-to {senderConfig.replyTo} </> : null}
          from your account default. Override per {w.one} below.{" "}
        </>
      ) : (
        <>No account default sender set yet. </>
      )}
      <a href={place("sending").href} className="underline">
        Manage in {isNavV2Phase3Enabled() ? place("sending").label : "Account Settings"}
      </a>
      .
    </p>
  );
}

/**
 * Per-launch From-address override: a local-part input plus a verified-domain
 * selector (a dropdown only when more than one domain is verified). A custom
 * From address is only honoured when its domain is verified, so we constrain the
 * choice to verified domains; with none, the override is disabled. Blank local
 * part → empty string → inherit the account default.
 */
function SenderAddressField({
  verifiedDomains,
  value,
  onChange,
}: {
  verifiedDomains: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  const at = value.lastIndexOf("@");
  const local = at >= 0 ? value.slice(0, at) : value;
  const domain = at >= 0 ? value.slice(at + 1) : (verifiedDomains[0] ?? "");
  const compose = (l: string, d: string) => onChange(l.trim() && d ? `${l.trim()}@${d}` : "");

  return (
    <div className="space-y-1">
      <label className="block text-sm font-medium">From address</label>
      {verifiedDomains.length === 0 ? (
        <p className="text-sm text-neutral-500">
          Add &amp; verify a sending domain in{" "}
          <a href={place("sending").href} className="underline">
            {isNavV2Phase3Enabled() ? place("sending").label : "Account Settings"}
          </a>{" "}
          to send from your own address.
        </p>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <input
              value={local}
              onChange={(e) => compose(e.target.value, domain)}
              placeholder="hello"
              aria-label="From address local part"
              className="w-40 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
            />
            <span className="text-sm text-neutral-500">@</span>
            {verifiedDomains.length === 1 ? (
              <span className="text-sm">{verifiedDomains[0]}</span>
            ) : (
              <select
                value={domain}
                onChange={(e) => compose(local, e.target.value)}
                aria-label="From address domain"
                className="rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
              >
                {verifiedDomains.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            )}
          </div>
          <p className="text-xs text-neutral-500">Blank = account default.</p>
        </>
      )}
    </div>
  );
}

function Toggle({
  label,
  checked,
  onChange,
  inline,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  inline?: boolean;
}) {
  return (
    <label className={`flex items-center gap-2 ${inline ? "" : "py-0.5"} text-sm`}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 rounded border-neutral-300"
      />
      <span>{label}</span>
    </label>
  );
}
