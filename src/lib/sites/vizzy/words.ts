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
  keptHidden: "stays hidden, as it is on your page now. Vizzy writes its words for when you show it",
  keptHiddenEmpty: "stays hidden, as it is on your page now",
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
  /** Asked for, and nothing on the page moved. */
  unchanged: (block: string, idea: string) => `${block} stays as it was: ${idea}`,
  lookChanged: (look: string, idea: string) => `Look changed to ${look}: ${idea}`,
  lookSame: (look: string, idea: string) => `Already in the ${look} look: ${idea}`,
  write: "Write the draft",
  replace: "Replace the draft",
  changePlan: "Change the plan",
  pickLook: "Pick a look",
  readable: "Your colours and fonts from Brand kit go on top. Every look here passes the readable check in your colours.",
  cost: "Writes a draft only; you publish. About 20 credits.",
  replaceNote: "This idea's page has a draft that isn't published. Writing replaces it; a live page stays as it is.",
  open: "Open the page",
  draftNote: "A draft: the live page changes only when you publish.",
  note: (note: string) => `Your note: ${note}`,
  asked: "Asked Vizzy",
  checksClear: "0 checks to fix",
  checks: (n: number) => (n === 1 ? "1 check to fix" : `${n} checks to fix`),
} as const;

/** The words a button on the plan card sends into the chat. */
export const ASK_WORDS = {
  write: (idea: string, look: string) => `Write the draft for ${idea} in the ${look} look`,
  replace: (idea: string, look: string) => `Replace the draft for ${idea}, in the ${look} look`,
  changePlan: "Change the plan: ",
} as const;

/** What each block of a drafted page says, on the drafted card. */
export const OUTLINE_WORDS = {
  hidden: "hidden",
  quotes: (n: number) => (n === 1 ? "1 quote" : `${n} quotes`),
  questions: (n: number) => (n === 1 ? "1 question" : `${n} questions`),
  steps: (n: number) => (n === 1 ? "1 step" : `${n} steps`),
  items: (n: number) => (n === 1 ? "1 item" : `${n} items`),
  picture: "a picture",
} as const;

/** What Vizzy is told after each call, to pass on in its own words. */
export const SAY_WORDS = {
  planned: (idea: string, looks: string[], hidden: string[], kept: string[]) => {
    const parts = [
      ...(kept.length ? [`${kept.join(" and ")} ${kept.length === 1 ? "stays hidden, as it is" : "stay hidden, as they are"} on your page now`] : []),
      ...(hidden.length ? [`${hidden.join(" and ")} hidden, as there is nothing to draw on yet`] : []),
    ];
    return `Plan ready for ${idea}'s page: ${parts.length ? parts.join("; ") : "all six blocks shown"}. Looks: ${looks.join(", ")}. Pick a look and press Write the draft. Nothing is written or charged until then.`;
  },
  plannedReplaces: "Writing replaces the draft that isn't published; a live page stays as it is.",
  noLooks: "None of the six looks reads well in the brand's colours. Change the colours on Brand kit, then plan again.",
  note: (ask: string) => `Vizzy writes it with this note: ${ask}`,
  drafted: (idea: string, look: string, checks: number) =>
    `Drafted ${idea}'s page in the ${look} look. ${checks ? CARD_WORDS.checks(checks) : CARD_WORDS.checksClear}. It's a draft: open the page to read it, change what you like and publish it yourself.`,
  droppedQuotes: (n: number) => `${n === 1 ? "1 quote was" : `${n} quotes were`} left out, as they weren't found word for word in your knowledge.`,
  leftOut: (words: readonly string[]) =>
    `Vizzy's words leave out ${words.map((w) => `“${w}”`).join(", ")}, as nothing proves ${words.length === 1 ? "it" : "them"} yet. To use ${words.length === 1 ? "it" : "them"}, say what proves ${words.length === 1 ? "it" : "them"} on the idea's Overview, then ask again.`,
  fellBack: "Some lines keep the page's starting words, as Vizzy's didn't pass the house rules.",
  changed: (block: string, idea: string, checks: number) =>
    `Changed the ${block} on ${idea}'s page draft. ${checks ? CARD_WORDS.checks(checks) : CARD_WORDS.checksClear}. Publish it yourself when it's ready.`,
  unchanged: (block: string) => `The ${block} stays as it was: Vizzy's new words were the same, or none passed the house rules. To take a line out, clear it on the page.`,
  lookChanged: (look: string, idea: string) => `${idea}'s page draft is now in the ${look} look. No credits used.`,
  lookSame: (look: string, idea: string) => `${idea}'s page draft is already in the ${look} look.`,
} as const;

/** The way in on an idea's Page & widget tab, beside Make a page. */
export const WAY_IN_WORDS = {
  button: "Ask Vizzy to write it",
  ask: (idea: string) => `Write a page for ${idea}`,
} as const;

/** What an open page editor says when Vizzy saves this idea's page, and asking about one block. */
export const EDITOR_WORDS = {
  adopted: "Vizzy changed this draft. Undo takes it back.",
  waiting: "Vizzy changed this draft. Reload to see its change.",
  askButton: "Ask Vizzy about this block",
  askLabel: (block: string) => `What should change in the ${block}?`,
  ask: "Ask",
  asking: "Saving your changes first…",
  askNote: (credits: number) => `Waits for your changes to save, then asks in the Vizzy panel. A change costs ${credits === 1 ? "1 credit" : `${credits} credits`}. Only this block changes, and Undo takes it back.`,
  /** What Ask sends into the Vizzy panel; Vizzy's instructions know this shape. */
  askWords: (block: string, idea: string, ask: string) => `On the ${block} block of ${idea}'s page: ${ask}`,
  fix: "Fix with Vizzy",
  /** What Fix with Vizzy asks about a block's house words advice. */
  fixAsk: (advice: string) => `${advice} Keep what it says.`,
  notSaved: {
    failed: "Your changes didn't save, so Vizzy wasn't asked. Try again in a moment.",
    invalid: "Fix the field marked in Every field first, then ask again.",
    conflict: "Someone else changed this draft. Reload, then ask again.",
  },
} as const;
