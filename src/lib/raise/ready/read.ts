import { readFieldList } from "@/lib/audience/fieldList";
import { fieldTag } from "@/lib/audience/fieldTags";
import { listRaiseDocs } from "@/lib/raise/docs/store";
import type { RaiseDocSummary } from "@/lib/raise/docs/types";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { isRoomDriveEnabled, isRoomPathEnabled, isRoomStoryEnabled } from "@/lib/raise/room/flags";
import { readRoomChecked } from "@/lib/raise/room/store";
import { readRoomWithStory } from "@/lib/raise/room/story/store";
import { storyHasWords, storyShown } from "@/lib/raise/room/story/types";
import { readyForInvestors, roomView } from "@/lib/raise/room/types";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { roomPath, type RoomPath, type RoomPathFacts } from "./path";

/**
 * Reads what Get your room ready needs (RAISE_ROOM_PATH_ENABLED): the brand's room, its decks and who is
 * on its board, in the brand's own data only. The caller checks the brand's Raise kit grant. Once the
 * brand has made a private link there is nothing to say, so only the room is read.
 */

export interface RoomPathDeps {
  db?: FirestoreLike;
  /** The brand's decks when the caller has read them (null: it couldn't). */
  decks?: readonly RaiseDocSummary[] | null;
}

/** `unread`: the room is kept and doesn't read, so nothing can be said about it. */
export type RoomPathRead = { state: "path"; path: RoomPath } | { state: "unread" };

/** Who has a Stage: none, one (by id) or more. Someone who passed isn't someone to send the room to. */
async function readBoard(ctx: TenantContext, db?: FirestoreLike): Promise<NonNullable<RoomPathFacts["board"]>> {
  const rf = raiseFieldsOf((await readFieldList(ctx, "person", db)).items);
  if (!rf.stage) return { setUp: false, people: "none", only: null };
  const key = rf.stage.field.key;
  const contacts = forTenant(ctx, db).contacts;
  // The board's own query, one for each Stage option, two people at most: enough to tell one from several.
  const rows = await Promise.all(
    rf.stage.options.filter((o) => o.role !== "passed").map((o) => contacts.find({ where: [["memberOf", "array-contains", fieldTag(key, o.optionId)]], orderBy: [["sortKey", "desc"]], limit: 2, select: ["sortKey"] })),
  );
  const ids = [...new Set(rows.flat().map((r) => r.id))];
  return { setUp: true, people: ids.length === 0 ? "none" : ids.length === 1 ? "one" : "more", only: ids.length === 1 ? ids[0]! : null };
}

/** The steps for a brand with no private link yet; null once it has one, or with the switch off. */
export async function readRoomPath(ctx: TenantContext, deps: RoomPathDeps = {}): Promise<RoomPathRead | null> {
  if (!isRoomPathEnabled()) return null;
  const kept = await readRoomWithStory(ctx, { db: deps.db }).catch(() => null);
  if (kept && kept.links > 0) return null;
  // No room yet and a room that doesn't read look the same there: only a second look tells them apart.
  if (!kept || (!kept.room && !(await readRoomChecked(ctx, deps.db).then((r) => r.ok).catch(() => false)))) return { state: "unread" };
  const view = roomView(kept.room, undefined, { files: isRoomDriveEnabled() });
  const [decks, board] = await Promise.all([
    deps.decks !== undefined ? deps.decks : listRaiseDocs(ctx, { db: deps.db }).catch(() => null),
    readBoard(ctx, deps.db).catch(() => null),
  ]);
  const story: RoomPathFacts["story"] = !isRoomStoryEnabled() ? null : storyShown({ kit: view.kit, story: kept.story ?? undefined }) ? "shown" : kept.story && kept.story.kit === view.kit && storyHasWords(kept.story) ? "written" : "none";
  return { state: "path", path: roomPath({ kit: view.kit, files: { ready: view.items.filter(readyForInvestors).length, counted: view.counted }, story, decks, board }) };
}
