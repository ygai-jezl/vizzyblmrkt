import type { NewsletterSectionKind } from "@/lib/types/workspace";
import { broadcastErrorText } from "@/lib/email/broadcastErrors";

/**
 * The words on the newsletter's card and Settings (Work task 57), in one place so the help page
 * and its test quote the same text. Plain words, no dashes (src/lib/content/writingRules.ts).
 * Pure + client-safe.
 */

const lists = (n: number) => `${n} sign-up ${n === 1 ? "list" : "lists"}`;

/** Up to three names in a sentence: "A", "A and B", "A, B, C and 2 more". */
function named(names: readonly string[]): string {
  const shown = names.slice(0, 3);
  const rest = names.length - shown.length;
  const last = rest ? `${rest} more` : shown.length > 1 ? shown.pop()! : null;
  return last ? `${shown.join(", ")} and ${last}` : shown.join("");
}

export const CARD_WORDS = {
  badge: "Your newsletter",
  /** Who it goes to: the ticked lists, and their people added up when Mailchimp could say. */
  reach(listCount: number, people: number | null): string {
    if (listCount === 0) return "No sign-up lists get it yet. Tick the ones that should in Settings.";
    if (people === null) return `Goes to ${lists(listCount)}.`;
    return `Goes to up to ${people} ${people === 1 ? "person" : "people"} from ${lists(listCount)}.`;
  },
  write: "Write this week's issue",
  writing: "Opening this week's issue",
  open: "Open",
  settings: "Settings",
  makeTitle: "Your newsletter",
  makeLine: "One newsletter for the brand. Choose who gets it and what goes in each issue once, and every issue starts from there.",
  makeName: "Name",
  makeButton: "Make the newsletter",
  pickTitle: "Which programme is your newsletter?",
  pickLine(name: string): string {
    return `You already write newsletter issues in ${name}. Make it the brand's one newsletter, or start a new one.`;
  },
  pickChoose: "Programme",
  pickButton: "Use this programme",
  pickNew: "Make a new one",
  /** How many newsletter issues a programme has, in the pick's list. */
  pickIssues(n: number): string {
    return `${n} newsletter ${n === 1 ? "issue" : "issues"}`;
  },
  memberOnly: "Only a brand admin can make the newsletter.",
} as const;

export const SETTINGS_WORDS = {
  title: "Newsletter settings",
  line: "Set once. Every issue starts from these, so writing one asks nothing.",
  name: "Name",
  nameHelp: "The newsletter's name, as people see it.",
  whoTitle: "Who gets it",
  whoLine: "The sign-up lists that feed this newsletter. Someone on two lists gets one copy.",
  /** Why the lists start unticked (the consent decision on Work task 57). */
  whoConsent: "People on these lists signed up for one launch's updates. Tick a list to send them the brand's newsletter too.",
  whoStop: "People who asked to stop never get it.",
  listRow(name: string): string {
    return `${name}: people who reached its weekly step`;
  },
  siteSignups: "Includes sign-ups from your site",
  archived: "Archived",
  noLists: "No sign-up lists yet. A launch's weekly step makes one.",
  /** Under a ticked list its launch's welcome emails don't fill. */
  notFilling: {
    not_running: "New people don't reach this list: its welcome emails aren't running.",
    no_step: "New people don't reach this list: its welcome emails end without adding them to the newsletter.",
    neither: "New people don't reach this list: its welcome emails aren't running, and they end without adding anyone to the newsletter.",
    unreadable: "YouGrow couldn't check if new people reach this list. Try again in a minute.",
  },
  openJourney: "Open its welcome emails",
  countsNoMailchimp: "Connect Mailchimp to see how many people are on each list.",
  /** Where a brand can't connect its own account (MAILCHIMP_CONNECT_ENABLED off). */
  countsMailchimpMissing: "Mailchimp isn't set up on this YouGrow, so there are no counts and newsletters can't send. Whoever runs it needs to add it.",
  countsUnreadable: "Mailchimp didn't answer, so the counts are missing. Reload the page to try again.",
  sectionsTitle: "Sections",
  sectionsLine: "In this order in every issue. Use the arrows to change the order.",
  alwaysOn: "Always on",
  moveUp: "Move up",
  moveDown: "Move down",
  on: "On",
  productOff: "What's new is off for this product.",
  productTurnOn: "Turn it on in its Settings",
  noProducts: "No products with What's new yet.",
  heading: "Heading",
  sendsAsTitle: "Sends as",
  sendsAs(name: string | null, replyTo: string | null): string {
    const who = name ?? "Your brand's default sender";
    return replyTo ? `${who}, replies to ${replyTo}` : who;
  },
  sendsAsFrom: "From your brand's email settings in",
  save: "Save settings",
  saving: "Saving",
  saved: "Saved",
  memberOnly: "Only a brand admin can change these settings.",
  loadFailed: "The newsletter's settings didn't load. Reload the page to try again.",
} as const;

