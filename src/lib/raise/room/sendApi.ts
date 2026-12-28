import { z } from "zod";
import type { AdminGate } from "@/lib/connect/admin";
import { readFieldList } from "@/lib/audience/fieldList";
import { setFieldValues } from "@/lib/audience/fields";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import type { EventActor } from "@/lib/ontology/events";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { platformOrigin } from "@/lib/platform/origin";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { clearFollowUpsAfterWrite } from "@/lib/raise/pipeline/followups";
import { todayFor } from "@/lib/raise/pipeline/due";
import { forTenant, getTenantById, isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { Tenant } from "@/lib/types/tenant";
import { readSendCheck } from "@/lib/raise/ready/read";
import { sendCheckLine } from "@/lib/raise/ready/checkWords";
import { isRaiseRoomLinksEnabled, isRoomDriveEnabled, isRoomViewsPeopleEnabled, isSendCheckEnabled } from "./flags";
import { ensureRoutingRow, makeRoomLink, readRoomLinks, roomUrl, switchOffRoomLink, type LinkDeps } from "./links";
import { isRoomChatEnabled } from "./chat/flags";
import { eraseRoomQuestions } from "./chat/store";
import { readRoom } from "./store";
import { ROOM_PERSON_ID, openedBy, readyForInvestors, roomView, type RoomOpened } from "./types";

/**
 * Send the room on a person (RAISE_ROOM_LINKS_ENABLED), for admins of a brand with the Raise kit:
 * make their room link (or a new one, the old one stops working), switch it off, and I sent it,
 * which sets Room shared and Last touch to today through the one field writer. Stage never moves
 * here. YouGrow never sends the note: the admin opens it in Gmail or their mail app, or copies it.
 */

export type ApiResult = { status: number; body: unknown };
export const ROOM_SEND_LIMIT: RateLimitConfig = { prefix: "raise_room_send", burstLimit: 20, hourlyLimit: 300 };

export interface SendDeps extends LinkDeps {
  granted?: (ctx: TenantContext) => Promise<boolean>;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  /** The origin a room link is made on: the platform's, else the request's. */
  origin?: string;
}

/** The gate, in the room's order: the switch (off = 404), same origin, a session (401), then admin (403). */
export async function roomSendAdmin(req: Request): Promise<AdminGate> {
  const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
  if (!isRaiseRoomLinksEnabled()) return { ok: false, response: json(404, { error: "not_found" }) };
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: json(401, { error: "unauthorized" }) };
  if (ctx.role !== "admin") return { ok: false, response: json(403, { error: "forbidden" }) };
  return { ok: true, ctx };
}

/**
 * Where room links are made: the platform's own address, else the host the admin used. Never the
 * request's own URL alone: behind App Hosting that is the container's address (0.0.0.0:8080).
 */
export function linkOrigin(req: Request): string {
  return linkOriginFromHeaders(req.headers) || new URL(req.url).origin;
}

/** The same for a page: the platform's own address, else the host the page was asked for on. */
export function linkOriginFromHeaders(h: Headers): string {
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "https";
  return platformOrigin() || (host ? `${proto.split(",")[0]!.trim()}://${host.split(",")[0]!.trim()}` : "");
}

const hasKit = (ctx: TenantContext, deps: SendDeps) => (deps.granted ?? ((c) => brandCanUse(c, "raise_kit")))(ctx).catch(() => false);

/** Whether a person has a Stage on the brand's board. */
async function onBoard(ctx: TenantContext, person: Record<string, unknown>, deps: SendDeps): Promise<boolean> {
  const rf = raiseFieldsOf((await readFieldList(ctx, "person", deps.db)).items);
  const values = (person.fields ?? {}) as Record<string, unknown>;
  return !!rf.stage && typeof values[rf.stage.field.key] === "string" && !!(values[rf.stage.field.key] as string).trim();
}

const LinkBody = z
  .object({
    op: z.enum(["make", "new", "off"]),
    personId: z.string().regex(ROOM_PERSON_ID),
    /** With "off": their Ask the room questions go too (ROOM_CHAT_ENABLED), whatever any switch says. */
    deleteQuestions: z.boolean().optional(),
  })
  .strict();

