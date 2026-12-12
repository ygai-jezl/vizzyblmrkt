/**
 * The words of the waitlist on any page: what a refused page is told, and (with the Page & widget
 * section) what the brand reads. Kept to src/lib/content/writingRules.ts; words.test.ts checks.
 * The help page quotes each refusal as it is written here.
 */

/** Why a page's request was refused. Each answers with its own message. */
export type PageRefusal =
  | "page_key_unknown"
  | "page_key_other_launch"
  | "origin_missing"
  | "origin_not_verified"
  | "tests_off"
  | "unknown_tenant"
  | "unavailable"
  | "too_many";

/** What the form shows when a page's request is refused: a reason and what to do. */
export const PAGE_REFUSALS: Record<PageRefusal, string> = {
  page_key_unknown: "This form's page key isn't one YouGrow knows. It may have been replaced: copy the snippet again from the idea's Page & widget tab.",
  page_key_other_launch: "This page key belongs to another idea. Copy the snippet again from this idea's Page & widget tab.",
  origin_missing: "YouGrow couldn't tell which site this page is on, so the form can't take sign-ups here.",
  origin_not_verified: "This site isn't one of the brand's verified domains, so the form can't take sign-ups here. Add the domain in Settings › Domains.",
  tests_off: "Test sign-ups are turned off, so this form can't take sign-ups from this page.",
  unknown_tenant: "This brand isn't taking sign-ups right now.",
  unavailable: "YouGrow couldn't answer just now. Try again in a minute.",
  too_many: "Too many tries from this page. Wait a minute, then try again.",
};
