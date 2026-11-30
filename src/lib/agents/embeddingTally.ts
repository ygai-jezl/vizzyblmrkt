import { AsyncLocalStorage } from "node:async_hooks";

/**
 * What one batch of embedding requests spent (USAGE_METER_ENABLED): src/lib/agents/embeddings.ts
 * tells the batch open around it after each request, and the batch writes it to the brand's meter
 * once, as it ends (embeddingBatch, src/lib/plans/meter.ts). A request outside any batch is told
 * to no one: every caller opens one (a guard test checks). Server only, and free of storage.
 */
export interface EmbeddingTally {
  tenantId: string;
  /** Input tokens, as Google reports them for each text. */
  tokens: number;
  /** Requests made to an embedding model. */
  calls: number;
  /** Requests that failed after they may have spent tokens, so they couldn't be counted. */
  lostCalls: number;
  byModel: Record<string, number>;
  /** Written to the meter: anything told after this opens a batch of its own. */
  closed: boolean;
}

const open = new AsyncLocalStorage<EmbeddingTally>();

export function newTally(tenantId: string): EmbeddingTally {
  return { tenantId, tokens: 0, calls: 0, lostCalls: 0, byModel: {}, closed: false };
}

/** The batch open around this call for this brand, if one is and it hasn't been written yet. */
export function openTallyFor(tenantId: string): EmbeddingTally | null {
  const t = open.getStore();
  return t && !t.closed && t.tenantId === tenantId ? t : null;
}

/** Run `fn` with this batch open around every embedding request it makes. */
export function withTally<T>(tally: EmbeddingTally, fn: () => Promise<T>): Promise<T> {
  return open.run(tally, fn);
}

/** One embedding request's tokens (0 when Google didn't say), told to the batch open around it. */
export function countEmbedding(model: string, tokens: number, opts: { lost?: boolean } = {}): void {
  const t = open.getStore();
  if (!t || t.closed) return;
  const n = typeof tokens === "number" && tokens > 0 ? Math.floor(tokens) : 0;
  t.calls += 1;
  if (opts.lost) t.lostCalls += 1;
  t.tokens += n;
  if (n > 0) t.byModel[model] = (t.byModel[model] ?? 0) + n;
}