/** Make, replace or switch off a person's room link. Answers their link as it now is, or null. */
export async function roomLinkRequest(ctx: TenantContext, raw: unknown, deps: SendDeps = {}): Promise<ApiResult> {
  if (ctx.role !== "admin") return { status: 403, body: { error: "forbidden" } };
  const body = LinkBody.safeParse(raw);
  if (!body.success) return { status: 400, body: { error: "invalid_input" } };
  if (!(await hasKit(ctx, deps))) return { status: 403, body: { error: "not_included" } };
  if (await isRateLimited(`tenant:${ctx.tenantId}`, ROOM_SEND_LIMIT, { db: deps.db })) return { status: 429, body: { error: "rate_limited" } };
  const { op, personId } = body.data;
  const person = (await forTenant(ctx, deps.db).contacts.getById(personId).catch(() => null)) as unknown as Record<string, unknown> | null;
  if (!person) return { status: 404, body: { error: "not_found" } };
  // A link is made only for someone on the board (they have a Stage), as the panel shows; switching one off always works.
  if (op !== "off" && !(await onBoard(ctx, person, deps))) return { status: 409, body: { error: "not_on_board" } };
  const origin = deps.origin ?? platformOrigin();
  if (op === "off") {
    const r = await switchOffRoomLink(ctx, personId, deps);
    if (!r.ok) return { status: 409, body: { error: r.error === "unreadable" ? "room_unreadable" : r.error } };
    const deleted = body.data.deleteQuestions ? await eraseRoomQuestions(ctx, { personId }, { db: deps.db }) : 0;
    return { status: 200, body: { link: null, at: null, ...(body.data.deleteQuestions ? { deleted } : {}) } };
  }
  const r = await makeRoomLink(ctx, personId, { fresh: op === "new" }, deps);
  if (!r.ok) return { status: 409, body: { error: r.error === "unreadable" ? "room_unreadable" : r.error } };
  return { status: 200, body: { link: roomUrl(origin, r.link.token), at: r.link.at } };
}

const SentBody = z.object({ personId: z.string().regex(ROOM_PERSON_ID) }).strict();

/**
 * I sent it, on Send the room: Room shared and Last touch become today, in the brand's time zone, in
 * one write. Needs their live link and Room shared on the list (Set up for raising adds it). A new
 * Last touch clears their quiet follow-ups, as on the board.
 */
export async function roomSentRequest(ctx: TenantContext, raw: unknown, deps: SendDeps = {}): Promise<ApiResult> {
  if (ctx.role !== "admin") return { status: 403, body: { error: "forbidden" } };
  const body = SentBody.safeParse(raw);
  if (!body.success) return { status: 400, body: { error: "invalid_input" } };
  if (!(await hasKit(ctx, deps))) return { status: 403, body: { error: "not_included" } };
  if (await isRateLimited(`tenant:${ctx.tenantId}`, ROOM_SEND_LIMIT, { db: deps.db })) return { status: 429, body: { error: "rate_limited" } };
  const { personId } = body.data;
  const rf = raiseFieldsOf((await readFieldList(ctx, "person", deps.db)).items);
  const shared = rf.byPreset["raise.room_shared"];
  const lastTouch = rf.byPreset["raise.last_touch"];
  if (!shared || !lastTouch || shared.type !== "date" || lastTouch.type !== "date") return { status: 409, body: { error: "setup_needed" } };
  if (!(await readRoomLinks(ctx, deps.db))[personId]) return { status: 409, body: { error: "no_link" } };
  const now = deps.now?.() ?? new Date();
  const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
  const today = todayFor(tenant?.timeZone, now);
  const by: EventActor = { type: "member", id: ctx.userId ?? null };
  const r = await setFieldValues(ctx, { object: "person", recordId: personId, changes: { [shared.key]: today, [lastTouch.key]: today }, by, source: "editor", nowIso: now.toISOString() }, { db: deps.db });
  if (!r.ok) {
    if (r.error === "not_found") return { status: 404, body: { error: "not_found" } };
    if (r.error === "stale") return { status: 409, body: { error: "stale" } };
    return { status: 400, body: { error: "invalid_input" } };
  }
  if (r.changed.length) await clearFollowUpsAfterWrite(ctx, personId, r.changed, by, { db: deps.db, now });
  return { status: 200, body: { ok: true, roomShared: today } };
}

