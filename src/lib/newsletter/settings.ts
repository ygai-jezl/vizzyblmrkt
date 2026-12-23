import {
  NEWSLETTER_MAX_LISTS,
  NEWSLETTER_MAX_PRODUCTS,
  NEWSLETTER_SECTION_KINDS,
  type NewsletterSectionKind,
  type NewsletterSettings,
} from "@/lib/types/workspace";

/**
 * A newsletter's Settings with every default filled in (Work task 57). Pure + client-safe: the
 * Settings form, the routes and later the issue writer all read Settings through this.
 */

export interface NewsletterSection {
  kind: NewsletterSectionKind;
  on: boolean;
}

export interface NewsletterSettingsView {
  /** Launch ids whose weekly lists get it, each once, in the order saved. */
  lists: string[];
  /** Every section once, in the issue's order. The opening is always on. */
  sections: NewsletterSection[];
  whatsNew: { productIds: string[]; heading: string };
}

/** What the What's new section is called when Settings names nothing. */
export const DEFAULT_WHATS_NEW_HEADING = "What's new";

/** A new newsletter's sections: all three, in this order, all on. */
export const DEFAULT_SECTIONS: readonly NewsletterSection[] = NEWSLETTER_SECTION_KINDS.map((kind) => ({ kind, on: true }));

function uniqueIds(ids: readonly string[] | undefined, max: number): string[] {
  const out: string[] = [];
  for (const raw of ids ?? []) {
    const id = raw.trim();
    if (id && !out.includes(id)) out.push(id);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * The sections in their saved order, each kind once (the first wins), any kind left out added at
 * the end switched on, and the opening always on.
 */
export function normalizeSections(saved: readonly NewsletterSection[] | undefined): NewsletterSection[] {
  const out: NewsletterSection[] = [];
  for (const s of saved ?? []) {
    if (!NEWSLETTER_SECTION_KINDS.includes(s.kind) || out.some((o) => o.kind === s.kind)) continue;
    out.push({ kind: s.kind, on: s.kind === "opening" ? true : s.on });
  }
  for (const d of DEFAULT_SECTIONS) if (!out.some((o) => o.kind === d.kind)) out.push({ ...d });
  return out;
}

export function normalizeNewsletterSettings(saved: NewsletterSettings | null | undefined): NewsletterSettingsView {
  return {
    lists: uniqueIds(saved?.lists, NEWSLETTER_MAX_LISTS),
    sections: normalizeSections(saved?.sections),
    whatsNew: {
      productIds: uniqueIds(saved?.whatsNew?.productIds, NEWSLETTER_MAX_PRODUCTS),
      heading: saved?.whatsNew?.heading?.trim() || DEFAULT_WHATS_NEW_HEADING,
    },
  };
}

/** A new newsletter's name: "<Brand> weekly", cut to fit a programme's name. */
export function defaultNewsletterName(brandName: string | null | undefined): string {
  const brand = (brandName ?? "").trim().slice(0, 100);
  return brand ? `${brand} weekly` : "Newsletter";
}
