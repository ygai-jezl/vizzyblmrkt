import { humanActor } from "@/lib/connectors/grants";
import { brandCanUse } from "@/lib/plans/brandAccess";
import type { TenantContext } from "@/lib/tenant";
import { isRoomCapTableEnabled } from "./flags";
import { readCapTable, type CapTable, type CapTableDeps } from "./read";
import { capTableItemLines, type CapTableItemLines } from "./words";

/**
 * The cap table under the data room's items (isRoomCapTableEnabled), for the team only: the Room
 * tab asks for it after it opens, so the room shows at once and the lines come when the tool
 * answers. Any member reads it, as they read the room; the brand needs the Raise kit grant. Read
 * live and never kept, so the investor's room page, Ask the room, Vizzy's room tools and the
 * room's exports, which all read the kept room, never see it.
 */

export interface RoomCapTable {
  state: CapTable["state"];
  /** One line under the Cap table, Option pool and Earlier rounds items, for those with something to say. */
  lines: CapTableItemLines;
}

export type ApiResult = { status: number; body: unknown };

export interface RoomCapTableDeps extends CapTableDeps {
  /** The Raise kit grant (tests pass their own). */
  granted?: (ctx: TenantContext) => Promise<boolean>;
}

export async function roomCapTableRead(ctx: TenantContext, deps: RoomCapTableDeps = {}): Promise<ApiResult> {
  if (!isRoomCapTableEnabled()) return { status: 404, body: { error: "not_found" } };
  const granted = await (deps.granted ?? ((c) => brandCanUse(c, "raise_kit")))(ctx).catch(() => false);
  if (!granted) return { status: 403, body: { error: "not_included" } };
  const t = await readCapTable(ctx, humanActor(ctx), deps);
  return { status: 200, body: { state: t.state, lines: capTableItemLines(t) } satisfies RoomCapTable };
}
