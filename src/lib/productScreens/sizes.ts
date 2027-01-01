/** The pictures taken of a public page (src/lib/tenant/waitingScreens.ts). Client-safe. */
export const SCREEN_SIZES = ["computer", "phone"] as const;
export type ScreenSize = (typeof SCREEN_SIZES)[number];
/** How many of a picture's pixels across make one of the page's, as the worker takes them (workers/knowledge-scraper/src/screens.ts). */
export const SCREEN_DENSITY: Record<ScreenSize, number> = { computer: 2, phone: 3 };

/** One page somebody asked for. */
export interface WaitingScreen {
  id: string;
  url: string;
  at: string;
  /** What the page calls itself. */
  title: string;
  /** The pictures there are, until they're kept or binned. */
  sizes: ScreenSize[];
  state: "taking" | "taken" | "failed";
  /** Why there is no picture: the page couldn't be opened, its site answered no, or nothing came back at all. */
  problem?: "cant_open" | "refused" | "no_answer";
}
