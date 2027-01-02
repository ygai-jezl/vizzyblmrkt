import { QUESTION_LIMITS } from "@/lib/types/campaign";

/**
 * Prices on a sign-up question (IDEA_SIGNALS_ENABLED, Work task 87): the currencies a team can ask in,
 * and an amount as people read it and type it. Pure and client safe. Amounts are whole minor units
 * everywhere but here.
 */

/** The currencies offered, the most used first, then by code. */
export const PRICE_CURRENCIES: ReadonlyArray<readonly [code: string, name: string]> = [
  ["GBP", "British pounds"],
  ["USD", "US dollars"],
  ["EUR", "Euros"],
  ["AED", "UAE dirhams"],
  ["ARS", "Argentine pesos"],
  ["AUD", "Australian dollars"],
  ["BRL", "Brazilian reais"],
  ["CAD", "Canadian dollars"],
  ["CHF", "Swiss francs"],
  ["CLP", "Chilean pesos"],
  ["CNY", "Chinese yuan"],
  ["COP", "Colombian pesos"],
  ["CZK", "Czech koruna"],
  ["DKK", "Danish kroner"],
  ["EGP", "Egyptian pounds"],
  ["GHS", "Ghanaian cedis"],
  ["HKD", "Hong Kong dollars"],
  ["HUF", "Hungarian forints"],
  ["IDR", "Indonesian rupiah"],
  ["ILS", "Israeli shekels"],
  ["INR", "Indian rupees"],
  ["ISK", "Icelandic krónur"],
  ["JPY", "Japanese yen"],
  ["KES", "Kenyan shillings"],
  ["KRW", "South Korean won"],
  ["KWD", "Kuwaiti dinars"],
  ["MAD", "Moroccan dirhams"],
  ["MXN", "Mexican pesos"],
  ["MYR", "Malaysian ringgit"],
  ["NGN", "Nigerian naira"],
  ["NOK", "Norwegian kroner"],
  ["NZD", "New Zealand dollars"],
  ["PEN", "Peruvian soles"],
  ["PHP", "Philippine pesos"],
  ["PKR", "Pakistani rupees"],
  ["PLN", "Polish złoty"],
  ["RON", "Romanian lei"],
  ["SAR", "Saudi riyals"],
  ["SEK", "Swedish kronor"],
  ["SGD", "Singapore dollars"],
  ["THB", "Thai baht"],
  ["TRY", "Turkish lira"],
  ["TWD", "Taiwan dollars"],
  ["VND", "Vietnamese dong"],
  ["ZAR", "South African rand"],
];

const KNOWN = new Map(PRICE_CURRENCIES);

/**
 * How many digits of pence a price here has: none where nobody prices in them, three for the dinar, else
 * two. Written down, never asked of the runtime: browsers and servers disagree about the rupiah, the
 * forint, the Colombian peso and the Pakistani rupee, and a price typed in one and labelled by the other
 * would come out 100 times too high. Changing one changes what the amounts already stored mean.
 */
const NO_PENCE = new Set(["CLP", "COP", "HUF", "IDR", "ISK", "JPY", "KRW", "PKR", "VND"]);
const digitsOf = (currency: string) => (NO_PENCE.has(currency) ? 0 : currency === "KWD" ? 3 : 2);

export function isPriceCurrency(code: string | null | undefined): code is string {
  return !!code && KNOWN.has(code);
}

/** "British pounds", or the code itself for one we don't offer. */
export function currencyName(code: string): string {
  return KNOWN.get(code) ?? code;
}

/** A price as everyone reads it, in every language: 1200 is "£12" and 750 is "£7.50". */
export function priceLabel(minor: number, currency: string): string {
  const digits = digitsOf(currency);
  const whole = minor % 10 ** digits === 0;
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: whole ? 0 : digits,
    maximumFractionDigits: whole ? 0 : digits,
  })
    .format(minor / 10 ** digits)
    .replace(/[\u00a0\u202f]/g, " ");
}

/** A currency's own sign or its code, as a pattern: what may stand beside an amount in it. */
function marksOf(currency: string): string {
  const sign = priceLabel(0, currency).replace(/[\d.,\s]/g, "");
  return [sign, currency].map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
}

/** "1,50,000", as lakhs are written. */
const LAKHS = /^\d{1,2}(?:,\d{2})*,\d{3}$/;

/**
 * An amount somebody typed, in whole minor units: "12", "£7.50", "7,50 €" or "1,200". Null when it
 * can't be read as one amount, so nothing is ever guessed: the currency's own sign or code may stand
 * beside it, and nothing else may, as "50p" isn't £50 and "€12" isn't £12.
 */
export function amountTyped(text: string, currency: string): number | null {
  const digits = digitsOf(currency);
  const marks = marksOf(currency);
  const bare = text.trim().replace(new RegExp(`^(?:${marks})\\s*(?=\\d)|(?<=\\d)\\s*(?:${marks})$`, "giu"), "");
  if (!/^\d[\d.,' ]*$/.test(bare) || !/\d$/.test(bare)) return null;
  const lakhs = currency === "INR" || currency === "PKR";
  const grouped = (s: string, mark: string) => new RegExp(`^\\d{1,3}(?:[${mark}]\\d{3})+$`).test(s) || (lakhs && mark.includes(",") && LAKHS.test(s));
  let whole = bare;
  let part = "";
  const end = digits ? new RegExp(`^(.+)([.,])(\\d{1,${digits}})$`).exec(bare) : null;
  // Three digits after a comma are thousands, also where a price can have three after the point.
  if (end && !(end[2] === "," && end[3]!.length === 3)) {
    whole = end[1]!;
    part = end[3]!;
    // The mark before the pence can't also be the one between the thousands.
    if (!/^\d+$/.test(whole) && !grouped(whole, end[2] === "." ? ", '" : ". '")) return null;
  } else if (!/^\d+$/.test(whole) && !["."," ", ",", "'"].some((m) => grouped(whole, m))) return null;
  const minor = Number(whole.replace(/\D/g, "")) * 10 ** digits + Number(part.padEnd(digits, "0") || 0);
  return Number.isSafeInteger(minor) && minor <= QUESTION_LIMITS.amount ? minor : null;
}

/** An amount as it goes back in the box it was typed in: "12", "7.50". */
export function amountText(minor: number, currency: string): string {
  const amount = minor / 10 ** digitsOf(currency);
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(digitsOf(currency));
}

/**
 * What a line about price says something costs in a currency, in minor units: "£12 a box" is 1200 in
 * GBP. Only when it leads with one amount in that currency and names no other number, so "Free, with £5
 * parking" and "£12, or £20 for two" say nothing here.
 */
export function priceIn(text: string | null | undefined, currency: string): number | null {
  const marks = marksOf(currency);
  const number = "\\d[\\d.,]*";
  const lead = new RegExp(`^\\s*(?:(?:${marks})\\s*(${number})|(${number})\\s*(?:${marks}))(?![\\p{L}\\d])([^\\d]*)$`, "iu").exec(text ?? "");
  return lead ? amountTyped((lead[1] ?? lead[2]!).replace(/[.,]+$/, ""), currency) : null;
}

/** The currency a new price question starts in: the one the idea's own price names or has the sign of, else the first offered. */
export function startCurrency(price: string | null | undefined): string {
  const codes = PRICE_CURRENCIES.map(([code]) => code);
  const named = codes.filter((code) => new RegExp(`\\b${code}\\b`, "i").test(price ?? ""));
  // The yen and the yuan share a sign.
  return [...named, ...codes.slice(0, 3), "JPY", ...codes].find((code) => priceIn(price, code) !== null) ?? codes[0]!;
}
