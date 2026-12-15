import { createHash } from "node:crypto";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { RaiseDoc } from "@/lib/raise/docs/types";
import { RoomDocSchema, RoomViewsSchema, RoomViewsTriedSchema, carriedFrom, type RoomDoc, type RoomFile, type RoomViews, type RoomViewsTried } from "./types";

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

/**
 * Papermark checks, written in one transaction without changing who edited each item or when, as
 * recordRoomChecks does for Drive. A check is left out when it doesn't read as the schema keeps it,
 * when its item went, when the item is no longer a Papermark item or its link changed since, or when
 * it is older than the check kept. A check that finished drops a try that came before it; a try that
 * couldn't finish is kept beside the last check, never in its place, and is left out when a check of
 * the same link came after it. Writes nothing when there is no room, when nothing changed, or when
 * the result wouldn't read back. Gives how many items it wrote.
 */
export async function recordRoomViews(ctx: TenantContext, writes: readonly RoomViewsWrite[], db?: FirestoreLike): Promise<number> {
  // A check that doesn't read as kept is refused here: the item's schema would drop it on read.
  const ok = writes.filter((w) => (w.views ? RoomViewsSchema.safeParse(w.views).success : RoomViewsTriedSchema.safeParse(w.tried).success));
  if (!ok.length) return 0;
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
          changed.add(w.itemId);
        }
        if (!changed.size) return null;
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
 * A person's erase: their id comes off every item's last Papermark check, whatever any switch says.
 * The link's totals stay (they never named anyone). Never changes an item's `at` or `by`, or the
 * room's `updatedAt`. Returns how many items changed; a write that fails throws, as
 * eraseRoomChatPerson's does, so the erase job fails before the person is deleted and runs again.
 */
export async function eraseRoomViews(ctx: TenantContext, personId: string, db?: FirestoreLike): Promise<number> {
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
        for (const [id, was] of Object.entries(items)) {
          if (!was?.views?.people.some((v) => v.person === personId)) continue;
          items[id] = { ...was, views: { ...was.views, people: was.views.people.filter((v) => v.person !== personId) } };
          wrote++;
        }
        return wrote ? ({ items } as unknown as Partial<RaiseDoc>) : null;
      },
    );
  } catch (e) {
    // No room at all: nothing to take them off.
    if (e instanceof Stop) return 0;
    throw e;
  }
  return wrote;
}
