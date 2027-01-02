import type { Currency } from "./types";

/**
 * An amount and a day in English, as text.ts writes them for an English deck. On their own here for
 * the investor board, which shows both and none of a deck's other words, so it loads none of them.
 */

/** The sign before an amount: dollars other than US ones say whose they are. */
const SIGN: Record<Currency, string> = { GBP: "£", USD: "$", EUR: "€", CAD: "C$", AUD: "A$", NZD: "NZ$", INR: "₹", SGD: "S$" };
/** Where an amount's digits group: rupees in lakhs and crores (₹12,34,567), the rest in thousands. */
export const MONEY_LOCALE: Partial<Record<Currency, string>> = { INR: "en-IN" };

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * "£14,200", "C$14,200", "₹12,34,567". No decimals on a whole amount or one of 100 or more, two on
 * the rest, never more than the currency has.
 */
export function moneyInEnglish(n: number, currency: Currency = "GBP"): string {
  const locale = MONEY_LOCALE[currency] ?? "en-GB";
  const own = new Intl.NumberFormat(locale, { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const digits = Math.min(own, Number.isInteger(n) || Math.abs(n) >= 100 ? 0 : 2);
  const parts = new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: digits, minimumFractionDigits: 0 }).formatToParts(Math.abs(n));
  const figure = parts.filter((p) => p.type === "integer" || p.type === "group" || p.type === "decimal" || p.type === "fraction").map((p) => p.value).join("");
  return `${n < 0 ? "-" : ""}${SIGN[currency]}${figure}`;
}

/** "26 Nov", or "26 Nov 2025" outside the year of `now` (UTC). */
export function dayInEnglish(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const base = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return d.getUTCFullYear() === now.getUTCFullYear() ? base : `${base} ${d.getUTCFullYear()}`;
}
