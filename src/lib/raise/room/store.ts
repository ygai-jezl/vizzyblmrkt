import { createHash } from "node:crypto";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { RaiseDoc } from "@/lib/raise/docs/types";
import {
  RoomDocSchema,
  RoomViewsSchema,
  RoomViewsTriedSchema,
  carriedFrom,
  keepsPeople,
  starterItem,
  type RoomDoc,
  type RoomFile,
  type RoomOpened,
  type RoomViews,
  type RoomViewsTried,
} from "./types";

/**
 * The data room's store (RAISE_ROOM_ENABLED): the brand's one room doc, kind "room" in raise_docs,
 * read by its id (no index) and changed in a transaction. Deck lists and the deck count read kind
 * "deck" only, so a room never shows as a deck or counts toward the limit. Only through
 * forTenant(ctx).
 *
 * A change never writes what the schema wouldn't read back, never starts from empty when a kept room
 * doesn't read (that would lose its items), and writes nothing when it is refused.
 */

/** The brand's one room doc: its id from the brand, so it is never made twice. */
export function roomDocId(tenantId: string): string {
  return `rr_${createHash("sha256").update(`room|${tenantId}`).digest("hex").slice(0, 12)}`;
}

const repoOf = (ctx: TenantContext, db?: FirestoreLike) => forTenant(ctx, db).raiseDocs;

export type RoomState = Pick<RoomDoc, "kit" | "items" | "custom" | "updatedAt">;
type RoomBody = Omit<RoomState, "updatedAt">;

/** The brand's room, or null before anything was saved (or when what is kept doesn't read). */
export async function readRoom(ctx: TenantContext, db?: FirestoreLike): Promise<RoomState | null> {
  const p = RoomDocSchema.safeParse(await repoOf(ctx, db).getById(roomDocId(ctx.tenantId)));
  return p.success ? { kit: p.data.kit, items: p.data.items, custom: p.data.custom, updatedAt: p.data.updatedAt } : null;
}

/**
 * The brand's room as readRoom gives it, but telling a kept room that doesn't read ("unreadable")
 * from no room at all, so a reader can say so instead of showing an empty room.
 */
export async function readRoomChecked(ctx: TenantContext, db?: FirestoreLike): Promise<{ ok: true; room: RoomState | null } | { ok: false; error: "unreadable" }> {
  const raw = await repoOf(ctx, db).getById(roomDocId(ctx.tenantId));
  if (!raw) return { ok: true, room: null };
  const p = RoomDocSchema.safeParse(raw);
  return p.success ? { ok: true, room: { kit: p.data.kit, items: p.data.items, custom: p.data.custom, updatedAt: p.data.updatedAt } } : { ok: false, error: "unreadable" };
}

const empty = (): RoomBody => ({ kit: "investor", items: {}, custom: [] });

/** Why a change wrote nothing: refused by `change`, a kept room that doesn't read, or a result that wouldn't read back. */
export type RoomChangeError = "refused" | "unreadable" | "invalid";

class Stop extends Error {
  constructor(readonly why: RoomChangeError) {
    super(why);
  }
}

/** The next room as it would be kept, or a Stop when the schema wouldn't read it back. */
function checked(ctx: TenantContext, next: RoomBody, at: string): RoomState {
  const p = RoomDocSchema.safeParse({ id: roomDocId(ctx.tenantId), tenantId: ctx.tenantId, kind: "room", ...next, updatedAt: at });
  if (!p.success) throw new Stop("invalid");
  return { kit: p.data.kit, items: p.data.items, custom: p.data.custom, updatedAt: at };
}

/**
 * One change to the room in a transaction, making it the first time. `change` gets the room as it is
 * (empty before the first save) and returns the next one, or null to refuse. Nothing is written when
 * it refuses, when the kept room doesn't read, or when the result wouldn't read back.
 */
