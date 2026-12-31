import { readByUse, type UseDeps, type UseRead } from "@/lib/connectors/byUse";
import { isConnectorsEnabled } from "@/lib/connectors/flags";
import { feedsPlanning } from "@/lib/connectors/grants";
import { LIVE_LIMITS } from "@/lib/connectors/manifest";
import { addDays, isTimeZone, todayIn } from "@/lib/connectors/period";
import { liveProductConnections } from "@/lib/insights/overview";
import { connectionHref } from "@/lib/metrics/outcomes";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { ResultPick } from "@/lib/types/brandResult";
import type { ProductConnection } from "@/lib/types/productConnection";
import type { Tenant } from "@/lib/types/tenant";
import { PAYMENTS_SOURCE, type OptionDeps } from "./options";
import { countSignups } from "./signups";
import { weekOf, type ResultWeek } from "./week";

/**
 * A brand's one number in one week (BRAND_RESULT_ENABLED), as somebody could count it by hand:
 *
 * - sign-ups: those that arrived in the week and are still there, without the brand's investors;
 * - an app's own event: each time it reached YouGrow in the week, from the product picked;
 * - payments: the tool's seven days added up. The days are the tool's own, so Stripe's are UTC's.
 *
 * A number that can't be read is never a zero. When it is the tool's doing, the week says which tool,
 * why, and since when. When it is YouGrow's own (a read of our records that failed), this throws, and
 * the week is counted later.
 */
export type MissingWhy =
  /** The tool turned YouGrow down, or didn't answer. */
  | "failed"
  /** Somebody here paused it. */
  | "paused"
  /** The team and Vizzy can't both read it, so a job can't either. */
  | "not_shared"
  /** Disconnected, or never came back. */
  | "gone"
  /** The product is now marked as its test copy. */
  | "test_copy"
  /** The product has never sent this action, so its zero would say something nobody knows. */
  | "never_sent"
  /** It gave amounts in no currency, or in more than one. */
  | "currency"
  /** It answered, but not with every day of the week. */
  | "partial"
  /** The brand was stopped for some of the week, and nothing that came to YouGrow then was kept. */
  | "brand_stopped";

export interface WeekMissing {
  /** The tool's or the product's name. */
  tool: string;
  why: MissingWhy;
  /** Since when, where that is known. */
  since: string | null;
  /** Where to put it right. Null when nobody here can. */
  href: string | null;
}

export type WeekCount =
  /**
   * `currency` for money. `countedFrom`: the day counting could start, when that is part way through the
   * week. `toolZone`: the time zone of the tool's days, when they start at other moments than the brand's.
   */
  | { state: "counted"; value: number; currency?: string; countedFrom?: string; toolZone?: string }
  | { state: "missing"; missing: WeekMissing }
  /** The brand, the product or its first of these only came after the week: there is nothing to say of it. */
  | { state: "before" };

export interface CountDeps extends OptionDeps {
  now?: Date;
  /** The live read of a tool (tests pass their own). */
  live?: UseDeps["live"];
  /** Whether a tool may not be asked anything more just now, as `isRateLimited` answers. */
  limit?: UseDeps["limit"];
  /** Whether it may not be because the tool took so long over what it was asked before: its doing, not YouGrow's. */
  tooSlow?: () => boolean;
}

/** What counting a week needs to know of the brand. */
export type CountedBrand = Pick<Tenant, "createdAt" | "stops">;

/** Whether the brand was stopped at any time in a week and started again since. */
const stoppedIn = ({ stops = [] }: CountedBrand, week: ResultWeek): boolean => stops.some((s) => s.from < week.end && s.to > week.start);

/** Whether a week could be counted from something that began at a moment: whole, from a day part way through, or not at all. */
function countedSince(began: string, week: ResultWeek): { countedFrom?: string } | null {
  const at = new Date(began);
  if (Number.isNaN(at.getTime())) return {};
  const day = todayIn(at, week.timeZone);
  if (day > week.to) return null;
  return day > week.from ? { countedFrom: day } : {};
}

