import type { ConnectorManifest } from "@/lib/connectors/manifest";
import { listConnectors } from "@/lib/connectors/registry";
import { givesSource } from "@/lib/metrics/outcomes";
import { eraseResultWeeks, forTenant, isRateLimited, listOpenTenants, readResultWeeks, writeResultWeek } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { toolConnection, type ResultPick } from "@/lib/types/brandResult";
import type { ResultWeekDoc } from "@/lib/types/resultWeek";
import type { Tenant } from "@/lib/types/tenant";
import { cameFrom } from "./cameFrom";
import { countWeek, type CountDeps, type MissingWhy, type WeekCount } from "./count";
import { isBrandResultEnabled } from "./flags";
import { ACTIONS_SOURCE, PAYMENTS_SOURCE } from "./options";
import type { NotRead } from "./tool";
import { wentOut } from "./wentOut";
import { readyWeek, zoneOf, type ResultWeek } from "./week";

/**
 * One number, one week's scheduled side (BRAND_RESULT_ENABLED). It rides the lifecycle tick (every 2
 * minutes, worker secret only) and runs about every 30 minutes, at a tick of its own: offset 12 of
 * 15, which no other lane uses.
 *
 * From the Wednesday after a week ends, each run counts it for no more than 3 brands that have picked
 * a number and haven't had it yet, the one waiting longest first, and keeps it with what went out and
 * what came from it. A week is kept once and never changed. A brand that is stopped is passed over.
 *
 * A tool that can't be read holds the week back a day, twice at most; the look after that keeps it
 * with the tool named. One that gave the number and couldn't say what brought it holds it back the same
 * way, and then the number is kept alone, whether or not the tool can still be read by then. When it is
 * YouGrow's own records that couldn't be read, the week waits an hour and nothing is held against the
 * tool. One brand's failure never stops the rest.
 *
 * A run keeps to its time: it asks a tool nothing it might not live to hear the answer to, and says in
 * the log how many brands it left for the next one. A look cut short that way waits an hour, unless the
 * tool had nearly all the time a run can give and still wasn't done: then the tool can't be read.
 */
const TICK_MS = 120_000;
const EVERY = 15;
const OFFSET = 12;
const BRANDS_PER_RUN = 3;
/** How many brands' weeks are looked up at once. */
export const LOOKUPS_AT_ONCE = 50;
/** The most time a run is given. */
export const RESULT_WEEKS_BUDGET_MS = 40_000;
/** What a look needs left to start: time for our own reads, and with a tool to ask, for its slowest answer too. */
const OWN_READS_MS = 5_000;
/** A tool that had this long and wasn't done is too slow to be read here. Less, and it was YouGrow that had no time. */
const TOOL_HAD_MS = 30_000;
const HOUR_MS = 3_600_000;
/** How many times a week waits a day for a tool, before it is kept without it. */
export const MAX_WAITS = 2;
/**
 * Waiting won't change these: a connection never comes back once it is gone, what an app sends from now on
 * isn't in a week that is over, money in no one currency can't be added up, what a tool holds back it goes
 * on holding back, and what came while the brand was stopped was never kept.
 */
const FOR_GOOD: readonly MissingWhy[] = ["gone", "never_sent", "currency", "inexact", "brand_stopped"];

export const isResultTick = (nowMs: number): boolean => Math.floor(nowMs / TICK_MS) % EVERY === OFFSET;

export interface ResultTickDeps extends CountDeps {
  listTenants?: () => Promise<Tenant[]>;
}

export interface ResultWeeksRun {
  brands: number;
  kept: number;
  /** Weeks that wait for a tool. */
  waiting: number;
  failed: number;
}

type Picked = Tenant & { resultPick: ResultPick };
interface Look {
  brand: Picked;
  ctx: TenantContext;
  week: ResultWeek;
  /** The week's row, while it waits. */
  row: ResultWeekDoc | null;
}

/** The parts of a row that say which week and which number it is. */
const labelOf = ({ brand, week }: Look) => ({
  week: week.week,
  from: week.from,
  to: week.to,
  timeZone: week.timeZone,
  number: brand.resultPick.number,
  name: brand.resultPick.name,
  source: brand.resultPick.source,
});

