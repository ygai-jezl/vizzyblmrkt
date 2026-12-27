import { availableMeasures } from "@/lib/metrics/measureReader";
import { measureOf, type MeasureKey } from "@/lib/metrics/measures";
import { requestFor } from "@/lib/raise/docs/draft";
import { fillAgain, fillBlock, movedTools, requestOf, type BlockRequest, type Filled, type MetricReader } from "@/lib/raise/docs/metrics";
import { currenciesIn } from "@/lib/raise/docs/currencies";
import { dayWords } from "@/lib/raise/docs/text";
import type { Currency, MetricBlock } from "@/lib/raise/docs/types";
import { BLOCK_SHORT } from "@/lib/raise/docs/words";
import type { RaiseUpdate, UpdateNumber } from "./types";
import { withWas } from "./numberText";
import { NUMBER_NOTES } from "./words";

export { changeWords, emailLabel, sameNumber, withWas } from "./numberText";

/**
 * An update's numbers: the deck's metric blocks, filled by the server from what the brand holds or
 * a tool it shares, each with its source and date, never written by the model. A new draft takes
 * up to four of the brand's numbers, revenue first; each number says how it moved since the last
 * update that went out.
 */

/** The numbers a new draft offers first, in order: revenue, customers, use, then reach. */
export const UPDATE_PREFERRED: readonly MeasureKey[] = [
  "mrr",
  "payingCustomers",
  "monthlyRevenue",
  "activeProductUsers",
  "productUsers",
  "activationRate",
  "searchClicks",
  "ga4Sessions",
  "cfVisits",
  "waitlistSignups",
  "reachablePeople",
];

/** How many numbers a new draft takes. */
export const DRAFT_NUMBERS = 4;

/** The numbers a new draft starts with: up to four the brand holds, each filled now. */
export async function defaultNumbers(reader: MetricReader, keys: readonly MeasureKey[] = UPDATE_PREFERRED): Promise<MetricBlock[]> {
  const held = (await availableMeasures(reader.measures)).filter((a) => a.state === "held" || a.state === "readable");
  const out: MetricBlock[] = [];
  for (const key of keys) {
    if (out.length >= DRAFT_NUMBERS) break;
    const a = held.find((h) => h.key === key);
    if (!a) continue;
    const scope = measureOf(key).scope;
    const source = a.value.source;
    const req = requestFor(
      {
        ref: "",
        meaning: key,
        ...(scope === "launch" && a.value.subject ? { launchId: a.value.subject.id } : {}),
        ...(scope === "product" && a.value.subject ? { productId: a.value.subject.id } : {}),
        ...(source.kind === "connected" ? { connectionId: source.connectionId } : a.coverage?.state === "measured" ? { connectionId: a.coverage.connectionId } : {}),
      },
      {},
    );
    const { block } = await fillBlock(reader, req);
    if (block.value !== null) out.push(block);
  }
  return out;
}

/**
 * What a server number asks for, to fill it again: exactly what a draft or Add a number filled it
 * with, whether or not RAISE_NUMBERS_ENABLED is on (a deck's requestOf leaves a number outside S1's
 * three frozen while it is off, which would make Refresh numbers do nothing). Null for a typed one.
 */
export function updateRequestOf(b: MetricBlock): BlockRequest | null {
  if (b.meaning === "typed") return null;
  const req = requestOf(b);
  if (req) return req;
  const out: BlockRequest = { id: b.id, meaning: b.meaning, grain: b.grain };
  for (const k of ["weeks", "months", "days", "launchId", "productId", "connectionId"] as const) if (b[k] !== undefined) (out as unknown as Record<string, unknown>)[k] = b[k];
  return out;
}

/** Why a number just filled has no figure, in words: a month's own reason, or what the fill says (a currency not shown here). Pure. */
export const noFigureNote = (f: Pick<Filled, "block" | "why" | "warning">): string | null => (f.block.value !== null ? null : f.why ? NUMBER_NOTES.none(f.why) : (f.warning ?? null));