export async function changeRoom(ctx: TenantContext, change: (room: RoomBody) => RoomBody | null, at: string, db?: FirestoreLike): Promise<{ ok: true; room: RoomState } | { ok: false; error: RoomChangeError }> {
  let out: RoomState | null = null;
  try {
    await repoOf(ctx, db).upsert(
      roomDocId(ctx.tenantId),
      () => {
        const next = change(empty());
        if (!next) throw new Stop("refused");
        out = checked(ctx, next, at);
        return { kind: "room", kit: out.kit, items: out.items, custom: out.custom, updatedAt: at } as unknown as Omit<RaiseDoc, "id" | "tenantId">;
      },
      (current) => {
        const p = RoomDocSchema.safeParse(current);
        if (!p.success) throw new Stop("unreadable");
        const next = change({ kit: p.data.kit, items: p.data.items, custom: p.data.custom });
        if (!next) throw new Stop("refused");
        out = checked(ctx, next, at);
        return { kit: out.kit, items: out.items, custom: out.custom, updatedAt: at } as unknown as Partial<RaiseDoc>;
      },
    );
  } catch (e) {
    if (e instanceof Stop) return { ok: false, error: e.why };
    throw e;
  }
  return out ? { ok: true, room: out } : { ok: false, error: "refused" };
}

