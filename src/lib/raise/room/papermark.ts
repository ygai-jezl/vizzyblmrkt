import { after } from "next/server";
import { readByUse, type UseDeps, type UseResult } from "@/lib/connectors/byUse";
import { LIVE_LIMITS } from "@/lib/connectors/manifest";
import { detailFailedNote } from "@/lib/connectors/mcp/hooks";
import { unnamedNote } from "@/lib/connectors/people";
import type { ServiceDeps } from "@/lib/connectors/service";
import { forTenant, isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isRoomViewsEnabled, isRoomViewsPeopleEnabled } from "./flags";
import { eraseRoomViews, readRoom, recordRoomViewsOn, type RoomState, type RoomViewsWrite } from "./store";
import { ROOM_LIMITS as L, ROOM_PERSON_ID, keepsPeople, papermarkRoomDocument, type RoomItemState, type RoomViewer, type RoomViews, type RoomViewsTriedState } from "./types";

/**
 * Who opened the room's Papermark links (isRoomViewsEnabled): on Check again, and in the background
 * when the Room tab opens, for up to 3 Papermark items (1 with personal data on) not checked or tried
 * for an hour, oldest first.
 * Each check reads the brand's Papermark connection through the room.views use (readByUse, ADR-0019),
 * so only a connection members and Vizzy may both read, and records what it found on the item without
 * changing who edited it or when (recordRoomViews). The tab, a person's page and Vizzy read the kept
 * check and never call Papermark.
 *
 * - An item is matched to a Papermark link by its address, both sides read the same way (the host in
 *   lower case without "www.", the path without a trailing slash, no query or hash), else by the id
 *   in a /view/<id> address (with or without more after it), from the links Papermark lists.
 * - A link to one document inside a data room (/view/<link>/d/<document>, papermarkRoomDocument) is
 *   never asked about: Papermark counts its views only for the data room's own link, so anyone who
 *   opened any document in the room would show under it. Its check says so (in_room) and keeps no
 *   totals and no one; it costs no call, so it doesn't take a place in a round, and a hidden one is
 *   checked too, so a check kept on it before loses its people.
 * - Its totals (views, people, seconds over the link's whole life) are read for a document link; a
 *   data room link has none (kept as `dataroom`), nor has a link Papermark answers item_not_found for.
 * - With personal data on (isRoomViewsPeopleEnabled), who opened it, from the link's newest 500 views:
 *   each view's email is matched to a person already in the brand on the server and dropped
 *   (src/lib/connectors/people.ts). What is kept is each person's id, last time and the seconds on
 *   their latest view, that the check asked (withPeople), and whether some views named no one
 *   (unnamed: a visitor who typed no email). Each is read again just before the write
 *   (anyone gone, or not read, is left out), and once more after it: anyone gone by then is erased
 *   from the room (eraseRoomViews, tried twice), so a person erased while the check ran is never kept;
 *   anyone whose read fails twice comes off only the items that round wrote. Showing the names erases
 *   anyone read as gone (withViewerNames). Anyone else is counted.
 *   Off, people are never asked for, a check clears any kept before, and the Room tab clears them on
 *   every item when it is read (clearRoomViewsPeople). A check made with personal data off is due
 *   again once it is on.
 * - A check that can't finish (Papermark refused, was slow or asked to slow down, or the link wasn't
 *   in a list Papermark cut short) keeps the last check and records the try with its time, so the
 *   next round goes by the later of the two and an item that keeps failing never holds up the rest.
 *   Our own limiter's busy is no fault of the item: the round stops and the item stays due, to go
 *   first next time. Our own lookup of who is in the brand failing (people_unavailable) comes after the
 *   Papermark reads were spent, so it keeps a try of its own that waits 10 minutes, not an hour: the
 *   item steps aside for a round, and the others get theirs. With room views off nothing is called or
 *   written.
 *
 * The budget, in requests (a read is 4 with Papermark's session, one more for each further page and
 * each view timed): the list is 4, an item's totals 4, and who opened it 4 more plus up to 10 timed,
 * so an item is 8 without people and 22 with them, the list included. A round checks 3 items without
 * people (about 16) and 1 with them (about 22), so a Check again straight after (about 22 more) still
 * fits in the 50 a minute the manifest allows. Lists of many pages can still pass it: our limiter's
 * busy on a read stops the round there and keeps no try, so the item stays due; busy on a timing call
 * keeps the check as untimed (some people show no time) and the round goes on. One background round
 * a brand a minute.
 */

