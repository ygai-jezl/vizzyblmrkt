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

  nameMissing: "Enter your brand's name.",
  websiteWrong: "Enter a website like example.com, or leave it empty.",
  notMade: "We couldn't make your brand just now. Try again in a minute.",
  linkUnreadable: "We couldn't check your link just now. Try again in a minute.",

  closedTitle: "This link isn't open",
  closedLead: "It may have ended, or run out of places. Ask the person who sent it for a new one.",
  haveBrand: "I already have a brand",
  /** The same at /login, for somebody who came back half way and whose link has closed since. */
  closedSince: "Your sign-up link isn't open any more. It may have ended, or run out of places. Ask the person who sent it for a new one.",

  hereTitle: "You already have a brand here",
  hereLead: "This link is for somebody new, so nothing was used on it.",
} as const;

/** "Signed in as ada@example.com." under Name your brand: the account the brand will belong to. */
export function signedInAs(email: string): string {
  return `Signed in as ${email}.`;
}
