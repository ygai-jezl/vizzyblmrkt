import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { deleteRoomLink, forTenant, putRoomLink, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { RaiseDoc } from "@/lib/raise/docs/types";
import { roomDocId } from "./store";
import { ROOM_LIMITS as L, ROOM_PERSON_ID, ROOM_TOKEN, RoomDocSchema, type RoomLink } from "./types";

/**
 * Data room links (RAISE_ROOM_LINKS_ENABLED): one private room page per investor. Each person on the
 * board can have one live link, /room/r-<24 random characters>. The brand's room keeps the token by
 * the person's id, so an admin can copy it again; the routing table (src/lib/tenant/roomLinks.ts)
 * keeps only its sha256, so it never holds a working address. Only through forTenant(ctx) and the
 * control plane's own helpers.
 *
 * Order: making a link writes the brand's room first, then the routing row. Switching a link off (or
 * a new link, or the person's erase) deletes the routing row first, so the old address stops working
 * before anything else, then the room's entry.
 */

export function newRoomToken(): string {
  return `r-${randomBytes(18).toString("base64url")}`;
}

export function roomTokenHash(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Whether a kept token is the one a hash came from, in constant time. */
export function tokenMatchesHash(token: string, hash: string): boolean {
  const a = Buffer.from(roomTokenHash(token), "hex");
  const b = Buffer.from(/^[0-9a-f]{64}$/.test(hash) ? hash : "0".repeat(64), "hex");
  return timingSafeEqual(a, b) && /^[0-9a-f]{64}$/.test(hash);
}

/** A room link's address: the platform's own origin (or the request's), then /room/<token>. */
export function roomUrl(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, "")}/room/${token}`;
}

const repoOf = (ctx: TenantContext, db?: FirestoreLike) => forTenant(ctx, db).raiseDocs;

/** Every live link in the brand's room, by person id. Empty when there is no room, or it doesn't read. */
export async function readRoomLinks(ctx: TenantContext, db?: FirestoreLike): Promise<Record<string, RoomLink>> {
  const p = RoomDocSchema.safeParse(await repoOf(ctx, db).getById(roomDocId(ctx.tenantId)));
  return p.success ? (p.data.links ?? {}) : {};
}

export type LinkError = "unreadable" | "full";

class Stop extends Error {
  constructor(readonly why: LinkError) {
    super(why);
  }
}

/**
 * One change to the room's links in a transaction, touching nothing else in the room (its items,
 * custom items and updatedAt stay). Makes the room the first time, as an empty investor list. A kept
 * room that doesn't read is refused, never started again.
 */
async function changeLinks(ctx: TenantContext, change: (links: Record<string, RoomLink>) => Record<string, RoomLink>, at: string, db?: FirestoreLike): Promise<{ ok: true } | { ok: false; error: LinkError }> {
  const check = (links: Record<string, RoomLink>) => {
    if (Object.keys(links).length > L.links) throw new Stop("full");
    return links;
  };
  try {
    await repoOf(ctx, db).upsert(
      roomDocId(ctx.tenantId),
      () => ({ kind: "room", kit: "investor", items: {}, custom: [], links: check(change({})), updatedAt: at }) as unknown as Omit<RaiseDoc, "id" | "tenantId">,
      (current) => {
        const p = RoomDocSchema.safeParse(current);
        if (!p.success) throw new Stop("unreadable");
        return { links: check(change({ ...(p.data.links ?? {}) })) } as unknown as Partial<RaiseDoc>;
      },
    );
  } catch (e) {
    if (e instanceof Stop) return { ok: false, error: e.why };
    throw e;
  }
  return { ok: true };
}

export interface LinkDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /** The control plane's database (tests pass the same fake). */
  controlDb?: FirestoreLike;
}

/**
 * The person's room link: theirs as it is, or a new one when they have none or `fresh` asks for a
 * new address (the old one stops working first). Admins only; the caller checks the person is this
 * brand's.
 */
export async function makeRoomLink(ctx: TenantContext, personId: string, opts: { fresh: boolean }, deps: LinkDeps = {}): Promise<{ ok: true; link: RoomLink } | { ok: false; error: LinkError }> {
  if (!ROOM_PERSON_ID.test(personId)) throw new Error("not a person id");
  const at = (deps.now?.() ?? new Date()).toISOString();
  const current = (await readRoomLinks(ctx, deps.db))[personId];
  if (current && !opts.fresh) return { ok: true, link: current };
  // A new address: the old one stops routing before anything else changes.
  if (current) await deleteRoomLink(roomTokenHash(current.token), ctx.tenantId, deps.controlDb ?? deps.db);
  const link: RoomLink = { token: newRoomToken(), at, ...(ctx.userId ? { by: ctx.userId } : {}) };
  const changed = await changeLinks(ctx, (links) => ({ ...links, [personId]: link }), at, deps.db);
  if (!changed.ok) return changed;
  await putRoomLink({ hash: roomTokenHash(link.token), tenantId: ctx.tenantId, region: ctx.region, personId, createdAt: at }, deps.controlDb ?? deps.db);
  return { ok: true, link };
}

/**
 * Switch a person's room link off: the routing row goes first, then the room's entry. Their page then
 * says the room isn't available. Nothing to do when they have none. Also used by the person's erase,
 * whatever any switch says.
 */
export async function switchOffRoomLink(ctx: TenantContext, personId: string, deps: LinkDeps = {}): Promise<{ ok: true; had: boolean } | { ok: false; error: LinkError }> {
  const current = (await readRoomLinks(ctx, deps.db))[personId];
  if (!current) return { ok: true, had: false };
  await deleteRoomLink(roomTokenHash(current.token), ctx.tenantId, deps.controlDb ?? deps.db);
  const at = (deps.now?.() ?? new Date()).toISOString();
  const changed = await changeLinks(
    ctx,
    (links) => {
      const { [personId]: _gone, ...rest } = links;
      return rest;
    },
    at,
    deps.db,
  );
  return changed.ok ? { ok: true, had: true } : changed;
}

/** A person's erase: their room link stops working and leaves the room. Never throws. */
export async function eraseRoomLinks(ctx: TenantContext, personId: string, deps: LinkDeps = {}): Promise<void> {
  if (!ROOM_PERSON_ID.test(personId)) return;
  try {
    await switchOffRoomLink(ctx, personId, deps);
  } catch (err) {
    console.warn(`[raise] room link erase failed tenant=${ctx.tenantId}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
  }
}

/** Whether a string could be a room token at all (shape only). */
export const isRoomToken = (token: string): boolean => ROOM_TOKEN.test(token);