/** One picked file's check to record: the item, the connection and file it was about, and what the check found. */
export interface RoomCheckWrite {
  itemId: string;
  /** The connection it was read with: nothing is written when the file was picked again on another since. */
  connectionId: string;
  /** The file checked: nothing is written when the item's file changed since. */
  fileId: string;
  check: RoomFile["check"];
  /**
   * The read didn't learn everything from Drive (gone, no access, or the connection couldn't be used):
   * who can open the file, and what Drive last said, come from the check kept when this is written,
   * never from the copy the round read at its start.
   */
  carry?: boolean;
  /** Drive's name and edit date now, when the check read them. */
  name?: string;
  modifiedTime?: string | null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Picked files' checks, written in one transaction without changing who edited each item or when:
 * the items' `at` and `by` and the room's updatedAt stay, so a check never makes Vizzy's suggestion
 * stale or reads as a change someone made. A check whose item went, whose file was dropped or picked
 * again since (another file, or the same one on another connection), or that is older than the check
 * kept (a slow round finishing after Check again) is left out, so an older answer never replaces a
 * newer one. Writes nothing when there is no room, when nothing changed, or when the result wouldn't
 * read back. Gives how many items' checks it wrote.
 */
export async function recordRoomChecks(ctx: TenantContext, writes: readonly RoomCheckWrite[], db?: FirestoreLike): Promise<number> {
  if (!writes.length) return 0;
  let wrote = 0;
  try {
    await repoOf(ctx, db).upsert(
      roomDocId(ctx.tenantId),
      () => {
        throw new Stop("refused");
      },
      (current) => {
        wrote = 0;
        const p = RoomDocSchema.safeParse(current);
        if (!p.success) return null;
        const items = { ...p.data.items };
        const changed = new Set<string>();
        for (const w of writes) {
          const was = items[w.itemId];
          if (!was?.file || was.file.fileId !== w.fileId || was.file.connectionId !== w.connectionId) continue;
          if (Date.parse(w.check.at) < Date.parse(was.file.check.at)) continue;
          const check = w.carry ? { at: w.check.at, state: w.check.state, ...carriedFrom(was.file.check, w.check.state) } : w.check;
          const file: RoomFile = { ...was.file, check, ...(w.name !== undefined ? { name: w.name } : {}), ...(w.modifiedTime !== undefined ? { modifiedTime: w.modifiedTime } : {}) };
          if (same(file, was.file)) continue;
          items[w.itemId] = { ...was, file };
          changed.add(w.itemId);
        }
        if (!changed.size) return null;
        // Checked against the schema as kept, with the room's own updatedAt.
        if (!RoomDocSchema.safeParse({ ...p.data, items }).success) return null;
        wrote = changed.size;
        return { items } as unknown as Partial<RaiseDoc>;
      },
    );
  } catch (e) {
    if (e instanceof Stop) return 0;
    throw e;
  }
  return wrote;
}

/**
 * One item's Papermark check to record: the item, and what Papermark said (`views`), or that the check
 * couldn't finish (`tried`). Either names the link it was about.
 */
export type RoomViewsWrite = { itemId: string; views: RoomViews; tried?: never } | { itemId: string; tried: RoomViewsTried; views?: never };

const msOf = (at: string | undefined) => (at ? Date.parse(at) || 0 : 0);

/** Each write as the schema keeps it: a check that doesn't read becomes a failed try (the item's schema would drop it on read), and a try that doesn't read is left out. */
function asKept(writes: readonly RoomViewsWrite[]): RoomViewsWrite[] {
  const out: RoomViewsWrite[] = [];
  for (const w of writes) {
    const v = w.views ? RoomViewsSchema.safeParse(w.views) : null;
    if (v?.success) {
      out.push({ itemId: w.itemId, views: v.data });
      continue;
    }
    const t = RoomViewsTriedSchema.safeParse(w.views ? { at: w.views.at, link: w.views.link, state: "failed" } : w.tried);
    if (t.success) out.push({ itemId: w.itemId, tried: t.data });
  }
  return out;
}

/**
 * Papermark checks, written in one transaction without changing who edited each item or when, as
 * recordRoomChecks does for Drive. Each is written as the schema keeps it: a check that doesn't read
 * is kept as a failed try instead, so the item still goes behind the rest. A check is left out when
 * its item went, when the item is no longer a Papermark item or its link changed since, or when it is
 * older than the check kept. A check that finished drops a try that came before it; a try that
 * couldn't finish is kept beside the last check, never in its place, and is left out when a check of
 * the same link came after it. Writes nothing when there is no room, when nothing changed, or when
 * the result wouldn't read back. Gives how many items it wrote.
 */
export async function recordRoomViews(ctx: TenantContext, writes: readonly RoomViewsWrite[], db?: FirestoreLike): Promise<number> {
  return (await recordRoomViewsOn(ctx, writes, db)).length;
}

/**
 * As recordRoomViews, giving the writes it applied, one per item, as kept: a check that didn't read is
 * there as the failed try it was kept as, so only a check really written names anyone.
 */
export async function recordRoomViewsOn(ctx: TenantContext, writes: readonly RoomViewsWrite[], db?: FirestoreLike): Promise<RoomViewsWrite[]> {
  const ok = asKept(writes);
  if (!ok.length) return [];
  let wrote: RoomViewsWrite[] = [];
  try {
    await repoOf(ctx, db).upsert(
      roomDocId(ctx.tenantId),
      () => {
        throw new Stop("refused");
      },
      (current) => {
        wrote = [];
        const p = RoomDocSchema.safeParse(current);
        if (!p.success) return null;
        const items = { ...p.data.items };
        const changed = new Map<string, RoomViewsWrite>();
        for (const w of ok) {
          const was = items[w.itemId];
          const link = w.views ? w.views.link : w.tried.link;
          if (!was || was.where !== "papermark" || was.link !== link) continue;
          const checked = was.views && was.views.link === link ? msOf(was.views.at) : 0;
          const tried = was.viewsTried && was.viewsTried.link === link ? msOf(was.viewsTried.at) : 0;
          let next: typeof was;
          if (w.views) {
            if (msOf(w.views.at) < checked) continue;
            // A try after this check stays; one before it is done with.
            next = { ...was, views: w.views, viewsTried: tried > msOf(w.views.at) ? was.viewsTried : undefined };
          } else {
            if (msOf(w.tried.at) < Math.max(checked, tried)) continue;
            next = { ...was, viewsTried: w.tried };
          }
          if (same(next.views, was.views) && same(next.viewsTried, was.viewsTried)) continue;
          if (next.viewsTried === undefined) delete next.viewsTried;
          items[w.itemId] = next;
          changed.set(w.itemId, w);
        }
        if (!changed.size) return null;
        if (!RoomDocSchema.safeParse({ ...p.data, items }).success) return null;
        wrote = [...changed.values()];
        return { items } as unknown as Partial<RaiseDoc>;
      },
    );
  } catch (e) {
    if (e instanceof Stop) return [];
    throw e;
  }
  return wrote;
}

/**
 * A room that doesn't read still names the person being erased, and the write taking them off it
 * failed (or its items can't be written at all): the erase stops before they are deleted.
 */
export class RoomNamesErasedPerson extends Error {
  constructor(cause?: unknown) {
    super("raise room: a room that doesn't read still names the person being erased", cause === undefined ? undefined : { cause });
  }
}

/** A raw item's views, whatever it holds. */
const rawItemsOf = (current: unknown): Record<string, unknown> | null => {
  const raw = (current as { items?: unknown } | null)?.items;
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
};
const viewsOfRaw = (item: unknown): unknown => (item && typeof item === "object" ? (item as { views?: unknown }).views : undefined);

/**
 * A person's erase: their id comes off every item's last Papermark check, whatever any switch says,
 * and they are counted with anyone else. The link's totals stay (they never named anyone). Never changes an item's `at` or `by`, or the
 * room's `updatedAt`. Returns how many items changed; a write that fails throws, as
 * eraseRoomChatPerson's does, so the erase job fails before the person is deleted and runs again.
 * `only`: just these items (a round's own writes, for someone it couldn't read after writing them).
 *
 * What is kept is read as it is too. An item whose check doesn't read but names them is written as
 * the room reads, which drops that check. A room that doesn't read is written as it is, with the
 * check taken off each item whose check names them (nothing else in it is read or changed); only
 * when that write fails, or its items can't be written, does it throw RoomNamesErasedPerson.
 */
export async function eraseRoomViews(ctx: TenantContext, personId: string, db?: FirestoreLike, only?: readonly string[]): Promise<number> {
  let wrote = 0;
  let unreadable = false;
  const names = (v: unknown) => v !== undefined && JSON.stringify(v).includes(personId);
  const within = (id: string) => !only || only.includes(id);
  try {
    await repoOf(ctx, db).upsert(
      roomDocId(ctx.tenantId),
      () => {
        throw new Stop("refused");
      },
      (current) => {
        wrote = 0;
        unreadable = false;
        const rawItems = rawItemsOf(current);
        const p = RoomDocSchema.safeParse(current);
        if (!p.success) {
          const raw = (current as unknown as { items?: unknown }).items;
          if (!names(raw)) return null;
          unreadable = true;
          if (!rawItems) throw new RoomNamesErasedPerson();
          const items: Record<string, unknown> = { ...rawItems };
          for (const [id, item] of Object.entries(rawItems)) {
            if (!within(id) || !names(viewsOfRaw(item))) continue;
            const { views: _views, ...rest } = item as Record<string, unknown>;
            items[id] = rest;
            wrote++;
          }
          return wrote ? ({ items } as unknown as Partial<RaiseDoc>) : null;
        }
        const items = { ...p.data.items };
        for (const [id, was] of Object.entries(items)) {
          if (!within(id)) continue;
          const kept = !!was.views?.people.some((v) => v.person === personId);
          // Counted with everyone else, as a person no longer in People is when shown.
          if (kept && was.views) items[id] = { ...was, views: { ...was.views, people: was.views.people.filter((v) => v.person !== personId), others: was.views.others + 1 } };
          // A check that didn't read (left out as the room was read) may still name them: writing the item as read drops it.
          if (kept || names(viewsOfRaw(rawItems?.[id]))) wrote++;
        }
        return wrote ? ({ items } as unknown as Partial<RaiseDoc>) : null;
      },
    );
  } catch (e) {
    // No room at all: nothing to take them off.
    if (e instanceof Stop) return 0;
    if (e instanceof RoomNamesErasedPerson) throw e;
    if (unreadable) throw new RoomNamesErasedPerson(e);
    throw e;
  }
  return wrote;
}

/** What a check keeps about people, which clearing drops: who, how many others, and whether it asked, saw views that named no one, went on or missed times. */
const PEOPLE_KEYS = ["people", "others", "withPeople", "more", "untimed", "unnamed"] as const;

/**
 * With names from connected tools off (isRoomViewsPeopleEnabled false), as the Room tab is read: every
 * item's last Papermark check that keeps anything about people (keepsPeople), hidden items too, drops
 * it: the people, the count of anyone else, and whether it asked who opened it, saw views that named
 * no one, the list went on or some times weren't read. A check that doesn't read but keeps people is
 * dropped, as the room reads.
 * A room that doesn't read is written as it is, with that taken off each check that keeps it (nothing
 * else in it is read or changed). Papermark isn't called, and who edited each item, and when, stay.
 * Gives the room as kept after, or null when nothing kept people or the room doesn't read.
 */
export async function clearRoomViewsPeople(ctx: TenantContext, db?: FirestoreLike): Promise<RoomState | null> {
  let out: RoomState | null = null;
  try {
    await repoOf(ctx, db).upsert(
      roomDocId(ctx.tenantId),
      () => {
        throw new Stop("refused");
      },
      (current) => {
        out = null;
        const p = RoomDocSchema.safeParse(current);
        if (!p.success) {
          // As it is: each raw check that keeps people loses it, and keeps the rest.
          const rawItems = rawItemsOf(current);
          if (!rawItems) return null;
          const items: Record<string, unknown> = { ...rawItems };
          let cleared = 0;
          for (const [id, item] of Object.entries(rawItems)) {
            const v = viewsOfRaw(item);
            if (!keepsPeople(v)) continue;
            const rest = Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k]) => !(PEOPLE_KEYS as readonly string[]).includes(k)));
            items[id] = { ...(item as Record<string, unknown>), views: { ...rest, people: [], others: 0 } };
            cleared++;
          }
          return cleared ? ({ items } as unknown as Partial<RaiseDoc>) : null;
        }
        const rawItems = rawItemsOf(current);
        const items = { ...p.data.items };
        let changed = 0;
        for (const [id, was] of Object.entries(items)) {
          const v = was.views;
          // A check left out as the room was read that still keeps people: writing the item as read drops it.
          if (!v) {
            if (keepsPeople(viewsOfRaw(rawItems?.[id]))) changed++;
            continue;
          }
          if (!keepsPeople(v)) continue;
          items[id] = { ...was, views: { at: v.at, link: v.link, state: v.state, views: v.views, viewers: v.viewers, seconds: v.seconds, people: [], others: 0, ...(v.dataroom ? { dataroom: true } : {}) } };
          changed++;
        }
        if (!changed || !RoomDocSchema.safeParse({ ...p.data, items }).success) return null;
        out = { kit: p.data.kit, items, custom: p.data.custom, updatedAt: p.data.updatedAt };
        return { items } as unknown as Partial<RaiseDoc>;
      },
    );
  } catch (e) {
    if (e instanceof Stop) return null;
    throw e;
  }
  return out;
}

