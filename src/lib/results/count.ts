import type { UseDeps, UseRead, UseRow } from "@/lib/connectors/byUse";
import { LIVE_LIMITS } from "@/lib/connectors/manifest";
import { addDays, isTimeZone, todayIn } from "@/lib/connectors/period";
import { liveProductConnections } from "@/lib/insights/overview";
import type { MeaningKey } from "@/lib/metrics/meanings";
import type { OutcomeSource } from "@/lib/metrics/outcomes";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { ResultPick } from "@/lib/types/brandResult";
import type { ProductConnection } from "@/lib/types/productConnection";
import type { Tenant } from "@/lib/types/tenant";
import { ACTIONS_SOURCE, PAYMENTS_SOURCE, type OptionDeps } from "./options";
import { countSignups } from "./signups";
import { askTool, covers, notUsed, type ToolOf } from "./tool";
import { weekOf, type ResultWeek } from "./week";

/**
 * A brand's one number in one week (BRAND_RESULT_ENABLED), as somebody could count it by hand:
 *
 * - sign-ups: those that arrived in the week and are still there, without the brand's investors;
 * - an app's own event: each time it reached YouGrow in the week, from the product picked;
 * - payments: the tool's seven days added up. The days are the tool's own, so Stripe's are UTC's;
 * - an action on the site: each time it happened in those seven days, as the tool that sees the site has it.
 *
 * A number that can't be read is never a zero. When it is the tool's doing, the week says which tool,
 * why, and since when. When it is YouGrow's own (a read of our records that failed), this throws, and
 * the week is counted later.
 */
export type MissingWhy =
  /** The tool turned YouGrow down, or didn't answer. */
  | "failed"
  /** This copy of YouGrow doesn't read it now, as when whoever runs the copy has turned that off. */
  | "off"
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
  /** It gave none, and says that isn't exact: it may have held some back. */
  | "inexact"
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
   * `inexact`: the tool says its own number isn't exact. `lastOn`, for an action with none in the week: the
   * day of the last one before the week, or null when there was none in the 3 months before. Left out when
   * that couldn't be seen.
   */
  | { state: "counted"; value: number; currency?: string; countedFrom?: string; toolZone?: string; inexact?: true; lastOn?: string | null }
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

/** Asks a tool for something day by day. */
const daily = (ctx: TenantContext, tool: ToolOf, source: OutcomeSource, period: { from: string; to: string }, deps: CountDeps, action?: string) =>
  askTool(ctx, tool, source.use, { measures: source.measures, by: "day", period, limit: LIVE_LIMITS.maxRows, ...(action === undefined ? {} : { action }) }, deps);

/** A tool's days added up. Null when it left any of them out. */
function addedUp(read: UseRead, { from, to }: { from: string; to: string }, measure: MeaningKey): { value: number; days: UseRow[] } | null {
  if (read.more || !covers(read, { from, to })) return null;
  const days = read.rows.filter(({ keys, m }) => (keys.day ?? "") >= from && (keys.day ?? "") <= to && typeof m[measure] === "number");
  // The tool gives a day with nothing as a zero, so a day that isn't there is one it left out.
  const there = new Set(days.map((d) => d.keys.day));
  for (let day = from; day <= to; day = addDays(day, 1)) if (!there.has(day)) return null;
  // No currency has more than three decimal places: this only takes off what adding fractions leaves.
  return { value: Math.round(days.reduce((n, d) => n + d.m[measure]!, 0) * 1000) / 1000, days };
}

/** The time zone of a tool's days, when its week starts or ends at another moment than the brand's. */
function otherDays(read: UseRead, week: ResultWeek): { toolZone?: string } {
  const zone = read.period?.timeZone;
  if (!isTimeZone(zone)) return {};
  const theirs = weekOf(week.week, zone);
  return theirs.start === week.start && theirs.end === week.end ? {} : { toolZone: zone };
}

/** The one currency of these amounts. Null when they are in more than one, or in none that is named. */
function currencyOf(days: readonly UseRow[]): string | null {
  const [currency, ...others] = new Set(days.map((d) => d.keys.currency));
  return currency && !others.length && /^[A-Z]{3}$/.test(currency) ? currency : null;
}

