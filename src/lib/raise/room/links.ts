import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { deleteRoomLink, deleteRoomLinksOf, forTenant, getRoomLink, putRoomLink, repointRoomLink, type TenantContext } from "@/lib/tenant";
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
 * Order: the brand's room is what decides. A page opens only when the room still names the token
 * for that person, so every change writes the room first: making a link, a new link (the old one
 * stops the moment the room names the new one), switching one off and the person's erase. The
 * routing row is written or deleted after. A failure in between leaves either a routing row the room
 * no longer names (harmless: the page says the room isn't available) or a link in the room with no
 * routing row, which making the link again, or opening Send the room, puts back. A link a person
 * switched off is never brought back that way. When a person's id changes (their email came, or
 * changed), their link follows them the same way round: the room, then the row (./follow.ts).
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

/** The token the room keeps for a person, as stored: a room that doesn't read answers too. */
async function storedToken(ctx: TenantContext, personId: string, db?: FirestoreLike): Promise<string | null> {
  const link = rawLinks(await repoOf(ctx, db).getById(roomDocId(ctx.tenantId)))?.[personId];
  const token = link && typeof link === "object" ? (link as { token?: unknown }).token : null;
  return typeof token === "string" ? token : null;
}

const rawLinks = (room: unknown): Record<string, unknown> | null => {
  const links = (room as { links?: unknown } | null)?.links;
  return links && typeof links === "object" && !Array.isArray(links) ? (links as Record<string, unknown>) : null;
};

/** The room's links without a person's, wherever it is now: their id may have changed since it was read. */
const without = (links: Record<string, RoomLink>, personId: string, token: string | undefined): Record<string, RoomLink> =>
  Object.fromEntries(Object.entries(links).filter(([id, l]) => id !== personId && l.token !== token));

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

const controlOf = (deps: LinkDeps) => deps.controlDb ?? deps.db;
const warn = (what: string, ctx: TenantContext, err: unknown) =>
  console.warn(`[raise] room link ${what} failed tenant=${ctx.tenantId}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);

/**
 * The routing row for a link the room names, put back when it is missing (a write that failed after
 * the room's), and put right when it names the id this person had before (./follow.ts moved their
 * link, and the row's write failed). The room decides: a caller that read it before their id
 * changed, or their link stopped, writes nothing. Idempotent: a row that is right is left as it is.
 */
export async function ensureRoutingRow(ctx: TenantContext, personId: string, link: RoomLink, deps: LinkDeps = {}): Promise<void> {
  const hash = roomTokenHash(link.token);
  const row = await getRoomLink(hash, controlOf(deps));
  if (row?.personId === personId) return;
  if ((await storedToken(ctx, personId, deps.db)) !== link.token) return;
  if (row) return repointRoomLink(hash, ctx.tenantId, personId, controlOf(deps));
  try {
    await putRoomLink({ hash, tenantId: ctx.tenantId, region: ctx.region, personId, createdAt: link.at }, controlOf(deps));
  } catch (err) {
    // Made by a request at the same moment: the row is there now.
    if (await getRoomLink(hash, controlOf(deps))) return;
    throw err;
  }
}

/**
 * The person's room link: theirs as it is (its routing row put back if it was lost), or a new one
 * when they have none or `fresh` asks for a new address. The room is written first, so the old
 * address stops working the moment the room names the new one. Admins only; the caller checks the
 * person is this brand's and on the board.
 */
export async function makeRoomLink(ctx: TenantContext, personId: string, opts: { fresh: boolean }, deps: LinkDeps = {}): Promise<{ ok: true; link: RoomLink } | { ok: false; error: LinkError }> {
  if (!ROOM_PERSON_ID.test(personId)) throw new Error("not a person id");
  const at = (deps.now?.() ?? new Date()).toISOString();
  const current = (await readRoomLinks(ctx, deps.db))[personId];
  if (current && !opts.fresh) {
    await ensureRoutingRow(ctx, personId, current, deps);
    return { ok: true, link: current };
  }
  const link: RoomLink = { token: newRoomToken(), at, ...(ctx.userId ? { by: ctx.userId } : {}) };
  // A new link goes to whoever has the one it replaces: their id may change as it is made (./follow.ts).
  let holder = personId;
  const changed = await changeLinks(
    ctx,
    (links) => {
      holder = (current && Object.keys(links).find((id) => links[id]!.token === current.token)) ?? personId;
      return { ...without(links, personId, current?.token), [holder]: link };
    },
    at,
    deps.db,
  );
  if (!changed.ok) return changed;
  // The old address already stopped (the room no longer names it); its row goes for tidiness.
  if (current) await deleteRoomLink(roomTokenHash(current.token), ctx.tenantId, controlOf(deps)).catch((err: unknown) => warn("old row delete", ctx, err));
  await ensureRoutingRow(ctx, holder, link, deps);
  return { ok: true, link };
}

/**
 * Switch a person's room link off: the room's entry goes first, so the page says the room isn't
 * available at once and nothing can bring the link back, then its routing row. Nothing to do when
 * they have none.
 */
export async function switchOffRoomLink(ctx: TenantContext, personId: string, deps: LinkDeps = {}): Promise<{ ok: true; had: boolean } | { ok: false; error: LinkError }> {
  const current = (await readRoomLinks(ctx, deps.db))[personId];
  if (!current) return { ok: true, had: false };
  const at = (deps.now?.() ?? new Date()).toISOString();
  const changed = await changeLinks(ctx, (links) => without(links, personId, current.token), at, deps.db);
  if (!changed.ok) return changed;
  await deleteRoomLink(roomTokenHash(current.token), ctx.tenantId, controlOf(deps)).catch((err: unknown) => warn("row delete", ctx, err));
  return { ok: true, had: true };
}

/**
 * A person's erase, whatever any switch says: their room link stops working and leaves the room, and
 * no routing row names them. The rows go first, so a run that fails part way still finds the token in
 * the room. The room is changed as stored, so one that doesn't read lets go of them too. Safe to
 * repeat; a failure throws, so the erase is tried again.
 */
export async function eraseRoomLinks(ctx: TenantContext, personId: string, deps: LinkDeps = {}): Promise<void> {
  if (!ROOM_PERSON_ID.test(personId)) return;
  const token = await storedToken(ctx, personId, deps.db);
  if (token) await deleteRoomLink(roomTokenHash(token), ctx.tenantId, controlOf(deps));
  await deleteRoomLinksOf(ctx.tenantId, personId, controlOf(deps));
  await repoOf(ctx, deps.db).claim(roomDocId(ctx.tenantId), (current) => {
    const links = rawLinks(current);
    if (!links || links[personId] === undefined) return null;
    const { [personId]: _gone, ...rest } = links;
    return { links: rest } as unknown as Partial<RaiseDoc>;
  });
}

/** Whether a string could be a room token at all (shape only). */
export const isRoomToken = (token: string): boolean => ROOM_TOKEN.test(token);
