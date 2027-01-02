import { countryName } from "@/lib/connectors/mcp/find";

export { countryName };

/**
 * Countries by their ISO 3166 codes, and the one a brand's time zone is in (RAISE_BRIEF_ENABLED).
 * Pure: the names and the zones are the runtime's own.
 */

let codes: ReadonlySet<string> | null = null;
/** Every country's two letter code. Worked out once. */
export function countryCodes(): ReadonlySet<string> {
  if (codes) return codes;
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  codes = new Set(letters.flatMap((a) => letters.map((b) => a + b)).filter((c) => countryName(c)));
  return codes;
}

/** A zone's own name for one that has had two: Asia/Kolkata and Asia/Calcutta are one. Null for no zone at all. */
function zoneName(timeZone: string): string | null {
  try {
    return new Intl.DateTimeFormat("en", { timeZone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** A country's time zones, newer than the types TypeScript has: a method in Node 24, a value before it. */
type ZonedLocale = Intl.Locale & { getTimeZones?: () => string[] | undefined; timeZones?: string[] };

let zones: ReadonlyMap<string, string | null> | null = null;
/** The country each time zone is in; null for one two countries share. */
function countriesByZone(): ReadonlyMap<string, string | null> {
  if (zones) return zones;
  const out = new Map<string, string | null>();
  for (const region of countryCodes()) {
    const locale: ZonedLocale = new Intl.Locale("und", { region });
    for (const zone of locale.getTimeZones?.() ?? locale.timeZones ?? []) {
      const name = zoneName(zone);
      if (name) out.set(name, out.has(name) && out.get(name) !== region ? null : region);
    }
  }
  zones = out;
  return zones;
}

/** The country a time zone is in ("Europe/London" is GB), or null for UTC, one it doesn't know or none. */
export function countryOfZone(timeZone: string | null | undefined): string | null {
  const name = timeZone ? zoneName(timeZone) : null;
  return name ? (countriesByZone().get(name) ?? null) : null;
}
