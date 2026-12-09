import { readFieldList } from "@/lib/audience/fieldList";
import { fieldTag } from "@/lib/audience/fieldTags";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import type { ReviewItem } from "@/lib/review/summary";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { ROOM_HREF } from "./paths";
import { readRoom } from "./store";
import { roomView } from "./types";
import { ROOM_REVIEW_WORDS } from "./words";

/**
 * Review's "Data room gaps" (RAISE_ROOM_LINKS_ENABLED): one row for each person on the board who has
 * reached the stage where the files are read, while the brand's room still has Missing items. That
 * stage is Diligence on an investor round, and Decision on a loan or a grant: Applied is when the
 * application goes in, Decision is when the lender or grant body checks what backs it, so that is
 * when a gap holds things up. Counted when Review opens, from the board's own fields and the room;
 * nothing is stored. None before the brand has started a room, and none without the Raise kit.
 * Everyone on the team sees the rows; the link opens the room.
 */

/** The stage, by preset, where the room's gaps matter: Diligence (raising) and Decision (funding). */
export const ROOM_GAP_STAGES: readonly string[] = ["diligence", "decision"];
const PER_STAGE = 10;

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export async function roomGapReviewItems(ctx: TenantContext, db?: FirestoreLike, deps: { granted?: (ctx: TenantContext) => Promise<boolean> } = {}): Promise<ReviewItem[]> {
  const room = await readRoom(ctx, db);
  if (!room) return [];
  const gaps = roomView(room)
    .items.filter((i) => i.status === "missing")
    .map((i) => i.name);
  if (!gaps.length) return [];
  if (!(await (deps.granted ?? ((c) => brandCanUse(c, "raise_kit")))(ctx).catch(() => false))) return [];
  const rf = raiseFieldsOf((await readFieldList(ctx, "person", db)).items);
  if (!rf.stage) return [];
  const stageKey = rf.stage.field.key;
  const at = rf.stage.options.filter((o) => !o.archived && !!o.preset && ROOM_GAP_STAGES.includes(o.preset));
  if (!at.length) return [];
  const contacts = forTenant(ctx, db).contacts;
  const rows = await Promise.all(
    at.map(async (o) => ({
      label: o.label,
      people: (await contacts.find({ where: [["memberOf", "array-contains", fieldTag(stageKey, o.optionId)]], orderBy: [["sortKey", "desc"]], limit: PER_STAGE, select: ["firstName", "lastName"] })) as unknown as Array<{ id: string; firstName?: unknown; lastName?: unknown }>,
    })),
  );
  return rows.flatMap(({ label, people }) =>
    people.map((p) => {
      const who = [str(p.firstName), str(p.lastName)].filter(Boolean).join(" ") || ROOM_REVIEW_WORDS.someone;
      return {
        id: `raise_room_gap:${p.id}`,
        kind: "raise_room_gap" as const,
        title: ROOM_REVIEW_WORDS.rowTitle(who, label),
        detail: ROOM_REVIEW_WORDS.rowDetail(gaps),
        href: ROOM_HREF,
        action: ROOM_REVIEW_WORDS.action,
      } satisfies ReviewItem;
    }),
  );
}
