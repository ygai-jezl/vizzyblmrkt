import { createHash, randomBytes } from "node:crypto";
import { vizzyChatDays } from "@/lib/agents/flags";
import type { RaiseDoc } from "@/lib/raise/docs/types";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { readRoomLinks, roomTokenHash } from "../links";
import { roomDocId } from "../store";
import { RoomDocSchema } from "../types";
import { ROOM_CHAT_LIMITS as L, ROOM_LINK_ID, type AnswerSource, type DeclineKind, type RoomChatSettings, type RoomCounter, type RoomOutcome, type RoomQuestion } from "./types";

/**
 * Ask the room's store (ROOM_CHAT_ENABLED), only through forTenant(ctx):
 * - each question an investor asks is one `room_questions` row in the brand's region, with
 *   `ttlAt` (VIZZY_CHAT_DAYS on, 180 by default) for Firestore's time to live, and goes with the
 *   person's erase or when an admin switches their link off and deletes its questions;
 * - the brand's settings sit on its one room doc (`chat`), changed in a transaction that touches
 *   nothing else in the room;
 * - each link's count today and the brand's count this month are counter documents of their own in
 *   `room_counters`, each counted in a transaction, so a question never writes the room doc.
 *
 * A room page reads its own link's newest questions, (tenantId, roomLinkId, createdAt desc). Erase
 * and export are by equality only.
 */

const DAY_MS = 86_400_000;
const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** A room link's id in room_questions: from its token, never the token or its routing hash. */
export function roomLinkIdOf(token: string): string {
  return `rl_${createHash("sha256").update(`room_link|${roomTokenHash(token)}`).digest("hex").slice(0, 20)}`;
}

const newQuestionId = () => `rqn_${[...randomBytes(16)].map((b) => ALPHABET[b % ALPHABET.length]).join("")}`;

/** "2026-12", the month a question is counted in (UTC). */
export const chatMonth = (now: Date) => now.toISOString().slice(0, 7);

export interface StoreDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

const nowOf = (deps: StoreDeps) => deps.now?.() ?? new Date();

export interface NewQuestion {
  roomLinkId: string;
  personId: string;
  question: string;
  reply: string;
  outcome: RoomOutcome;
  declineKind?: DeclineKind;
  sources: AnswerSource[];
  trick: boolean;
  made?: Record<string, unknown>;
  cap?: "link" | "brand";
}

/** Keep one question. Its time to live is VIZZY_CHAT_DAYS days on. */
export async function saveRoomQuestion(ctx: TenantContext, q: NewQuestion, deps: StoreDeps = {}): Promise<RoomQuestion> {
  if (!ROOM_LINK_ID.test(q.roomLinkId)) throw new Error("not a room link id");
  const now = nowOf(deps);
  const row: Omit<RoomQuestion, "id" | "tenantId"> = {
    roomLinkId: q.roomLinkId,
    personId: q.personId,
    question: q.question.slice(0, L.question),
    reply: q.reply.slice(0, L.reply),
    outcome: q.outcome,
    ...(q.declineKind ? { declineKind: q.declineKind } : {}),
    sources: q.sources.slice(0, 8),
    trick: q.trick,
    ...(q.made ? { made: q.made } : {}),
    ...(q.cap ? { cap: q.cap } : {}),
    createdAt: now.toISOString(),
    ttlAt: new Date(now.getTime() + vizzyChatDays() * DAY_MS),
  };
  return forTenant(ctx, deps.db).roomQuestions.create(newQuestionId(), row);
}

/** A link's newest questions, oldest first, at most `limit`. */
export async function readLinkQuestions(ctx: TenantContext, roomLinkId: string, deps: StoreDeps & { limit?: number } = {}): Promise<RoomQuestion[]> {
  if (!ROOM_LINK_ID.test(roomLinkId)) return [];
  const rows = await forTenant(ctx, deps.db).roomQuestions.find({ where: [["roomLinkId", "==", roomLinkId]], orderBy: [["createdAt", "desc"]], limit: deps.limit ?? L.thread });
  return rows.reverse();
}