async function paymentsIn(ctx: TenantContext, tool: ToolOf, week: ResultWeek, deps: CountDeps): Promise<WeekCount> {
  const answer = await daily(ctx, tool, PAYMENTS_SOURCE, week, deps);
  if ("missing" in answer) return { state: "missing", missing: answer.missing };
  const { read } = answer;
  const total = read.unpriced ? null : addedUp(read, week, "monthlyRevenue");
  const currency = total && currencyOf(total.days);
  if (!total || !currency) return { state: "missing", ...notUsed(tool, read.unpriced || total ? "currency" : "partial") };
  return { state: "counted", value: total.value, currency, ...otherDays(read, week) };
}

/** The days with any of an action, oldest first. */
const daysWith = (days: readonly UseRow[]): string[] => days.flatMap((d) => (d.m.ga4Actions ? [d.keys.day!] : [])).sort();

/** When the last one was in the 3 months before a week, or null for none. Undefined when that can't be seen. */
async function lastBefore(ctx: TenantContext, tool: ToolOf, action: string, week: ResultWeek, deps: CountDeps): Promise<string | null | undefined> {
  const before = { from: addDays(week.from, -LIVE_LIMITS.maxDays), to: addDays(week.from, -1) };
  // It is only a help beside a number that is already there, so the week never waits for it.
  const answer = await daily(ctx, tool, ACTIONS_SOURCE, before, deps, action).catch(() => null);
  const found = answer && "read" in answer && !answer.read.inexact ? addedUp(answer.read, before, "ga4Actions") : null;
  return found ? (daysWith(found.days).at(-1) ?? null) : undefined;
}

/**
 * What the 3 months before a week say of it: when the last one was, of a week with none, as a site that
 * stopped sending them looks like a quiet week. And of one with none on its Monday and none before it, that
 * it was counted from the day of its first: the site only began to send them then.
 */
async function besideWeek(ctx: TenantContext, tool: ToolOf, action: string, days: readonly UseRow[], week: ResultWeek, deps: CountDeps): Promise<{ lastOn?: string | null; countedFrom?: string }> {
  const [first] = daysWith(days);
  if (first === week.from) return {};
  const lastOn = await lastBefore(ctx, tool, action, week, deps);
  if (first !== undefined) return lastOn === null ? { countedFrom: first } : {};
  return lastOn === undefined ? {} : { lastOn };
}

async function actionIn(ctx: TenantContext, tool: ToolOf, action: string, week: ResultWeek, deps: CountDeps): Promise<WeekCount> {
  const answer = await daily(ctx, tool, ACTIONS_SOURCE, week, deps, action);
  if ("missing" in answer) return { state: "missing", missing: answer.missing };
  const { read } = answer;
  const total = addedUp(read, week, "ga4Actions");
  if (!total) return { state: "missing", ...notUsed(tool, "partial") };
  // What it holds back may be all there were, so a none like that is no number.
  if (read.inexact && !total.value) return { state: "missing", ...notUsed(tool, "inexact") };
  return {
    state: "counted",
    value: total.value,
    ...otherDays(read, week),
    ...(read.inexact ? { inexact: true as const } : await besideWeek(ctx, tool, action, total.days, week, deps)),
  };
}

/** The brand's number in one week. Throws when our own records couldn't be read. */
export async function countWeek(ctx: TenantContext, brand: CountedBrand, pick: ResultPick, week: ResultWeek, deps: CountDeps = {}): Promise<WeekCount> {
  const n = pick.number;
  if (n.kind === "signups" || n.kind === "event") {
    const count = await (n.kind === "signups" ? signupsIn(ctx, brand.createdAt, week, deps) : eventsIn(ctx, pick, n, week, deps));
    // YouGrow takes these in itself, and took none while the brand was stopped. A tool goes on counting its own.
    return count.state === "counted" && stoppedIn(brand, week) ? { state: "missing", missing: { tool: pick.source, why: "brand_stopped", since: null, href: null } } : count;
  }
  const tool = { connectionId: n.connectionId, source: pick.source };
  return n.kind === "payments" ? paymentsIn(ctx, tool, week, deps) : actionIn(ctx, tool, n.action, week, deps);
}
