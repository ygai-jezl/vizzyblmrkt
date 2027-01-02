import { amountText, amountTyped, startCurrency } from "@/lib/waitlist/price";
import { askedAs, type SentQuestion } from "@/lib/waitlist/questions";
import { QUESTION_ERRORS } from "@/lib/waitlist/questionWords";
import { QUESTION_LIMITS } from "@/lib/types/campaign";
import type { CampaignSettings } from "./campaignSettings";

/** UI representation of a survey question (options and prices edited as one-per-line text). */
export interface UiQuestion {
  /** The row's own id, for React. `questionId` is the question's. */
  id: string;
  questionId?: string;
  question_value: string;
  optional: boolean;
  how: ReturnType<typeof askedAs>;
  optionsText: string;
  currency: string;
  pricesText: string;
}

/** A question on its way into the editor; `null` starts a new one. `price` is what the idea says it costs. */
export function toUiQuestion(q: SentQuestion | null, rowId: string, price?: string | null): UiQuestion {
  const how = q ? askedAs(q) : "words";
  const currency = q?.currency ?? startCurrency(price);
  return {
    id: rowId,
    ...(q?.id ? { questionId: q.id } : {}),
    question_value: q?.question_value ?? "",
    optional: q?.optional ?? true,
    how,
    optionsText: how !== "price" ? (q?.answer_value ?? []).join("\n") : "",
    currency,
    pricesText: (how === "price" ? (q?.amounts ?? []) : []).map((a) => amountText(a, currency)).join("\n"),
  };
}

const lines = (text: string) =>
  text
    .split("\n")
    .map((t) => t.trim())
    .filter(Boolean);

/** What stops a save, in words, before it is sent: a price nobody can read, and too few or too many to pick from. */
export function questionErrors(questions: readonly UiQuestion[]): string[] {
  return questions.flatMap((q) => {
    const named = (why: string) => `${q.question_value.trim() ? `“${q.question_value.trim()}”` : "A question"}: ${why}`;
    if (q.how === "several") {
      const n = new Set(lines(q.optionsText)).size;
      return n < 2 ? [named(QUESTION_ERRORS.fewChoices)] : n > QUESTION_LIMITS.several ? [named(QUESTION_ERRORS.choices)] : [];
    }
    if (q.how !== "price") return [];
    const typed = lines(q.pricesText);
    const unread = typed.find((t) => amountTyped(t, q.currency) === null);
    if (unread) return [named(QUESTION_ERRORS.notPrice(unread))];
    const n = new Set(typed.map((t) => amountTyped(t, q.currency))).size;
    return n < 2 ? [named(QUESTION_ERRORS.fewPrices)] : n > QUESTION_LIMITS.prices ? [named(QUESTION_ERRORS.prices)] : [];
  });
}

/** The question a row sends. A price's labels are made where it is saved. */
function fromUiQuestion(q: UiQuestion): SentQuestion {
  const base = { question_value: q.question_value.trim(), optional: q.optional, ...(q.questionId ? { id: q.questionId } : {}) };
  if (q.how === "words") return { ...base, answer_value: null };
  if (q.how !== "price") return { ...base, ...(q.how === "several" ? { answer_value: [...new Set(lines(q.optionsText))], ask: "several" as const } : { answer_value: lines(q.optionsText) }) };
  const amounts = [...new Set(lines(q.pricesText).flatMap((t) => amountTyped(t, q.currency) ?? []))];
  return { ...base, answer_value: null, ask: "price", currency: q.currency, amounts };
}

/**
 * Build the wire payload from the settings editor's local state. The server
 * schema (CampaignSettingsSchema) re-validates and normalises, but we send an
 * explicit "" (NEVER undefined) for cleared optional text fields: a Firestore
 * update() is a merge, so an undefined field is dropped and the stored value
 * survives — only "" actually overwrites it. Pure (no React) so it's unit-testable.
 */
export function buildSettingsPayload(
  form: CampaignSettings,
  questions: UiQuestion[],
  probeTopicsText: string,
): CampaignSettings {
  return {
    ...form,
    waitlistName: form.waitlistName.trim(),
    // Explicit "" (never undefined) so clearing it overwrites the stored value.
    productName: form.productName?.trim() ?? "",
    waitlistUrlLocation: form.waitlistUrlLocation?.trim() ? form.waitlistUrlLocation.trim() : null,
    twitterMessage: form.twitterMessage?.trim() ?? "",
    // Branding (colours, copy, social links) is owned by the Embed & Design tab;
    // pass it straight through so this form never clobbers values that tab owns.
    configurationStyleJson: form.configurationStyleJson,
    strategy: {
      ...form.strategy,
      customToneInstructions: form.strategy.customToneInstructions?.trim() ?? "",
    },
    aiConversation: {
      ...form.aiConversation,
      introLine: form.aiConversation.introLine?.trim() ?? "",
      conversationGoal: form.aiConversation.conversationGoal?.trim() ?? "",
      probeTopics: lines(probeTopicsText),
    },
    offboardingEmail: {
      ...form.offboardingEmail,
      subject: form.offboardingEmail.subject?.trim() ?? "",
      body: form.offboardingEmail.body?.trim() ?? "",
    },
    questions: questions.map(fromUiQuestion),
  };
}