const COUNTER_DAY_TTL_MS = 3 * DAY_MS;
const COUNTER_MONTH_TTL_MS = 40 * DAY_MS;

/** A counter's id: the brand's own id in it, so one brand's never meets another's. */
export const roomCounterId = {
  day: (tenantId: string, roomLinkId: string, day: string) => `rc_${tenantId}_d_${roomLinkId}_${day}`,
  month: (tenantId: string, month: string) => `rc_${tenantId}_m_${month}`,
};

/** Take one slot on a counter in a transaction on its own document: false when it is at its cap. */
async function takeSlot(ctx: TenantContext, id: string, cap: number, base: Pick<RoomCounter, "kind" | "period" | "roomLinkId">, ttlMs: number, deps: StoreDeps): Promise<boolean> {
  let full = false;
  await forTenant(ctx, deps.db).roomCounters.upsert(
    id,
    () => ({ ...base, n: 1, ttlAt: new Date(nowOf(deps).getTime() + ttlMs) }),
    (current) => {
      const n = typeof current.n === "number" ? current.n : 0;
      if (n >= cap) {
        full = true;
        return null;
      }
      return { n: n + 1 };
    },
  );
  return !full;
}

/**
 * Count one question toward its link's 20 today (UTC) before anything else, in a transaction on the
 * link's own counter for the day (room_counters), never the room doc: false when the link has asked
 * 20 today. Parallel posts can never pass 20.
 */
export async function takeLinkDayQuestion(ctx: TenantContext, roomLinkId: string, deps: StoreDeps = {}): Promise<boolean> {
  const day = nowOf(deps).toISOString().slice(0, 10);
  return takeSlot(ctx, roomCounterId.day(ctx.tenantId, roomLinkId, day), L.perLinkDay, { kind: "link_day", period: day, roomLinkId }, COUNTER_DAY_TTL_MS, deps);
}

/**
 * Count one question toward the brand's 300 this month before the model sees it, on the brand's own
 * counter for the month: false when it has used them. A failed call is not given back: the cap
 * bounds what can be spent, so it counts what was tried.
 */
export async function takeMonthQuestion(ctx: TenantContext, deps: StoreDeps = {}): Promise<boolean> {
  const month = chatMonth(nowOf(deps));
  return takeSlot(ctx, roomCounterId.month(ctx.tenantId, month), L.perBrandMonth, { kind: "brand_month", period: month }, COUNTER_MONTH_TTL_MS, deps);
}

/** Questions sent to the model this month. */
export async function monthUse(ctx: TenantContext, deps: StoreDeps = {}): Promise<number> {
  const c = await forTenant(ctx, deps.db).roomCounters.getById(roomCounterId.month(ctx.tenantId, chatMonth(nowOf(deps)))).catch(() => null);
  return typeof c?.n === "number" ? c.n : 0;
}

export type ChatSettingsError = "unreadable" | "refused";

class Refused extends Error {}

/**
 * Change the brand's Ask the room settings in a transaction, making the room the first time (as an
 * empty investor list). Touches nothing else in the room. A kept room that doesn't read is refused,
 * and so is a change that returns null; neither writes anything.
 */
export async function changeChatSettings(
  ctx: TenantContext,
  change: (current: RoomChatSettings | undefined) => RoomChatSettings | null,
  deps: StoreDeps = {},
): Promise<{ ok: true; chat: RoomChatSettings } | { ok: false; error: ChatSettingsError }> {
  const at = nowOf(deps).toISOString();
  let out: RoomChatSettings | null = null;
  let unreadable = false;
  let refused = false;
  try {
    await forTenant(ctx, deps.db).raiseDocs.upsert(
      roomDocId(ctx.tenantId),
      () => {
        out = change(undefined);
        if (!out) throw new Refused();
        return { kind: "room", kit: "investor", items: {}, custom: [], chat: out, updatedAt: at } as unknown as Omit<RaiseDoc, "id" | "tenantId">;
      },
      (current) => {
        const p = RoomDocSchema.safeParse(current);
        if (!p.success) {
          unreadable = true;
          return null;
        }
        out = change(p.data.chat);
        if (!out) {
          refused = true;
          return null;
        }
        return { chat: out } as unknown as Partial<RaiseDoc>;
      },
    );
  } catch (err) {
    if (!(err instanceof Refused)) throw err;
    refused = true;
  }
  if (refused) return { ok: false, error: "refused" };
  if (unreadable || !out) return { ok: false, error: "unreadable" };
  return { ok: true, chat: out };
}