/** Which of the accounts it has read a tool's connection reads now (CollectState.gen). Null when it isn't connected. */
async function genOf(ctx: TenantContext, connectionId: string, db: ResultTickDeps["db"]): Promise<number | null> {
  const connection = await forTenant(ctx, db).dataConnections.getById(connectionId);
  return connection?.status === "connected" ? (connection.collect?.gen ?? 0) : null;
}

/** Counts a brand's week and writes it: kept, or waiting for its tool. `before` when there is nothing to say of it yet. */
async function lookAt(look: Look, now: Date, deps: ResultTickDeps): Promise<ResultWeekDoc["state"] | "before"> {
  const { brand, ctx, week, row } = look;
  const pick = brand.resultPick;
  const connectionId = toolConnection(pick.number);
  const gen = connectionId === null ? null : await genOf(ctx, connectionId, deps.db);
  const read = await countWeek(ctx, brand, pick, week, { ...deps, now });
  if (read.state === "before") return "before";
  // What the same account gave on an earlier look still stands: the week has only waited for what brought it.
  const count: WeekCount = read.state === "missing" && row?.held && row.gen === gen ? { state: "counted", ...row.held } : read;
  const { unread, ...trace } = await cameFrom(ctx, pick, count, week, await wentOut(ctx, week, deps.db), { ...deps, now });
  /** What its tool couldn't say: the number, or only what brought it. */
  const unsaid: NotRead | undefined = count.state === "missing" ? count : unread;
  const waits = row?.waits ?? 0;
  const wait = unsaid !== undefined && !unsaid.never && !FOR_GOOD.includes(unsaid.missing.why) && waits < MAX_WAITS;
  const { state: _state, ...number } = count.state === "counted" ? count : { state: null, value: null };
  const held = wait && number.value !== null ? number : null;
  const written = await writeResultWeek(
    ctx,
    {
      ...labelOf(look),
      ...(gen === null ? {} : { gen }),
      ...trace,
      // A week that waits has no number to show yet, whichever of the two it waits for.
      ...(wait ? { value: null } : number),
      ...(held || row?.held ? { held } : {}),
      state: wait ? "waiting" : "kept",
      waits: wait ? waits + 1 : waits,
      retryAt: wait ? new Date(now.getTime() + 24 * HOUR_MS).toISOString() : null,
      missing: unsaid && (wait || number.value === null) ? { ...unsaid.missing, at: now.toISOString() } : null,
    },
    now.toISOString(),
    deps.db,
  );
  // Disconnect and Change property are saved first, and then what came from the tool is deleted: a week written in
  // between goes too, and is counted again from what the connection reads by then.
  if (connectionId !== null && gen !== null) {
    const then = await genOf(ctx, connectionId, deps.db);
    if (then !== gen) await eraseResultWeeks(ctx, connectionId, then === null ? "all" : [gen], deps.db);
  }
  return written.state;
}

/** After a look that failed: again in an hour, keeping what the row already says, so one brand can't hold the queue. */
async function lookLater(look: Look, now: Date, deps: ResultTickDeps): Promise<void> {
  const blank = { ...labelOf(look), value: null, missing: null, waits: 0, items: [], traced: null, more: null, capped: false };
  const { id: _id, tenantId: _tenantId, createdAt: _createdAt, updatedAt: _updatedAt, ...row } = look.row ?? { ...blank, id: "", tenantId: "", createdAt: "", updatedAt: "" };
  await writeResultWeek(look.ctx, { ...row, state: "waiting", retryAt: new Date(now.getTime() + HOUR_MS).toISOString() }, now.toISOString(), deps.db);
}

/** The slowest a tool that a number comes from may take to answer. */
const slowestTool = (catalog: readonly ConnectorManifest[]) => Math.max(0, ...catalog.filter((m) => [PAYMENTS_SOURCE, ACTIONS_SOURCE].some((s) => givesSource(m, s))).map((m) => m.api.timeoutMs ?? 0));

