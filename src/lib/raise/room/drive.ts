import { after } from "next/server";
import { pickedFileMeta, type DriveFileMeta, type DriveFileRead } from "@/lib/connectors/files";
import type { ServiceDeps } from "@/lib/connectors/service";
import { isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isRoomDriveEnabled } from "./flags";
import { readRoom, recordRoomChecks, type RoomCheckWrite, type RoomState } from "./store";
import { ROOM_LIMITS as L, carriedFrom, cleanRoomText, type RoomFile, type RoomFileCheck } from "./types";

/**
 * Checking the data room's picked Drive files again (isRoomDriveEnabled): on pick, on Check again,
 * and in the background when the Room tab opens, for up to 10 items not checked for 6 hours, oldest
 * first. Each check asks Drive for the file's details (src/lib/connectors/files.ts) and records what
 * it found without changing who edited the item or when. Vizzy and the investor page read the kept
 * check and never call Drive.
 *
 * What is recorded: the edit date, the trash, and who can open the file (by kind); gone or no access
 * when Drive says so; paused, disconnected or sign in ended when the connection can't be used. A rate
 * limit or Google being slow records nothing, so the next round tries again; our own limits for the
 * connection stop the round. With Drive off nothing is called or written.
 */

/** A check older than this is checked again when the Room tab opens. */
export const ROOM_CHECK_STALE_MS = 6 * 3_600_000;
/** The most items one background round checks. */
export const ROOM_CHECK_BATCH = 10;
/** Background rounds per brand: a few a minute when several people open the tab at once, and a cap an hour. */
export const ROOM_CHECK_LIMIT: RateLimitConfig = { prefix: "raise_room_drive", burstLimit: 3, hourlyLimit: 60 };

export interface RoomDriveDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /** The connectors' transport, limits and log (tests pass a Drive stub). */
  drive?: Pick<ServiceDeps, "transport" | "limit" | "log">;
  /** Our own limit on background rounds (tests pass their own). */
  limited?: (ctx: TenantContext) => Promise<boolean>;
}

/**
 * The check a file read gives, keeping who could open it from the last check when Drive didn't say.
 * When the connection can't be used, it also keeps what Drive itself last said about the file, so a
 * file last seen in the trash or gone stays out of ready for investors until Drive answers again.
 */
export function checkOf(read: DriveFileRead, was: RoomFileCheck | null, at: string): RoomFileCheck | null {
  if (read.ok) return { at, state: read.file.trashed ? "trashed" : "ok", anyone: read.file.sharing };
  switch (read.why) {
    case "gone":
    case "no_access":
    case "paused":
    case "disconnected":
    case "signin_ended":
      return { at, state: read.why, ...carriedFrom(was, read.why) };
    default:
      // held, later, busy, off, unconfigured, bad_file: nothing to record.
      return null;
  }
}

/** A picked file as the room keeps it, from what Drive said: never what the browser sent. */
export function roomFileOf(connectionId: string, meta: DriveFileMeta, at: string): RoomFile {
  return {
    connectionId,
    fileId: meta.fileId,
    name: cleanRoomText(meta.name, L.fileName),
    mimeType: meta.mimeType,
    modifiedTime: meta.modifiedTime,
    check: { at, state: meta.trashed ? "trashed" : "ok", anyone: meta.sharing },
  };
}

/** The shown items with a picked file whose check is older than 6 hours, oldest first, up to 10. */
export function staleFiles(room: Pick<RoomState, "items"> | null, now: Date, max = ROOM_CHECK_BATCH): string[] {
  if (!room) return [];
  const cutoff = now.getTime() - ROOM_CHECK_STALE_MS;
  return Object.entries(room.items)
    .filter(([, s]) => !s.hidden && s.file && !(Date.parse(s.file.check.at) > cutoff))
    .sort(([, a], [, b]) => (Date.parse(a.file!.check.at) || 0) - (Date.parse(b.file!.check.at) || 0))
    .slice(0, max)
    .map(([id]) => id);
}

/** A connection's answer for every file on it: asked once per round. */
const CONNECTION_STATES = new Set(["paused", "disconnected", "signin_ended", "held"]);

/**
 * What a round did: how many checks it wrote (not one left out as older, or for a file picked again
 * meanwhile), how many files Drive asked to try later, how many were on a connection paused for a
 * while after failures (nothing recorded for either), and whether it stopped early, because Drive is
 * off on this copy, our own limits for a connection were reached, or this copy is missing its vault
 * key or Google client settings.
 */