export const SECTION_WORDS: Record<NewsletterSectionKind, { label: string; line: string }> = {
  opening: { label: "Opening", line: "Written in your brand voice from the clippings saved since your last issue. With none, it's yours to write." },
  whats_new: { label: "What's new", line: "The newest approved section from each product ticked here, word for word." },
  from_blog: { label: "From the blog", line: "Your newest published article, with a link." },
};

/**
 * What writing an issue left out and why, by the code kept on the issue's hub (gaps.ts): the canvas,
 * This week and Vizzy say these words. Each says what was true when the issue was written, and what
 * happened comes before the first ":" or ".", which is all the small canvas card has room for.
 */
export const ISSUE_GAP_WORDS = {
  opening_no_clippings: "The opening is yours to write: there were no new clippings with words in them, and the issue had no brief. Write it in the issue, or save a clipping in the Scrapbook and generate again.",
  opening_unreadable: "Your clippings couldn't be read just now, so the opening doesn't use them. Generate again to try once more.",
  whats_new_no_product: "What's new was left out: no product was ticked in the newsletter's Settings.",
  whats_new_none_approved: "What's new was left out: no section was approved in the last 14 days. Approve one, then generate again.",
  whats_new_unreadable: "Some of What's new couldn't be read just now, so it may be missing from the issue. Generate again to try once more.",
  whats_new_too_long: "What's new was left out: it didn't fit in the issue. Make the opening shorter, then generate again.",
  from_blog_none_live: "From the blog was left out: no article was marked live on your blog yet.",
  from_blog_unreadable: "From the blog was left out: your articles couldn't be read just now. Generate again to try once more.",
  from_blog_too_long: "From the blog was left out: it didn't fit in the issue. Make the opening shorter, then generate again.",
  link_left_out: "A sentence was left out because its link had no address. Read the issue, and add the link if you want one.",
  not_rewritten: "The issue wasn't written again: the writer didn't answer. Its words are as they were. Generate again to try once more.",
} as const;

/** Beside what was left out, since most of it is put right by generating again. */
export const GENERATE_AGAIN_NOTE = "Generating again can rewrite the opening, so copy any changes of your own first.";

/** The words on the newsletter's This week page. */
export const THIS_WEEK_WORDS = {
  tab: "This week",
  title: "This week",
  issueTitle: "This week's issue",
  none: "Not started. Write it and it opens with your sections in place.",
  laidOut: "Laid out, not written yet. Open it to write it.",
  openIt: "Open it",
  openIssue: "Open the issue",
  subject: "Subject line",
  scheduleLabel: "Schedule for later",
  scheduleHelp: "Leave it empty to send now.",
  sendNow: "Send now",
  schedule: "Schedule",
  working: "Working",
  cancel: "Cancel the schedule",
  pickFuture: "Pick a future date and time.",
  needSubject: "Write a subject line first.",
  sent(when: string): string {
    return `Sent ${when}.`;
  },
  onItsWay: "On its way now.",
  scheduledFor(when: string): string {
    return `Scheduled for ${when}. You can still change the issue until then: send or schedule again to use the new words.`;
  },
  whoTitle: "Who gets it",
  sectionsTitle: "Sections",
  sectionsNote: "A section with nothing new to show is left out when the issue is written.",
  sectionsIn: "In this issue",
  sectionsOut: "Left out",
  changeInSettings: "Change them in Settings",
  /** What the opening will be written from, before the issue is written: `count` clippings with words in them, null when they can't be read, and the issue's brief when it has one. */
  clippings(count: number | null, firstIssue: boolean, hasBrief: boolean): string {
    if (count === null) return "Your clippings couldn't be read just now. Reload the page to check them.";
    if (count === 0) {
      const none = firstIssue ? "No clippings with words in them yet" : "No clippings with words in them since your last issue";
      return hasBrief ? `${none}, so the opening is written from the issue's brief.` : `${none}, so the opening is yours to write. Save some first and it's written from them.`;
    }
    const what = count === 1 ? "clipping" : `${count} clippings`;
    const from = firstIssue ? `your newest ${what}` : `the ${what} saved since your last issue`;
    return `The opening is written from ${from}${hasBrief ? " and the issue's brief" : ""}.`;
  },
  /** Clippings the opening can't use, since YouGrow doesn't open a link or read a picture. */
  wordless(n: number): string {
    return n === 1 ? "1 clipping is only a link or a picture, so it isn't used. Save the words you want from it as text." : `${n} clippings are only a link or a picture, so they aren't used. Save the words you want from them as text.`;
  },
  openScrapbook: "Open the Scrapbook",
  /** Beside Send now, with a link to the newsletter's Settings: ticked lists that get nobody new. */
  notFilling(names: readonly string[]): string {
    return names.length === 1
      ? `New people don't reach this sign-up list: ${named(names)}. Anyone already on it still gets the issue.`
      : `New people don't reach these sign-up lists: ${named(names)}. Anyone already on them still gets the issue.`;
  },
  seeWhy: "See why in Settings",
  openConnections: "Open Connections",
  /** The same check, when a list's welcome emails couldn't be read. */
  notChecked(names: readonly string[]): string {
    return `YouGrow couldn't check if new people reach ${names.length === 1 ? "this sign-up list" : "these sign-up lists"}: ${named(names)}. Reload the page to try again.`;
  },
  whatsNewTitle: "What's new from your products",
  whatsNewNote: "Approved, it goes into the next issue you write, word for word.",
  lastSent(subject: string, when: string): string {
    return `Last issue sent: ${subject}, ${when}.`;
  },
  memberOnly: "Only a brand admin can send the newsletter. You can still write the issue.",
} as const;