/**
 * One look's time for its tool. A look asks a tool several things in turn, and a slow tool may take its whole wait
 * over each, so one there is no time left for isn't asked: YouGrow is too busy, which is nothing against the tool,
 * unless the tool had plenty of time (TOOL_HAD_MS) when it was first asked.
 */
function toolTime(left: () => number, toolMs: number, limit: NonNullable<CountDeps["limit"]>): Required<Pick<CountDeps, "limit" | "tooSlow">> {
  let had: number | null = null;
  let ranOut = false;
  return {
    limit: async (subject, config) => {
      had ??= left();
      ranOut = left() < toolMs;
      return ranOut || (await limit(subject, config));
    },
    tooSlow: () => ranOut && had !== null && had >= TOOL_HAD_MS,
  };
}

/** `startedMs`: when the tick began, so work before this one can't move it to another tick's turn. */
export async function runResultWeeks(opts: { deadlineMs: number; startedMs?: number }, deps: ResultTickDeps = {}): Promise<ResultWeeksRun> {
  const run: ResultWeeksRun = { brands: 0, kept: 0, waiting: 0, failed: 0 };
  const now = deps.now ?? new Date();
  if (!isBrandResultEnabled() || !isResultTick(opts.startedMs ?? now.getTime())) return run;
  const left = () => opts.deadlineMs - Date.now();
  const said = (err: unknown) => (err instanceof Error ? err.message.slice(0, 200) : "error");

  const picked = (await listOpenTenants(deps.listTenants, deps.db)).filter((b): b is Picked => Boolean(b.resultPick));
  // Working out a zone's days takes a few milliseconds, and most brands share one.
  const ready = new Map<string, ResultWeek>();
  const lookFor = async (brand: Picked): Promise<Look | null> => {
    const ctx: TenantContext = { tenantId: brand.id, region: brand.region, source: "system" };
    const zone = zoneOf(brand.timeZone);
    const week = ready.get(zone) ?? readyWeek(now, zone);
    ready.set(zone, week);
    try {
      const row = (await readResultWeeks(ctx, brand.resultPick.number, [week.week], deps.db)).get(week.week) ?? null;
      return row?.state === "kept" || (row?.retryAt && row.retryAt > now.toISOString()) ? null : { brand, ctx, week, row };
    } catch (err) {
      console.warn(`[result-weeks] ${brand.id} (${brand.region}) read failed: ${said(err)}`);
      return null;
    }
  };
  const queue: Look[] = [];
  let lookedFor = 0;
  for (; lookedFor < picked.length && left() >= OWN_READS_MS; lookedFor += LOOKUPS_AT_ONCE) {
    const looks = await Promise.all(picked.slice(lookedFor, lookedFor + LOOKUPS_AT_ONCE).map(lookFor));
    queue.push(...looks.filter((look) => look !== null));
  }
  queue.sort((a, b) => (a.row?.retryAt ?? "").localeCompare(b.row?.retryAt ?? ""));

  let noTime = Math.max(0, picked.length - lookedFor);
  const toolMs = slowestTool((deps.catalog ?? listConnectors)());
  for (const look of queue) {
    if (run.brands >= BRANDS_PER_RUN) break;
    if (left() < OWN_READS_MS + (toolConnection(look.brand.resultPick.number) ? toolMs : 0)) {
      noTime += 1;
      continue;
    }
    try {
      const done = await lookAt(look, now, { ...deps, ...toolTime(left, toolMs, deps.limit ?? isRateLimited) });
      // Nothing to say of this brand yet, so it takes nobody's place.
      if (done === "before") continue;
      run[done] += 1;
    } catch (err) {
      run.failed += 1;
      console.warn(`[result-weeks] ${look.brand.id} (${look.brand.region}) ${look.week.week} failed: ${said(err)}`);
      // With no note of when to look again it would come first every run, so it takes nobody's place.
      if (!(await lookLater(look, now, deps).then(() => true, () => false))) continue;
    }
    run.brands += 1;
  }
  if (noTime) console.warn(`[result-weeks] out of time: ${noTime} of ${picked.length} brands are left for the next run`);
  return run;
}