/** What Send the room on a person needs, read on the server for an admin. Null when it isn't shown. */
export interface RoomSendContext {
  personId: string;
  firstName: string | null;
  email: string | null;
  brand: string;
  link: string | null;
  /** The items an investor sees as on their way, by name, in the room's order: Missing, and with Drive on a Ready item whose file is in the trash or gone. */
  gaps: string[];
  /** How many an investor sees as ready (readyForInvestors), of `counted`. */
  ready: number;
  counted: number;
  roomShared: string | null;
  /** Room shared and Last touch are on the list: I sent it can save. */
  setUp: boolean;
  /** Ask the room is on in this copy (ROOM_CHAT_ENABLED): switching the link off can delete their questions too. */
  askOn: boolean;
  /**
   * The room's Papermark items this person opened, newest first, as the last check kept them: only
   * while RAISE_ROOM_VIEWS_ENABLED and CONNECTOR_PERSONAL_DATA_ENABLED are both on, else empty.
   */
  opened: RoomOpened[];
  /** What is left to look at on the deck and in the FAQ (RAISE_SEND_CHECK_ENABLED), in one line; null when nothing is, or on a copy without it. The panel shows it once this person has a link. */
  check: string | null;
  /** When the panel was built, so "2 days ago" reads the same on the server and in the browser. */
  now: string;
}

/** The items a person opened (in types.ts, so a person's export reads them the same way). A link to one document inside a data room names no one. */
export { openedBy, type RoomOpened } from "./types";

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export async function roomSendContext(ctx: TenantContext, personId: string, deps: SendDeps = {}): Promise<RoomSendContext | null> {
  if (!isRaiseRoomLinksEnabled() || ctx.role !== "admin" || !ROOM_PERSON_ID.test(personId)) return null;
  if (!(await hasKit(ctx, deps))) return null;
  const person = (await forTenant(ctx, deps.db).contacts.getById(personId).catch(() => null)) as unknown as Record<string, unknown> | null;
  if (!person) return null;
  const [list, room, links, tenant] = await Promise.all([readFieldList(ctx, "person", deps.db), readRoom(ctx, deps.db), readRoomLinks(ctx, deps.db), (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null)]);
  const rf = raiseFieldsOf(list.items);
  const values = (person.fields ?? {}) as Record<string, unknown>;
  // Only someone on the board (they have a Stage) is offered the room.
  if (!rf.stage || !str(values[rf.stage.field.key])) return null;
  const shared = rf.byPreset["raise.room_shared"];
  // As the investor's page will say it: with Drive on, a Ready item whose file Drive last said is
  // in the trash or gone is still on its way, in the note's list and in the panel's count beside it.
  const views = isRoomViewsPeopleEnabled();
  const view = roomView(room, undefined, { files: isRoomDriveEnabled(), views, people: views });
  const counted = view.items.filter((i) => i.status !== "not_needed");
  const link = links[personId];
  // A routing row lost to a failed write comes back as the panel opens, so the link it shows works.
  const [check] = await Promise.all([
    isSendCheckEnabled() ? readSendCheck(ctx, view, { db: deps.db }).then(sendCheckLine) : null,
    link ? ensureRoutingRow(ctx, personId, link, deps).catch(() => {}) : null,
  ]);
  return {
    personId,
    firstName: str(person.firstName),
    email: str(person.email)?.includes("@") ? str(person.email) : null,
    brand: tenant?.tenantName ?? "",
    link: link ? roomUrl(deps.origin ?? platformOrigin(), link.token) : null,
    gaps: counted.filter((i) => !readyForInvestors(i)).map((i) => i.name),
    ready: counted.filter(readyForInvestors).length,
    counted: view.counted,
    roomShared: shared ? str(values[shared.key]) : null,
    setUp: !!shared && shared.type === "date" && !!rf.byPreset["raise.last_touch"],
    askOn: isRoomChatEnabled(),
    opened: views ? openedBy(view, personId) : [],
    check,
    now: (deps.now ?? (() => new Date()))().toISOString(),
  };
}