export interface RoomCheckRound {
  recorded: number;
  later: number;
  held: number;
  stopped: "off" | "busy" | "vault_unconfigured" | "signin_unconfigured" | null;
}

/**
 * Check these items' picked files and record what each check found. `by` is who the check is for
 * (the person who pressed Check again or opened the tab), for the connection's activity if Google
 * ended its sign in. One connection's paused, disconnected or ended sign in is asked once per round.
 */
export async function checkRoomFiles(ctx: TenantContext, itemIds: readonly string[], by: string, deps: RoomDriveDeps = {}): Promise<RoomCheckRound> {
  const round: RoomCheckRound = { recorded: 0, later: 0, held: 0, stopped: null };
  if (!isRoomDriveEnabled()) return { ...round, stopped: "off" };
  if (!itemIds.length) return round;
  const room = await readRoom(ctx, deps.db);
  if (!room) return round;
  const writes: RoomCheckWrite[] = [];
  // A connection that can't be used, with when it was read: asked once, and every file on it keeps that time.
  const byConnection = new Map<string, { read: DriveFileRead; at: string }>();
  for (const id of itemIds.slice(0, ROOM_CHECK_BATCH)) {
    const file = room.items[id]?.file;
    if (!file) continue;
    // Each file's time is taken just before its own read, never once for the round: a Check again
    // that lands mid round is then older than what the round reads after it, and is replaced by it.
    const kept = byConnection.get(file.connectionId);
    const now = deps.now?.() ?? new Date();
    const at = kept?.at ?? now.toISOString();
    const read = kept?.read ?? (await pickedFileMeta(ctx, file.connectionId, file.fileId, by, { ...deps.drive, db: deps.db, now }));
    if (!kept && !read.ok && CONNECTION_STATES.has(read.why)) byConnection.set(file.connectionId, { read, at });
    // Drive is off now: nothing is written, and the rest wouldn't read either.
    if (!read.ok && read.why === "off") return { ...round, stopped: "off" };
    // Our own limits for this connection, or this copy's settings incomplete: stop the round, keeping what was read.
    if (!read.ok && (read.why === "busy" || read.why === "vault_unconfigured" || read.why === "signin_unconfigured")) {
      round.stopped = read.why;
      break;
    }
    const check = checkOf(read, file.check, at);
    if (!check) {
      if (!read.ok && read.why === "held") round.held += 1;
      else round.later += 1;
      continue;
    }
    // What Drive didn't say this time is carried from the check kept when it is written (carry).
    writes.push({ itemId: id, connectionId: file.connectionId, fileId: file.fileId, check, ...(read.ok ? { name: cleanRoomText(read.file.name, L.fileName), modifiedTime: read.file.modifiedTime } : { carry: true }) });
  }
  round.recorded = await recordRoomChecks(ctx, writes, deps.db);
  return round;
}

/**
 * Runs `task` after the response is sent, with Next's after(); outside a request (a script, a test)
 * it just runs. Never throws.
 */
function afterResponse(task: () => Promise<unknown>): void {
  const run = () => task().catch(() => undefined);
  try {
    after(run);
  } catch {
    void run();
  }
}

/**
 * When the Room tab opens: check up to 10 picked files not checked for 6 hours, after the response,
 * within the brand's limit on background rounds. Does nothing with Drive off or nothing stale.
 * `schedule` runs the round (tests pass their own); the page and the room's GET use Next's after().
 */
export function checkStaleInBackground(ctx: TenantContext, room: Pick<RoomState, "items"> | null, deps: RoomDriveDeps & { schedule?: (task: () => Promise<unknown>) => void } = {}): void {
  if (!isRoomDriveEnabled()) return;
  const ids = staleFiles(room, deps.now?.() ?? new Date());
  if (!ids.length) return;
  (deps.schedule ?? afterResponse)(async () => {
    const limited = deps.limited ?? ((c: TenantContext) => isRateLimited(`tenant:${c.tenantId}`, ROOM_CHECK_LIMIT, { db: deps.db }));
    if (await limited(ctx).catch(() => true)) return;
    await checkRoomFiles(ctx, ids, ctx.userId ?? "", deps);
  });
}
