import { createHash } from "node:crypto";
import { tenantMayUse } from "@/lib/plans/brandAccess";
import { embeddingBatch } from "@/lib/plans/meter";
import { listAllTenants } from "@/lib/tenant/registry";
import { searchStoreFor } from "@/lib/tenant/searchIndex";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import type { embedForSearch } from "@/lib/agents/embeddings";
import { FAMILY_TURN_KINDS, readBrandStubs, type BrandStubs, type StubsOptions } from "./feeders";
import { isSearchFamilyIndexEnabled, isSearchIndexEnabled } from "./flags";
import { estimateIndex, indexChange, indexSource, storedSourceKey } from "./indexer";
import { INDEX_CHANGES, isPeopleSearchKind, type FamilyResume, type IndexChange, type IndexKind, type SearchManifest, type SearchStore } from "./types";

/**
 * The scheduled check: compares what a brand has with what its index holds, indexes what is new
 * or changed (by version, so unchanged records cost nothing), and removes what is gone. It is
 * the main feeder, so a save that wasn't written through still reaches the index within minutes.
 * Removal only touches kinds that were read in full, so a failed read never empties the index.
 *
 * With SEARCH_FAMILY_INDEX_ENABLED (ADR-0025) every brand is checked, not only those granted
 * brand_search, and the brand map family (the map, notes and competitors) is read on the brand's
 * family turn, about every 6 hours: write-through keeps it current between turns. A brand without
 * brand_search is checked only on its turn, and only for the family. A turn that runs out of time
 * is carried on at a later check, after the other brands (runSearchSweeps, ADR-0025 4 Dec addendum).
 */

/** How long a record kept without vectors waits before the check tries to embed it again. */
export const RETRY_UNEMBEDDED_MS = 6 * 60 * 60 * 1000;

export interface SweepCounts {
  records: number;
  changed: number;
  indexed: number;
  unchanged: number;
  removed: number;
  failed: number;
  /** True when time ran out before every changed record was indexed (the next check carries on). */
  partial: boolean;
  /** The changed records time ran out before (0 unless partial). */
  left: number;
  /** Their kinds, each once (empty unless partial). */
  leftKinds: IndexKind[];
  /** The kinds whose read failed: nothing of them was indexed or removed (scripts/search-backfill.ts counts them as failures). */
  unread: IndexKind[];
  byKind: Partial<Record<IndexKind, number>>;
  /**
   * With `estimate` on a dry run: what --apply would embed (chunks, and the characters sent, about
   * 4 to a token) and how many records would only have their status rewritten.
   */
  estimate?: { chunks: number; chars: number; statusOnly: number };
  /**
   * On a dry run: why each changed record counts as changed (INDEX_CHANGES), so a backfill shows
   * whether "would index" means embedding or only a version or status written.
   */
  why?: Record<IndexChange, number>;
}

export interface SweepDeps {
  store?: SearchStore;
  read?: (ctx: TenantContext, opts: StubsOptions) => Promise<BrandStubs>;
  embed?: typeof embedForSearch;
  clock?: () => number;
}

export type SweepOptions = { deadlineMs?: number; dryRun?: boolean; /** On a dry run, load what changed to count what --apply would embed. */ estimate?: boolean } & StubsOptions;

export async function sweepBrand(ctx: TenantContext, opts: SweepOptions = {}, deps: SweepDeps = {}): Promise<SweepCounts> {
  // One batch on the meter for the whole check (or a brand backfilled): one write, not one a record.
  return embeddingBatch(ctx, "search_index", () => sweepOnce(ctx, opts, deps));
}

