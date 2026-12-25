/**
 * How many built pages one server holds in memory at once (Work task 28). A page is up to 10 MB
 * and is there a few times over while it is opened, checked and packed, and the app runs in little
 * memory, so a few are taken at a time and the next is asked to come back in seconds.
 */
export const PAGES_AT_ONCE = 3;

let held = 0;

/** A place for one page, given back by calling what it returns; null when there is none now. */
export function takeRoom(): (() => void) | null {
  if (held >= PAGES_AT_ONCE) return null;
  held += 1;
  let given = false;
  return () => {
    if (given) return;
    given = true;
    held -= 1;
  };
}
