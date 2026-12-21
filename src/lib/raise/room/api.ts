import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { AdminGate } from "@/lib/connect/admin";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { DRIVE_FILE_ID, ownFilesConnections, pickedFileMeta, type DriveFileWhy } from "@/lib/connectors/files";
import { isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { DATA_CONNECTION_ID_RE } from "@/lib/types/dataConnection";
import { checkRoomFiles, checkStaleInBackground, roomFileOf, type RoomDriveDeps } from "./drive";
import { isRaiseRoomEnabled, isRaiseRoomVizzyEnabled, isRoomDriveEnabled, isRoomViewsEnabled, isRoomViewsPeopleEnabled } from "./flags";
import { checkRoomViews, checkViewsInBackground, isPapermarkItem, withViewerNames, type RoomViewsDeps, type RoomViewsFailure } from "./papermark";
import { changeRoom, clearRoomViewsPeople, readRoom, readRoomChecked, readRoomForTab, type RoomState } from "./store";
import { decideRoomSuggestion, openRoomSuggestions, type DecideRoomError, type WaitingRoomChange } from "./suggestions";
import { forgetRoomReview } from "./vizzy";
import {
  CUSTOM_ITEM_ID,
  ROOM_GROUPS,
  ROOM_ITEM_ID,
  ROOM_KITS,
  ROOM_LIMITS as L,
  ROOM_STATUSES,
  ROOM_WHERE,
  cleanRoomNote,
  cleanRoomText,
  roomLink,
  roomView,
  starterItem,
  type RoomItemState,
  type RoomView,
  type RoomWhere,
} from "./types";

/**
 * The data room's admin API (RAISE_ROOM_ENABLED), /api/admin/raise/room. Any member reads the room;
 * an admin changes it, for a brand with the Raise kit grant. The brand comes from the session, never
 * the body. A link is kept only when it is https; a note and an item's name lose email addresses
 * and links. When an item's "where it lives" is set, one log line, `raise_room_where`, says which
 * tool from the fixed list, never the link, so the team that runs this copy can see which file
 * connector to build first.
 *
 * Pick from Drive (isRoomDriveEnabled): `pick` takes a file id from Google's Picker, on a Google
 * Drive and Slides connection the admin signed in to, asks Drive for the file and keeps what Drive
 * said, never what the browser sent. The item's link becomes the file's link and where it lives
 * Google Drive; its status stays. `check` checks an item's file again. Pasting another link, or
 * setting where it lives to another tool, drops the file; clearing where it lives keeps it.
 *
 * Who opened the room's Papermark links (isRoomViewsEnabled): `views` checks a Papermark item again
 * now, and opening the tab checks those not checked for an hour (src/lib/raise/room/papermark.ts).
 * People who opened one are named from the brand's own people as the room is sent. Another link,
 * another place, clearing where it lives, or picking a file from Drive drops the last check and try.
 */

export type ApiResult = { status: number; body: unknown };
export const ROOM_LIMIT: RateLimitConfig = { prefix: "raise_room", burstLimit: 60, hourlyLimit: 600 };

const ItemId = z.string().regex(ROOM_ITEM_ID);
const Body = z.discriminatedUnion("op", [
  z.object({ op: z.literal("kit"), kit: z.enum(ROOM_KITS) }).strict(),
  z
    .object({
      op: z.literal("item"),
      id: ItemId,
      status: z.enum(ROOM_STATUSES).optional(),
      /** "" clears it. */
      link: z.string().max(L.link + 100).optional(),
      /** null clears it. */
      where: z.enum(ROOM_WHERE).nullable().optional(),
      /** "" clears it. */
      note: z.string().max(L.note * 2).optional(),
    })
    .strict(),
  z.object({ op: z.literal("hide"), id: ItemId }).strict(),
  z.object({ op: z.literal("show"), id: ItemId }).strict(),
  z.object({ op: z.literal("add"), name: z.string().trim().min(1).max(L.name * 2), group: z.enum(ROOM_GROUPS), hint: z.string().max(L.hint * 2).optional() }).strict(),
  z.object({ op: z.literal("remove"), id: z.string().regex(CUSTOM_ITEM_ID) }).strict(),
  /** Vizzy's suggestion for an item (RAISE_ROOM_VIZZY_ENABLED): confirm it, or dismiss it. */
  z.object({ op: z.literal("suggestion"), id: z.string().min(1).max(128), decision: z.enum(["confirm", "dismiss"]) }).strict(),
  /** A file picked in Google's Picker for an item (isRoomDriveEnabled): only its id and the connection; the rest comes from Drive. */
  z.object({ op: z.literal("pick"), id: ItemId, connectionId: z.string().regex(DATA_CONNECTION_ID_RE), fileId: z.string().regex(DRIVE_FILE_ID) }).strict(),
  /** Check an item's picked file again (isRoomDriveEnabled). */
  z.object({ op: z.literal("check"), id: ItemId }).strict(),
  /** Check who opened a Papermark item's link again (isRoomViewsEnabled). */
  z.object({ op: z.literal("views"), id: ItemId }).strict(),
]);

export interface RoomDeps extends Omit<RoomDriveDeps, "db" | "now">, Pick<RoomViewsDeps, "connectors" | "read"> {
  db?: FirestoreLike;
  now?: () => Date;
  /** Runs the background check after the response (tests pass their own). */
  schedule?: (task: () => Promise<unknown>) => void;
  /** The Raise kit grant (tests pass their own). */
  granted?: (ctx: TenantContext) => Promise<boolean>;
  log?: RoomLog;
  /** Review's count, forgotten after a suggestion is decided (tests pass their own). */
  forget?: (tenantId: string) => void;
}

export type RoomLog = (line: Record<string, unknown>) => void;

/** One line for the team that runs this copy: which tool a room item lives in, from the fixed list. Never the link. */
export function logRoomWhere(where: RoomWhere, log: RoomLog = (l) => console.info(JSON.stringify(l))): void {
  log({ severity: "INFO", message: "[raise] where a data room file lives", event: "raise_room_where", where });
}

/** The room API's gate, in the board's order: the switch (off = 404), same origin, a session (401), then admin for a change (403). */
export async function roomAdmin(req: Request, opts: { mutate: boolean }): Promise<AdminGate> {
  const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
  if (!isRaiseRoomEnabled()) return { ok: false, response: json(404, { error: "not_found" }) };
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: json(401, { error: "unauthorized" }) };
  if (opts.mutate && ctx.role !== "admin") return { ok: false, response: json(403, { error: "forbidden" }) };
  return { ok: true, ctx };
}