async function sweepOnce(ctx: TenantContext, opts: SweepOptions, deps: SweepDeps): Promise<SweepCounts> {
  const clock = deps.clock ?? Date.now;
  const store = deps.store ?? searchStoreFor(ctx);
  // A record written (through, or by another check) from now on is newer than what this check
  // reads, so it stands: indexing the stub read here would put back older text or status, which on
  // a family turn would stay until the next turn, 6 hours on.
  const readAt = clock();
  // Strictly after: a write in the same millisecond the read began is taken as before it.
  const writtenSince = (m: SearchManifest) => (Date.parse(m.indexedAt) || 0) > readAt;
  // On a family turn, what the index held before the read too: a record removed while the check
  // read (a note deleted or ticked as naming a customer, removed at once and forced) must not come
  // back from the older read for 6 hours. One more listing a turn, not a check.
  const familyRead = isSearchFamilyIndexEnabled() && opts.familyNow !== false && !opts.dryRun;
  const before = familyRead ? new Set((await store.listManifests()).map((m) => m.sourceKey)) : null;
  const { stubs, complete, failed: unread } = await (deps.read ?? readBrandStubs)(ctx, { familyOnly: opts.familyOnly, familyNow: opts.familyNow, kinds: opts.kinds, peopleNow: opts.peopleNow });
  const manifests = new Map((await store.listManifests()).map((m) => [m.sourceKey, m]));
  const counts: SweepCounts = { records: stubs.length, changed: 0, indexed: 0, unchanged: 0, removed: 0, failed: 0, partial: false, left: 0, leftKinds: [], unread: [...(unread ?? [])].sort(), byKind: {} };
  for (const st of stubs) counts.byKind[st.kind] = (counts.byKind[st.kind] ?? 0) + 1;

  // Keys under the name each kind is written as now: an entry stored under another name is gone,
  // so a renamed kind moves over in one check (and back, if its switch is turned off).
  const present = new Set(stubs.map((st) => storedSourceKey(st.kind, st.ref)));
  const gone = [...manifests.values()].filter((m) => !present.has(m.sourceKey) && complete.has(m.kind) && !writtenSince(m));
  const now = clock();
  const changed = stubs.filter((st) => {
    const m = manifests.get(storedSourceKey(st.kind, st.ref));
    if (!m || m.version !== st.version) return true;
    // Text kept without vectors (embedding failed or isn't set up): try again now and then, not every check.
    return !m.embedded && now - (Date.parse(m.indexedAt) || 0) >= RETRY_UNEMBEDDED_MS;
  });
  counts.changed = changed.length;
  if (opts.dryRun) {
    counts.removed = gone.length;
    const why = Object.fromEntries(INDEX_CHANGES.map((c) => [c, 0])) as Record<IndexChange, number>;
    const est = { chunks: 0, chars: 0, statusOnly: 0 };
    for (const st of changed) {
      const prev = manifests.get(storedSourceKey(st.kind, st.ref)) ?? null;
      // A record with no entry needs no read to say why, only to count what it would embed.
      const source = prev || opts.estimate ? await st.load().catch(() => null) : null;
      why[indexChange(source, prev)] += 1;
      if (!opts.estimate || !source) continue;
      const e = estimateIndex(source, prev);
      est.chunks += e.chunks;
      est.chars += e.chars;
      if (e.action === "status") est.statusOnly += 1;
    }
    counts.why = why;
    if (opts.estimate) counts.estimate = est;
    return counts;
  }

  for (const m of gone) {
    // Its manifest again, just before removing it: one written since this check began reading (a
    // save, an article read again and written through) stands, and one already removed is done.
    const current = await store.getManifest(m.sourceKey).catch(() => m);
    if (!current || writtenSince(current)) continue;
    try {
      await store.removeSource(m.sourceKey);
      counts.removed += 1;
    } catch {
      counts.failed += 1;
    }
  }
  for (const [i, st] of changed.entries()) {
    if (opts.deadlineMs !== undefined && clock() >= opts.deadlineMs) {
      counts.partial = true;
      counts.left = changed.length - i;
      counts.leftKinds = [...new Set(changed.slice(i).map((x) => x.kind))].sort();
      break;
    }
    const key = storedSourceKey(st.kind, st.ref);
    // Its manifest again, just before writing: one written since this check began reading stands,
    // and one removed since it began (a removal is forced at once) stays removed.
    const listed = manifests.get(key) ?? null;
    const prev = await store.getManifest(key).catch(() => listed);
    const removedSince = !prev && (listed !== null || Boolean(before?.has(key)));
    if (removedSince || (prev && writtenSince(prev))) {
      counts.unchanged += 1;
      continue;
    }
    let source;
    try {
      source = await st.load();
    } catch {
      counts.failed += 1;
      continue;
    }
    if (!source) {
      if (prev) await store.removeSource(key).catch(() => undefined);
      counts.removed += prev ? 1 : 0;
      continue;
    }
    // A brand checked for the family only isn't granted the rest (the indexer lets the family through).
    const outcome = await indexSource(ctx, source, { store, granted: !opts.familyOnly, prev, version: st.version, embed: deps.embed });
    // A people kind (a voice chat, ADR-0032) is read once more after it is written: one whose
    // person was erased while it was embedded comes straight back out.
    if (isPeopleSearchKind(st.kind) && (outcome === "indexed" || outcome === "indexed_without_vectors") && (await st.load().catch(() => source)) === null) {
      await store.removeSource(key).catch(() => undefined);
      counts.removed += 1;
      continue;
    }
    if (outcome === "indexed" || outcome === "indexed_without_vectors" || outcome === "removed") counts.indexed += 1;
    else if (outcome === "unchanged") counts.unchanged += 1;
    else counts.failed += 1;
  }
  return counts;
}