/** Create in a programme (Work task 57): where a newsletter issue is written now. */
export const CREATE_WORDS = {
  elsewhere(name: string): string {
    return `Newsletter issues are written in ${name}, from its This week page.`;
  },
  openThisWeek: "Open This week",
  noNewsletter: "Newsletter issues are written in your brand's newsletter. Make it once on Content.",
  goToContent: "Go to Content",
  fromSettings: "What's new and the other sections come from the newsletter's Settings, so there's nothing to pick here.",
  settings: "Settings",
  blogHub: "Blog",
  blogOrEbook: "A blog hub, or a long-form eBook written in a split-view studio.",
} as const;

/** The newsletter's Issues tab, which is Drafts in any other programme (Work task 57). */
export const ISSUES_WORDS = {
  title: "Issues",
  line: "Every issue of your newsletter, and any other draft you keep here. Each week's issue starts on This week.",
  openThisWeek: "Open This week",
  newDraft: "+ New draft",
  none: "No issues yet. Start this week's on This week.",
  issue: "Newsletter issue",
  /** On the canvas, where any other draft says Generate hub. */
  generate: "Generate the issue",
  written: "written",
  notWritten: "not written yet",
  back: "← All issues",
} as const;

/** A launch's End step, Settings and Emails tab (Work task 57): where its people go at the end. */
export const LAUNCH_WORDS = {
  addTo(name: string): string {
    return `Then add them to ${name}`;
  },
  subscribeTo(name: string): string {
    return `Subscribe to ${name}`;
  },
  listed(name: string): string {
    return `${name} sends to this list, so they get every issue.`;
  },
  notListed(name: string): string {
    return `${name} doesn't send to this list yet. Tick it in the newsletter's Settings and the people on it get the next issue.`;
  },
  noNewsletter: "Make your brand's newsletter once on Content, then tick this list in its Settings to send it issues.",
  whatsNewMoved(name: string): string {
    return `What's new goes into ${name}. Choose the products in its Settings.`;
  },
  openThisWeek: "Open This week",
  settings: "Settings",
  goToContent: "Go to Content",
  /** The old words, while the switch is off. */
  weekly: "Weekly newsletter",
  addToWeekly: "Then add them to the weekly newsletter",
  subscribeToWeekly: "Subscribe to the weekly newsletter",
} as const;

/** A product's What's new settings (Work task 57): the heading moved to the newsletter. */
export const PRODUCT_WORDS = {
  goesInto(name: string, heading: string): string {
    return `Goes into ${name} under “${heading}”. Change the heading in its Settings.`;
  },
  notTicked(name: string): string {
    return `${name} doesn't take What's new from this product yet. Tick it in the newsletter's Settings.`;
  },
  noNewsletter: "Make your brand's newsletter once on Content, then tick this product in its Settings.",
  settings: "Settings",
  goToContent: "Go to Content",
} as const;

/** What a failed send, schedule or cancel says on This week, by the API's error code. */
export function issueSendError(code: string | null | undefined): string {
  switch (code) {
    case "already_sent":
      return "This week's issue is already on its way. Reload the page to see it.";
    case "issue_not_ready":
      return "This week's issue isn't written yet. Open it and write it first.";
    case "too_far_ahead":
      return "Pick a time within the next year.";
    case "already_sending":
      return "It's already sending, so the schedule can't be cancelled.";
    case "not_scheduled":
      return "It isn't scheduled any more. Reload the page to see where it is.";
    case "invalid_input":
      return "Write a subject line, then try again.";
    case "forbidden":
      return "Only a brand admin can send the newsletter.";
    case "no_newsletter":
    case "broadcast_not_found":
      return "This newsletter or its issue is gone. Reload the page.";
    default:
      return broadcastErrorText(code, "newsletter");
  }
}

/** What a failed make or save says, by the API's error code. */
export function newsletterError(code: string | undefined): string {
  switch (code) {
    case "newsletter_exists":
      return "This brand already has a newsletter. Reload the page to see it.";
    case "newsletter_changed":
      return "The newsletter changed while you were choosing. Reload the page and try again.";
    case "programme_not_found":
      return "That programme is gone or archived. Reload the page and pick again.";
    case "not_newsletter":
      return "This programme isn't the brand's newsletter any more. Reload the page.";
    case "unknown_list":
      return "One of the lists is gone. Reload the page and tick them again.";
    case "unknown_product":
      return "One of the products no longer has What's new on. Reload the page and pick again.";
    case "forbidden":
      return "Only a brand admin can change this.";
    case "no_newsletter":
      return "This brand has no newsletter yet. Reload the page to make one.";
    default:
      return "That didn't save. Try again.";
  }
}
