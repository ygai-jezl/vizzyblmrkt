import { after } from "next/server";
import { readByUse, type UseDeps, type UseResult } from "@/lib/connectors/byUse";
import type { ServiceDeps } from "@/lib/connectors/service";
import { forTenant, isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isRoomViewsEnabled, isRoomViewsPeopleEnabled } from "./flags";
import { readRoom, recordRoomViews, type RoomState, type RoomViewsWrite } from "./store";
import { ROOM_LIMITS as L, ROOM_PERSON_ID, type RoomItemState, type RoomViewer, type RoomViews } from "./types";

/**
 * Who opened the room's Papermark links (isRoomViewsEnabled): on Check again, and in the background
 * when the Room tab opens, for up to 3 Papermark items not checked for an hour, oldest first. Each
 * check reads the brand's Papermark connection through the room.views use (readByUse, ADR-0019), so
 * only a connection members and Vizzy may both read, and records what it found on the item without
 * changing who edited it or when (recordRoomViews). The tab, a person's page and Vizzy read the kept
 * check and never call Papermark.
 *
 * - An item is matched to a Papermark link by its exact address, from the links Papermark lists.
 * - Its totals (views, people, seconds over the link's whole life) are read for a document link; a
 *   data room link has none.
 * - With personal data on (isRoomViewsPeopleEnabled), who opened it: each view's email is matched to
 *   a person already in the brand on the server and dropped (src/lib/connectors/people.ts). What is
 *   kept is each person's id, last time, views and the seconds on their latest view. Anyone else is
 *   counted. Off, people are never asked for, and a check clears any kept before.
 * - A read that fails (Papermark refused, slow, or our limits) records nothing, so the next round
 *   tries again. With room views off nothing is called or written.
 *
 * 3 a round, not Drive's 10: a Papermark item costs a few calls for its totals and up to 10 more to
 * time who opened it, and Papermark allows 60 calls a minute.
 */

/** A check older than this is checked again when the Room tab opens. */
export const ROOM_VIEWS_STALE_MS = 3_600_000;
/** The most items one round checks. */
export const ROOM_VIEWS_BATCH = 3;
/** Background rounds per brand: a few a minute when several people open the tab at once, and a cap an hour. */
export const ROOM_VIEWS_LIMIT: RateLimitConfig = { prefix: "raise_room_views", burstLimit: 3, hourlyLimit: 30 };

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

/** The shown Papermark items whose check is older than an hour, or about another link, oldest first, up to 3. */
export function staleViews(room: Pick<RoomState, "items"> | null, now: Date, max = ROOM_VIEWS_BATCH): string[] {
  if (!room) return [];
  const cutoff = now.getTime() - ROOM_VIEWS_STALE_MS;
  const checkedAt = (s: RoomItemState) => (s.views && s.views.link === s.link ? Date.parse(s.views.at) || 0 : 0);
  return Object.entries(room.items)
    .filter(([, s]) => !s.hidden && isPapermarkItem(s) && !(checkedAt(s) > cutoff))
    .sort(([, a], [, b]) => checkedAt(a) - checkedAt(b))
    .slice(0, max)
    .map(([id]) => id);
}

