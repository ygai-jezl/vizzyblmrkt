import { eachAddress, numbersIn } from "@/lib/sites/vizzy/floor";
import { plainAddress } from "./links";

/**
 * What a release was written from, asked one thing at a time: is this name in it, this place, this
 * day, this address? What an AI wrote and nobody gave is taken out, or left as a gap to fill in
 * (write.ts). In any language, and in scripts that put no spaces between words. Pure.
 */

const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

/** Words as they are compared: no capitals, no punctuation, one space between each. */
const plain = (text: string) => ` ${text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()} `;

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

/**
 * Whether a text gives this day, as 2027-02-03: "3 February", "Feb 3rd", "3.2.2027", "2月3日". The
 * number has to stand beside its month: "3 vans, from February" gives no day.
 */
export function givesDay(day: string, text: string, language: string): boolean {
  const [, month, date] = day.split("-").map(Number) as [number, number, number];
  const said = text.normalize("NFKC").toLowerCase();
  if (new RegExp(`(?<!\\d)(?:0?${date}\\s?[./-]\\s?0?${month}|0?${month}\\s?[./-]\\s?0?${date})(?!\\d)`).test(said)) return true;
  const at = new Date(`${day}T12:00:00Z`);
  const inWords = (locale: string, form: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...form, timeZone: "UTC" });
  // A month can have another form beside a day: "luty", but "3 lutego".
  const months = [language, "en"].flatMap((locale) =>
    (["long", "short"] as const).flatMap((month) => [inWords(locale, { month }).format(at), inWords(locale, { month, day: "numeric" }).formatToParts(at).find((p) => p.type === "month")?.value ?? ""]),
  );
  return months
    .map((form) => form.toLowerCase().replace(/\.$/, ""))
    .filter((form) => /\p{L}/u.test(form))
    .map((form) => (NO_SPACES.test(form) ? `(?<!\\p{N})${escaped(form)}` : `(?<![\\p{L}\\p{N}])${escaped(form)}(?!\\p{L})`))
    .some((form) => [...said.matchAll(new RegExp(`(?<!\\p{Nd})(\\p{Nd}{1,2})[^\\p{Nd}\\n]{1,8}${form}|${form}[^\\p{Nd}\\n]{0,8}(\\p{Nd}{1,2})(?!\\p{Nd})`, "gu"))].some(([, before, after]) => Number(numbersIn(before ?? after!)[0]) === date));
}

/** Every address a text gives, with the site each is on, as plainAddress writes them. */
export function addressesIn(text: string): ReadonlySet<string> {
  const out = new Set<string>();
  eachAddress(text, (address) => {
    const said = plainAddress(address);
    out.add(said);
    if (!said.includes("@")) out.add(said.split("/")[0]!);
    return address;
  });
  return out;
}
