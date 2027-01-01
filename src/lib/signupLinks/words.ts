import { SIGNUP_LISTED, type SignupBrandRow, type SignupLinkRow } from "./types";

/**
 * The words of sign-up links (Work task 81, SIGNUP_LINKS_ENABLED), in one place so the screens and the
 * help pages say the same. Copy follows src/lib/content/writingRules.ts. Safe in the browser.
 */

/** What somebody with a sign-up link reads. */
export const START_WORDS = {
  title: "You're invited to YouGrow",
  lead: "Make your own brand and test your idea. It's free.",

  nameTitle: "Name your brand",
  brandName: "Brand name",
  /** Asked while IDEA_START_ENABLED is on. */
  idea: "What are you making?",
  ideaHint: "One sentence is enough. It becomes your first idea.",
  website: "Website",
  optional: "Optional",
  websitePlaceholder: "example.com",
  websiteHint: "None yet? Your page gets a YouGrow address.",
  region: "Where your data lives",
  regionPicked: "Picked from your time zone. You can't change it later.",
  regionFixed: "You can't change it later.",
  make: "Make my brand",
  making: "Making your brand…",
  agreePrefix: "By making a brand you agree to the",
  otherAccount: "Use another account",

  /** Somebody signed in as another account, or out, in another tab while they typed. */
  otherNow: "You're signed in with a different account now. If this brand is for that one, press Make my brand again. If it has a brand here already, that one opens instead.",
  signedOut: "You were signed out, so your brand isn't made yet. Sign in again to go on.",

  nameMissing: "Enter your brand's name.",
  websiteWrong: "Enter a website like example.com, or leave it empty.",
  websiteShared: "That page is on somebody else's site, such as Instagram or Etsy. If you have no website of your own yet, leave Website empty.",
  notMade: "We couldn't make your brand just now. Try again in a minute.",
  linkUnreadable: "We couldn't check your link just now. Try again in a minute.",
  /** No answer yet about the brand they named. Pressing again never makes a second one. */
  tooSlow: "This is taking longer than it should. Try again in a minute.",
  /** An account the door says no to, on the link's own page. */
  refused: "You can't make a brand with this account. Try another one, or ask the person who sent your link.",

  closedTitle: "This link isn't open",
  closedLead: "It may have ended, or run out of places. Ask the person who sent it for a new one.",
  haveBrand: "I already have a brand",
  /** The same at /login, for somebody who came back half way and whose link has closed since. */
  closedSince: "Your sign-up link isn't open any more. It may have ended, or run out of places. Ask the person who sent it for a new one.",

  hereTitle: "You already have a brand here",
  /** True of whoever made it with this link too, and came back to the link after. */
  hereLead: "You're signed in, so there's nothing more to do with this link.",
} as const;

/** "Signed in as ada@example.com." under Name your brand: the account the brand will belong to. */
export function signedInAs(email: string): string {
  return `Signed in as ${email}.`;
}

/** Settings › Sign-up links, for the people who run this copy. */
export const SIGNUP_LINKS_WORDS = {
  title: "Sign-up links",
  intro: "Anyone with a link can make their own brand here, until its places run out or it ends. They never see yours.",
  /** On a copy with plans off. */
  everything: "Plans are off on this copy, so a brand made with a link gets every feature.",

  newLink: "New link",
  name: "Name",
  nameHint: "Only the people who run this copy see it.",
  places: "Places",
  placesHint: "How many brands can be made with it, up to 50.",
  days: "Days until it ends",
  daysHint: "Up to 90.",
  make: "Make link",
  making: "Making…",
  cancel: "Cancel",

  /** Under a list that stops there. */
  newest: `Only the newest ${SIGNUP_LISTED} are listed.`,

  links: "Links",
  noLinks: "No links yet.",
  states: { open: "Open", full: "Full", ended: "Ended" },
  copy: "Copy link",
  copied: "Copied",
  copyFailed: "Your browser wouldn't copy it. Copy it from here:",
  end: "End it",
  ending: "Ending…",
  endConfirm: "End {name}? Nobody else can make a brand with it. Brands made with it stay.",

  brands: "Brands made with a link",
  noBrands: "None yet.",
  stop: "Stop",
  stopping: "Stopping…",
  stopConfirm: "Stop {name}? Nobody can open it, its pages close and nothing is sent. Its work is kept, and you can start it again here.",
  start: "Start again",
  starting: "Starting…",
  startConfirm: "Start {name} again? Its people can open it and its pages come back. Nothing goes out late, and its journeys come back paused.",
  tryAgain: "Try again",
} as const;