const hasKit = (ctx: TenantContext, deps: RoomDeps) => (deps.granted ?? ((c) => brandCanUse(c, "raise_kit")))(ctx).catch(() => false);
const NOT_INCLUDED: ApiResult = { status: 403, body: { error: "not_included" } };

export interface RoomRead {
  room: RoomView;
  granted: boolean;
  /** Vizzy's suggestions waiting for an admin, one per item (RAISE_ROOM_VIZZY_ENABLED, with the grant). */
  suggestions?: WaitingRoomChange[];
}

/** Vizzy's suggestions waiting, only with the switch on and the grant; none when they can't be read. */
async function waitingFor(ctx: TenantContext, granted: boolean, deps: RoomDeps): Promise<Pick<RoomRead, "suggestions">> {
  if (!granted || !isRaiseRoomVizzyEnabled()) return {};
  return { suggestions: await openRoomSuggestions(ctx, { db: deps.db, now: deps.now }).catch(() => []) };
}

/** The room as the tab shows it: a picked file's name and check only with Drive on, a Papermark item's check only with room views on. */
export const roomTabView = (room: RoomState | null): RoomView => roomView(room, undefined, { files: isRoomDriveEnabled(), views: isRoomViewsEnabled(), people: isRoomViewsPeopleEnabled() });

/** The tab's room with the people who opened a Papermark link named from the brand's own people, hidden items too, in one read. */
async function tabView(ctx: TenantContext, room: RoomState | null, deps: RoomDeps): Promise<RoomView> {
  const v = roomTabView(room);
  const named = await withViewerNames(ctx, { items: [...v.items, ...v.hidden] }, deps.db);
  return { ...v, items: named.items.slice(0, v.items.length), hidden: named.items.slice(v.items.length) };
}

