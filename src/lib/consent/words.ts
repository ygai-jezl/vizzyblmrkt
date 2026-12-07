import type { ConsentBasisKind, ConsentPurpose, ConsentSource, ConsentWhy } from "@/lib/ontology/consent";
import { consentWayLabel, CONSENT_WAYS } from "@/lib/audience/newPerson";

/**
 * The consent record's words (CONSENT_RECORD_ENABLED), for the person page's Consent card and its
 * Proof, the timeline, People's Can email and the help pages. Pure, so client components and the
 * server share them, and help.test.ts checks every quoted line against them.
 */

export const CONSENT_WORDS = {
  title: "Consent",
  record: "Record that they agreed",
  withdraw: "Withdraw",
  proof: "Proof",
  howAsk: "How did they agree?",
  recordHint: "Saved with your name and the time, for all of your marketing email. Joining a list never counts as agreeing.",
  withdrawAsk: "Withdraw their agreement to marketing email?",
  withdrawHint: "Records it and stops their marketing email.",
  withdrawService: "Product emails keep going: they carry useful information about using the product.",
  notePlaceholder: "A short note, if you like",
  transactional: "Sign-in links, receipts, confirmations",
  everywhere: "Everywhere",
  neverAsked: "Never asked",
  notConfirmedHow: "Joined, not confirmed yet",
  appSaidNothing: "Your app hasn't said",
  topicsStopped: "Unsubscribed in one click from",
  wordsUnknown: "YouGrow didn't keep the words they saw for this one.",
  historyEmpty: "Nothing else has changed for this one.",
  loadFailed: "Couldn't load the proof. Close it and try again.",
  noAddress: "No email address",
} as const;

/** The footnote under the card: what one unsubscribe stops, and what still goes. */
export const consentFootnote = (brand: string) => `One unsubscribe stops every marketing and product email from ${brand}. Transactional emails still go.`;

/** "All of Loaf Lane": the brand-wide place. */
export const allOf = (brand: string) => `All of ${brand}`;

export const PURPOSE_LABEL: Record<ConsentPurpose, string> = {
  marketing_email: "Marketing email",
  product_email: "Product email",
  transactional: "Transactional",
};

/** Why someone can't be emailed, in a word or two: the card's state and People's Can email. */
export const WHY_LABEL: Record<ConsentWhy, string> = {
  unsubscribed: "Unsubscribed",
  withdrew: "Withdrawn",
  spam: "Marked as spam",
  bounced: "Address bounced",
  topic_off: "Unsubscribed from this kind",
  product_says_no: "Your app says no",
  never_agreed: "Not yet",
  not_confirmed: "Not confirmed",
};

/** The same, as a sentence for a hover or Vizzy's brief. */
export const WHY_SENTENCE: Record<ConsentWhy, string> = {
  unsubscribed: "They unsubscribed, so no marketing or product email goes to them.",
  withdrew: "Your team withdrew their agreement, so no marketing email goes to them.",
  spam: "They marked an email as spam, so nothing more goes to them.",
  bounced: "Their address bounced, so nothing more goes to it.",
  topic_off: "They unsubscribed from this kind of email.",
  product_says_no: "Your app says they haven't agreed, or unsubscribed in it.",
  never_agreed: "They haven't agreed to any of your email yet.",
  not_confirmed: "They signed up but haven't confirmed yet.",
};

export const STATE_AGREED = "Agreed";
export const STATE_ALWAYS = "Always";

const BASIS_WORDS: Record<ConsentBasisKind, string> = {
  consent: "consent",
  soft_opt_in: "an existing customer (soft opt-in)",
  corporate_subscriber: "a business address",
};

/** How it was given or stopped, from its short code. */
export function howText(how: string, basis: ConsentBasisKind | null = null): string {
  switch (how) {
    case "signed_up":
      return "Joined on your form";
    case "confirmed_by_email":
      return "Joined, then confirmed by email";
    case "confirmed_on_site":
      return "Signed up on your site, then confirmed";
    case "your_app":
      return `Your app said: ${BASIS_WORDS[basis ?? "consent"]}`;
    case "unsubscribed_in_app":
      return "Unsubscribed in your app";
    case "no_basis":
      return "Your app sent no consent";
    case "withdrawn":
      return "Withdrawn by your team";
    case "unsubscribed":
      return "Unsubscribed from everything";
    case "unsubscribed_topic":
      return "Unsubscribed from one kind of email";
    case "reported_spam":
      return "Marked an email as spam";
    default:
      return CONSENT_WAYS.some((w) => w.how === how) ? `Recorded by your team: ${consentWayLabel(how)}` : "Recorded";
  }
}

/** Where it happened, for the Proof sheet. */
export function whereText(source: ConsentSource, place: string): string {
  switch (source) {
    case "sign_up_form":
      return `The sign-up form for ${place}`;
    case "confirm_link":
      return "The link in their confirmation email";
    case "site_confirm":
      return "A form on your site, then the Confirm page";
    case "your_app":
      return `${place}, through its connection`;
    case "hand":
      return "Recorded on their page";
    case "unsubscribe_link":
      return "The unsubscribe page";
    case "one_click":
      return "One click in their inbox";
    case "spam_report":
      return "Their inbox's spam button";
    case "mailchimp":
      return "Mailchimp";
    case "before_f":
      return "From before this record began";
  }
}