/**
 * The room as readRoom gives it, from the same one read, and whether any item's last Papermark check
 * as stored, read or not, in a room that reads or not, keeps anything about people (keepsPeople): the
 * Room tab clears them with personal data off.
 */
export async function readRoomForTab(ctx: TenantContext, db?: FirestoreLike): Promise<{ room: RoomState | null; keepsPeople: boolean }> {
  const raw = await repoOf(ctx, db).getById(roomDocId(ctx.tenantId));
  const p = RoomDocSchema.safeParse(raw);
  const room = p.success ? { kit: p.data.kit, items: p.data.items, custom: p.data.custom, updatedAt: p.data.updatedAt } : null;
  return { room, keepsPeople: Object.values(rawItemsOf(raw) ?? {}).some((i) => keepsPeople(viewsOfRaw(i))) };
}

/** What a person's export holds from the room: the items that name them, and whether every place that names them was read. */
export interface RoomOpenedExport {
  opened: RoomOpened[];
  /** False when the room names them somewhere no entry could be read from, so the export may miss some. */
  complete: boolean;
}

/**
 * For a person's export: each item whose last Papermark check as stored names them, whatever any
 * switch says and however the room reads, as eraseRoomViews finds them: hidden items, an item on no
 * list, a check that doesn't read or is about an old link, a link to one document inside a data room,
 * and a room that doesn't read, all included. Each entry that names them, by the item's name when
 * known (a starter item, or one the brand added), else its id, with that entry's own time and
 * seconds only, newest first. Not complete when the room names them where no entry can be read: its
 * items aren't a list of items, or a check names them without an entry that has a time.
 */
