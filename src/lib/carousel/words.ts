/**
 * The words people read about LinkedIn posts that stand on their own, their carousels and the
 * screenshots they show (CAROUSELS_ENABLED, Work task 90). Kept in one place so words.test.ts checks the house style of
 * them all. Client-safe.
 */

/** Create, the drafts list and the canvas, for a workflow that is one LinkedIn post. */
export const OWN_POST_WORDS = {
  /** Under Hub channel, once a LinkedIn post is one of the choices. */
  hubHint: "The comprehensive centerpiece, or one LinkedIn post on its own.",
  /** In the Scope step, where the hub's kind is chosen against an eBook. */
  kindHint: "A hub with social spokes, or one post on its own",
  /** Under the choice, in place of the spoke channels. */
  note: "You get one LinkedIn post, written from your knowledge base, with nothing else around it. Open it to change the words and give it a carousel.",
  /** On the canvas, where any other workflow says Generate hub. */
  generate: "Generate the post",
  written: "written",
  notWritten: "not written yet",
  notBuilt: "not built yet",
  notIncluded: "This brand can't make a LinkedIn post on its own yet.",
} as const;

/** Brand › Screenshots, and wherever a screenshot is added for a slide. */
export const SCREENSHOT_WORDS = {
  intro:
    "Screens of your product, or photos of what you sell, for your carousels and for image styles such as Product noir. PNG or JPG. Only people in your brand can open the ones you add now. Crop out customer names, emails and private numbers first.",
  empty: "Add screens of your product, or photos of what you sell (PNG or JPG). Your carousels and Product noir images are made from them. Crop out customer names, emails and private numbers first.",
  edit: "Edit details",
  name: "Name",
  shows: "What it shows",
  showsHint: "One sentence, such as: The People page, with five new sign-ups. It's read out to people who can't see the slide.",
  sayWhat: "Say what it shows",
  madeUp: "Its names and numbers are made up",
  madeUpHint: "Every slide that shows it will say so.",
  madeUpMark: "Made-up data",
  openLink: "Anyone with its link can open this one. To keep it private, add it again and delete this one.",
  save: "Save",
  cancel: "Cancel",
  notSaved: "Couldn't save that. Try again.",
  busy: "Lots of slides are being drawn right now. Try again in a minute.",
  cantOpen: "That picture is too large for a slide, or damaged. Save it again as an ordinary PNG or JPG and add that.",
} as const;