async function signupsIn(ctx: TenantContext, brandSince: string, week: ResultWeek, deps: CountDeps): Promise<WeekCount> {
  const since = countedSince(brandSince, week);
  if (!since) return { state: "before" };
  return { state: "counted", value: await countSignups(ctx, week, deps.db), ...since };
}

/**
 * From when an app's action can be counted: the earliest moment it is known to have sent one, which is
 * never before it was connected. Null while it never has. The oldest event here can't say it alone: they
 * are kept for 90 days, and a person's go when they are erased, such as whoever built the app and tried it.
 */
export async function actionSince(ctx: TenantContext, product: Pick<ProductConnection, "id" | "createdAt">, event: string, db?: FirestoreLike): Promise<string | null> {
  const { productEvents, connectionDiagnostics } = forTenant(ctx, db);
  const [[oldest], diagnostics] = await Promise.all([
    productEvents.findFields(["receivedAt"], { where: [["connectionId", "==", product.id], ["event", "==", event]], orderBy: [["receivedAt", "asc"]], limit: 1 }),
    connectionDiagnostics.getById(product.id),
  ]);
  const seen = diagnostics?.observedEvents?.[event];
  const [first = null] = [oldest?.receivedAt, seen?.firstAt, seen?.lastAt].filter((at) => at !== undefined).sort();
  return first && first <= product.createdAt ? product.createdAt : first;
}

async function eventsIn(ctx: TenantContext, pick: ResultPick, number: { connectionId: string; event: string }, week: ResultWeek, deps: CountDeps): Promise<WeekCount> {
  const product = await forTenant(ctx, deps.db).productConnections.getById(number.connectionId);
  const missing = (why: MissingWhy, since: string | null, href = "/admin/products"): WeekCount => ({ state: "missing", missing: { tool: product?.name ?? pick.source, why, since, href } });
  if (!product) return missing("gone", null);
  if (!countedSince(product.createdAt, week)) return { state: "before" };
  // A test copy is one whether or not it was cut off since. What another app sent before it was cut off is still here,
  // so a week that was over by then is counted whole.
  if (!liveProductConnections([{ ...product, status: "active" }]).length) return missing("test_copy", null);
  if (product.status === "revoked" && product.updatedAt < week.end) return missing("gone", product.updatedAt);
  const began = await actionSince(ctx, product, number.event, deps.db);
  if (!began) return missing("never_sent", null, `/admin/products/${encodeURIComponent(product.id)}`);
  const since = countedSince(began, week);
  if (!since) return { state: "before" };
  const value = await forTenant(ctx, deps.db).productEvents.count([["connectionId", "==", product.id], ["event", "==", number.event], ["receivedAt", ">=", week.start], ["receivedAt", "<", week.end]]);
  return { state: "counted", value, ...since };
}

/** The seven days of a tool's answer added up, in their one currency, or why they can't be. */
function addedUp(read: UseRead, week: ResultWeek): { value: number; currency: string } | "currency" | "partial" {
  if (read.unpriced) return "currency";
  if (read.unreadShape || read.more || !read.period || read.period.from > week.from || read.period.to < week.to) return "partial";
  const amounts = new Map<string, number>();
  const currencies = new Set<string | null>();
  for (const row of read.rows) {
    const [day, amount] = [row.keys.day ?? "", row.m.monthlyRevenue];
    if (day < week.from || day > week.to || typeof amount !== "number") continue;
    amounts.set(day, (amounts.get(day) ?? 0) + amount);
    currencies.add(row.keys.currency ?? null);
  }
  // The tool gives a day with nothing taken as a zero, so a day that isn't there is one it left out.
  for (let day = week.from; day <= week.to; day = addDays(day, 1)) if (!amounts.has(day)) return "partial";
  const [currency] = currencies;
  if (currencies.size !== 1 || !currency || !/^[A-Z]{3}$/.test(currency)) return "currency";
  // No currency has more than three decimal places: this only takes off what adding fractions leaves.
  return { value: Math.round([...amounts.values()].reduce((a, b) => a + b, 0) * 1000) / 1000, currency };
}