/**
 * The room as the tab shows it, whether the brand's plan includes the Raise kit, and Vizzy's
 * suggestions waiting. `checkFiles`: the Room tab is opening, so picked files not checked for 6 hours
 * are checked after the response (with the grant and Drive on). With names from connected tools off,
 * anything a Papermark check keeps about people (keepsPeople, a check that doesn't read included)
 * comes off every item first, hidden ones too, without calling Papermark (clearRoomViewsPeople).
 */
export async function roomRead(ctx: TenantContext, deps: RoomDeps & { checkFiles?: boolean } = {}): Promise<ApiResult> {
  const [read, granted] = await Promise.all([readRoomForTab(ctx, deps.db), hasKit(ctx, deps)]);
  let room = read.room;
  if (!isRoomViewsPeopleEnabled() && read.keepsPeople) room = (await clearRoomViewsPeople(ctx, deps.db).catch(() => null)) ?? room;
  if (deps.checkFiles && granted) {
    checkStaleInBackground(ctx, room, deps);
    checkViewsInBackground(ctx, room, viewsDeps(deps));
  }
  return { status: 200, body: { room: await tabView(ctx, room, deps), granted, ...(await waitingFor(ctx, granted, deps)) } satisfies RoomRead };
}

/** What a file Drive couldn't read means for a pick or Check again. */
const DRIVE_REFUSED: Record<DriveFileWhy, ApiResult> = {
  gone: { status: 409, body: { error: "file_gone" } },
  no_access: { status: 409, body: { error: "file_no_access" } },
  paused: { status: 409, body: { error: "drive_paused" } },
  disconnected: { status: 409, body: { error: "drive_disconnected" } },
  signin_ended: { status: 409, body: { error: "drive_signin_ended" } },
  vault_unconfigured: { status: 503, body: { error: "drive_vault_unconfigured" } },
  signin_unconfigured: { status: 503, body: { error: "drive_signin_unconfigured" } },
  held: { status: 503, body: { error: "drive_held" } },
  later: { status: 503, body: { error: "drive_later" } },
  busy: { status: 503, body: { error: "drive_later" } },
  off: { status: 404, body: { error: "not_found" } },
  bad_file: { status: 400, body: { error: "invalid_input" } },
};

/** Papermark's settings for a check (the connectors' transport, limits and log, or a read of its own), with the room's store. */
const viewsDeps = (deps: RoomDeps): RoomViewsDeps => ({ db: deps.db, now: deps.now, connectors: deps.connectors, read: deps.read, limited: deps.limited, schedule: deps.schedule } as RoomViewsDeps);

/** Drive's connector settings for a call (the connectors' transport, limits and log), with the room's store. */
const driveDeps = (deps: RoomDeps): RoomDriveDeps => ({ db: deps.db, now: deps.now, drive: deps.drive, limited: deps.limited });

const DECIDE_STATUS: Record<DecideRoomError, number> = { not_found: 404, suggestion_stale: 409, suggestion_gone: 409, room_unreadable: 409, no_user: 403 };

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const newCustomId = () => `ri_${[...randomBytes(8)].map((b) => ALPHABET[b % ALPHABET.length]).join("")}`;

const knownItem = (id: string, custom: readonly { id: string }[]) => !!starterItem(id) || custom.some((c) => c.id === id);

/** An item's state with nothing in it dropped (Missing is the start, so it isn't kept), so an emptied item reads as untouched again. */
function tidy(s: RoomItemState): RoomItemState | null {
  const { at, by, ...rest } = s;
  const kept = Object.fromEntries(Object.entries(rest).filter(([k, v]) => v !== undefined && v !== "" && v !== false && !(k === "status" && v === "missing")));
  return Object.keys(kept).length ? ({ ...kept, at, ...(by ? { by } : {}) } as RoomItemState) : null;
}

