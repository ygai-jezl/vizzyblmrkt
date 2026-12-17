import type { ReactNode } from "react";
import type { PageLookKey } from "@/lib/looks/keys";
import type { PageTokens } from "@/lib/looks/tokens";
import { STARTING_WORD_KEYS } from "@/lib/sites/blocks/firstDraft";
import type { FooterLinks } from "./FooterBlock";

/** A page's words in its language: a catalogue key, with values for its {placeholders}. */
export type PageWords = (key: string, vars?: Record<string, string | number>) => string;

/**
 * The catalogue words a block page draws besides the brand's own, and the words a block added in
 * the full editor starts with: the editor gets them as they are.
 */
export const BLOCK_PAGE_WORD_KEYS = ["page.proof.label", "page.faq.heading", "page.footer.contact", "page.footer.report", "page.footer.madeWith", ...STARTING_WORD_KEYS] as const;

/**
 * Everything the editor needs to draw a draft as its address would, besides the draft itself
 * (SITES_EDITOR_ENABLED): worked out on the server and handed to the page view, so the browser
 * draws the blocks again on every change with nothing more to fetch. Each look's tokens come along,
 * so changing the look redraws at once.
 */
export interface DraftPageParts {
  tokens: Record<PageLookKey, PageTokens>;
  locale: string;
  dir: "ltr" | "rtl";
  brandName: string;
  /** BLOCK_PAGE_WORD_KEYS in the page's language. */
  words: Record<string, string>;
  count: string | null;
  notes: string[];
  /** The Waitlist block's form as visitors see it, drawn on the server. */
  form: ReactNode;
  /** Check your place, as a link and open, drawn on the server. */
  status: StatusParts | null;
  /** The idea's leaderboard rows, or null when it has none: the editor can't add the block then. */
  leaderboard: LeaderboardRow[] | null;
  footer: FooterLinks;
}

/** One row of the idea's leaderboard, masked and worded on the server as today's sign-up page shows it. */
export interface LeaderboardRow {
  rank: number;
  /** A first name and an initial, or the catalogue's word for someone with no name. */
  name: string;
  /** "3 referrals", in the page's language. */
  referrals: string;
}

/** Check your place, drawn by the caller: as a link under the form, and open for the Status check block. */
export interface StatusParts {
  link: ReactNode;
  open: ReactNode;
}
