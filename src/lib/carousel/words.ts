/**
 * The words people read about LinkedIn posts that stand on their own, and their carousels
 * (CAROUSELS_ENABLED, Work task 90). Kept in one place so words.test.ts checks the house style of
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