/** The lifecycle tick runs every 2 minutes; every 5th one (about 10 minutes) checks the brands. */
const TICK_MS = 120_000;
const SWEEP_EVERY = 5;
/** Below this, no new brand is started. */
const MIN_LEFT_MS = 8_000;

export function isSweepTick(nowMs: number): boolean {
  return Math.floor(nowMs / TICK_MS) % SWEEP_EVERY === 0;
}

/** The family is read once every this many checks (about 6 hours at one check every 10 minutes). */
export const FAMILY_TURNS = 36;

/**
 * Checks in a row a family turn that ran out of time is carried on (about an hour): past this the
 * brand waits for its own turn, so a brand whose family never fits a check's time can't read it
 * every 10 minutes.
 */
export const FAMILY_RESUMES = 6;

/**
 * A note kept longer ago than this counts as none: every carry it allows would have run by then.
 * So a note that can't be taken away (its delete keeps failing) stops being carried all the same.
 */
const NOTE_LIFE_MS = (FAMILY_RESUMES + 1) * TICK_MS * SWEEP_EVERY;

/**
 * The most time a check spends reading brands' notes, from its first read: a long list of brands
 * (some in a far region) can't take the time the brands themselves need. A note not read counts as
 * none this check.
 */
const NOTE_READS_MS = 5_000;

/** Brands whose note (FamilyResume) is read at once, before a check plans its brands. */
const RESUME_READS = 16;

/**
 * Whether this check is the brand's family turn: one check in FAMILY_TURNS, picked from the brand's
 * id, so brands' turns spread across the 6 hours.
 */
export function isFamilyTurn(tenantId: string, nowMs: number): boolean {
  const slot = parseInt(createHash("sha256").update(tenantId).digest("hex").slice(0, 8), 16) % FAMILY_TURNS;
  return Math.floor(nowMs / (TICK_MS * SWEEP_EVERY)) % FAMILY_TURNS === slot;
}

/** A brand whose check didn't finish: time ran out, or a kind couldn't be read. */
export interface UnfinishedCheck {
  tenantId: string;
  /** Whether this check read its family (its turn, or its turn carried on). */
  family: boolean;
  /** False when time ran out before its check began. */
  reached: boolean;
  /** Time ran out before every changed record was indexed, or before its check began. */
  partial: boolean;
  /** Changed records time ran out before (0 when it wasn't reached: they weren't counted). */
  left: number;
  /** Their kinds: the family is carried on only when one of FAMILY_TURN_KINDS was left. */
  leftKinds: IndexKind[];
  /** The kinds whose read failed: nothing of them was indexed or removed. */
  unread: IndexKind[];
  /** Its family is carried on at a later check (one carried turn a check), not left to its turn about 6 hours on. */
  familyNext: boolean;
}

export interface SearchTickResult {
  swept: number;
  indexed: number;
  removed: number;
  failed: number;
  scanned: boolean;
  /** Brands planned for this check that time ran out before. */
  notReached: number;
  /** The brands whose check ran out of time or couldn't read a kind, and what happens next. */
  unfinished: UnfinishedCheck[];
}

/** Each brand's index: `storeFor` when a test gives one, else the store given, else the brand's own. */
type SweepsDeps = SweepDeps & { listTenants?: () => Promise<Tenant[]>; storeFor?: (ctx: TenantContext) => SearchStore };

/** Run `fn` over `items`, `limit` at a time, keeping order. */
async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

