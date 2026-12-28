import { deleteRoomLink, deleteRoomLinksOf, forTenant, type TenantContext } from "@/lib/tenant";
import type { RaiseDoc } from "@/lib/raise/docs/types";
import { eraseRoomChatPerson } from "./chat/store";
import { ensureRoutingRow, eraseRoomLinks, roomTokenHash, type LinkDeps } from "./links";
import { eraseRoomViews, roomDocId } from "./store";
import { ROOM_PERSON_ID, ROOM_TOKEN, type RoomLink } from "./types";

/**
 * An investor's place in the data room follows them to the person they are now. A person's id comes
 * from their email (else their phone, else their LinkedIn), so someone kept by LinkedIn only whose
 * email comes on a paste, or whose product changes their address, gets a new id. What the room keeps
 * by that id moves with them: their private link, Ask the room switched off for them, the Papermark
 * items they opened, and the questions they asked. Without it their link stops opening, and an erase
 * of the person they are now would miss what is left under the old id.
 *
 * Whatever any switch says, on the same terms as their list entries and messages
 * (moveListEntries, movePersonMessages): only off a record the move left behind, and only once the
 * person they are now has a record.
 */

type Raw = Record<string, unknown>;
const mapOf = (v: unknown): Raw | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null);
const names = (v: unknown, personId: string) => v !== undefined && JSON.stringify(v).includes(personId);
const timeOf = (v: unknown): string => {
  const at = mapOf(v)?.at;
  return typeof at === "string" ? at : "";
};

/**
 * What the room changes for `from` to be `to`, or null when it doesn't name `from`. Works on the
 * room as stored, so one that doesn't read moves too, and nothing else in it is read or changed.
 * One link per person: when both had one, the newest stays and the other's token is `dropped`.
 */
export function roomMoved(raw: Raw, from: string, to: string): { patch: Raw; dropped: string | null } | null {
  const patch: Raw = {};
  let dropped: string | null = null;

  const links = mapOf(raw.links);
  if (links && links[from] !== undefined) {
    const { [from]: theirs, ...rest } = links;
    const own = rest[to];
    const newest = own === undefined || timeOf(theirs) > timeOf(own) ? theirs : own;
    const other = own === undefined ? null : newest === own ? theirs : own;
    const token = mapOf(other)?.token;
    if (typeof token === "string" && ROOM_TOKEN.test(token)) dropped = token;
    patch.links = { ...rest, [to]: newest };
  }

  // Off for either is off: the team switched it off for this investor.
  const chat = mapOf(raw.chat);
  if (chat && Array.isArray(chat.off) && chat.off.includes(from)) patch.chat = { ...chat, off: [...new Set((chat.off as unknown[]).map((id) => (id === from ? to : id)))] };

  const items = mapOf(raw.items);
  if (items && names(items, from)) {
    const next: Raw = { ...items };
    for (const [id, value] of Object.entries(items)) {
      const item = mapOf(value);
      if (!item || !names(item.views, from)) continue;
      const { views, ...rest } = item;
      const kept = mapOf(views);
      const people = Array.isArray(kept?.people) ? (kept.people as unknown[]) : null;
      if (!kept || !people) {
        // A check that names them where no entry can be read: dropped, as their erase drops it. The next check writes it again.
        next[id] = rest;
        continue;
      }
      const mine = people.filter((p) => [from, to].includes(String(mapOf(p)?.person)));
      const last = mine.reduce<unknown>((a, b) => (a !== undefined && timeOf(a) >= timeOf(b) ? a : b), undefined);
      const moved = { ...kept, people: people.flatMap((p) => (!mine.includes(p) ? [p] : p === last ? [{ ...mapOf(p), person: to }] : [])) };
      next[id] = names(moved, from) ? rest : { ...item, views: moved };
    }
    patch.items = next;
  }
  return Object.keys(patch).length ? { patch, dropped } : null;
}

export interface MovePersonRoomResult {
  /** Whether anything in the room moved, and how many questions did. */
  room: boolean;
  questions: number;
  /** Skipped: the old record is still someone in People, so its link and questions are its own. */
  skipped: "still_a_person" | null;
  /** With skipped: that record still owes the sync that would take it out of Everyone. */
  owesSync?: boolean;
  /** The person they are now has no record yet. */
  noTarget?: boolean;
  /** Something is still under the old id: with owesSync or noTarget, call again once that is put right. */
  holds?: boolean;
  /** The old record's person key, while it is there, so its sync can be made. */
  fromKey?: string | null;
}

