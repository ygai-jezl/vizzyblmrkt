import { describe, expect, it } from "vitest";
import type { UseRead } from "@/lib/connectors/byUse";
import { capPlaceMatches, capValuesOf } from "./capFigures";

/**
 * Money and share counts as each brand language writes them by default: Intl.NumberFormat's currency
 * style for money and its decimal style for a count, each with no decimals and with two, in the
 * locale of every brand language and the currencies people there raise in. Each must match its cap
 * figure exactly for a person who can read the cap table, so a standard format that slips fails here
 * however rare the words around it (round 14: space groups and one dot group with a decimal comma).
 */
const LOCALES: Readonly<Record<string, readonly string[]>> = {
  "en-US": ["USD"],
  "en-GB": ["GBP", "USD", "EUR"],
  "de-DE": ["EUR", "USD"],
  "de-CH": ["CHF", "EUR", "USD"],
  "fr-FR": ["EUR", "USD"],
  "nl-NL": ["EUR", "USD"],
  "es-ES": ["EUR", "USD"],
  "es-MX": ["MXN", "USD"],
  "it-IT": ["EUR", "USD"],
  "pt-PT": ["EUR", "USD"],
  "pt-BR": ["BRL", "USD"],
  "sv-SE": ["SEK", "EUR", "USD"],
  "nb-NO": ["NOK", "EUR", "USD"],
  "da-DK": ["DKK", "EUR", "USD"],
  "fi-FI": ["EUR", "USD"],
  "pl-PL": ["PLN", "EUR", "USD"],
  "ja-JP": ["JPY", "USD"],
  "ko-KR": ["KRW", "USD"],
};

/**
 * Formats that slip today, as "locale currency meaning style": each fix takes its entries off, and
 * the test fails when one listed matches or one not listed slips.
 */
const SLIPS: ReadonlySet<string> = new Set([
  "de-DE EUR capConvertiblesInvested currency2",
  "de-DE EUR capPoolReserved decimal2",
  "de-DE USD capConvertiblesInvested currency2",
  "de-DE USD capPoolReserved decimal2",
  "fr-FR EUR capPostMoney currency2",
  "fr-FR EUR capConvertiblesInvested currency2",
  "fr-FR USD capPostMoney currency0",
  "fr-FR USD capPostMoney currency2",
  "fr-FR USD capConvertiblesInvested currency0",
  "fr-FR USD capConvertiblesInvested currency2",
  "nl-NL EUR capConvertiblesInvested currency2",
  "nl-NL EUR capPoolReserved decimal2",
  "nl-NL USD capConvertiblesInvested currency2",
  "nl-NL USD capPoolReserved decimal2",
  "es-ES EUR capConvertiblesInvested currency2",
  "es-ES EUR capPoolReserved decimal2",
  "es-ES USD capConvertiblesInvested currency2",
  "es-ES USD capPoolReserved decimal2",
  "es-MX MXN capPostMoney currency0",
  "es-MX MXN capPostMoney currency2",
  "es-MX MXN capConvertiblesInvested currency0",
  "es-MX MXN capConvertiblesInvested currency2",
  "it-IT EUR capConvertiblesInvested currency2",
  "it-IT EUR capPoolReserved decimal2",
  "it-IT USD capConvertiblesInvested currency2",
  "it-IT USD capPoolReserved decimal2",
  "pt-PT EUR capPostMoney currency2",
  "pt-PT EUR capConvertiblesInvested currency2",
  "pt-PT USD capPostMoney currency2",
  "pt-PT USD capConvertiblesInvested currency2",
  "pt-BR BRL capConvertiblesInvested currency2",
  "pt-BR BRL capPoolReserved decimal2",
  "pt-BR USD capConvertiblesInvested currency2",
  "pt-BR USD capPoolReserved decimal2",
  "sv-SE SEK capPostMoney currency2",
  "sv-SE SEK capConvertiblesInvested currency2",
  "sv-SE EUR capPostMoney currency2",
  "sv-SE EUR capConvertiblesInvested currency2",
  "sv-SE USD capPostMoney currency2",
  "sv-SE USD capConvertiblesInvested currency2",
  "nb-NO NOK capPostMoney currency2",
  "nb-NO NOK capConvertiblesInvested currency2",
  "nb-NO EUR capPostMoney currency2",
  "nb-NO EUR capConvertiblesInvested currency2",
  "nb-NO USD capPostMoney currency2",
  "nb-NO USD capConvertiblesInvested currency2",
  "da-DK DKK capConvertiblesInvested currency2",
  "da-DK DKK capPoolReserved decimal2",
  "da-DK EUR capConvertiblesInvested currency2",
  "da-DK EUR capPoolReserved decimal2",
  "da-DK USD capConvertiblesInvested currency2",
  "da-DK USD capPoolReserved decimal2",
  "fi-FI EUR capPostMoney currency2",
  "fi-FI EUR capConvertiblesInvested currency2",
  "fi-FI USD capPostMoney currency2",
  "fi-FI USD capConvertiblesInvested currency2",
  "pl-PL PLN capPostMoney currency2",
  "pl-PL PLN capConvertiblesInvested currency2",
  "pl-PL EUR capPostMoney currency2",
  "pl-PL EUR capConvertiblesInvested currency2",
  "pl-PL USD capPostMoney currency2",
  "pl-PL USD capConvertiblesInvested currency2",
]);