/** One change from the Room tab: the kit, an item's status, link, where it lives or note, hide or show one, add or remove the brand's own item. Admins only. */
export async function roomAdminChange(ctx: TenantContext, raw: unknown, deps: RoomDeps = {}): Promise<ApiResult> {
  if (ctx.role !== "admin") return { status: 403, body: { error: "forbidden" } };
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return { status: 400, body: { error: "invalid_input" } };
  const body = parsed.data;
  // Vizzy's suggestions are gone with their switch off: the op is as unknown as the item would be.
  if (body.op === "suggestion" && !isRaiseRoomVizzyEnabled()) return { status: 404, body: { error: "not_found" } };
  // Pick from Drive and Check again are gone with Drive off.
  if ((body.op === "pick" || body.op === "check") && !isRoomDriveEnabled()) return { status: 404, body: { error: "not_found" } };
  // Check who opened it again is gone with room views off.
  if (body.op === "views" && !isRoomViewsEnabled()) return { status: 404, body: { error: "not_found" } };
  if (!(await hasKit(ctx, deps))) return NOT_INCLUDED;
  if (await isRateLimited(`tenant:${ctx.tenantId}`, ROOM_LIMIT, { db: deps.db })) return { status: 429, body: { error: "rate_limited" } };
  if (body.op === "suggestion") {
    const r = await decideRoomSuggestion(ctx, body.id, body.decision, { db: deps.db, now: deps.now });
    // A row in Review went (decided, or set aside as stale or out of time): its count is read again.
    if (r.ok || r.error === "suggestion_stale" || r.error === "suggestion_gone") forgetRoomReview(ctx, deps.forget);
    if (!r.ok) {
      // The room as it is now comes back with a refusal too, so the tab shows what changed it.
      // A room that doesn't read sends none, so the tab keeps what it shows rather than an empty room.
      const now = await readRoomChecked(ctx, deps.db).catch(() => null);
      const room = now?.ok ? { room: await tabView(ctx, now.room, deps), granted: true } : {};
      return { status: DECIDE_STATUS[r.error], body: { error: r.error, ...room, ...(await waitingFor(ctx, true, deps)) } };
    }
    return { status: 200, body: { room: await tabView(ctx, r.room, deps), granted: true, ...(await waitingFor(ctx, true, deps)) } satisfies RoomRead };
  }
  if (body.op === "pick") return pickFile(ctx, body, deps);
  if (body.op === "check") return checkAgain(ctx, body.id, deps);
  if (body.op === "views") return checkViewsAgain(ctx, body.id, deps);

  // Check what the words allow before the write, so a refused link or an empty name writes nothing.
  let link: string | undefined;
  if (body.op === "item" && body.link !== undefined && body.link.trim() !== "") {
    const ok = roomLink(body.link);
    if (!ok) return { status: 400, body: { error: "bad_link" } };
    link = ok;
  }
  const name = body.op === "add" ? cleanRoomText(body.name, L.name) : "";
  if (body.op === "add" && !name) return { status: 400, body: { error: "invalid_input" } };

  const at = (deps.now?.() ?? new Date()).toISOString();
  const by = ctx.userId ?? undefined;
  let error: string | null = null;
  const refuse = (why: string): null => {
    error = why;
    return null;
  };
  let whereWas: RoomWhere | undefined;
  // The same list again changes nothing: answer with the room as it is.
  if (body.op === "kit" && ((await readRoom(ctx, deps.db))?.kit ?? roomView(null).kit) === body.kit) return roomRead(ctx, deps);
  const changed = await changeRoom(
    ctx,
    (r) => {
      switch (body.op) {
        case "kit":
          return { ...r, kit: body.kit };
        case "item": {
          if (!knownItem(body.id, r.custom)) return refuse("not_found");
          const was = r.items[body.id] ?? { at };
          whereWas = was.where;
          // Another link, or another tool, drops the picked file: what it says would no longer be about
          // the link. Only clearing where it lives keeps it, with its link, its checks and the investor
          // page's trash rule.
          const dropFile = !!was.file && ((body.link !== undefined && (link ?? "") !== (was.link ?? "")) || (!!body.where && body.where !== "google_drive"));
          // The same for the last Papermark check and try, and clearing where it lives drops them too:
          // who opened a link is kept only while the item is that Papermark link.
          const dropViews = (!!was.views || !!was.viewsTried) && ((body.link !== undefined && (link ?? "") !== (was.link ?? "")) || (body.where !== undefined && body.where !== "papermark"));
          const next: RoomItemState = {
            ...was,
            ...(dropFile ? { file: undefined } : {}),
            ...(dropViews ? { views: undefined, viewsTried: undefined } : {}),
            ...(body.status ? { status: body.status } : {}),
            ...(body.link !== undefined ? { link: link ?? "" } : {}),
            ...(body.where !== undefined ? { where: body.where ?? undefined } : {}),
            ...(body.note !== undefined ? { note: cleanRoomNote(body.note) } : {}),
            at,
            ...(by ? { by } : {}),
          };
          const kept = tidy(next);
          const items = { ...r.items };
          if (kept) items[body.id] = kept;
          else delete items[body.id];
          return { ...r, items };
        }
        case "hide":
        case "show": {
          if (!knownItem(body.id, r.custom)) return refuse("not_found");
          const kept = tidy({ ...(r.items[body.id] ?? { at }), hidden: body.op === "hide", at, ...(by ? { by } : {}) });
          const items = { ...r.items };
          if (kept) items[body.id] = kept;
          else delete items[body.id];
          return { ...r, items };
        }
        case "add": {
          if (r.custom.length >= L.custom || Object.keys(r.items).length >= L.items) return refuse("room_full");
          const hint = body.hint ? cleanRoomText(body.hint, L.hint) : "";
          return { ...r, custom: [...r.custom, { id: newCustomId(), name, group: body.group, ...(hint ? { hint } : {}), at }] };
        }
        case "remove": {
          if (!r.custom.some((c) => c.id === body.id)) return refuse("not_found");
          const { [body.id]: _gone, ...items } = r.items;
          return { ...r, custom: r.custom.filter((c) => c.id !== body.id), items };
        }
      }
    },
    at,
    deps.db,
  );
  if (error) return { status: error === "not_found" ? 404 : 409, body: { error } };
  if (!changed.ok) {
    // A kept room that doesn't read is left as it is, never started again from empty.
    if (changed.error === "unreadable") return { status: 409, body: { error: "room_unreadable" } };
    return { status: 400, body: { error: "invalid_input" } };
  }
  if (body.op === "item" && body.where && body.where !== whereWas) logRoomWhere(body.where, deps.log);
  return { status: 200, body: { room: await tabView(ctx, changed.room, deps), granted: true, ...(await waitingFor(ctx, true, deps)) } satisfies RoomRead };
}

