/** What a founder may name their brand (Work task 81), for the page and the server alike. Safe in the browser. */
export const BRAND_NAME_MAX = 120;

/** Whether there is anything in it to see: spaces, and characters with no shape of their own, aren't a name. */
export function isBrandName(name: string): boolean {
  return /[^\p{Cc}\p{Cf}\p{Z}]/u.test(name);
}
