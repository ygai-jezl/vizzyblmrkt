import { PRODUCT_WORDS } from "./words";

/**
 * A product's What's new settings once the brand has one newsletter (NEWSLETTER_ONE_PER_BRAND_ENABLED,
 * Work task 57): the newsletter's heading wins, so the product's Heading field goes and a line says
 * where its section goes. With the switch off (no view) the screen is as it was.
 * Pure + client-safe.
 */

/** The brand's newsletter as one product sees it; null with the switch off. */
export interface ProductNewsletterView {
  /** The brand's newsletter, whether it takes What's new from this product, and its heading; null while it has none. */
  newsletter: { id: string; name: string; ticked: boolean; heading: string } | null;
}

const settingsHref = (id: string) => `/admin/workspace/${encodeURIComponent(id)}/settings`;

/** The line where the Heading field was; null with the switch off. */
export function productNote(view: ProductNewsletterView | null | undefined): { text: string; link: { label: string; href: string } } | null {
  if (!view) return null;
  const nl = view.newsletter;
  if (!nl) return { text: PRODUCT_WORDS.noNewsletter, link: { label: PRODUCT_WORDS.goToContent, href: "/admin/workspace" } };
  return {
    text: nl.ticked ? PRODUCT_WORDS.goesInto(nl.name, nl.heading) : PRODUCT_WORDS.notTicked(nl.name),
    link: { label: PRODUCT_WORDS.settings, href: settingsHref(nl.id) },
  };
}

/**
 * What the product's What's new Save sends. While the newsletter holds the heading the field isn't
 * shown, so the heading is left out and the one kept stays as it was (for the switch off).
 */
export function whatsNewSaveBody(
  form: { picked: string[]; branch: string; labels: string; heading: string },
  limits: { skipLabels: number },
  headingHere: boolean,
): { repos: string[]; branch: string | null; skipLabels: string[]; heading?: string | null } {
  return {
    repos: form.picked,
    branch: form.branch.trim() || null,
    skipLabels: [...new Set(form.labels.split(",").map((l) => l.trim()).filter(Boolean))].slice(0, limits.skipLabels),
    ...(headingHere ? { heading: form.heading.trim() || null } : {}),
  };
}