/** A check older than this is checked again when the Room tab opens. */
export const ROOM_VIEWS_STALE_MS = 3_600_000;
/** How long a try that couldn't check who is in the brand waits, in place of the hour. */
export const ROOM_VIEWS_PEOPLE_WAIT_MS = 600_000;
/** The most items one round checks: 3, or 1 while it asks who opened each (personal data on), so a Check again still fits in the minute. */
export const ROOM_VIEWS_BATCH = 3;
export const ROOM_VIEWS_BATCH_PEOPLE = 1;
export const roomViewsBatch = (people: boolean) => (people ? ROOM_VIEWS_BATCH_PEOPLE : ROOM_VIEWS_BATCH);
/** Background rounds per brand: one a minute, however many people open the tab, and a cap an hour. */
export const ROOM_VIEWS_LIMIT: RateLimitConfig = { prefix: "raise_room_views", burstLimit: 1, hourlyLimit: 30 };

/** Answers that say to slow down (Papermark's limit, our own limiter's busy, or calls paused on the connection): a round stops at the first. */
const SLOW_DOWN: ReadonlySet<string> = new Set(["rate_limited", "busy", "paused"]);
/** Our own limiter: no fault of the item, so no try is kept and it stays due. */
const OUR_LIMIT = "busy";
/**
 * Our own lookup of who is in the brand failing: it comes after the round spent its Papermark reads,
 * so a try is kept, but it waits 10 minutes, not an hour (ROOM_VIEWS_PEOPLE_WAIT_MS): the item steps
 * aside for the next round and comes back soon.
 */
const PEOPLE_UNAVAILABLE = "people_unavailable";

export interface RoomViewsDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /** The connectors' transport, limits and log (tests pass a fake Papermark server's). */
  connectors?: Pick<ServiceDeps, "transport" | "limit" | "log">;
  /** The read by use (tests pass their own). */
  read?: typeof readByUse;
  /** Our own limit on background rounds (tests pass their own). */
  limited?: (ctx: TenantContext) => Promise<boolean>;
}

/** A Papermark item: where it lives is Papermark and it has a link. */
export const isPapermarkItem = (s: RoomItemState | undefined): s is RoomItemState & { link: string } => !!s && s.where === "papermark" && !!s.link;

/**
 * A link as matched, both the item's and Papermark's: the host in lower case without "www.", then the
 * path without a trailing slash; the scheme, query and hash left out. Null when it isn't a link.
 */
