/**
 * How many built pages one server holds in memory at once (Work task 28). A page is up to 10 MB
 * and is there a few times over while it is opened, checked and packed, and the app runs in little
 * memory, so a few are taken at a time and the next is asked to come back in seconds. A brand never
 * has them all, so slow sends from one don't keep the others out.
 */
export const PAGES_AT_ONCE = 3;
export const PAGES_A_BRAND = 2;

const held = new Map<string, number>();

/** A place for one of a brand's pages, given back by calling what it returns; null when there is none now. */
export function takeRoom(tenantId: string): (() => void) | null {
  const theirs = held.get(tenantId) ?? 0;
  const all = [...held.values()].reduce((a, b) => a + b, 0);
  if (all >= PAGES_AT_ONCE || theirs >= PAGES_A_BRAND) return null;
  held.set(tenantId, theirs + 1);
  let given = false;
  return () => {
    if (given) return;
    given = true;
    const left = held.get(tenantId)! - 1;
    if (left) held.set(tenantId, left);
    else held.delete(tenantId);
  };
}
