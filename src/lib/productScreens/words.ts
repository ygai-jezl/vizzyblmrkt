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
  notBinned: "Couldn't bin that picture. Try again.",
  cantOpen: "This picture can't be opened any more. Take it again.",
  /** A browser is in one brand at a time, whichever tab it was switched in. */
  otherBrand: "You switched to another brand in another tab, so nothing was done here. Switch back there, then try again.",
} as const;

/** What the add-on says that the help page repeats. addons/chrome/words.test.ts keeps the two the same. */
export const ADDON_SAYS = {
  take: "Take this page",
  see: "See it in YouGrow",
  openYouGrow: "Open YouGrow",
  noPanel: "Open Show Vizzy your product in YouGrow, and leave that tab open. Your pictures go there.",
  notAllowed: "Chrome doesn't let add-ons take a picture of this page. Open a page of your product and try there.",
  keepsMoving: "This page keeps moving, so it's not sure that every email and phone number was covered. No picture was taken. Wait until it stops, then try again.",
  failed: "That didn't work, and no picture was taken. Load the page again and try once more.",
  drawing: "Words inside a drawing or a chart can't be covered. Check them before you keep it.",
} as const;

/** The ways to show Vizzy your product. */
export const SHOW_WORDS = {
  title: "Show Vizzy your product",
  /** As a step of connecting a product. */
  recommended: "Recommended: show Vizzy your product",
  why: "So your posts can show the real thing. You choose which pictures to keep.",
  take: "Take them yourself",
  takeHint: "Open a page of your app and press the YouGrow button in Chrome.",
  add: "Add to Chrome",
  ready: "Your pictures come here",
  readyHint: "Open a page of your app, press the YouGrow button in Chrome, then Take this page. Can't see the button? Press the puzzle piece at the top of Chrome, then pin YouGrow.",
  captureHint: "Share the tab your app is in, and take a picture of it here.",
  link: "Paste a link",
  linkHint: "For a page anyone can open.",
  linkLabel: "Link to a page anyone can open",
  linkExample: "Such as: yoursite.com/prices",
  linkTake: "Take pictures",
  linkStarting: "Starting…",
  linkTaking: (page: string) => `Taking pictures of ${page}, as it looks on a computer and on a phone. This takes about a minute.`,
  onPhone: (title: string) => `${title} on a phone`,
  upload: "Upload some",
  uploadHint: "Screenshots you already have, as PNG or JPG.",
  uploadButton: "Upload",
  clear: "Clear",
  /** Why a link gave no picture. */
  cantOpen: (page: string) => `Couldn't open ${page}. Check that it opens without signing in, or take the picture yourself.`,
  refused: (page: string) => `${page} wouldn't open for YouGrow. Some sites turn away anything but a person. Take the picture yourself, or upload one.`,
  noAnswer: (page: string) => `Nothing came back for ${page}. Try again in a few minutes, or take the picture yourself.`,
  /** When looking for them doesn't get through. */
  cantLook: "Couldn't check for your pictures.",
  lookAgain: "Look again",
  badLink: "That isn't a link YouGrow can open. Paste the address of a page that anyone can open, such as https://yoursite.com/prices.",
  tooMany: "You have 10 pages waiting. Keep or bin some of their pictures, then add another.",
  tooFast: "That's a lot of pages at once. Wait a minute, then try again.",
  notStarted: "Couldn't start that. Try again in a minute.",
  /** Asked before somebody closes it on pictures that are only in this tab. */
  leave: (n: number) => `${pictures(n)} ${n === 1 ? "isn't" : "aren't"} kept yet, and will be gone if you leave. Leave anyway?`,
  skip: "Skip",
  next: "Next",
  done: "Done",
} as const;
