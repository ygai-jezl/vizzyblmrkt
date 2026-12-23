import type { NewsletterSectionKind } from "@/lib/types/workspace";
import { DEFAULT_WHATS_NEW_HEADING, type NewsletterSection, type NewsletterSettingsView } from "./settings";
import { SECTION_WORDS } from "./words";

/**
 * The newsletter Settings form's state and the card's summary (Work task 57). Pure + client-safe,
 * so the screens stay thin and these are tested on their own.
 */

export interface NewsletterForm {
  name: string;
  /** Launch ids whose weekly lists get it. A list starts unticked until a person ticks it. */
  lists: string[];
  sections: NewsletterSection[];
  productIds: string[];
  heading: string;
}

export function formFrom(newsletter: { name: string; settings: NewsletterSettingsView }): NewsletterForm {
  const s = newsletter.settings;
  return {
    name: newsletter.name,
    lists: [...s.lists],
    sections: s.sections.map((x) => ({ ...x })),
    productIds: [...s.whatsNew.productIds],
    heading: s.whatsNew.heading,
  };
}

const flip = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);

export function toggleList(form: NewsletterForm, id: string): NewsletterForm {
  return { ...form, lists: flip(form.lists, id) };
}

export function toggleProduct(form: NewsletterForm, id: string): NewsletterForm {
  return { ...form, productIds: flip(form.productIds, id) };
}

/** Switch a section on or off. The opening stays on. */
export function toggleSection(form: NewsletterForm, kind: NewsletterSectionKind): NewsletterForm {
  if (kind === "opening") return form;
  return { ...form, sections: form.sections.map((s) => (s.kind === kind ? { ...s, on: !s.on } : s)) };
}

/** Move a section one place up (-1) or down (1); nothing happens past either end. */
export function moveSection(form: NewsletterForm, kind: NewsletterSectionKind, by: -1 | 1): NewsletterForm {
  const at = form.sections.findIndex((s) => s.kind === kind);
  const to = at + by;
  if (at < 0 || to < 0 || to >= form.sections.length) return form;
  const sections = form.sections.slice();
  [sections[at], sections[to]] = [sections[to]!, sections[at]!];
  return { ...form, sections };
}

/** The PUT /api/admin/newsletter/settings body. The default heading is left out, so it follows the default. */
export function formBody(workspaceId: string, form: NewsletterForm) {
  const name = form.name.trim();
  const heading = form.heading.trim();
  return {
    workspaceId,
    ...(name ? { name } : {}),
    lists: form.lists,
    sections: form.sections.map((s) => ({ kind: s.kind, on: s.on })),
    whatsNew: {
      productIds: form.productIds,
      ...(heading && heading !== DEFAULT_WHATS_NEW_HEADING ? { heading } : {}),
    },
  };
}

/** Whether the form differs from what was saved (the Save button waits for a change). */
export function isDirty(saved: NewsletterForm, now: NewsletterForm): boolean {
  const norm = (f: NewsletterForm) =>
    JSON.stringify({
      name: f.name.trim(),
      lists: [...f.lists].sort(),
      sections: f.sections,
      productIds: [...f.productIds].sort(),
      heading: f.heading.trim() || DEFAULT_WHATS_NEW_HEADING,
    });
  return norm(saved) !== norm(now);
}

/**
 * Who it reaches: the ticked lists that still exist, and their people added up. A person on two
 * lists is counted twice here, so the card says "up to". Null when any ticked list has no count.
 */
export function reachOf(lists: string[], launches: ReadonlyArray<{ id: string; count: number | null }>) {
  const ticked = launches.filter((l) => lists.includes(l.id));
  const people = ticked.every((l) => l.count !== null) ? ticked.reduce((n, l) => n + (l.count ?? 0), 0) : null;
  return { listCount: ticked.length, people };
}

/**
 * The card's section chips: the sections that are on, in order. What's new names its products,
 * and is left out while no product is ticked, since nothing would go in it.
 */
export function sectionChips(
  settings: NewsletterSettingsView,
  products: ReadonlyArray<{ id: string; name: string }>,
): string[] {
  const chips: string[] = [];
  for (const s of settings.sections) {
    if (!s.on) continue;
    if (s.kind !== "whats_new") {
      chips.push(SECTION_WORDS[s.kind].label);
      continue;
    }
    const names = settings.whatsNew.productIds
      .map((id) => products.find((p) => p.id === id)?.name)
      .filter((n): n is string => !!n);
    if (names.length) chips.push(`${SECTION_WORDS.whats_new.label}: ${names.join(", ")}`);
  }
  return chips;
}