function read(stream: string, rows: Array<{ keys?: Record<string, string | null>; m: Record<string, number | null> }>): UseRead {
  return { connectionId: "dcn_cap", connectorId: "carta", connector: "Carta", stream, from: "live", period: null, rows: rows.map((r) => ({ keys: r.keys ?? {}, m: r.m })), more: false, notes: [], meanings: {} };
}
/** A seed cap table in one currency: post money over a million, SAFEs under one, and two share counts, one under a million. */
function table(currency: string): UseRead[] {
  const big = currency === "JPY" ? 1_985_000_000 : currency === "KRW" ? 24_500_000_000 : 24_600_000;
  const small = currency === "JPY" || currency === "KRW" ? 500_000_000 : 500_000;
  return [
    read("round_values", [{ keys: { day: "2026-05-05", currency }, m: { capPostMoney: big } }]),
    read("convertibles", [{ keys: { day: "2026-12-15", currency }, m: { capConvertiblesInvested: small, capNotesOutstanding: null } }]),
    read("cap_totals", [{ keys: { day: "2026-12-15" }, m: { capFullyDiluted: 8_460_000 } }]),
    read("option_pool", [{ keys: { day: "2026-12-15", planId: "1" }, m: { capPoolReserved: 372_000, capPoolAvailable: null } }]),
  ];
}

describe("money and counts as Intl writes them in every brand language", () => {
  it("matches each cap figure in each locale's currency and decimal style, with no decimals and with two", () => {
    const slipped: string[] = [];
    const seen: string[] = [];
    for (const [locale, currencies] of Object.entries(LOCALES)) {
      for (const currency of currencies) {
        const values = capValuesOf(table(currency));
        expect(values).toHaveLength(4);
        for (const v of values) {
          for (const digits of [0, 2]) {
            const style = v.money ? "currency" : "decimal";
            const text = new Intl.NumberFormat(locale, { style, ...(v.money ? { currency } : {}), minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v.value);
            const key = `${locale} ${currency} ${v.meaning} ${style}${digits}`;
            seen.push(key);
            if (!capPlaceMatches([{ where: "answer", text }], [], values).some((m) => m.meaning === v.meaning)) slipped.push(`${key} ${JSON.stringify(text)}`);
          }
        }
      }
    }
    expect(seen.length).toBe(328);
    expect(slipped.filter((s) => !SLIPS.has(s.slice(0, s.indexOf(' "'))))).toEqual([]);
    // A format that matches comes off SLIPS, and every entry there names one this test writes.
    expect([...SLIPS].filter((k) => !slipped.some((s) => s.startsWith(`${k} "`)))).toEqual([]);
  });
});
