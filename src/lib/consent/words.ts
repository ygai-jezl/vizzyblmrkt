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
  recordHint: "Saved on their record with your name and the time, as agreeing to all of your marketing email. It doesn't change who gets emails yet. Joining a list never counts as agreeing.",
  /** With the consent check on (F2): recording it lets your marketing email reach them. */
  recordHintLive: "Saved on their record with your name and the time, as agreeing to all of your marketing email, which can then reach them. Joining a list never counts as agreeing.",
  /** With the consent check on (F2, decision 5): Withdraw for anyone, and what it stops. */
  withdrawAsk: "Withdraw their agreement to marketing email?",
  withdrawHint: "Records it and stops all of your marketing email to them.",
  withdrawService: "Product emails keep going: they carry useful information about using the product.",
  /** Record that they agreed, over a stop they made themselves (F2): the box the admin ticks. */
  overrideStopBox: "They told me they want email again",
  stopsTitle: "Stops, as they happened",
  notePlaceholder: "A short note, if you like",
  transactional: "Sign-in links, receipts, confirmations",
  everywhere: "Everywhere",
  neverAsked: "Never asked",
  notConfirmedHow: "Joined, not confirmed yet",
  appSaidNothing: "Your app hasn't said",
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

/** A place's last change in a word or two, as the card says it (and, from F2, why a send was skipped). */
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

/** The same, as a sentence for a hover or Vizzy's brief (F2: whether someone can be emailed follows the record). */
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

/** Why only service emails reach them (Vizzy's brief, "limited"): the reason marketing email doesn't. */
export function limitedSentence(why: ConsentWhy): string {
  switch (why) {
    case "withdrew":
      return "Your team withdrew their agreement to marketing email, so only service emails go to them.";
    case "never_agreed":
    case "not_confirmed":
      return "They haven't agreed to marketing email, so only service emails go to them.";
    case "product_says_no":
      return "Your app says they haven't agreed to marketing email, so only service emails go to them.";
    default:
      return WHY_SENTENCE[why];
  }
}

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

/** Where the offers box was ticked (F3): the sign-up form of the idea that had it, or its Confirm page. */
export function offersWhereText(source: ConsentSource, idea: string): string {
  if (source === "site_confirm") return `The Confirm page for ${idea} (the offers box)`;
  if (source === "confirm_link") return `The sign-up form for ${idea} (the offers box), then the link in their confirmation email`;
  return `The sign-up form for ${idea} (the offers box)`;
}

// --- Before a send (F2, CONSENT_CHECK_ENABLED) ----------------------------------------------------

/** Why someone doesn't get a send, as the confirm before it lists them. */
export const REACH_REASON: Record<ConsentWhy, string> = {
  unsubscribed: "Unsubscribed",
  withdrew: "Withdrew",
  spam: "Marked an email as spam",
  bounced: "Address bounced",
  topic_off: "Unsubscribed from this kind",
  product_says_no: "Your app says no",
  never_agreed: "Never agreed",
  not_confirmed: "Never confirmed",
};

const count = (n: number) => n.toLocaleString("en-GB");

/** "412 of 450 on the waitlist get it", or "At least 20,000 of 25,310 …" when only part was counted. */
export function reachLine(r: { get: number; total: number; atLeast: boolean }, among: string): string {
  return `${r.atLeast ? "At least " : ""}${count(r.get)} of ${count(r.total)} ${among} get it`;
}

/** Who a send is for, as the confirm says it. */
export const REACH_AMONG = { waitlist: "on the waitlist", wave: "picked for this wave" } as const;