export function papermarkLinkKey(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (!u.hostname) return null;
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

/** The link id in a Papermark /view/<id> address (/view/<id>/d/<doc> too), on any host, or null. */
export function papermarkViewId(raw: string): string | null {
  try {
    const m = /^\/view\/([^/]+)(?:\/|$)/.exec(new URL(raw.trim()).pathname);
    return m ? decodeURIComponent(m[1]!) : null;
  } catch {
    return null;
  }
}

/**
 * The shown Papermark items not checked or tried for an hour (by the later of the two, for the link
 * the item has now; 10 minutes for a try that couldn't check who is in the brand), oldest first, up
 * to 3 (1 with personal data on). A check that doesn't match what
 * personal data says now is due at once (unless a try failed within the hour): off, one that still
 * keeps anything about people (keepsPeople), so the next round clears it; on, a check made without
 * asking who opened it. First, outside that count, each link to a document inside a data room whose
 * check doesn't say so yet, hidden ones too, so an old check on one loses its people: it costs no
 * call, and once it says so it is never due again.
 */
export function staleViews(room: Pick<RoomState, "items"> | null, now: Date, max?: number, people = isRoomViewsPeopleEnabled()): string[] {
  if (!room) return [];
  const cutoff = now.getTime() - ROOM_VIEWS_STALE_MS;
  const current = (s: RoomItemState) => (s.views && s.views.link === s.link ? s.views : null);
  const checkedAt = (s: RoomItemState) => Date.parse(current(s)?.at ?? "") || 0;
  // A try that couldn't check who is in the brand counts as made earlier, so it waits 10 minutes, not the hour.
  const triedAt = (s: RoomItemState) => {
    if (!s.viewsTried || s.viewsTried.link !== s.link) return 0;
    const at = Date.parse(s.viewsTried.at) || 0;
    return at && s.viewsTried.state === "people_unavailable" ? at - (ROOM_VIEWS_STALE_MS - ROOM_VIEWS_PEOPLE_WAIT_MS) : at;
  };
  const mismatched = (s: RoomItemState) => {
    const v = current(s);
    return !!v && (people ? v.state === "ok" && v.withPeople !== true : keepsPeople(v));
  };
  const since = (s: RoomItemState) => (mismatched(s) ? triedAt(s) : Math.max(checkedAt(s), triedAt(s)));
  const papermark = Object.entries(room.items).filter((e): e is [string, RoomItemState & { link: string }] => isPapermarkItem(e[1]));
  const inRoom = papermark.filter(([, s]) => papermarkRoomDocument(s.link) && current(s)?.state !== "in_room").map(([id]) => id);
  const due = papermark
    .filter(([, s]) => !s.hidden && !papermarkRoomDocument(s.link) && !(since(s) > cutoff))
    .sort(([, a], [, b]) => since(a) - since(b))
    .slice(0, max ?? roomViewsBatch(people))
    .map(([id]) => id);
  return [...inRoom, ...due];
}

/** An item whose check couldn't finish, and why: the connector's code for a failed read, or null. */
export interface RoomViewsFailure {
  itemId: string;
  state: RoomViewsTriedState;
  code: string | null;
}

/**
 * What a round did: checks and tries written, items whose check couldn't finish (with why), and
 * whether room views are off or the round stopped at an answer that said to slow down.
 */
export interface RoomViewsRound {
  recorded: number;
  failed: number;
  stopped: "off" | "slow_down" | null;
  failures: RoomViewsFailure[];
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/**
 * Each of the brand's people who opened a link, from the view rows (newest first): their last time
 * and the seconds on their latest view. Rows that don't name a person id are left out. Newest first,
 * up to `max` (20).
 */
export function viewersOf(rows: UseResult["reads"][number]["rows"], max: number = L.viewers): RoomViewer[] {
  const by = new Map<string, RoomViewer>();
  for (const row of rows) {
    const person = str(row.keys.person);
    const at = str(row.keys.viewedAt);
    if (!person || !ROOM_PERSON_ID.test(person) || !at || Number.isNaN(Date.parse(at))) continue;
    const was = by.get(person);
    const seconds = num(row.m.pmViewSeconds);
    if (!was) {
      by.set(person, { person, at, seconds });
      continue;
    }
    // Rows come newest first, but a later row that is newer still takes over the time and seconds.
    if (Date.parse(at) > Date.parse(was.at)) {
      was.at = at;
      was.seconds = seconds;
    } else if (was.seconds === null && Date.parse(at) === Date.parse(was.at)) was.seconds = seconds;
  }
  return [...by.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, max);
}

/** The person ids the checks name. */
const namedIn = (writes: readonly RoomViewsWrite[]) => [...new Set(writes.flatMap((w) => w.views?.people.map((p) => p.person) ?? []))];

/** Whether one of the brand's people is still here, read now: here, gone (no record, or deleted), or not read (the read failed twice). */
type Presence = "here" | "gone" | "unread";

/** Each of these ids read now, a read that fails tried once more. */
async function presenceOf(ctx: TenantContext, ids: readonly string[], db?: FirestoreLike): Promise<Map<string, Presence>> {
  const contacts = forTenant(ctx, db).contacts;
  const out = new Map<string, Presence>();
  await Promise.all(
    ids.map(async (id) => {
      const get = () => contacts.getById(id) as unknown as Promise<Record<string, unknown> | null>;
      let c: Record<string, unknown> | null;
      try {
        c = await get().catch(get);
      } catch {
        out.set(id, "unread");
        return;
      }
      out.set(id, c && c.status !== "deleted" ? "here" : "gone");
    }),
  );
  return out;
}

/**
 * Each person a check names, read again just before it is written: anyone gone from the brand or
 * deleted since (erased while the check ran), or not read, is left out and counted with everyone
 * else, so no one unconfirmed is kept.
 */
async function withoutGone(ctx: TenantContext, writes: RoomViewsWrite[], db?: FirestoreLike): Promise<RoomViewsWrite[]> {
  const ids = namedIn(writes);
  if (!ids.length) return writes;
  const seen = await presenceOf(ctx, ids, db);
  return writes.map((w) => {
    if (!w.views) return w;
    const people = w.views.people.filter((p) => seen.get(p.person) === "here");
    const gone = w.views.people.length - people.length;
    return gone ? { itemId: w.itemId, views: { ...w.views, people, others: w.views.others + gone } } : w;
  });
}

/**
 * Check these Papermark items and record what each check found. Reads the links Papermark lists once
 * a round, then each item's totals, and with personal data on who opened it.
 */
export async function checkRoomViews(ctx: TenantContext, itemIds: readonly string[], deps: RoomViewsDeps = {}): Promise<RoomViewsRound> {
  const round: RoomViewsRound = { recorded: 0, failed: 0, stopped: null, failures: [] };
  if (!isRoomViewsEnabled()) return { ...round, stopped: "off" };
  const room = await readRoom(ctx, deps.db);
  if (!room) return round;
  const people = isRoomViewsPeopleEnabled();
  const items = itemIds.map((id) => [id, room.items[id]] as const).filter((e): e is readonly [string, RoomItemState & { link: string }] => isPapermarkItem(e[1]));
  // A link to a document inside a data room is never asked about (papermarkRoomDocument), and takes no place in the round.
  const inRoom = items.filter(([, s]) => papermarkRoomDocument(s.link));
  const targets = items.filter(([, s]) => !papermarkRoomDocument(s.link)).slice(0, roomViewsBatch(people));
  if (!targets.length && !inRoom.length) return round;
  const read = deps.read ?? readByUse;
  const useDeps: UseDeps = { ...deps.connectors, db: deps.db, job: "raise_room", ...(deps.now ? { now: deps.now() } : {}) };
  const at = () => (deps.now?.() ?? new Date()).toISOString();
  const empty = (link: string, state: RoomViews["state"]): RoomViews => ({ at: at(), link, state, views: null, viewers: null, seconds: null, people: [], others: 0 });
  const writes: RoomViewsWrite[] = inRoom.map(([itemId, s]) => ({ itemId, views: empty(s.link, "in_room") }));
  /**
   * A check that couldn't finish: kept as a try beside the last check, but never for our own limiter's
   * busy, which leaves the item due to go first next time. Our lookup of who is in the brand failing
   * is kept as its own try, which waits 10 minutes. An answer that says to slow down ends the round.
   */
  const tried = (itemId: string, link: string, why: RoomViewsTriedState, code: string | null) => {
    const state: RoomViewsTriedState = code === PEOPLE_UNAVAILABLE ? "people_unavailable" : why;
    if (code !== OUR_LIMIT) writes.push({ itemId, tried: { at: at(), link, state } });
    round.failures.push({ itemId, state, code });
    round.failed += 1;
    if (code && SLOW_DOWN.has(code)) round.stopped = "slow_down";
  };
  const record = async () => {
    const kept = await withoutGone(ctx, writes, deps.db);
    const applied = await recordRoomViewsOn(ctx, kept, deps.db);
    round.recorded = applied.length;
    // Once more after the write: anyone erased between the read above and the commit comes off every
    // item in the room. Anyone whose read fails twice comes off only the checks this round wrote, as
    // nothing says they went: what an earlier check confirmed stays, a check kept as a try included.
    // An erase that fails is tried once more, then the round fails with it.
    const written = applied.filter((w) => w.views);
    const named = namedIn(written);
    if (named.length) {
      const seen = await presenceOf(ctx, named, deps.db);
      for (const id of named) {
        const p = seen.get(id);
        if (p === "here") continue;
        const only = p === "gone" ? undefined : written.filter((w) => w.views?.people.some((v) => v.person === id)).map((w) => w.itemId);
        await eraseRoomViews(ctx, id, deps.db, only).catch(() => eraseRoomViews(ctx, id, deps.db, only));
      }
    }
    return round;
  };
  if (!targets.length) return record();

  const listed = await read(ctx, "room.views", { measures: [], by: "link", period: "last_28_days", shape: "records", limit: LIVE_LIMITS.maxListRows }, useDeps);
  const slow = listed.failed.find((f) => SLOW_DOWN.has(f.code));
  if (!listed.reads.length || slow) {
    // A list that failed, or one that said to slow down, is a try for every item (none for our own
    // limiter's busy); no connection that may be read says so on each item.
    const failed = slow ?? listed.failed[0];
    for (const [itemId, s] of targets) {
      if (failed) tried(itemId, s.link, "failed", failed.code);
      else writes.push({ itemId, views: empty(s.link, "no_connection") });
    }
    return record();
  }
  // Each listed address, and each link id, to its link, on the connection that listed it (the first that does).
  type Found = { link: string; target: string | null; connectionId: string };
  const byKey = new Map<string, Found>();
  const byId = new Map<string, Found>();
  let more = false;
  for (const r of listed.reads) {
    more ||= r.more;
    for (const row of r.rows) {
      const link = str(row.keys.link);
      if (!link) continue;
      const found: Found = { link, target: str(row.keys.target), connectionId: r.connectionId };
      const url = str(row.keys.url);
      const key = url ? papermarkLinkKey(url) : null;
      if (key && !byKey.has(key)) byKey.set(key, found);
      if (!byId.has(link)) byId.set(link, found);
    }
  }
  const find = (itemLink: string): Found | null => {
    const key = papermarkLinkKey(itemLink);
    const id = papermarkViewId(itemLink);
    return (key ? byKey.get(key) : undefined) ?? (id ? byId.get(id) : undefined) ?? null;
  };
  for (const [itemId, s] of targets) {
    if (round.stopped) break;
    const found = find(s.link);
    if (!found) {
      // Another connection that couldn't list may hold it, or a list cut short further on: it can't be told yet.
      if (listed.failed.length) tried(itemId, s.link, "failed", listed.failed[0]!.code);
      else if (more) tried(itemId, s.link, "cut_short", null);
      else writes.push({ itemId, views: empty(s.link, "not_listed") });
      continue;
    }
    const one = { connectionIds: [found.connectionId], id: found.link };
    let totals: Pick<RoomViews, "views" | "viewers" | "seconds"> = { views: null, viewers: null, seconds: null };
    const dataroom = found.target?.toLowerCase() === "dataroom";
    if (!dataroom) {
      const t = await read(ctx, "room.views", { measures: ["pmLinkViews", "pmLinkViewers", "pmViewSeconds"], by: "link", period: "last_28_days", ...one }, useDeps);
      const row = t.reads[0]?.rows[0];
      const refused = t.reads.length ? null : (t.failed[0] ?? { code: null });
      // A link Papermark has no totals for (item_not_found) has none, as a data room link: not a failure.
      if (refused && refused.code !== "item_not_found") {
        tried(itemId, s.link, "failed", refused.code);
        continue;
      }
      if (row) totals = { views: num(row.m.pmLinkViews), viewers: num(row.m.pmLinkViewers), seconds: num(row.m.pmViewSeconds) };
    }
    let viewers: RoomViewer[] = [];
    let others = 0;
    let moreViews = false;
    let untimed = false;
    let unnamed = false;
    if (people) {
      const v = await read(ctx, "room.views", { measures: [], by: "person", period: "last_28_days", shape: "events", personal: true, limit: LIVE_LIMITS.maxListRows, ...one }, useDeps);
      const r = v.reads[0];
      if (!r) {
        tried(itemId, s.link, "failed", v.failed[0]?.code ?? null);
        continue;
      }
      // Past the 20 kept, the brand's own people are counted with everyone else.
      const all = viewersOf(r.rows, Number.POSITIVE_INFINITY);
      viewers = all.slice(0, L.viewers);
      others = (r.unmatchedPeople ?? 0) + all.length - viewers.length;
      moreViews = r.more;
      // A timing call that failed (our limiter's busy, say) leaves the rest untimed: the line says so.
      untimed = r.notes.includes(detailFailedNote(r.connector));
      // Views that named no one (a visitor who typed no email): only then would Require email help.
      unnamed = r.notes.includes(unnamedNote);
    }
    const flags = { ...(moreViews ? { more: true } : {}), ...(people ? { withPeople: true, unnamed } : {}), ...(untimed ? { untimed: true } : {}), ...(dataroom ? { dataroom: true } : {}) };
    writes.push({ itemId, views: { at: at(), link: s.link, state: "ok", ...totals, people: viewers, others, ...flags } });
  }
  return record();
}

/** Runs `task` after the response is sent, with Next's after(); outside a request it just runs. Never throws. */
function afterResponse(task: () => Promise<unknown>): void {
  const run = () => task().catch(() => undefined);
  try {
    after(run);
  } catch {
    void run();
  }
}

/**
 * When the Room tab opens: check up to 3 Papermark items (1 with personal data on) not checked or
 * tried for an hour, after the response, within the brand's limit on background rounds (one a
 * minute). Does nothing with room views off or nothing stale.
 */
export function checkViewsInBackground(ctx: TenantContext, room: Pick<RoomState, "items"> | null, deps: RoomViewsDeps & { schedule?: (task: () => Promise<unknown>) => void } = {}): void {
  if (!isRoomViewsEnabled()) return;
  const ids = staleViews(room, deps.now?.() ?? new Date());
  if (!ids.length) return;
  (deps.schedule ?? afterResponse)(async () => {
    const limited = deps.limited ?? ((c: TenantContext) => isRateLimited(`tenant:${c.tenantId}`, ROOM_VIEWS_LIMIT, { db: deps.db }));
    if (await limited(ctx).catch(() => true)) return;
    await checkRoomViews(ctx, ids, deps);
  });
}

/** The most people one view names: a room's items rarely share more, and each is one read. */
const MAX_NAMED = 200;

/** A contact's name as shown, or null when it has none. */
function nameOf(contact: Record<string, unknown> | null): string | null {
  if (!contact || contact.status === "deleted") return null;
  const part = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return [part(contact.firstName), part(contact.lastName)].filter(Boolean).join(" ") || null;
}

/** The words for one of the brand's people who has no name yet. */
export const UNNAMED_PERSON = "A person without a name";

/**
 * The room as shown, with each person who opened a Papermark link named from the brand's own people,
 * read now. Someone no longer in the brand (deleted, never this brand's, or not read) is left out and
 * counted with everyone else, so the line says how many aren't in People. Nothing is read when no
 * item lists anyone. Someone read as gone (no record, or deleted; not a read that failed) is also
 * erased from the room (eraseRoomViews), so a check that kept them after their erase doesn't keep
 * them for long; an erase that fails here waits for the next read.
 */
export async function withViewerNames<V extends { items: Array<{ views: { people: Array<{ person: string; name?: string }>; others?: number } | null }> }>(ctx: TenantContext, view: V, db?: FirestoreLike): Promise<V> {
  const ids = [...new Set(view.items.flatMap((i) => i.views?.people.map((p) => p.person) ?? []))].slice(0, MAX_NAMED);
  if (!ids.length) return view;
  const contacts = forTenant(ctx, db).contacts;
  const names = new Map<string, string>();
  const gone: string[] = [];
  await Promise.all(
    ids.map(async (id) => {
      let c: Record<string, unknown> | null;
      try {
        c = (await contacts.getById(id)) as unknown as Record<string, unknown> | null;
      } catch {
        return;
      }
      if (!c || c.status === "deleted") gone.push(id);
      else names.set(id, nameOf(c) ?? UNNAMED_PERSON);
    }),
  );
  for (const id of gone) await eraseRoomViews(ctx, id, db).catch(() => 0);
  return {
    ...view,
    items: view.items.map((i) => {
      if (!i.views) return i;
      const people = i.views.people.flatMap((p) => (names.has(p.person) ? [{ ...p, name: names.get(p.person)! }] : []));
      const gone = i.views.people.length - people.length;
      return { ...i, views: { ...i.views, people, ...(gone ? { others: (i.views.others ?? 0) + gone } : {}) } };
    }),
  };
}
