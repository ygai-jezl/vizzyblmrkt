import type { ReactNode } from "react";
import type { PageLookKey } from "@/lib/looks/keys";
import type { PageTokens } from "@/lib/looks/tokens";
import type { FooterLinks } from "./FooterBlock";

/** A page's words in its language: a catalogue key, with values for its {placeholders}. */
export type PageWords = (key: string, vars?: Record<string, string | number>) => string;

/** The catalogue words a block page draws besides the brand's own: the editor gets them as they are. */
export const BLOCK_PAGE_WORD_KEYS = ["page.proof.label", "page.faq.heading", "page.footer.contact", "page.footer.report", "page.footer.madeWith"] as const;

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
  footer: FooterLinks;
}