const PAGE = 300;

/** Whether the room, or any question, is still under this person id. */
async function heldFor(ctx: TenantContext, personId: string, deps: LinkDeps): Promise<boolean> {
  const repo = forTenant(ctx, deps.db);
  const raw = (await repo.raiseDocs.getById(roomDocId(ctx.tenantId))) as unknown as Raw | null;
  if (raw && [raw.links, raw.chat, raw.items].some((v) => names(v, personId))) return true;
  return (await repo.roomQuestions.count([["personId", "==", personId]])) > 0;
}

/** Everything the room keeps by a person id, gone: for an id nobody has any more. */
async function eraseRoomPerson(ctx: TenantContext, personId: string, deps: LinkDeps): Promise<void> {
  await eraseRoomLinks(ctx, personId, deps);
  await eraseRoomChatPerson(ctx, personId, { db: deps.db });
  await eraseRoomViews(ctx, personId, deps.db);
}

/**
 * Move what the room keeps for `from` to `to`, the same person under the id they have now. The room
 * goes first, in one transaction, since it decides which link opens; then their questions, where one
 * still being answered is kept under the id the room gives their link (questionHolder); and last the
 * link's routing row names them. Safe to repeat: a run that failed part way is finished by the next. With `eraseIfNobody`, what is left when neither
 * record is there any more (the person was erased meanwhile) is erased.
 */
export async function movePersonRoom(ctx: TenantContext, input: { from: string; to: string; eraseIfNobody?: boolean }, deps: LinkDeps = {}): Promise<MovePersonRoomResult> {
  const { from, to } = input;
  if (!ROOM_PERSON_ID.test(from) || !ROOM_PERSON_ID.test(to)) throw new Error("movePersonRoom takes two person ids");
  const out: MovePersonRoomResult = { room: false, questions: 0, skipped: null };
  if (from === to) return out;
  const repo = forTenant(ctx, deps.db);
  const [old, target] = (await Promise.all([repo.contacts.getById(from), repo.contacts.getById(to)])) as unknown as Array<Raw | null>;
  const fromKey = typeof old?.contactKey === "string" ? old.contactKey : null;
  if (Array.isArray(old?.memberOf) && old.memberOf.includes("all")) {
    const owesSync = old.needsSync === true;
    return { ...out, skipped: "still_a_person", owesSync, noTarget: owesSync && !target, holds: await heldFor(ctx, from, deps), fromKey };
  }
  if (!target) {
    if (old || !input.eraseIfNobody) return { ...out, noTarget: true, holds: await heldFor(ctx, from, deps), fromKey };
    await eraseRoomPerson(ctx, from, deps);
    return out;
  }

  let dropped: string | null = null;
  const room = (await repo.raiseDocs.claim(roomDocId(ctx.tenantId), (current) => {
    const moved = roomMoved(current as unknown as Raw, from, to);
    dropped = moved?.dropped ?? null;
    return (moved?.patch ?? null) as Partial<RaiseDoc> | null;
  })) as unknown as Raw | null;
  out.room = !!room;
  // Their questions next: in the room's own database, so the routing table being out of reach leaves none behind.
  for (;;) {
    const page = await repo.roomQuestions.updateWhere([["personId", "==", from]], () => ({ personId: to }), { limit: PAGE });
    out.questions += page.updated;
    // A page that wrote nothing can't get further.
    if (!page.more || !page.updated) break;
  }

  // Read again when nothing moved: a run before this one may have moved the room and not the row.
  const now = room ?? ((await repo.raiseDocs.getById(roomDocId(ctx.tenantId))) as unknown as Raw | null);
  const link = mapOf(mapOf(now?.links)?.[to]);
  if (typeof link?.token === "string" && ROOM_TOKEN.test(link.token)) await ensureRoutingRow(ctx, to, { ...(link as unknown as RoomLink), at: timeOf(link) }, deps);
  // The other link already stopped (the room no longer names it), so its row goes, and with it any
  // row still under the id they had: nothing opens by one, and no erase would look for it there.
  const control = deps.controlDb ?? deps.db;
  if (dropped) await deleteRoomLink(roomTokenHash(dropped), ctx.tenantId, control);
  await deleteRoomLinksOf(ctx.tenantId, from, control);

  // Erased while this ran: their erase looked before all of it was under their id.
  if (!(await repo.contacts.getById(to))) await eraseRoomPerson(ctx, to, deps);
  return out;
}
