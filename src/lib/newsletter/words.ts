import type { NewsletterSectionKind } from "@/lib/types/workspace";

/**
 * The words on the newsletter's card and Settings (Work task 57), in one place so the help page
 * and its test quote the same text. Plain words, no dashes (src/lib/content/writingRules.ts).
 * Pure + client-safe.
 */

const lists = (n: number) => `${n} sign-up ${n === 1 ? "list" : "lists"}`;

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
  countsNoMailchimp: "Connect Mailchimp to see how many people are on each list.",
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
  opening: { label: "Opening", line: "Written each week from your clippings, in your brand voice." },
  whats_new: { label: "What's new", line: "The newest approved section from each product ticked here, word for word." },
  from_blog: { label: "From the blog", line: "Your newest published article, with a link." },
};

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
    case "architect_failed":
      return "This week's issue couldn't be laid out. Try again in a minute.";
    default:
      return "That didn't save. Try again.";
  }
}
