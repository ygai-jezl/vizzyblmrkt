/**
 * The words people read about press releases (PRESS_RELEASES_ENABLED, Work task 116). Kept in one
 * place so words.test.ts checks the house style of them all. Client-safe.
 */

/** Create, the drafts list and Review, for a workflow that is one press release. */
export const RELEASE_KIND_WORDS = {
  /** Under Hub channel, once a press release is one of the choices, beside a LinkedIn post or not. */
  hubHint: (withPost: boolean) => `The comprehensive centerpiece, or one ${withPost ? "LinkedIn post or " : ""}press release on its own.`,
  /** In the Scope step, where the hub's kind is chosen against an eBook. */
  kindHint: "A hub with social spokes, or one piece on its own",
  /** Under the choice, in place of the spoke channels. */
  note: "You get one press release, with nothing else around it. YouGrow writes it from your news, you check every word, and an admin approves it. Then you can copy it into any press release service.",
  notWritten: "not written yet",
  written: "written",
  approved: "approved",
  /** In Review, where only an admin sees it. */
  waiting: "press release, not approved yet",
  notIncluded: "This brand can't write press releases yet.",
} as const;
