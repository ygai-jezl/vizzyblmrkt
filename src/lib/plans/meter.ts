import { forTenant, getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { TOKEN_KINDS, type ModelTokens, type ResourceCount, type TokenKind, type UsageMeterDoc } from "@/lib/types/usageMeter";
import type { AiUsage } from "@/lib/agents/gemini";
import { DEFAULT_LOCALE, normalizeLocale } from "@/lib/i18n/locale";
import { isLoopsEnabled } from "@/lib/loops/flags";
import { isAiCreditsEnabled, isUsageMeterEnabled } from "./flags";
import { imageActionOf, organisationPartOf, type CreditActionId } from "./credits";
import { isLimitedResource, monthlyLimitOf } from "./limits";
import { newTally, openTallyFor, withTally, type EmbeddingTally } from "@/lib/agents/embeddingTally";
import type { ResourceId, ResourcePurpose } from "./resources";

/**
 * The usage meter (USAGE_METER_ENABLED): what a brand used of each paid resource
 * (src/lib/plans/resources.ts) this calendar month, by the feature that used it, in one record
 * per brand per month (`usage_meters`, `um_<tenantId>_<YYYY-MM>`). Every place that spends a
 * resource asks its meter first (`check`), then tells it what was spent (`record`).
 *
 * A record is one merged write of increments (never a read and a transaction), so many calls at
 * once never wait on each other. It adds the units by purpose and, from learning loops step 5 and
 * only while LOOPS_ENABLED is on, one call by purpose (`callsByPurpose`), which the loops'
 * heartbeat reads for uses of each purpose. The check counts first and the call runs after, as the other
 * monthly caps do, so calls at once can go a little past a cap. A failed write never fails the
 * work it was counting.
 */

/** A call that wasn't made: the brand has used this resource for the month. */
export interface UsageLimited {
  limited: true;
  used: number;
  limit: number;
}

export interface UsageMeter {
  /** Before spending `units` (1 by default): null to go ahead, or the cap reached. */
  check(units?: number): Promise<UsageLimited | null>;
  /**
   * `lost`: the call failed after it may have spent units, so they couldn't be counted. `model` and
   * `kinds` (the units by token kind): AI model use only. `sameCall`: another record of a use
   * already counted (a chat turn's second model), so its units count but no second call by purpose.
   */
  record(units: number, opts?: RecordOptions): Promise<void>;
}

export interface RecordOptions {
  lost?: boolean;
  model?: string;
  sameCall?: boolean;
  kinds?: Record<TokenKind, number>;
  /**
   * A batch of calls in one write (embeddingBatch): how many calls and lost calls it holds (1 and
   * 0 or 1 by default), and its units by model.
   */
  calls?: number;
  lostCalls?: number;
  byModel?: Record<string, number>;
  /**
   * Paid actions that finished with this use (AI_CREDITS_ENABLED): counted in the same write, so
   * an action that ends as its units are recorded (a Vizzy turn, a sign-up voice chat's seconds)
   * costs no second write. Ignored while AI credits are off.
   */
  actions?: Partial<Record<CreditActionId, number>>;
}

export interface MeterDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

export const meterMonth = (d: Date) => d.toISOString().slice(0, 7);
export const usageMeterId = (tenantId: string, month: string) => `um_${tenantId}_${month}`;
const nowOf = (deps: MeterDeps) => (deps.now ?? (() => new Date()))();

const EMPTY: ResourceCount = { total: 0, calls: 0, lostCalls: 0, byPurpose: {} };

/** A brand's usage of every resource this month (or another month), as counted. */
export async function usageThisMonth(
  ctx: Pick<TenantContext, "tenantId" | "region">,
  deps: MeterDeps & { month?: string } = {},
): Promise<Partial<Record<ResourceId, ResourceCount>>> {
  const month = deps.month ?? meterMonth(nowOf(deps));
  const doc = await forTenant(ctx as TenantContext, deps.db).usageMeters.getById(usageMeterId(ctx.tenantId, month));
  return (doc?.meters ?? {}) as Partial<Record<ResourceId, ResourceCount>>;
}

/** A brand's whole meter doc for this month (or another), with its action counts: null when none yet. */
export async function meterDocThisMonth(
  ctx: Pick<TenantContext, "tenantId" | "region">,
  deps: MeterDeps & { month?: string } = {},
): Promise<UsageMeterDoc | null> {
  const month = deps.month ?? meterMonth(nowOf(deps));
  return forTenant(ctx as TenantContext, deps.db).usageMeters.getById(usageMeterId(ctx.tenantId, month));
}

/**
 * After a brand's move to another organisation commits (AI credits): its month's action counts so
 * far are written onto its own meter doc as the part of the organisation it left (`orgParts`), so
 * that organisation keeps them and the one it joined counts only what comes after. Best effort: a
 * failure is logged and never fails the move. Nothing to write with AI credits off, or with no
 * count this month.
 */
export async function splitMonthAtMove(
  brand: Pick<TenantContext, "tenantId" | "region">,
  fromOrganisationId: string,
  deps: MeterDeps = {},
): Promise<boolean> {
  if (!isAiCreditsEnabled() || !fromOrganisationId) return false;
  const now = nowOf(deps);
  try {
    const doc = await meterDocThisMonth(brand, { ...deps, now: () => now });
    if (!doc?.actions || !Object.keys(doc.actions).length) return false;
    const part = organisationPartOf(doc, fromOrganisationId, true);
    const orgParts = { ...(doc.orgParts ?? {}), [fromOrganisationId]: { actions: part, at: now.toISOString() } };
    await forTenant(brand as TenantContext, deps.db).usageMeters.update(doc.id, { orgParts });
    console.info(`[usage] ${brand.tenantId} month split at a move from ${fromOrganisationId}: ${actionsText(part) || "none"}`);
    return true;
  } catch (err) {
    console.warn(`[usage] ${brand.tenantId} month split at a move from ${fromOrganisationId} failed:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return false;
  }
}

/**
 * Purposes counted on a capped resource that never count toward its cap. Learning is never capped
 * (learning loops step 4, decision 3): the first remake of a held back image is metered under
 * loop_learn, so the holdback never uses up a brand's images.
 */
export const UNCAPPED_PURPOSES: ReadonlySet<ResourcePurpose> = new Set<ResourcePurpose>(["loop_learn"]);

/** The part of a month's count that counts toward its cap: all of it but what UNCAPPED_PURPOSES used. */
export function countedTowardCap(count: ResourceCount | null | undefined): number {
  if (!count) return 0;
  let n = count.total ?? 0;
  for (const p of UNCAPPED_PURPOSES) n -= count.byPurpose?.[p] ?? 0;
  return Math.max(0, n);
}

/** How much of one resource a brand used this month, as its cap counts it. */
export async function usedThisMonth(ctx: Pick<TenantContext, "tenantId" | "region">, resource: ResourceId, deps: MeterDeps = {}): Promise<number> {
  return countedTowardCap((await usageThisMonth(ctx, deps))[resource]);
}

/**
 * An organisation's usage this month: its brands' meters added up (each read by id, in its own
 * region). Null when a brand can't be read, so a total is never shown low.
 */
export async function organisationUsageThisMonth(
  brands: Array<Pick<TenantContext, "tenantId" | "region">>,
  deps: MeterDeps = {},
): Promise<Partial<Record<ResourceId, ResourceCount>> | null> {
  const out: Partial<Record<ResourceId, ResourceCount>> = {};
  const each = await Promise.all(brands.map((b) => usageThisMonth(b, deps).catch(() => null)));
  if (each.some((m) => m === null)) return null;
  for (const meters of each) {
    for (const [r, c] of Object.entries(meters!) as Array<[ResourceId, ResourceCount]>) {
      out[r] = addCounts(out[r] ?? EMPTY, c);
    }
  }
  return out;
}

function addMaps(a: Record<string, number> | undefined, b: Record<string, number> | undefined): Record<string, number> {
  const out = { ...(a ?? {}) };
  for (const [k, n] of Object.entries(b ?? {})) out[k] = (out[k] ?? 0) + n;
  return out;
}

export function addCounts(a: ResourceCount, b: ResourceCount): ResourceCount {
  const byModel = a.byModel || b.byModel ? { byModel: addMaps(a.byModel, b.byModel) } : {};
  const callsByPurpose = a.callsByPurpose || b.callsByPurpose ? { callsByPurpose: addMaps(a.callsByPurpose, b.callsByPurpose) } : {};
  const byKind = a.byKind || b.byKind ? { byKind: addMaps(a.byKind, b.byKind) } : {};
  return {
    total: (a.total ?? 0) + (b.total ?? 0),
    calls: (a.calls ?? 0) + (b.calls ?? 0),
    lostCalls: (a.lostCalls ?? 0) + (b.lostCalls ?? 0),
    byPurpose: addMaps(a.byPurpose, b.byPurpose),
    ...callsByPurpose,
    ...byModel,
    ...byKind,
  };
}

/** Units by model, as whole numbers, each id trimmed as `model` is (dotted ids stay map keys). */
function modelsOf(byModel: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [m, n] of Object.entries(byModel)) {
    const id = m.trim().slice(0, 80);
    if (id && n > 0) out[id] = (out[id] ?? 0) + Math.floor(n);
  }
  return out;
}

/** Each token kind as a whole number of at least 0, every kind present. */
function kindsOf(kinds: Record<TokenKind, number>): Record<TokenKind, number> {
  return Object.fromEntries(TOKEN_KINDS.map((k) => [k, Math.max(0, Math.floor(kinds[k] ?? 0))])) as Record<TokenKind, number>;
}

/**
 * The meter for one resource spent by one feature of one brand. `tenant`: the brand record when
 * the caller has it (saves a read for the cap).
 */
export function usageMeter<R extends ResourceId>(
  ctx: Pick<TenantContext, "tenantId" | "region">,
  resource: R,
  purpose: ResourcePurpose,
  opts: MeterDeps & { tenant?: Tenant | null } = {},
): UsageMeter {
  return {
    async check(units = 1) {
      if (!isUsageMeterEnabled() || !isLimitedResource(resource) || UNCAPPED_PURPOSES.has(purpose)) return null;
      try {
        const [used, tenant] = await Promise.all([
          usedThisMonth(ctx, resource, opts),
          opts.tenant !== undefined ? Promise.resolve(opts.tenant) : getTenantById(ctx.tenantId).catch(() => null),
        ]);
        const limit = monthlyLimitOf(tenant, resource).limit;
        return used + Math.max(1, units) > limit ? { limited: true, used, limit } : null;
      } catch (err) {
        // A meter that can't be read doesn't stop the work: it is counted when it can be.
        console.warn(`[usage] ${ctx.tenantId} ${resource} check failed:`, err instanceof Error ? err.message.slice(0, 200) : "error");
        return null;
      }
    },
    async record(units, recordOpts = {}) {
      if (!isUsageMeterEnabled()) return;
      const n = Math.max(0, Math.floor(units));
      const lost = recordOpts.lost === true;
      const now = nowOf(opts);
      const month = meterMonth(now);
      const model = recordOpts.model?.trim().slice(0, 80);
      const kinds = recordOpts.kinds ? kindsOf(recordOpts.kinds) : null;
      const byModel = recordOpts.byModel ? modelsOf(recordOpts.byModel) : model ? { [model]: n } : null;
      const calls = recordOpts.calls !== undefined ? Math.max(0, Math.floor(recordOpts.calls)) : 1;
      const lostCalls = recordOpts.lostCalls !== undefined ? Math.max(0, Math.floor(recordOpts.lostCalls)) : lost ? 1 : 0;
      const actions = recordOpts.actions && isAiCreditsEnabled() ? actionCounts(recordOpts.actions) : null;
      try {
        await forTenant(ctx as TenantContext, opts.db).usageMeters.increment(
          usageMeterId(ctx.tenantId, month),
          {
            meters: {
              [resource]: {
                total: n,
                calls,
                lostCalls,
                byPurpose: { [purpose]: n },
                // In the same merged increment: the calls of this purpose, whatever they spent (a
                // batch's calls for a batch). Only while LOOPS_ENABLED is on, as only the loops'
                // heartbeat reads it: off is today exactly.
                ...(recordOpts.sameCall || !isLoopsEnabled() || calls === 0 ? {} : { callsByPurpose: { [purpose]: calls } }),
                ...(byModel ? { byModel } : {}),
                ...(kinds ? { byKind: kinds } : {}),
              },
            },
            ...(actions ? { actions } : {}),
          },
          { month, updatedAt: now.toISOString() },
        );
        console.info(`[usage] ${ctx.tenantId} ${resource} ${purpose} ${n}${model ? ` ${model}` : ""}${calls !== 1 ? ` ${calls} calls` : ""}${lost || lostCalls ? " lost" : ""}${actions ? ` ${actionsText(actions)}` : ""}`);
      } catch (err) {
        console.warn(`[usage] ${ctx.tenantId} ${resource} record failed:`, err instanceof Error ? err.message.slice(0, 200) : "error");
      }
    },
  };
}

/** A call's tokens as the meter takes them: the total, and its kinds when they are known. */
function modelRecord(tokens: ModelTokens | number): { total: number; kinds?: Record<TokenKind, number> } {
  if (typeof tokens === "number") return { total: tokens };
  const { total, ...kinds } = tokens;
  return { total, kinds };
}

/**
 * One Gemini call's usage, for src/lib/agents/gemini.ts: its tokens always, and the web searches
 * or images it spends. Built once per call from the brand and the feature (`purpose`).
 */
export function aiUsage(ctx: Pick<TenantContext, "tenantId" | "region">, purpose: ResourcePurpose, opts: MeterDeps & { tenant?: Tenant | null } = {}): AiUsage {
  const meter = (r: ResourceId) => usageMeter(ctx, r, purpose, opts);
  // The brand's language, read once for this usage (the record the caller passed, else one read).
  let language: Promise<string> | null = null;
  return {
    check: (kind, units) => meter(kind === "searches" ? "web_searches" : "images").check(units),
    recordModel: (tokens, model, o) => {
      const { total, kinds } = modelRecord(tokens);
      return meter("model_tokens").record(total, { ...o, model, ...(kinds ? { kinds } : {}) });
    },
    recordSearches: (n, o) => meter("web_searches").record(n, o),
    // With AI credits on, each image counts as the action its purpose and model make it (a detailed
    // image is drawn by the full model), by model too, in the same write. Off: as before.
    recordImages: (n, model) => {
      if (!isAiCreditsEnabled() || !model) return meter("images").record(n);
      const action = imageActionOf(purpose, model);
      return meter("images").record(n, { model, ...(action && n > 0 ? { actions: { [action]: n } } : {}) });
    },
    brandLanguage: () =>
      (language ??= (opts.tenant !== undefined ? Promise.resolve(opts.tenant) : getTenantById(ctx.tenantId).catch(() => null)).then(
        (tenant) => normalizeLocale(tenant?.defaultLocale) ?? DEFAULT_LOCALE,
      )),
  };
}

/**
 * Count every embedding request `fn` makes for this brand as one batch, under `purpose`
 * (USAGE_METER_ENABLED): a sweep, a brand backfilled, a record indexed, a lookup or a batch of
 * lookups. The batch is written to the meter once, as it ends, never once a request, since one
 * meter doc takes about one write a second and a sweep can make hundreds of requests. A batch
 * inside another for the same brand joins it, so only the outer one writes. What was spent is
 * written even when `fn` throws, and a failed write never fails the work.
 */
export async function embeddingBatch<T>(
  ctx: Pick<TenantContext, "tenantId" | "region">,
  purpose: ResourcePurpose<"embedding_tokens">,
  fn: () => Promise<T>,
  deps: MeterDeps = {},
): Promise<T> {
  if (!isUsageMeterEnabled() || openTallyFor(ctx.tenantId)) return fn();
  const tally = newTally(ctx.tenantId);
  try {
    return await withTally(tally, fn);
  } finally {
    tally.closed = true;
    await recordEmbeddingTally(ctx, purpose, tally, deps);
  }
}

/** One batch's embedding tokens, in one write. Nothing when it made no request. */
async function recordEmbeddingTally(ctx: Pick<TenantContext, "tenantId" | "region">, purpose: ResourcePurpose<"embedding_tokens">, tally: EmbeddingTally, deps: MeterDeps): Promise<void> {
  if (tally.calls === 0) return;
  await usageMeter(ctx, "embedding_tokens", purpose, deps).record(tally.tokens, { calls: tally.calls, lostCalls: tally.lostCalls, byModel: tally.byModel });
}

/** Counts as whole numbers above 0, by action. */
function actionCounts(actions: Partial<Record<string, number>>): Record<string, number> | null {
  const out: Record<string, number> = {};
  for (const [a, n] of Object.entries(actions)) {
    const v = typeof n === "number" && Number.isFinite(n) ? Math.floor(n) : 0;
    if (v > 0) out[a] = v;
  }
  return Object.keys(out).length ? out : null;
}

const actionsText = (actions: Record<string, number>) =>
  Object.entries(actions)
    .map(([a, n]) => `${a}x${n}`)
    .join(" ");

/**
 * Count paid actions that finished for this brand (AI_CREDITS_ENABLED), in one merged write of
 * increments on the brand's month doc: raw counts, priced when read (src/lib/plans/credits.ts).
 * Called once where each action succeeds, so a failure is never counted. A failed write never
 * fails the work it was counting. Off: nothing is written.
 */
export async function countActions(
  ctx: Pick<TenantContext, "tenantId" | "region">,
  actions: Partial<Record<CreditActionId, number>>,
  deps: MeterDeps = {},
): Promise<void> {
  if (!isAiCreditsEnabled()) return;
  const counts = actionCounts(actions);
  if (!counts) return;
  const now = nowOf(deps);
  const month = meterMonth(now);
  try {
    await forTenant(ctx as TenantContext, deps.db).usageMeters.increment(usageMeterId(ctx.tenantId, month), { actions: counts }, { month, updatedAt: now.toISOString() });
    console.info(`[usage] ${ctx.tenantId} actions ${actionsText(counts)}`);
  } catch (err) {
    console.warn(`[usage] ${ctx.tenantId} actions record failed:`, err instanceof Error ? err.message.slice(0, 200) : "error");
  }
}

/** One paid action that finished, `n` times (1 by default). */
export function countAction(ctx: Pick<TenantContext, "tenantId" | "region">, action: CreditActionId, n = 1, deps: MeterDeps = {}): Promise<void> {
  return countActions(ctx, { [action]: n }, deps);
}

/**
 * A run's counts for one brand, kept in memory and written once as the run ends (`flush`): a
 * lifecycle tick's AI lines, or a worker run's company lookups, are one write per brand per run.
 */
export class ActionTally {
  private counts: Partial<Record<CreditActionId, number>> = {};

  add(action: CreditActionId, n = 1): void {
    this.counts[action] = (this.counts[action] ?? 0) + n;
  }

  get(action: CreditActionId): number {
    return this.counts[action] ?? 0;
  }

  /** Write what was added, once, and start again. */
  async flush(ctx: Pick<TenantContext, "tenantId" | "region">, deps: MeterDeps = {}): Promise<void> {
    const counts = this.counts;
    this.counts = {};
    await countActions(ctx, counts, deps);
  }
}