/**
 * Delete a person's room questions (their erase, or an admin switching their link off with "and
 * delete their questions"), or one link's. Equality only, so no composite index. Safe to repeat. A
 * count only.
 */
export async function eraseRoomQuestions(ctx: TenantContext, by: { personId: string } | { roomLinkId: string }, deps: StoreDeps = {}): Promise<number> {
  const [field, value] = "personId" in by ? (["personId", by.personId] as const) : (["roomLinkId", by.roomLinkId] as const);
  if (!value) return 0;
  return forTenant(ctx, deps.db).roomQuestions.deleteWhere([[field, "==", value]]);
}

/**
 * Ask the room on or off for one investor, kept on the brand's settings by their person id, so it
 * outlives their link: Switch off then Make link keeps it as it was. Turning one more off past
 * ROOM_CHAT_LIMITS.off is refused.
 */
export async function setPersonChat(ctx: TenantContext, personId: string, on: boolean, deps: StoreDeps = {}): Promise<{ ok: true; chat: RoomChatSettings } | { ok: false; error: ChatSettingsError }> {
  const at = nowOf(deps).toISOString();
  return changeChatSettings(
    ctx,
    (current) => {
      const off = (current?.off ?? []).filter((id) => id !== personId);
      // At most ROOM_CHAT_LIMITS.off people off: one more is refused, never written over the rest.
      if (!on && off.length >= L.off) return null;
      // Everything else in the settings stays as it is.
      return { ...(current ?? { on: false, lines: [] }), off: on ? off : [...off, personId], at, ...(ctx.userId ? { by: ctx.userId } : {}) };
    },
    deps,
  );
}

/**
 * A person's erase, whatever any switch says: their questions go, and so does their id on the
 * brand's off list, as stored, so a room that doesn't read lets go of them too. Never makes a room
 * or settings that weren't there.
 */
export async function eraseRoomChatPerson(ctx: TenantContext, personId: string, deps: StoreDeps = {}): Promise<number> {
  const deleted = await eraseRoomQuestions(ctx, { personId }, deps);
  await forTenant(ctx, deps.db).raiseDocs.claim(roomDocId(ctx.tenantId), (current) => {
    const chat = (current as unknown as { chat?: { off?: unknown } | null }).chat;
    const off = chat && typeof chat === "object" ? chat.off : null;
    if (!Array.isArray(off) || !off.includes(personId)) return null;
    return { chat: { ...chat, off: off.filter((id) => id !== personId) } } as unknown as Partial<RaiseDoc>;
  });
  return deleted;
}

/**
 * Who to keep a question under, or null to keep nothing: the person whose link this is in the
 * brand's room now, while they are still in its People. Read just before a question is saved, so
 * one waiting on the model while they were erased, or their link switched off or replaced, is never
 * kept, and one asked while their id changed (../follow.ts) is kept under the id they have now.
 */
export async function questionHolder(ctx: TenantContext, roomLinkId: string, deps: StoreDeps = {}): Promise<string | null> {
  const links = await readRoomLinks(ctx, deps.db).catch(() => ({}) as Record<string, { token: string }>);
  const personId = Object.keys(links).find((id) => roomLinkIdOf(links[id]!.token) === roomLinkId);
  if (!personId) return null;
  return (await forTenant(ctx, deps.db).contacts.getById(personId).catch(() => null)) ? personId : null;
}