/**
 * A file picked in Google's Picker, for one item: only on a connection this admin signed in to. The
 * server asks Drive for the file and keeps what Drive said (its name, kind, link and edit date, and
 * the first check), never what the browser sent. The item's link becomes Drive's link for the file,
 * where it lives Google Drive, and its status stays as it was.
 */
async function pickFile(ctx: TenantContext, body: { id: string; connectionId: string; fileId: string }, deps: RoomDeps): Promise<ApiResult> {
  const uid = ctx.userId ?? "";
  const own = await ownFilesConnections(ctx, uid, { db: deps.db });
  if (!own.some((c) => c.id === body.connectionId)) return { status: 403, body: { error: "not_signer" } };
  const known = await readRoomChecked(ctx, deps.db);
  if (!known.ok) return { status: 409, body: { error: "room_unreadable" } };
  if (!knownItem(body.id, known.room?.custom ?? [])) return { status: 404, body: { error: "not_found" } };
  const now = deps.now?.() ?? new Date();
  const read = await pickedFileMeta(ctx, body.connectionId, body.fileId, uid, { ...deps.drive, db: deps.db, now });
  if (!read.ok) return DRIVE_REFUSED[read.why];
  const link = read.file.webViewLink ? roomLink(read.file.webViewLink) : null;
  if (!link) return { status: 409, body: { error: "file_no_link" } };
  const at = now.toISOString();
  const file = roomFileOf(body.connectionId, read.file, at);
  let whereWas: RoomWhere | undefined;
  let missing = false;
  const changed = await changeRoom(
    ctx,
    (r) => {
      if (!knownItem(body.id, r.custom)) {
        missing = true;
        return null;
      }
      const was = r.items[body.id] ?? { at };
      whereWas = was.where;
      // A Drive item is no Papermark link: its last Papermark check and try go with the old link.
      const items = { ...r.items, [body.id]: { ...was, link, where: "google_drive" as const, file, views: undefined, viewsTried: undefined, at, ...(uid ? { by: uid } : {}) } };
      return { ...r, items };
    },
    at,
    deps.db,
  );
  if (missing) return { status: 404, body: { error: "not_found" } };
  if (!changed.ok) return changed.error === "unreadable" ? { status: 409, body: { error: "room_unreadable" } } : { status: 400, body: { error: "invalid_input" } };
  if (whereWas !== "google_drive") logRoomWhere("google_drive", deps.log);
  return { status: 200, body: { room: await tabView(ctx, changed.room, deps), granted: true, ...(await waitingFor(ctx, true, deps)) } satisfies RoomRead };
}

