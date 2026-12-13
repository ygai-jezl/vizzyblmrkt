import { isRaiseMoreCurrenciesEnabled } from "./flags";
import { CURRENCIES, FIRST_CURRENCIES, type Currency, type MetricBlock, type Slide } from "./types";

/**
 * Which currencies a deck or an update offers (RAISE_MORE_CURRENCIES_ENABLED): all of CURRENCIES
 * when on, pounds, dollars and euros when off. A write may choose an offered one, or one the deck
 * or update already holds, so a deck made in CAD keeps working in CAD after the switch goes off.
 * Amounts are never converted: a figure is shown in the currency it came in, or not at all.
 */

/** Pounds, dollars and euros first, as before, then the rest in Raise setup's order. */
const ALL: readonly Currency[] = [...FIRST_CURRENCIES, ...CURRENCIES.filter((c) => !(FIRST_CURRENCIES as readonly string[]).includes(c))];

export function isCurrency(code: unknown): code is Currency {
  return typeof code === "string" && (CURRENCIES as readonly string[]).includes(code);
}

/** The currencies offered here now. Server only: it reads the switch. */
export function offeredCurrencies(): readonly Currency[] {
  return isRaiseMoreCurrenciesEnabled() ? ALL : FIRST_CURRENCIES;
}

/** The currencies these blocks' amounts are in. */
export function currenciesIn(blocks: Iterable<Pick<MetricBlock, "unit" | "currency">>): Set<Currency> {
  const out = new Set<Currency>();
  for (const b of blocks) if (b.unit === "money" && b.currency) out.add(b.currency);
  return out;
}

/** The currencies a deck's slides hold. */
export function deckCurrencies(slides: readonly Pick<Slide, "blocks">[]): Set<Currency> {
  return currenciesIn(slides.flatMap((s) => s.blocks));
}

/** What a write may choose: the offered currencies and any already held, in the offered order. */
export function allowedCurrencies(held: Iterable<Currency> = []): Currency[] {
  const offered = offeredCurrencies();
  const keep = new Set(held);
  return ALL.filter((c) => offered.includes(c) || keep.has(c));
}
