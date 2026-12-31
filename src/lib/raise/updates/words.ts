/**
 * Every word investor updates show (RAISE_UPDATES_ENABLED): the Updates tab, the update page, the
 * private list's page and its emails, and the messages routes answer with. House style
 * (src/lib/content/writingRules.ts): plain words, no dashes as punctuation. The help page quotes
 * these, and src/lib/help/help.test.ts checks it does so exactly.
 */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "November 2026", from "2026-11". */
export function longMonth(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  const i = m ? Number(m[2]) - 1 : -1;
  return m && i >= 0 && i < 12 ? `${MONTHS[i]} ${m[1]}` : month;
}

/** "November", from "2026-11". */
export const monthName = (month: string) => longMonth(month).split(" ")[0] ?? month;

export const UPDATE_WORDS = {
  tab: "Updates",
  decksTab: "Decks",
  linkTitle: "Your updates link",
  linkHint: "Share it with an investor after you meet. Only people with the link can find the page.",
  copyLink: "Copy link",
  copied: "Copied",
  openPage: "Open the page",
  confirmed: (n: number) => `${n} confirmed`,
  waiting: (n: number) => `${n} waiting to confirm`,
  unsubscribed: (n: number) => `${n} unsubscribed`,
  optedOut: (n: number) => `${n} can't get updates: they unsubscribed from all your brand's emails before`,
  seePeople: "See them in People",
  setUpTitle: "Set up updates",
  setUpHint: "One press makes a private list and its page, with your logo and privacy policy. People join from the link and confirm by email.",
  setUp: "Set up updates",
  setUpAdminsOnly: "An admin sets up updates.",
  listTitle: "Updates",
  listHint: "Sent ones can't change. Each new one says how your numbers moved since the last one sent.",
  draftThisMonth: "Draft this month's update",
  drafting: "Drafting…",
  briefLabel: "What happened this month? (optional)",
  briefPlaceholder: "What shipped, what was hard, where you'd like help",
  noUpdates: "No updates yet.",
  draft: "Draft",
  sent: "Sent",
  sentLine: (day: string, n: number) => `Sent ${day} to ${n} ${n === 1 ? "person" : "people"}`,
  open: "Open",
  view: "View",

  // The update page.
  subject: "Subject",
  intro: "Opening",
  numbers: "Numbers",
  wins: "What went well",
  hard: "What's hard",
  help: "How you could help",
  addLine: "Add a line",
  remove: "Remove",
  refresh: "Refresh numbers",
  addNumber: "Add a number",
  typeNumber: "Type a number",
  numbersFrozen: "Each number shows its own date. They stay as they are when you send.",
  noNumbers: "No numbers yet. Add one YouGrow holds, or type one with where it's from.",
  save: "Save",
  saved: "Saved",
  unsaved: "Unsaved changes",
  checks: "Checks",
  from: "From",
  fromHint: "Sent from the address YouGrow sends from until you verify your domain in Settings, Sending.",
  fromLink: "Open Sending",
  typedName: "What it is",
  typedKind: "Kind of number",
  typedAbout: "What it counts (optional)",
  typedMonth: "Its month",
  typedValue: "Figure",
  typedFrom: "Where it's from",
  units: { count: "A count", money: "An amount", share: "A percent" } as Record<string, string>,
  goesTo: (n: number) => `Goes to ${n} ${n === 1 ? "person" : "people"}`,
  waitingNote: (n: number) => `${n} more ${n === 1 ? "is" : "are"} waiting to confirm and won't get this one.`,
  sendTest: "Send me a test",
  testSent: (to: string) => `Test sent to ${to}.`,
  send: "Send…",
  membersCantSend: "Only admins send updates.",
  sentReadOnly: (day: string, n: number) => `Sent ${day} to ${n} ${n === 1 ? "person" : "people"}. A sent update can't change.`,
  finishSending: "Finish sending",
  /** Beside a sent update that couldn't go to `n` people while the brand was stopped. */
  notSentStopped: (n: number) =>
    n === 1
      ? "1 person hasn't had it, because this brand was stopped when it was due. Finish sending sends it to them now, as it was written."
      : `${n} people haven't had it, because this brand was stopped when it was due. Finish sending sends it to them now, as it was written.`,
  /** The same for `n` people whose email a worker was on as the brand stopped, so it may have gone. */
  maybeSentStopped: (n: number) =>
    n === 1
      ? "1 person may have it already: theirs was on its way as this brand was stopped. Finish sending sends it to them again, so they could get it twice."
      : `${n} people may have it already: theirs were on their way as this brand was stopped. Finish sending sends it to them again, so they could get it twice.`,
  deleteDraft: "Delete draft",
  reload: "Reload",
  editsKept: "Your edits are still here: copy anything you want to keep, then choose Reload.",
  comparisonsMoved: "Another update was sent since this one was saved, so each number now compares with that one. Save to keep it before you send.",

  // The send dialog.
  sendTitle: (title: string) => `Send ${title}?`,
  ukTitle: "UK reminder",
  ukReminder: "An update that invites investment is a financial promotion in the UK. Send it only to people an exemption covers. Ask your lawyer which one applies.",
  frozen: (n: number) => `It goes to ${n} ${n === 1 ? "person" : "people"} who confirmed. The numbers are kept exactly as they are now, with this copy, and can't be changed after.`,
  cancel: "Cancel",
  sendTo: (n: number) => `Send to ${n} ${n === 1 ? "person" : "people"}`,
  cantSendTitle: "Can't send yet",

  // The email.
  emailNumbers: "Numbers",
  emailWhy: (brand: string) => `You get this because you asked for ${brand}'s updates.`,
  greeting: "Hi,",

  // The private list's page and its first email.
  pageTitle: (brand: string) => `Get ${brand}'s monthly update`,
  pageLine: "A short email once a month: what we shipped, our numbers and where you could help.",
  pageButton: "Get the updates",
  pageFine: "We'll email you to confirm. Every update has an unsubscribe link.",
  pagePrivacy: "Privacy policy",
  pageCheckEmail: "Check your email and press Confirm. Updates start with the next one we send.",
  pageConfirmed: "You're confirmed. Updates start with the next one we send.",
  pageError: "That didn't work. Check your email address and try again.",
  nameLabel: "Your name",
  emailLabel: "Email",
  firmLabel: "Firm (optional)",
  listName: (brand: string) => `${brand} updates`,
} as const;

