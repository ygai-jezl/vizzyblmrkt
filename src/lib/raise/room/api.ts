import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { AdminGate } from "@/lib/connect/admin";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isRaiseRoomEnabled, isRaiseRoomVizzyEnabled } from "./flags";
import { changeRoom, readRoom, readRoomChecked } from "./store";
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
]);

export interface RoomDeps {
  db?: FirestoreLike;
  now?: () => Date;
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

/** The room as the tab shows it, whether the brand's plan includes the Raise kit, and Vizzy's suggestions waiting. */
export async function roomRead(ctx: TenantContext, deps: RoomDeps = {}): Promise<ApiResult> {
  const [room, granted] = await Promise.all([readRoom(ctx, deps.db), hasKit(ctx, deps)]);
  return { status: 200, body: { room: roomView(room), granted, ...(await waitingFor(ctx, granted, deps)) } satisfies RoomRead };
}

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
      const room = now?.ok ? { room: roomView(now.room), granted: true } : {};
      return { status: DECIDE_STATUS[r.error], body: { error: r.error, ...room, ...(await waitingFor(ctx, true, deps)) } };
    }
    return { status: 200, body: { room: roomView(r.room), granted: true, ...(await waitingFor(ctx, true, deps)) } satisfies RoomRead };
  }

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
          const next: RoomItemState = {
            ...was,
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
  return { status: 200, body: { room: roomView(changed.room), granted: true, ...(await waitingFor(ctx, true, deps)) } satisfies RoomRead };
}