/** What a round did: checks written, items whose read failed (nothing recorded), and whether room views are off. */
export interface RoomViewsRound {
  recorded: number;
  failed: number;
  stopped: "off" | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/**
 * Each of the brand's people who opened a link, from the view rows (newest first): their views, last
 * time, and the seconds on their latest view. Rows that don't name a person id are left out.
 * Newest first, up to `max` (20).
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
      by.set(person, { person, at, views: 1, seconds });
      continue;
    }
    was.views += 1;
    // Rows come newest first, but a later row that is newer still takes over the time and seconds.
    if (Date.parse(at) > Date.parse(was.at)) {
      was.at = at;
      was.seconds = seconds;
    } else if (was.seconds === null && Date.parse(at) === Date.parse(was.at)) was.seconds = seconds;
  }
  return [...by.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, max);
}

/**
 * Check these Papermark items and record what each check found. Reads the links Papermark lists once
 * a round, then each item's totals, and with personal data on who opened it.
 */
export async function checkRoomViews(ctx: TenantContext, itemIds: readonly string[], deps: RoomViewsDeps = {}): Promise<RoomViewsRound> {
  const round: RoomViewsRound = { recorded: 0, failed: 0, stopped: null };
  if (!isRoomViewsEnabled()) return { ...round, stopped: "off" };
  const room = await readRoom(ctx, deps.db);
  if (!room) return round;
  const targets = itemIds
    .slice(0, ROOM_VIEWS_BATCH)
    .map((id) => [id, room.items[id]] as const)
    .filter((e): e is readonly [string, RoomItemState & { link: string }] => isPapermarkItem(e[1]));
  if (!targets.length) return round;
  const read = deps.read ?? readByUse;
  const useDeps: UseDeps = { ...deps.connectors, db: deps.db, job: "raise_room", ...(deps.now ? { now: deps.now() } : {}) };
  const people = isRoomViewsPeopleEnabled();
  const at = () => (deps.now?.() ?? new Date()).toISOString();
  const empty = (link: string, state: RoomViews["state"]): RoomViews => ({ at: at(), link, state, views: null, viewers: null, seconds: null, people: [], others: 0 });

  const listed = await read(ctx, "room.views", { measures: [], by: "link", period: "last_28_days", shape: "records", limit: 500 }, useDeps);
  const writes: RoomViewsWrite[] = [];
  if (!listed.reads.length) {
    // A read that failed records nothing; no connection that may be read says so on each item.
    if (listed.failed.length) return { ...round, failed: targets.length };
    for (const [itemId, s] of targets) writes.push({ itemId, views: empty(s.link, "no_connection") });
    round.recorded = await recordRoomViews(ctx, writes, deps.db);
    return round;
  }
  // Each listed address to its link, on the connection that listed it (the first that does).
  const byUrl = new Map<string, { link: string; target: string | null; connectionId: string }>();
  let more = false;
  for (const r of listed.reads) {
    more ||= r.more;
    for (const row of r.rows) {
      const url = str(row.keys.url);
      const link = str(row.keys.link);
      if (url && link && !byUrl.has(url)) byUrl.set(url, { link, target: str(row.keys.target), connectionId: r.connectionId });
    }
  }
  for (const [itemId, s] of targets) {
    const found = byUrl.get(s.link);
    if (!found) {
      // A list cut short may hold it further on: nothing is recorded until it can be told.
      if (more) round.failed += 1;
      else writes.push({ itemId, views: empty(s.link, "not_listed") });
      continue;
    }
    const one = { connectionIds: [found.connectionId], id: found.link };
    let totals: Pick<RoomViews, "views" | "viewers" | "seconds"> = { views: null, viewers: null, seconds: null };
    if (found.target !== "dataroom") {
      const t = await read(ctx, "room.views", { measures: ["pmLinkViews", "pmLinkViewers", "pmViewSeconds"], by: "link", period: "last_28_days", ...one }, useDeps);
      const row = t.reads[0]?.rows[0];
      if (!row) {
        round.failed += 1;
        continue;
      }
      totals = { views: num(row.m.pmLinkViews), viewers: num(row.m.pmLinkViewers), seconds: num(row.m.pmViewSeconds) };
    }
    let viewers: RoomViewer[] = [];
    let others = 0;
    if (people) {
      const v = await read(ctx, "room.views", { measures: [], by: "person", period: "last_28_days", shape: "events", personal: true, ...one }, useDeps);
      const r = v.reads[0];
      if (!r) {
        round.failed += 1;
        continue;
      }
      // Past the 20 kept, the brand's own people are counted with everyone else.
      const all = viewersOf(r.rows, Number.POSITIVE_INFINITY);
      viewers = all.slice(0, L.viewers);
      others = (r.unmatchedPeople ?? 0) + all.length - viewers.length;
    }
    writes.push({ itemId, views: { at: at(), link: s.link, state: "ok", ...totals, people: viewers, others } });
  }
  round.recorded = await recordRoomViews(ctx, writes, deps.db);
  return round;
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
 * When the Room tab opens: check up to 3 Papermark items not checked for an hour, after the response,
 * within the brand's limit on background rounds. Does nothing with room views off or nothing stale.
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
 * read now. Someone no longer in the brand (deleted, or never this brand's) is left out. Nothing is
 * read when no item lists anyone.
 */
export async function withViewerNames<V extends { items: Array<{ views: { people: Array<{ person: string; name?: string }> } | null }> }>(ctx: TenantContext, view: V, db?: FirestoreLike): Promise<V> {
  const ids = [...new Set(view.items.flatMap((i) => i.views?.people.map((p) => p.person) ?? []))].slice(0, MAX_NAMED);
  if (!ids.length) return view;
  const contacts = forTenant(ctx, db).contacts;
  const names = new Map<string, string>();
  await Promise.all(
    ids.map(async (id) => {
      const c = (await contacts.getById(id).catch(() => null)) as unknown as Record<string, unknown> | null;
      if (!c || c.status === "deleted") return;
      names.set(id, nameOf(c) ?? UNNAMED_PERSON);
    }),
  );
  return {
    ...view,
    items: view.items.map((i) => (i.views ? { ...i, views: { ...i.views, people: i.views.people.flatMap((p) => (names.has(p.person) ? [{ ...p, name: names.get(p.person)! }] : [])) } } : i)),
  };
}
