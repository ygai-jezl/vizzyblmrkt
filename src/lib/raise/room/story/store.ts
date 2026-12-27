import type { RaiseDoc } from "@/lib/raise/docs/types";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { roomDocId, type RoomState } from "../store";
import { RoomDocSchema, type RoomKit } from "../types";
import { RoomStorySchema, type RoomStory } from "./types";

/**
 * Your story's store (RAISE_ROOM_STORY_ENABLED): one `story` on the brand's one room doc, changed in a
 * transaction that touches nothing else in the room, as the links and Ask the room's settings are.
 * Only through forTenant(ctx). A kept room that doesn't read is refused, never started again, and
 * nothing is written that the schema wouldn't read back.
 */

export interface StoryStoreDeps {
  db?: FirestoreLike;
}

export interface RoomWithStory {
  room: RoomState | null;
  story: RoomStory | null;
  /** Investors with a live link, who see the story while it is on. */
  links: number;
}

/** The brand's room with its story, in one read. A room that doesn't read gives neither. */
export async function readRoomWithStory(ctx: TenantContext, deps: StoryStoreDeps = {}): Promise<RoomWithStory> {
  const p = RoomDocSchema.safeParse(await forTenant(ctx, deps.db).raiseDocs.getById(roomDocId(ctx.tenantId)));
  if (!p.success) return { room: null, story: null, links: 0 };
  const { kit, items, custom, updatedAt, story, links } = p.data;
  return { room: { kit, items, custom, updatedAt }, story: story ?? null, links: Object.keys(links ?? {}).length };
}

/** Why a change wrote nothing: the list or the story changed since the page loaded, nothing to show, or a kept room that doesn't read. */
export type StoryRefusal = "wrong_kit" | "changed" | "empty" | "unreadable" | "invalid";

class Stop extends Error {
  constructor(readonly why: StoryRefusal) {
    super(why);
  }
}

/**
 * One change to the story, making the room the first time (as an empty investor list). `change` gets
 * the room's list and the story as they are in the transaction and gives the next story, or why not.
 */
export async function changeStory(
  ctx: TenantContext,
  change: (now: { kit: RoomKit; story: RoomStory | undefined }) => RoomStory | { refuse: StoryRefusal },
  at: string,
  deps: StoryStoreDeps = {},
): Promise<{ ok: true; story: RoomStory } | { ok: false; error: StoryRefusal }> {
  let out: RoomStory | null = null;
  const next = (now: { kit: RoomKit; story: RoomStory | undefined }): RoomStory => {
    const r = change(now);
    if ("refuse" in r) throw new Stop(r.refuse);
    const p = RoomStorySchema.safeParse(r);
    if (!p.success) throw new Stop("invalid");
    out = p.data;
    return p.data;
  };
  try {
    await forTenant(ctx, deps.db).raiseDocs.upsert(
      roomDocId(ctx.tenantId),
      () => ({ kind: "room", kit: "investor", items: {}, custom: [], story: next({ kit: "investor", story: undefined }), updatedAt: at }) as unknown as Omit<RaiseDoc, "id" | "tenantId">,
      (current) => {
        const p = RoomDocSchema.safeParse(current);
        if (!p.success) throw new Stop("unreadable");
        return { story: next({ kit: p.data.kit, story: p.data.story }) } as unknown as Partial<RaiseDoc>;
      },
    );
  } catch (e) {
    if (e instanceof Stop) return { ok: false, error: e.why };
    throw e;
  }
  return out ? { ok: true, story: out } : { ok: false, error: "invalid" };
}
