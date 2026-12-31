/**
 * A text without the run of one character at its end: "/blog//" without "/" is "/blog". Looks from the
 * end, once. The pattern for it (/\/+$/) starts again at every one of them when the run is in the
 * middle, so one address with 90,000 slashes in another site's sitemap took seconds. Pure and client safe.
 */
export function trimEndOf(text: string, char: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === char) end -= 1;
  return text.slice(0, end);
}
