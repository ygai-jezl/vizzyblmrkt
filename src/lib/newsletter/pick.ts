/**
 * The first time a brand that already writes newsletter issues opens its newsletter, it is asked
 * once which programme is its newsletter (Work task 57, RULE_DECISIONS newsletter_home). Pure +
 * client-safe.
 */

export interface PickCandidate {
  id: string;
  name: string;
  /** How many of its newest plans have a newsletter hub. */
  newsletterHubs: number;
  /** When its newest newsletter hub was made (ISO), or null with none. */
  newestAt: string | null;
}

/**
 * The programme to suggest: the one with the newest newsletter hub (ties go to more hubs, then the
 * name), or null when no programme has one. A person confirms it; nothing is picked by itself.
 */
export function suggestNewsletterHome(candidates: readonly PickCandidate[]): string | null {
  const withHubs = candidates.filter((c) => c.newsletterHubs > 0 && c.newestAt);
  if (!withHubs.length) return null;
  const sorted = [...withHubs].sort(
    (a, b) => (b.newestAt ?? "").localeCompare(a.newestAt ?? "") || b.newsletterHubs - a.newsletterHubs || a.name.localeCompare(b.name),
  );
  return sorted[0]!.id;
}
