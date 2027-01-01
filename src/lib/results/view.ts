import { mondayOfWeek } from "@/lib/brandStrategy/monthRules";
import { isoWeekOf, todayIn } from "@/lib/connectors/period";
import { forTenant, readResultWeeks } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { ResultPick } from "@/lib/types/brandResult";
import type { ResultWeekDoc } from "@/lib/types/resultWeek";
import { actionSince } from "./count";
import { readyOn, readyWeek, weekOf, WEEKS_SHOWN, weeksTo, zoneOf } from "./week";

/**
 * A brand's weeks as they are shown (BRAND_RESULT_ENABLED): read here once for the card on Insights,
 * for Home and for Vizzy, so all three say the same. It only reads what was kept, and counts nothing.
 */
export interface ResultView {
  pick: ResultPick;
  timeZone: string;
  /** The newest week that is in: counted, or kept without its tool. Null before the first. */
  week: ResultWeekDoc | null;
  /** How far it is from the week right before it. Null unless both were counted whole and exactly, in the same money. */
  change: number | null;
  /** The weeks up to the one shown, oldest first, from the first there is. */
  weeks: WeekBefore[];
  /** The money they can be drawn in: that of the newest with a number. Null for a count of things. */
  currency: string | null;
  /** The newest week that has ended, while it isn't in. */
  next: NextWeek | null;
}

/** One of the weeks somebody looks back over. */
export interface WeekBefore {
  week: string;
  from: string;
  /** Null where it has no number. */
  value: number | null;
  /** Its own money. A tool's can change, and then this week can't be set beside the ones after it. */
  currency?: string;
  /** The day it was counted from, when that wasn't its Monday: it is lower for that. */
  countedFrom?: string;
  /** Its tool says it isn't exact. */
  inexact?: true;
}

export type NextWeek =
  /** There was nothing to count yet: the first week there is, whether it is over, and the day it shows. */
  | { state: "first"; from: string; to: string; over?: true; on: string }
  | { state: "counting"; from: string; to: string }
  /** Its tool couldn't be read, and is looked at again on a day. `numberIn`: it gave the number, and not what brought it. */
  | { state: "waiting"; from: string; to: string; missing: NonNullable<ResultWeekDoc["missing"]>; numberIn?: true; again: string };

type Brand = { createdAt: string; timeZone?: string | null; resultPick?: ResultPick };

/** The day a number could first be counted. Null when it can be for as long as its tool goes back, or that isn't known. */
async function firstDay(ctx: TenantContext, brand: Brand, pick: ResultPick, zone: string, db?: FirestoreLike): Promise<string | null> {
  const n = pick.number;
  let at: string | null | undefined = n.kind === "signups" ? brand.createdAt : null;
  if (n.kind === "event") {
    const product = await forTenant(ctx, db).productConnections.getById(n.connectionId);
    at = product && ((await actionSince(ctx, product, n.event, db)) ?? product.createdAt);
  }
  return at && !Number.isNaN(Date.parse(at)) ? todayIn(new Date(at), zone) : null;
}

async function nextWeek(ctx: TenantContext, brand: Brand, pick: ResultPick, rows: ReadonlyMap<string, ResultWeekDoc>, now: Date, zone: string, db?: FirestoreLike): Promise<NextWeek | null> {
  const ready = readyWeek(now, zone);
  const row = rows.get(ready.week);
  if (row?.state === "kept") return null;
  const days = { from: ready.from, to: ready.to };
  if (row?.missing) return { state: "waiting", ...days, missing: row.missing, ...(row.held ? { numberIn: true as const } : {}), again: todayIn(row.retryAt ? new Date(row.retryAt) : now, zone) };
  // With a week counted behind it there is something to count, so this one is on its way.
  const first = [...rows.values()].some((r) => r.value !== null) ? null : await firstDay(ctx, brand, pick, zone, db);
  if (!first || first <= ready.to) return { state: "counting", ...days };
  const theirs = weekOf(isoWeekOf(first), zone);
  return { state: "first", from: theirs.from, to: theirs.to, ...(theirs.to < todayIn(now, zone) ? { over: true as const } : {}), on: readyOn(theirs) };
}

/** Whether a week can be set beside another: counted (one that waits has no number yet), the whole of it, and exactly. */
const whole = (row: ResultWeekDoc | undefined): row is ResultWeekDoc & { value: number } => row !== undefined && row.value !== null && !row.countedFrom && !row.inexact;
const sameMoney = (a: ResultWeekDoc, b: ResultWeekDoc) => (a.currency ?? null) === (b.currency ?? null);

/** A brand's weeks, or null while it has picked nothing. Throws when they couldn't be read. */
export async function readResultView(ctx: TenantContext, brand: Brand, deps: { db?: FirestoreLike; now?: Date } = {}): Promise<ResultView | null> {
  const pick = brand.resultPick;
  if (!pick) return null;
  const [now, zone] = [deps.now ?? new Date(), zoneOf(brand.timeZone)];
  // One more than is shown: while the newest isn't in, the one before it is, with as many behind it.
  const looked = weeksTo(readyWeek(now, zone).week, WEEKS_SHOWN + 1);
  const rows = await readResultWeeks(ctx, pick.number, looked, deps.db);
  const next = await nextWeek(ctx, brand, pick, rows, now, zone, deps.db);
  const week = looked.map((w) => rows.get(w)).findLast((row) => row?.state === "kept") ?? null;
  if (!week) return { pick, timeZone: zone, week, change: null, weeks: [], currency: null, next };
  const shown = weeksTo(week.week, WEEKS_SHOWN);
  const before = rows.get(shown.at(-2)!);
  const weeks = shown.slice(shown.findIndex((w) => rows.get(w)?.state === "kept")).map((w): WeekBefore => {
    const row = rows.get(w);
    return {
      week: w,
      from: mondayOfWeek(w),
      value: row?.value ?? null,
      ...(row?.currency ? { currency: row.currency } : {}),
      ...(row?.countedFrom ? { countedFrom: row.countedFrom } : {}),
      ...(row?.inexact ? { inexact: true as const } : {}),
    };
  });
  return {
    pick,
    timeZone: zone,
    week,
    // Takes off only what subtracting fractions leaves: no currency has more than three decimal places.
    change: whole(week) && whole(before) && sameMoney(week, before) ? Math.round((week.value - before.value) * 1000) / 1000 : null,
    weeks,
    // Not the shown week's own: one its tool couldn't be read for has no money, and the others still do.
    currency: weeks.findLast((w) => w.value !== null)?.currency ?? null,
    next,
  };
}