/** Check one item's picked file again, now: any admin, on the connection it was picked with. */
async function checkAgain(ctx: TenantContext, itemId: string, deps: RoomDeps): Promise<ApiResult> {
  const room = await readRoomChecked(ctx, deps.db);
  if (!room.ok) return { status: 409, body: { error: "room_unreadable" } };
  if (!room.room?.items[itemId]?.file) return { status: 409, body: { error: "no_file" } };
  const round = await checkRoomFiles(ctx, [itemId], ctx.userId ?? "", driveDeps(deps));
  if (round.stopped === "off") return { status: 404, body: { error: "not_found" } };
  if (round.stopped === "vault_unconfigured" || round.stopped === "signin_unconfigured") return DRIVE_REFUSED[round.stopped];
  if (round.held) return DRIVE_REFUSED.held;
  if (round.stopped === "busy" || round.later) return DRIVE_REFUSED.later;
  return roomRead(ctx, deps);
}

/**
 * Answers that say to slow down, and answers too slow or lost on the way, for Check again. An address
 * our own check refuses (address_private) was a network failure before it had its own code, so it keeps
 * that answer here.
 */
const VIEWS_LATER: ReadonlySet<string> = new Set(["rate_limited", "busy"]);
const VIEWS_SLOW: ReadonlySet<string> = new Set(["timeout", "network", "address_private"]);

/** What a Papermark check that couldn't finish says on Check again: what happened, never a provider's own words. */
export function viewsRefusal(f: Pick<RoomViewsFailure, "state" | "code">): ApiResult {
  if (f.state === "cut_short") return { status: 409, body: { error: "views_cut_short" } };
  const code = f.code ?? "";
  if (VIEWS_LATER.has(code)) return { status: 503, body: { error: "views_later" } };
  if (VIEWS_SLOW.has(code)) return { status: 503, body: { error: "views_slow" } };
  if (code === "paused") return { status: 409, body: { error: "views_paused" } };
  if (code === "people_unavailable") return { status: 503, body: { error: "views_people" } };
  return { status: 502, body: { error: "views_failed" } };
}

/**
 * Check who opened one Papermark item's link again, now: any admin. A check that couldn't finish says
 * why, with the room as it is now, so the tab shows the try it kept under the item (none when the room
 * doesn't read, so the tab keeps what it shows).
 */
async function checkViewsAgain(ctx: TenantContext, itemId: string, deps: RoomDeps): Promise<ApiResult> {
  const room = await readRoomChecked(ctx, deps.db);
  if (!room.ok) return { status: 409, body: { error: "room_unreadable" } };
  if (!isPapermarkItem(room.room?.items[itemId])) return { status: 409, body: { error: "no_papermark_link" } };
  const round = await checkRoomViews(ctx, [itemId], viewsDeps(deps));
  if (round.stopped === "off") return { status: 404, body: { error: "not_found" } };
  const failure = round.failures.find((f) => f.itemId === itemId);
  if (failure) {
    const refused = viewsRefusal(failure);
    const now = await readRoomChecked(ctx, deps.db).catch(() => null);
    return now?.ok ? { status: refused.status, body: { ...(refused.body as Record<string, unknown>), room: await tabView(ctx, now.room, deps), granted: true } } : refused;
  }
  return roomRead(ctx, deps);
}
