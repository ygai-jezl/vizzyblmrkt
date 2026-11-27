/**
 * One brand's usage of paid resources in one calendar month (`usage_meters`, src/lib/plans/meter.ts):
 * `um_<tenantId>_<YYYY-MM>`. Raw units only; anything priced from them (AI credits) is worked out
 * when read, never stored beside them.
 */

/**
 * The kinds a model call's tokens split into, each priced differently (Flash output costs about 5
 * times its input):
 * - input: what the model read, the prompt and any tool results fed back to it (grounding pages,
 *   URL reads);
 * - output: the answer it wrote, text or image;
 * - thinking: its reasoning before it answered, billed as output;
 * - cached: the part of input read from a cache, billed for less. It is inside input, never added
 *   to it, so input, output and thinking add up to the total.
 */
export const TOKEN_KINDS = ["input", "output", "thinking", "cached"] as const;
export type TokenKind = (typeof TOKEN_KINDS)[number];

/** One call's tokens: `total` is what it was billed for (totalTokenCount), counted as it always was, split by kind. */
export type ModelTokens = { total: number } & Record<TokenKind, number>;

export interface ResourceCount {
  /** Units used this month (for web searches: Google searches run). */
  total: number;
  /** Calls that spent it. */
  calls: number;
  /** Calls that failed after they may have spent it, so their units couldn't be counted. */
  lostCalls: number;
  /** Units by the feature that used them (RESOURCES[...].purposes). */
  byPurpose: Record<string, number>;
  /**
   * Calls by the feature that made them (learning loops step 5), beside its units, so uses of a
   * purpose can be counted however many units each call spent. Absent on months counted before it.
   */
  callsByPurpose?: Record<string, number>;
  /** AI model use only: tokens by model ("gemini-3.8-flash"). */
  byModel?: Record<string, number>;
  /**
   * AI model use only: tokens by kind (TOKEN_KINDS). Counted from when the kinds were split (late
   * 2026); a call counted before, or one with no kinds (a Vizzy turn's lost call), is in `total`
   * only, so the kinds can add up to less than it.
   */
  byKind?: Partial<Record<TokenKind, number>>;
}

export interface UsageMeterDoc {
  id: string;
  tenantId: string;
  /** "YYYY-MM", UTC. */
  month: string;
  meters: Record<string, ResourceCount>;
  updatedAt: string;
}
