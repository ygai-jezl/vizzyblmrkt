import { numbersIn } from "@/lib/sites/vizzy/floor";
import { eachAddress, plainAddress, siteOf } from "./links";

/**
 * What a release was written from, asked one thing at a time: is this name in it, this place, this
 * day, this address? What an AI wrote and nobody gave is taken out, or left as a gap to fill in
 * (write.ts). In any language, and in scripts that put no spaces between words. Pure.
 */

/** Scripts that write straight on: Korean puts a name's particle right after it. */
export const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;

/** A text's words with no punctuation, and one space round each. */
export const wordsOf = (text: string) => ` ${text.normalize("NFKC").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()} `;
/** Words as they are compared: no capitals either. */
export const plain = (text: string) => wordsOf(text).toLowerCase();

/** Whether a name is in the text, whole: "Ida Marsh" in "Ida Marsh's van", and never "Ida Mar". */
export function isNamed(name: string, given: string): boolean {
  const asked = plain(name);
  if (!asked.trim()) return false;
  const all = plain(given);
  if (NO_SPACES.test(asked)) return all.replace(/ /g, "").includes(asked.replace(/ /g, ""));
  // German, and others, say whose something is with an s and no mark: "Jana Kellers Laden".
  return all.includes(asked) || all.includes(`${asked.trimEnd()}s `);
}

/** Whether a place is in it: each part of "Hexley, Northumberland", wherever the two are. */
export function isPlaceGiven(place: string, given: string): boolean {
  const parts = place.split(/[,、，()（）]/).filter((part) => part.trim());
  return parts.length > 0 && parts.every((part) => isNamed(part, given));
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A day in a text by its month in words, which its number has to stand beside: "3 vans, from February" gives no day. */
function besideItsMonth(day: string, language: string): { find: RegExp; is: (...numbers: Array<string | undefined>) => boolean } {
  const at = new Date(`${day}T12:00:00Z`);
  const inWords = (locale: string, form: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...form, timeZone: "UTC" });
  // A month can have another form beside a day: "luty", but "3 lutego". Britain shortens September to "Sept".
  const months = [language, "en", "en-GB"].flatMap((locale) =>
    (["long", "short"] as const).flatMap((month) => [inWords(locale, { month }).format(at), inWords(locale, { month, day: "numeric" }).formatToParts(at).find((p) => p.type === "month")?.value ?? ""]),
  );
  const forms = [...new Set(months.map((form) => form.toLowerCase().replace(/\.$/, "")))]
    .filter((form) => /\p{L}/u.test(form))
    .sort((a, b) => b.length - a.length)
    .map((form) => (NO_SPACES.test(form) ? `(?<!\\p{N})${escaped(form)}` : `(?<![\\p{L}\\p{N}])${escaped(form)}(?!\\p{L})`))
    .join("|");
  const date = Number(day.slice(8));
  return {
    // The first of two days counts too: "9 and 10 February".
    find: new RegExp(`(?<!\\p{Nd})(?:(\\p{Nd}{1,2})[\\s.,&+/–-]{1,3}(?:\\p{L}{1,3}[\\s.]{1,2})?)?(?<!\\p{Nd})(\\p{Nd}{1,2})[^\\p{Nd}\\n]{1,8}(?:${forms})|(?:${forms})[^\\p{Nd}\\n]{0,8}(\\p{Nd}{1,2})(?!\\p{Nd})`, "giu"),
    is: (...numbers) => numbers.some((n) => n && Number(numbersIn(n)[0]) === date),
  };
}

/** Whether a text gives this day, as 2027-02-03: "3 February", "Feb 3rd", "3.2.2027", "2月3日". */
export function givesDay(day: string, text: string, language: string): boolean {
  const [, month, date] = day.split("-").map(Number) as [number, number, number];
  const said = text.normalize("NFKC");
  if (new RegExp(`(?<!\\d)(?:0?${date}\\s?[./-]\\s?0?${month}|0?${month}\\s?[./-]\\s?0?${date})(?!\\d)`).test(said)) return true;
  const { find, is } = besideItsMonth(day, language);
  return [...said.matchAll(find)].some(([, first, before, after]) => is(first, before, after));
}

/** A text without this day in it, for whoever reads its numbers: the 3 of "3 February" is no number somebody has to give. */
export function withoutDay(text: string, day: string, language: string): string {
  const { find, is } = besideItsMonth(day, language);
  return text.replace(find, (all: string, first?: string, before?: string, after?: string) => (is(before, after) ? (first ? `${first} ` : " ") : all));
}

/** Every address a text gives, with the site each is on, as plainAddress writes them. */
export function addressesIn(text: string): ReadonlySet<string> {
  const out = new Set<string>();
  eachAddress(text, (address) => {
    out.add(plainAddress(address));
    if (!address.includes("@")) out.add(siteOf(address));
    return address;
  });
  return out;
}