export const REACH_WORDS = {
  sendTitle: (name: string) => `Send "${name}"?`,
  sendButton: (n: number, atLeast: boolean) => (atLeast ? "Send" : `Send to ${count(n)}`),
  inviteTitle: "Send this wave?",
  inviteButton: (n: number) => `Invite ${count(n)}`,
  cancel: "Cancel",
  /** Under a broadcast's count: what Mailchimp leaves out, exactly. */
  footnote: "Mailchimp sends it to this list's tag and leaves out your brand's stop tag. The record keeps both in step, so these are the people it leaves out, and why.",
  /** Under an invite wave's count. */
  footnoteInvite: "Each invite asks the same record before it goes. The rest are skipped, each with its reason, and stay on the waitlist.",
  atLeastNote: "Only the first 20,000 were counted, so more may get it.",
  nobody: "Nobody here gets it: everyone has a reason below.",
  loadFailed: "Couldn't count who gets it. Try again in a moment.",
  /** The count failed or took too long: Send now still works, after this. */
  countFailed: "Couldn't count who gets it just now. Everyone the record stops is still left out.",
  phoneOnly: (n: number) => `${count(n)} signed up with a phone number only, so no email goes to them.`,
} as const;

/**
 * Over a stop the person made themselves, Record that they agreed asks first (F2): their own
 * unsubscribe from everything, or a spam report (after which nothing goes to them, whatever is
 * recorded). `day` is the date as the page shows it.
 */
export function stopStandsText(kind: "unsubscribed" | "spam", day: string): string {
  return kind === "spam"
    ? `They marked an email as spam on ${day}. Nothing more goes to them, whatever you record.`
    : `They unsubscribed from everything on ${day}. Record only if they told you they want email again.`;
}

// --- What people agree to (F3, CONSENT_WORDING_ENABLED) --------------------------------------------

/** Settings › Sending › What people agree to, an idea's own words and the Proof's words. Help pages quote them. */
export const WORDING_WORDS = {
  title: "What people agree to",
  lead: "The words under every sign-up form and on the Confirm page, beside a link to your privacy policy.",
  versions: "A change makes a new version. Everyone keeps the version they saw as their proof.",
  names: "{brand} and {idea} are filled in with the names.",
  defaultWords: "YouGrow's words",
  edit: "Edit",
  save: "Save",
  saving: "Saving…",
  cancel: "Cancel",
  useDefault: "Use YouGrow's words",
  useBrand: "Use your brand's words",
  offersOn: "Show this box on your forms",
  offersHint: "A second box, never ticked for them, for all of your marketing email. It stays off unless you turn it on.",
  handLabel: "Added by hand",
  handFixed: "fixed list",
  privacyLine: "Forms link to your privacy policy:",
  /** The brand has none of its own, so forms link to the deployment's default, as email footers do. */
  privacyDefault: "Add your own privacy policy above. Until then forms link to this default one:",
  noPrivacy: "Add your privacy policy above, so forms can link to it.",
  /** A save the route refused as it is (400): what to fix. */
  invalid: "Use one line of 1 to 300 characters, without < or >.",
  adminsOnly: "Only admins can change these.",
  changed: "Someone changed these since you opened them. Look again.",
  failed: "That didn't save. Try again in a moment.",
  loadFailed: "Couldn't load what people agree to. Reload the page.",
  saved: "Saved as a new version.",
  ideaLead: "What this idea's forms and its Confirm page show, beside your privacy policy.",
  byDefault: "YouGrow's words, until you set your brand's in Settings › Sending.",
  byBrand: "Your brand's words, from Settings › Sending.",
  byIdea: "This idea's own words.",
  ownWords: "Use words of its own",
  /** Decision 9, on an idea's settings while its confirming is on in an EU brand. */
  confirmWhyEu: "New ideas start with this on because your brand's data is kept in the EU. Confirming proves each person agreed. You can turn it off.",
  /** The Proof sheet, for a sign-up on the brand's own form (site sign-ups). */
  ownForm: "On your own form",
  ownFormNotSent: "Your own form, words not sent.",
  ownFormUnknown: (version: string) => `Version ${version}, which YouGrow doesn't have the words for.`,
} as const;

/** "version 4 · 1 Dec", or YouGrow's words with their id, as the card and the Proof say a version. */
export function versionLine(version: string, since: string | null, day: (iso: string) => string): string {
  if (/^d\d+\./.test(version)) return `${WORDING_WORDS.defaultWords} · ${version}`;
  return since ? `version ${version} · ${day(since)}` : `version ${version}`;
}