/**
 * From the lifecycle tick (worker secret only): check each brand that may use search, taking turns.
 * With the family switch on, also each other brand on its family turn, for the family only. Brands
 * on their turn go first, since they get one turn in 6 hours; the rest take turns as before.
 *
 * Whether this is a check, and whose family turn it is, are judged at `startedMs`, when the tick
 * began, so a tick whose earlier jobs ran long keeps its slot. A family turn that runs out of time
 * with records of the family left, or that time ran out before, is noted on the brand's index
 * (FamilyResume) and carried on at a later check, for up to FAMILY_RESUMES checks in a row: one
 * carried turn a check, the carried brands taking turns, after every other brand with the time they
 * leave. Each is logged as a WARNING with counts only (SEARCH_FAMILY_PARTIAL). With the family
 * switch on, every brand's note is read once a check.
 */
export async function runSearchSweeps(opts: { deadlineMs: number; startedMs?: number }, deps: SweepsDeps = {}): Promise<SearchTickResult> {
  const result: SearchTickResult = { swept: 0, indexed: 0, removed: 0, failed: 0, scanned: false, notReached: 0, unfinished: [] };
  if (!isSearchIndexEnabled()) return result;
  const clock = deps.clock ?? Date.now;
  const now = opts.startedMs ?? clock();
  if (!isSweepTick(now)) return result;
  result.scanned = true;
  const family = isSearchFamilyIndexEnabled();
  const storeOf = (ctx: TenantContext) => deps.storeFor?.(ctx) ?? deps.store ?? searchStoreFor(ctx);
  const ctxOf = (t: Tenant): TenantContext => ({ tenantId: t.id, region: t.region, source: "system" });
  const tenants = await (deps.listTenants ?? listAllTenants)();
  // A brand's family turn carried on from an earlier check. A note that can't be read, or that was
  // kept longer ago than its carries could be (NOTE_LIFE_MS, judged by its `at`), counts as none;
  // one that is there at all is taken away once the brand's family is done.
  const noteOf = async (t: Tenant): Promise<{ resume: FamilyResume | null; had: boolean }> => {
    try {
      const note = await storeOf(ctxOf(t)).familyResume();
      return { resume: note && now - (Date.parse(note.at) || 0) <= NOTE_LIFE_MS ? note : null, had: note !== null };
    } catch {
      return { resume: null, had: false };
    }
  };
  // Within NOTE_READS_MS of the first read, and never into the time a brand needs: a note not read
  // counts as none this check. Brands on their own turn first, then the rest from a place that
  // moves each check, so a long list doesn't always leave out the same brands.
  const checkNo = Math.floor(now / (TICK_MS * SWEEP_EVERY));
  const notes = tenants.map((): { resume: FamilyResume | null; had: boolean } => ({ resume: null, had: false }));
  if (family && tenants.length) {
    const from = checkNo % tenants.length;
    const order = [...tenants.keys()].map((k) => (k + from) % tenants.length);
    const byTurn = [...order.filter((i) => isFamilyTurn(tenants[i]!.id, now)), ...order.filter((i) => !isFamilyTurn(tenants[i]!.id, now))];
    const readFrom = clock();
    await mapLimit(byTurn, RESUME_READS, async (i) => {
      if (clock() - readFrom >= NOTE_READS_MS || opts.deadlineMs - clock() < MIN_LEFT_MS) return;
      notes[i] = await noteOf(tenants[i]!);
    });
  }
  const all = tenants.flatMap((t, i) => {
    const granted = tenantMayUse(t, "brand_search");
    const ownTurn = isFamilyTurn(t.id, now);
    const { resume, had } = notes[i] ?? { resume: null, had: false };
    const onTurn = family && ownTurn;
    const carried = family && !ownTurn && resume !== null;
    // Without brand_search, only the family, only on its turn (or its turn carried on).
    if (!granted && !onTurn && !carried) return [];
    // People kinds (voice chats) on the brand's own turn, whatever the family switch says.
    return [{ t, granted, onTurn, carried, resume, had, familyOnly: !granted, peopleNow: ownTurn }];
  });
  const offset = all.length ? checkNo % all.length : 0;
  const rotated = [...all.slice(offset), ...all.slice(0, offset)];
  // At most one turn carried on a check, the carried brands taking turns, and it runs after every
  // other brand with the time they leave: a carry never takes a check from another brand. The
  // others wait, their notes kept (a note lapses after NOTE_LIFE_MS). Brands on their own turn
  // still go first, since they get one turn in 6 hours.
  // In the brands' own order, so each check picks the next carried brand.
  const carried = all.filter((p) => p.carried);
  const pick = carried.length ? carried[checkNo % carried.length]! : null;
  const plans = rotated.map((p) => ({ ...p, turn: p.onTurn || p === pick }));
  const ordered = [
    ...plans.filter((p) => p.onTurn),
    // Brands checked as every check checks them, a carried one not picked among them when it has brand_search.
    ...plans.filter((p) => !p.onTurn && !p.turn && p.granted),
    ...plans.filter((p) => !p.onTurn && p.turn),
  ];

  // After a family turn: carry it on at a later check when time ran out (up to FAMILY_RESUMES in a
  // row), else take away any note. Never throws: a note not kept leaves the brand to its own turn.
  let gaveUp = 0;
  const afterTurn = async (p: (typeof ordered)[number], ranOut: boolean): Promise<boolean> => {
    const resumes = (p.resume?.resumes ?? 0) + 1;
    const again = ranOut && resumes <= FAMILY_RESUMES;
    if (ranOut && !again) gaveUp += 1;
    try {
      const store = storeOf(ctxOf(p.t));
      if (again) await store.setFamilyResume({ resumes, at: new Date(clock()).toISOString() });
      else if (p.had) await store.setFamilyResume(null);
      return again;
    } catch {
      return false;
    }
  };

  let started = 0;
  for (const p of ordered) {
    if (opts.deadlineMs - clock() < MIN_LEFT_MS) break;
    started += 1;
    const { t, turn, familyOnly, peopleNow } = p;
    const ctx = ctxOf(t);
    try {
      const c = await sweepBrand(ctx, { deadlineMs: opts.deadlineMs - MIN_LEFT_MS / 2, familyOnly, familyNow: turn, peopleNow }, { ...deps, store: storeOf(ctx) });
      result.swept += 1;
      result.indexed += c.indexed;
      result.removed += c.removed;
      result.failed += c.failed;
      // Carried on only when records of the family were left: other kinds are read every check
      // (for a brand with brand_search) or not at all (one without), whatever its turn.
      const familyLeft = c.leftKinds.some((k) => FAMILY_TURN_KINDS.has(k));
      const familyNext = turn ? await afterTurn(p, familyLeft) : false;
      if (c.partial || c.unread.length) result.unfinished.push({ tenantId: t.id, family: turn, reached: true, partial: c.partial, left: c.left, leftKinds: c.leftKinds, unread: c.unread, familyNext });
    } catch (err) {
      result.failed += 1;
      console.warn(`[search] check failed for ${t.id} (${t.region}): ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      // A check that failed isn't carried on: its note goes, so a brand that keeps failing waits for its turn.
      if (p.had) await afterTurn(p, false);
    }
  }
  // Time ran out before these: a family turn is carried on at a later check, the rest wait for the next anyway.
  const missed = ordered.slice(started);
  result.notReached = missed.length;
  const missedTurns = missed.filter((p) => p.turn);
  const next = await mapLimit(missedTurns, RESUME_READS, (p) => afterTurn(p, true));
  missedTurns.forEach((p, i) => result.unfinished.push({ tenantId: p.t.id, family: true, reached: false, partial: true, left: 0, leftKinds: [], unread: [], familyNext: next[i]! }));

  // Family turns that ran out of time before their family was done, or before they began.
  const ranOut = result.unfinished.filter((u) => u.family && (!u.reached || u.leftKinds.some((k) => FAMILY_TURN_KINDS.has(k))));
  if (ranOut.length) {
    const reached = ranOut.filter((u) => u.reached).length;
    const again = ranOut.filter((u) => u.familyNext).length;
    // Counts only: no brand, record or text.
    console.warn(
      JSON.stringify({
        severity: "WARNING",
        message: `[search] ${ranOut.length} family ${ranOut.length === 1 ? "turn" : "turns"} ran out of time (${ranOut.length - reached} not begun); ${again} carried on at a later check, ${gaveUp} left to their own turn`,
        event: "search_family_partial",
        code: "SEARCH_FAMILY_PARTIAL",
        partial: reached,
        notBegun: ranOut.length - reached,
        left: ranOut.reduce((n, u) => n + u.left, 0),
        carriedOn: again,
        leftToTurn: gaveUp,
      }),
    );
  }
  return result;
}