export async function roomOpenedFor(ctx: TenantContext, personId: string, db?: FirestoreLike): Promise<RoomOpenedExport> {
  const raw = (await repoOf(ctx, db).getById(roomDocId(ctx.tenantId))) as unknown as Record<string, unknown> | null;
  if (!raw) return { opened: [], complete: true };
  const names = (v: unknown) => v !== undefined && JSON.stringify(v).includes(personId);
  const rawItems = rawItemsOf(raw);
  if (!rawItems) return { opened: [], complete: !names(raw.items) };
  const custom = Array.isArray(raw.custom) ? (raw.custom as unknown[]) : [];
  const nameOf = (id: string): string => {
    const own = custom.find((c): c is { name: string } => !!c && typeof c === "object" && (c as { id?: unknown }).id === id && typeof (c as { name?: unknown }).name === "string");
    return starterItem(id)?.name ?? (own?.name || id);
  };
  const opened: RoomOpened[] = [];
  let complete = true;
  for (const [id, item] of Object.entries(rawItems)) {
    const views = viewsOfRaw(item);
    if (!names(views)) continue;
    const people = (views as { people?: unknown }).people;
    let found = 0;
    for (const e of Array.isArray(people) ? people : []) {
      if (!e || typeof e !== "object" || (e as { person?: unknown }).person !== personId) continue;
      const { at, seconds } = e as { at?: unknown; seconds?: unknown };
      if (typeof at !== "string") {
        complete = false;
        continue;
      }
      opened.push({ item: nameOf(id), at, seconds: typeof seconds === "number" && Number.isFinite(seconds) ? seconds : null });
      found++;
    }
    if (!found) complete = false;
  }
  return { opened: opened.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)), complete };
}
