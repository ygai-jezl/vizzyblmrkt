/**
 * Google list prices for the models YouGrow calls, in US dollars, for AI credit calibration only
 * (scripts/credit-calibration.ts): what a brand's month of tokens, searches, images and seconds
 * cost Google, so each action's price in credits can be checked against its cost; and, by an image
 * model's price an image, whether it draws a standard or a detailed image (credits.ts,
 * drawsDetailedImages). Nothing is charged from these and no screen shows them.
 *
 * Checked on PRICES_CHECKED_ON from Google's pricing pages (the Gemini API page and the Vertex AI
 * page, at the global endpoint). Prices change: check them again before a price table is signed
 * off. Each model keeps every version with the date it takes effect, so a month is costed at the
 * prices in force on its 1st: Flash text doubles on 1 January 2027.
 *
 * Pure and client safe.
 */

/** When the prices below were read from Google's pages. */
export const PRICES_CHECKED_ON = "2026-11-20";

/** US dollars per 1M tokens. Thinking is billed as output; cached is the price of input read from a cache. */
export interface TokenPrices {
  input: number;
  output: number;
  cached: number;
}

/** One model's prices from a date ("YYYY-MM-DD", UTC). An image model also has a price per image (about 1K). */
export interface PriceVersion {
  from: string;
  tokens: TokenPrices;
  perImage?: number;
}

const FLASH_2026: TokenPrices = { input: 0.75, output: 3.75, cached: 0.075 };
const FLASH_2027: TokenPrices = { input: 1.5, output: 7.5, cached: 0.15 };

/** Each model's prices, oldest first. A model not listed is costed as Flash (the default text model). */
export const MODEL_PRICES: Readonly<Record<string, readonly PriceVersion[]>> = {
  "gemini-3.8-flash": [
    { from: "2026-01-01", tokens: FLASH_2026 },
    { from: "2027-01-01", tokens: FLASH_2027 },
  ],
  "gemini-3.6-flash": [
    { from: "2026-01-01", tokens: FLASH_2026 },
    { from: "2027-01-01", tokens: FLASH_2027 },
  ],
  "gemini-3.5-flash-lite": [{ from: "2026-01-01", tokens: { input: 0.3, output: 2.5, cached: 0.03 } }],
  "gemini-3.1-flash-lite": [{ from: "2026-01-01", tokens: { input: 0.25, output: 1.5, cached: 0.025 } }],
  "gemini-3.1-pro-preview": [{ from: "2026-01-01", tokens: { input: 2, output: 12, cached: 0.2 } }],
  // Image models: their text tokens at these rates, and each image at its own price (about 1K).
  "gemini-3.1-flash-image": [{ from: "2026-01-01", tokens: { input: 0.5, output: 3, cached: 0.05 }, perImage: 0.067 }],
  "gemini-3.1-flash-lite-image": [{ from: "2026-01-01", tokens: { input: 0.25, output: 1.5, cached: 0.025 }, perImage: 0.034 }],
  "gemini-nano-banana-2.1": [{ from: "2026-01-01", tokens: { input: 1.5, output: 7.5, cached: 0.15 }, perImage: 0.034 }],
  "gemini-2.5-flash-image": [{ from: "2026-01-01", tokens: { input: 0.3, output: 2.5, cached: 0.03 }, perImage: 0.039 }],
};

/** The text model a token with no model of its own is costed as. */
export const DEFAULT_TEXT_MODEL = "gemini-3.8-flash";

/** Grounding with Google Search on Gemini 3 and 4: per query, past the 5,000 free a month a project shares (ignored here, so costs read high). */
export const SEARCH_PER_QUERY = 14 / 1000;

/** Embedding tokens (gemini-embedding-001, the dearer of the two embedding models), per token. */
export const EMBEDDING_PER_TOKEN = 0.15 / 1_000_000;

/**
 * A second of Live audio, from the research's estimate of a 5 minute sign-up chat (about $0.17),
 * since Live bills the whole context again on every turn. Replace with measured numbers.
 */
export const VOICE_PER_SECOND = 0.17 / 300;

/** A Google lookup through DataForSEO (a posted task), as the provider reported it. */
export const LOOKUP_PER_TASK = 0.0012;

/** An image whose model isn't known (months counted before images kept their model): the detailed price, so costs read high. */
export const IMAGE_UNKNOWN_MODEL = 0.067;

/** The prices of `model` in force on `day` ("YYYY-MM-DD"); a model not listed is costed as the default text model. */
export function pricesFor(model: string, day: string): PriceVersion {
  const versions = MODEL_PRICES[model] ?? MODEL_PRICES[DEFAULT_TEXT_MODEL]!;
  let out = versions[0]!;
  for (const v of versions) if (v.from <= day) out = v;
  return out;
}

/** Whether a model draws images (it has a price per image). */
export function isImageModel(model: string): boolean {
  return (MODEL_PRICES[model] ?? []).some((v) => typeof v.perImage === "number");
}