/** The time zone of a tool's days, when its week starts or ends at another moment than the brand's. */
function otherDays(zone: string | null, week: ResultWeek): { toolZone?: string } {
  if (!isTimeZone(zone)) return {};
  const theirs = weekOf(week.week, zone);
  return theirs.start === week.start && theirs.end === week.end ? {} : { toolZone: zone };
}

async function paymentsIn(ctx: TenantContext, pick: ResultPick, connectionId: string, week: ResultWeek, deps: CountDeps): Promise<WeekCount> {
  const connections = forTenant(ctx, deps.db).dataConnections;
  const missing = (why: MissingWhy, since: string | null, href = connectionHref(connectionId)): WeekCount => ({ state: "missing", missing: { tool: pick.source, why, since, href } });
  // Switched off on this copy, it is still there for when that ends.
  if (!isConnectorsEnabled()) return missing("failed", null);
  const connection = await connections.getById(connectionId);
  if (!connection || connection.status !== "connected") return missing("gone", connection?.disconnectedAt ?? null, "/admin/account/connections");
  if (connection.pausedAt) return missing("paused", connection.pausedAt);
  if (!feedsPlanning(connection.grants)) return missing("not_shared", null);
  const result = await readByUse(
    ctx,
    PAYMENTS_SOURCE.use,
    { measures: PAYMENTS_SOURCE.measures, by: PAYMENTS_SOURCE.by, period: { from: week.from, to: week.to }, connectionIds: [connectionId], limit: LIVE_LIMITS.maxRows },
    { db: deps.db, now: deps.now, job: "brand_result", limit: deps.limit, ...(deps.catalog ? { manifestOf: (id) => deps.catalog!().find((m) => m.id === id) ?? null } : {}), ...(deps.live ? { live: deps.live } : {}) },
  );
  const read = result.reads.find((r) => r.connectionId === connectionId);
  // Amounts can come with no currency while the question that names the account's goes unanswered. That is a failure
  // like any other, never a tool that names none.
  const failed: { code: string; ours?: true } | undefined = read?.currencyFailed ? { code: read.currencyFailed } : result.failed.find((f) => f.connectionId === connectionId);
  if (!read || failed) {
    // Ours, or YouGrow's own limit on how often it asks: nothing is wrong with the tool, unless it was too slow.
    if (failed?.ours || (failed?.code === "busy" && !deps.tooSlow?.())) throw new Error(`the week's payments couldn't be read: ${failed.code}`);
    return missing("failed", failed ? ((await connections.getById(connectionId))?.health.since ?? null) : null);
  }
  const total = addedUp(read, week);
  if (typeof total === "string") return missing(total, null);
  return { state: "counted", ...total, ...otherDays(read.period?.timeZone ?? null, week) };
}

/** The brand's number in one week. Throws when our own records couldn't be read. */
export async function countWeek(ctx: TenantContext, brand: CountedBrand, pick: ResultPick, week: ResultWeek, deps: CountDeps = {}): Promise<WeekCount> {
  const n = pick.number;
  if (n.kind === "payments") return paymentsIn(ctx, pick, n.connectionId, week, deps);
  const count = await (n.kind === "signups" ? signupsIn(ctx, brand.createdAt, week, deps) : eventsIn(ctx, pick, n, week, deps));
  // YouGrow takes these in itself, and took none while the brand was stopped. A tool goes on counting its own.
  return count.state === "counted" && stoppedIn(brand, week) ? { state: "missing", missing: { tool: pick.source, why: "brand_stopped", since: null, href: null } } : count;
}
