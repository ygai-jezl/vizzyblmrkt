/**
 * The words of Vizzy's page plan and drafts (VIZZY_SITES_ENABLED), kept apart from the screens so
 * the help page and the tests can quote them. Product copy: src/lib/content/writingRules.ts.
 */

/** What each block will say on the plan card, and where it comes from. */
export const PLAN_WORDS = {
  hero: "the offer in one line, from the idea",
  waitlist: "the form, with your join words",
  countShown: "shown, as the idea's settings say",
  countHidden: "hidden, as the idea's settings say",
  proof: (n: number, where: string) => `${n === 1 ? "1 quote" : `${n} quotes`} found word for word in ${where}`,
  proofWhere: "your knowledge",
  proofHidden: "hidden: no quotes found word for word in your knowledge",
  faq: (n: number) => `${n === 1 ? "1 question" : `${n} questions`} from your brand map that your knowledge or the idea answers`,
  faqHidden: "hidden: none of your brand map's questions are answered in your knowledge yet",
  footer: "your name, privacy policy and contact",
} as const;

/** Why a look is dealt. */
export const LOOK_REASONS = {
  yours: "Your look",
  clean: "Starts clean",
} as const;

/** What the plan and draft cards say. */
export const CARD_WORDS = {
  planTitle: (idea: string) => `Page plan: ${idea}`,
  drafted: (idea: string) => `Page drafted: ${idea}`,
  changed: (block: string, idea: string) => `${block} changed: ${idea}`,
  lookChanged: (look: string, idea: string) => `Look changed to ${look}: ${idea}`,
  write: "Write the draft",
  replace: "Replace the draft",
  changePlan: "Change the plan",
  pickLook: "Pick a look",
  readable: "Your colours and fonts from Brand kit go on top. Every look here passes the readable check in your colours.",
  cost: "Writes a draft only; you publish. About 20 credits.",
  replaceNote: "This idea's page has a draft that isn't published. Writing replaces it; a live page stays as it is.",
  open: "Open the page",
  checksClear: "0 checks to fix",
  checks: (n: number) => (n === 1 ? "1 check to fix" : `${n} checks to fix`),
} as const;

/** The words a button on the plan card sends into the chat. */
export const ASK_WORDS = {
  write: (idea: string, look: string) => `Write the draft for ${idea} in the ${look} look`,
  changePlan: "Change the plan: ",
} as const;