/** What a refused change says, by the API's reason. */
export const SIGNUP_LINKS_ERRORS = {
  invalid_input: "Enter a name, 1 to 50 places and 1 to 90 days.",
  not_found: "That isn't there any more, so nothing was changed.",
  main_brand: "That is this copy's main brand, the one its own admins are in. It can't be stopped.",
  main_brand_unknown: "Set ADMIN_BOOTSTRAP_TENANT_ID to your main brand's id first. Without it, no brand can be stopped.",
  deleting: "Its deletion has begun, so it can't be started again.",
  /** Stopped, and this much is left to do. Try again does it. */
  people_left: "{name} is stopped, but not everyone could be signed out of it. A page they have open could go on for up to 5 days.",
  /** Stopped, and the answer that says so was lost. */
  people_unsure: "{name} is stopped, but we got no answer, so somebody may still be signed in to it. A page they have open could go on for up to 5 days.",
  pages_left: "{name} is stopped, but its pages may still show at its own address.",
  /** Started, and its hosted pages follow on their own. */
  pages_not_back: "{name} is open again, but its pages aren't back at its own address yet. YouGrow tries again once a day.",
  not_started: "{name} couldn't be started. It is still stopped and nothing was sent. Press Start again in a few minutes.",
  /** Done, and the list couldn't be read after. */
  not_shown: "That worked, but the list couldn't be loaded again. Reload the page to see it.",
  /** Nothing came back, or nothing that says whether it was done. */
  no_answer: "We got no answer, so it may have worked. Reload the page and look before you try again.",
  failed: "That didn't work. Try again in a minute.",
} as const;

/** "today", "4 Jan", or "4 Jan 2026" once that is another year. By UTC, as a link's last day is. */
function dayOf(iso: string, now: string): string {
  if (iso.slice(0, 10) === now.slice(0, 10)) return "today";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(iso.slice(0, 4) === now.slice(0, 4) ? {} : { year: "numeric" }), timeZone: "UTC" });
}

/** "3 of 5 places used. Ends 30 Jan." */
export function linkLine(link: Pick<SignupLinkRow, "used" | "places" | "state" | "ends">, now: string): string {
  return `${link.used} of ${link.places} ${link.places === 1 ? "place" : "places"} used. ${link.state === "ended" ? "Ended" : "Ends"} ${dayOf(link.ends, now)}.`;
}

/** "Made 4 Jan. Last opened today. Link: First five founders.", or when it was stopped. */
export function brandLine(brand: Pick<SignupBrandRow, "state" | "madeAt" | "openedAt" | "stoppedAt" | "link">, now: string): string {
  if (brand.state === "unread") return "This brand couldn't be read just now.";
  return [`Made ${dayOf(brand.madeAt, now)}.`, ...sinceMade(brand, now), ...(brand.link ? [`Link: ${brand.link}.`] : [])].join(" ");
}

function sinceMade(brand: Pick<SignupBrandRow, "state" | "openedAt" | "stoppedAt">, now: string): string[] {
  switch (brand.state) {
    case "deleting":
      return ["Being deleted."];
    case "stopped":
      return [brand.stoppedAt ? `Stopped ${dayOf(brand.stoppedAt, now)}.` : "Stopped."];
    default:
      return brand.openedAt ? [`Last opened ${dayOf(brand.openedAt, now)}.`] : [];
  }
}
