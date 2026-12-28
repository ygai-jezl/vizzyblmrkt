/**
 * What One number, one week says (BRAND_RESULT_ENABLED), on Insights, Home and the quarter's goal.
 * The help page quotes these, so the two never drift apart. Client safe: words only.
 */
export const RESULT_WORDS = {
  pickTitle: "What do you want more of?",
  pickLead: "Pick one. You'll see it every week, with what you did to move it.",
  signups: "Waitlist sign-ups",
  payments: "Payments taken",
  app: "Something in your app",
  appHint: "Such as a sign-up or a first order",
  countedByUs: "Counted by YouGrow",
  from: (source: string) => `From ${source}`,
  use: "Use this number",
  /** What went out with no name of its own. */
  untitled: "Untitled",
  goneJourney: "A deleted journey",
} as const;

/** What sign-ups come from, as a source beside a product's or a tool's name. */
export const OUR_NAME = "YouGrow";
