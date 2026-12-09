import { createHash } from "node:crypto";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { RaiseDoc } from "@/lib/raise/docs/types";
import { RoomDocSchema, type RoomDoc } from "./types";

/**
 * The data room's store (RAISE_ROOM_ENABLED): the brand's one room doc, kind "room" in raise_docs,
 * read by its id (no index) and changed in a transaction. Deck lists and the deck count read kind
 * "deck" only, so a room never shows as a deck or counts toward the limit. Only through
 * forTenant(ctx).
 */

/** The brand's one room doc: its id from the brand, so it is never made twice. */
export function roomDocId(tenantId: string): string {
  return `rr_${createHash("sha256").update(`room|${tenantId}`).digest("hex").slice(0, 12)}`;
}

const repoOf = (ctx: TenantContext, db?: FirestoreLike) => forTenant(ctx, db).raiseDocs;

export type RoomState = Pick<RoomDoc, "kit" | "items" | "custom" | "updatedAt">;

/** The brand's room, or null before anything was saved (or when what is kept doesn't read). */
export async function readRoom(ctx: TenantContext, db?: FirestoreLike): Promise<RoomState | null> {
  const p = RoomDocSchema.safeParse(await repoOf(ctx, db).getById(roomDocId(ctx.tenantId)));
  return p.success ? { kit: p.data.kit, items: p.data.items, custom: p.data.custom, updatedAt: p.data.updatedAt } : null;
}

const EMPTY: Omit<RoomState, "updatedAt"> = { kit: "investor", items: {}, custom: [] };

/**
 * One change to the room in a transaction, making it the first time. `change` gets the room as it is
 * (empty before the first save) and returns the next one, or null to write nothing. Returns the room
 * after the change.
 */
export async function changeRoom(ctx: TenantContext, change: (room: Omit<RoomState, "updatedAt">) => Omit<RoomState, "updatedAt"> | null, at: string, db?: FirestoreLike): Promise<RoomState | null> {
  let out: RoomState | null = null;
  await repoOf(ctx, db).upsert(
    roomDocId(ctx.tenantId),
    () => {
      const next = change({ ...EMPTY, items: {}, custom: [] });
      out = next ? { ...next, updatedAt: at } : null;
      return { kind: "room", ...(next ?? EMPTY), updatedAt: at } as unknown as Omit<RaiseDoc, "id" | "tenantId">;
    },
    (current) => {
      const p = RoomDocSchema.safeParse(current);
      const now = p.success ? { kit: p.data.kit, items: p.data.items, custom: p.data.custom } : { ...EMPTY, items: {}, custom: [] };
      const next = change(now);
      out = next ? { ...next, updatedAt: at } : p.success ? { ...now, updatedAt: p.data.updatedAt } : null;
      return next ? ({ kit: next.kit, items: next.items, custom: next.custom, updatedAt: at } as unknown as Partial<RaiseDoc>) : null;
    },
  );
  return out;
}