/** How a number moved since the last update that went out. */
export const CHANGE_WORDS = {
  up: (was: string, month: string) => `Up from ${was} in the ${monthName(month)} update`,
  down: (was: string, month: string) => `Down from ${was} in the ${monthName(month)} update`,
  same: (month: string) => `Same as in the ${monthName(month)} update`,
};

/** What a refresh or an added number says, under Numbers, when it has no new figure to show or came from another tool. */
export const NUMBER_NOTES = {
  kept: (tool: string, what: string, day: string) => `${tool} couldn't be read, so ${what} keeps its ${day} figure.`,
  /** The tool was read and gave none for a reason we can say (MONTH_NUMBER_WORDS). */
  keptWhy: (why: string, day: string) => `${why}, so the update keeps its ${day} figure.`,
  /** Reading by month was turned off (CONNECTOR_MONTHS_ENABLED). */
  keptMonthsOff: (what: string, day: string) => `Reading by month is off here, so ${what} keeps its ${day} figure.`,
  none: (why: string) => `${why}, so it has no figure.`,
  moved: (name: string, to: string, from: string) => `${name} now comes from ${to}, as ${from} is no longer connected and shared with your team and Vizzy.`,
} as const;

/** Where an emailed number came from, as an investor reads it. */
export const EMAIL_LABEL_WORDS = {
  tool: (tool: string, day: string) => `From ${tool}, ${day}`,
  own: (brand: string, day: string) => `Counted by ${brand}, ${day}`,
  typedFrom: (from: string, day: string) => `From ${from}, ${day}`,
  typed: (day: string) => `Our own figure, ${day}`,
};

/** What stops Send, and what only warns. Each says what to do. */
export const CHECK_WORDS = {
  terms: (line: string) => `Updates never offer shares or terms: "${line}". Take the terms out, and keep them for your lawyer's documents.`,
  termsShort: "No offer or terms",
  empty: "Add an opening line, a number or at least one line before you send.",
  noSubject: "Add a subject before you send.",
  noPrivacy: "Add your privacy policy web address in Settings, Sending before you send. Every update links to it.",
  noRecipients: "Nobody has confirmed yet. Share your updates link, and send once someone has.",
  noList: "Set up updates first, so people have somewhere to join.",
  everyNumberLabelled: "Every number has its source and date",
  figure: (line: string) => `"${line}" has a figure in its words, with no source or date. Put numbers in Numbers, where they show both.`,
  oldTyped: (name: string, days: number) => `${name} was typed ${days} days ago. Check it's current.`,
  noValue: (name: string) => `${name} has no figure. Refresh it, or remove it.`,
  tooMany: (n: number, max: number) => `${n} people have confirmed, more than the ${max} one update can go to.`,
};

/** What routes answer with, by error code. */
export const UPDATE_ERRORS: Record<string, string> = {
  raise_updates_disabled: "Investor updates are off here.",
  unauthorized: "Sign in again.",
  forbidden: "Only admins can do that.",
  not_included: "Your plan doesn't include the Raise kit.",
  rate_limited: "That's a lot at once. Try again in a minute.",
  invalid_input: "Something in that didn't look right. Check it and try again.",
  not_found: "That update isn't here any more.",
  stale_version: "Someone changed this update since you opened it. Reload to see their version.",
  already_sent: "This update was sent, so it can't change.",
  draft_limit: "You have 20 drafts. Send or delete one to make another. Sent updates never count.",
  sent_kept: "A sent update is kept, so it can't be deleted.",
  no_list: CHECK_WORDS.noList,
  cant_send: "Fix the checks above before you send.",
  no_email_on_account: "Your account has no email address for a test.",
  send_failed: "The email didn't go. Try again in a minute.",
  list_exists: "Your updates list is already set up.",
  comparisons_changed: "Another update was sent since you opened this one, so each number now compares with that one. Check the numbers, then send.",
  changed_since_viewed: "This update would go out different from what you see, as its From line, look, privacy policy or numbers changed since you opened it.",
  figures: "Updates keep figures in Numbers, where they show their source and date.",
  updates_list_locked: "This is your investor updates list, so it always asks people to confirm and shows no counts, leaderboard or voice chat.",
};