/**
 * Fill a server number again as of now, keeping its id: from its own tool, or from the one that
 * gives it now when that one is gone (fillAgain). A tool's number that can't be read keeps its
 * figure. `note` says so, or why there is none, or which tool it moved to.
 */
async function refill(reader: MetricReader, b: MetricBlock, held: Iterable<Currency>): Promise<{ block: MetricBlock; note: string | null }> {
  const req = updateRequestOf(b);
  if (!req) return { block: b, note: null };
  const f = await fillAgain(reader, { ...req, id: b.id }, { held });
  if (f.block.value === null && b.value !== null && b.source.kind === "connected") {
    const what = BLOCK_SHORT[b.meaning];
    const day = dayWords(b.asOf, reader.now);
    return { block: b, note: f.monthsOff ? NUMBER_NOTES.keptMonthsOff(what, day) : f.why ? NUMBER_NOTES.keptWhy(f.why, day) : NUMBER_NOTES.kept(b.source.connector || "The tool", what, day) };
  }
  const moved = movedTools(b, f.block);
  return { block: f.block, note: moved ? NUMBER_NOTES.moved(f.block.name, moved.to, moved.from) : noFigureNote(f) };
}

/**
 * Every server number filled again as of now; typed ones stay as they are, and a tool's number
 * that can't be read keeps its figure. Then each is compared with the last update sent again.
 * `warnings` says which kept its figure or has none, and why, each once.
 */
export async function refreshNumbers(reader: MetricReader, numbers: readonly UpdateNumber[], last: Pick<RaiseUpdate, "numbers" | "month"> | null): Promise<{ numbers: UpdateNumber[]; changed: number; warnings: string[] }> {
  let changed = 0;
  const blocks: MetricBlock[] = [];
  const warnings = new Set<string>();
  // An update already in a currency keeps showing it, whatever is offered now.
  const held = currenciesIn(numbers.map((n) => n.block));
  for (const { block: b } of numbers) {
    const { block, note } = await refill(reader, b, held);
    if (block.value !== b.value || block.display !== b.display || block.asOf.slice(0, 10) !== b.asOf.slice(0, 10)) changed += 1;
    if (note) warnings.add(note);
    blocks.push(block);
  }
  return { numbers: withWas(blocks, last), changed, warnings: [...warnings] };
}

/** Whether a number YouGrow fills is already there, whichever tool, window or currency it is in: an update shows each once. */
const alreadyShown = (shown: readonly MetricBlock[], b: MetricBlock) => shown.some((s) => s.meaning === b.meaning && (s.launchId ?? "") === (b.launchId ?? "") && (s.productId ?? "") === (b.productId ?? ""));

/**
 * A new draft's numbers: the last update sent's, server ones filled again as of now and typed ones
 * as they were (with their date, so a typed figure over 30 days old warns), then the brand's own
 * numbers it doesn't show yet, up to four in all.
 */
export async function draftNumbers(reader: MetricReader, last: Pick<RaiseUpdate, "numbers"> | null, keys: readonly MeasureKey[] = UPDATE_PREFERRED): Promise<MetricBlock[]> {
  const carried: MetricBlock[] = [];
  const held = currenciesIn((last?.numbers ?? []).map((n) => n.block));
  for (const { block } of last?.numbers ?? []) carried.push((await refill(reader, block, held)).block);
  if (carried.length >= DRAFT_NUMBERS) return carried;
  const fresh = await defaultNumbers(reader, keys);
  const more = fresh.filter((b) => !alreadyShown(carried, b));
  return [...carried, ...more].slice(0, Math.max(DRAFT_NUMBERS, carried.length));
}

/** Whether each number's comparison is the one the last update sent gives now. Pure. */
export function comparisonsCurrent(numbers: readonly UpdateNumber[], last: Pick<RaiseUpdate, "numbers" | "month"> | null): boolean {
  const now = withWas(numbers.map((n) => n.block), last);
  return JSON.stringify(now.map((n) => n.was ?? null)) === JSON.stringify(numbers.map((n) => n.was ?? null));
}
