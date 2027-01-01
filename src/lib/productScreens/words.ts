/**
 * The words people read where they show Vizzy their product (PRODUCT_SCREENS_ENABLED, Work task 90).
 * Kept in one place so words.test.ts checks the house style of them all. Client-safe. The add-on's own
 * words are in addons/chrome/words.js.
 */

const pictures = (n: number) => `${n} ${n === 1 ? "picture" : "pictures"}`;

/** Keeping or binning what was taken. */
export const KEEP_WORDS = {
  title: (n: number) => (n === 1 ? "Keep this picture?" : `Keep these ${n} pictures?`),
  hint: "None of these is in Brand yet. Look for anyone's name or details before you keep one.",
  one: (title: string) => `Keep ${title}`,
  shows: "What it shows",
  showsHint: "Such as: This week's classes",
  madeUp: "The names and numbers on the ones I keep are made up",
  madeUpHint: "Every slide that shows one will say so.",
  /** On the button, which does both at once. */
  keep: (kept: number, binned: number) => (!kept ? (binned === 1 ? "Bin it" : `Bin all ${binned}`) : binned ? `Keep ${kept} and bin ${binned}` : kept === 1 ? "Keep it" : `Keep all ${kept}`),
  keeping: (done: number, of: number) => `Keeping ${done} of ${of}…`,
  binning: "Binning…",
  kept: (n: number) => `Kept ${pictures(n)}. ${n === 1 ? "It's" : "They're"} in Brand › Screenshots, and only people in your brand can open ${n === 1 ? "it" : "them"}.`,
  notKept: "Couldn't keep that picture. Try again.",
  cantOpen: "This picture can't be opened any more. Take it again.",
} as const;
