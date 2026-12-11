import { personHref } from "@/lib/audience/paths";
import type { EventActor } from "@/lib/ontology/events";
import { agentActionReviewItem, agentActionReviewItemId, getAgentAction, listOpenAgentActions, listRecentAgentActions } from "@/lib/ontology/agentActions";
import { readFaq, type FaqQuestion } from "@/lib/raise/said/faq";
import type { ReviewItem } from "@/lib/review/summary";
import { getTenantById, proposeAgentAction, transitionAgentAction, type AgentProposal, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { agentDedupeKey, isAgentActionId, type AgentAction, type AgentActionId } from "@/lib/types/agentAction";
import { RAISE_FAQ_HREF } from "../paths";
import { roomChatIncluded, type ChatAccessDeps } from "./access";
import { isRoomQuestionsEnabled } from "./flags";
import { ASKED_BY_THREE, askedByThree, isUnanswered, readRecentQuestions, type AskedGroup } from "./questions";
import { ROOM_CHAT_LIMITS as L, type RoomQuestion } from "./types";
import { ROOM_QUESTIONS_REVIEW_WORDS as W } from "./words";

/**
 * Review's rows for Ask the room (ROOM_QUESTIONS_ENABLED), only for a brand with the plan feature
 * room_chat and the Raise kit:
 *
 * - "Questions from investors" (the switch needs the one view, where a person's page lives): one row for each
 *   question it couldn't answer in the last 30 days that nobody answered or set aside, newest first,
 *   at most 3 a link and 20 in all, never one over its link's own cap or one that tried to give
 *   orders. Counted when Review opens from the questions themselves, so nothing else is stored, and a
 *   person's erase takes their rows. No name. Admins Answer it on their page; members Open it.
 * - "Asked by three" (RULE_DECISIONS.room_asked_three): one card when three investors ask the same
 *   question in 30 days and the deck doesn't answer it (questions.ts askedByThree). A card holds the
 *   group's key, its FAQ question's id, a hash of each wording and the count, never words; a group is
 *   the same card again when any of those match, so joining an FAQ question never makes a second
 *   card. None while one is open or was made in the last 30 days, whatever became of it, swept or
 *   not; a card goes after 14 days. The words are read as Review opens. Ask Vizzy for a new version
 *   is kept on the card (approved, with who and when), then opens Vizzy on the newest question by its
 *   id; the card stays in Review with the day it was asked until its 14 days are up, since nothing is
 *   made until a person saves a version, and it can't be asked twice. It no longer counts toward
 *   Review's number, and it stays approved, since the tick declines only proposed actions. Not now
 *   declines it, asked or not.
 */

export const ROOM_THREE_ACTION = "raise_room_three.suggest";
export const ROOM_THREE_AGENT = "raise_room_three" as const;
export const ROOM_THREE_REVIEW_KIND = "raise_room_three" as const;
export const ROOM_THREE_RULE = { rule: "room_asked_three", ruleVersion: 1 } as const;
export const ROOM_THREE_EXPIRY_DAYS = 14;
/** Review rows for one room link, so one investor can't fill Review. */
export const REVIEW_ROWS_PER_LINK = 3;
const DAY_MS = 86_400_000;
const SYSTEM: EventActor = { type: "system", id: ROOM_THREE_AGENT };

export interface RoomReviewDeps extends ChatAccessDeps {
  now?: () => Date;
  loadTenant?: (id: string) => Promise<Tenant | null>;
}

/** "Tue 9 Dec", in the brand's time zone. */
export function shortDay(iso: string, timeZone?: string | null): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", ...(timeZone ? { timeZone } : { timeZone: "UTC" }) }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("weekday")} ${get("day")} ${get("month")}`;
}

/** One question it couldn't answer as a Review row: admins answer it, members open it. Pure. */
export function questionReviewItem(q: RoomQuestion, timeZone: string | null | undefined, admin: boolean): ReviewItem {
  return {
    id: `raise_room_question:${q.id}`,
    kind: "raise_room_question",
    title: W.title,
    detail: W.detail(q.question, shortDay(q.createdAt, timeZone)),
    href: `${personHref(q.personId)}#room-questions`,
    action: admin ? W.open : W.openMember,
    roomQuestion: { id: q.id },
  };
}

/** The newest questions it couldn't answer for Review: at most REVIEW_ROWS_PER_LINK a link. Pure. */
export function reviewQuestions(rows: readonly RoomQuestion[]): RoomQuestion[] {
  const perLink = new Map<string, number>();
  const out: RoomQuestion[] = [];
  for (const q of rows) {
    if (!isUnanswered(q) || q.answer || q.notNow || q.trick || q.cap === "link") continue;
    const n = perLink.get(q.roomLinkId) ?? 0;
    if (n >= REVIEW_ROWS_PER_LINK) continue;
    perLink.set(q.roomLinkId, n + 1);
    out.push(q);
    if (out.length >= L.reviewRows) break;
  }
  return out;
}

/** One card's proposal. Pure. */
export function roomThreeProposal(g: AskedGroup, tenantId: string, at: string): AgentProposal {
  return {
    dedupeKey: agentDedupeKey(ROOM_THREE_ACTION, g.key, at.slice(0, 7)),
    agent: ROOM_THREE_AGENT,
    action: ROOM_THREE_ACTION,
    target: { type: "brand", id: tenantId },
    personId: null,
    proposal: { key: g.key, faqId: g.faqId, words: g.words, count: g.people, ...ROOM_THREE_RULE },
    basis: null,
    signals: [],
    review: { kind: ROOM_THREE_REVIEW_KIND, href: RAISE_FAQ_HREF },
    requestedBy: SYSTEM,
    expiresAt: new Date(Date.parse(at) + ROOM_THREE_EXPIRY_DAYS * DAY_MS).toISOString(),
    at,
  };
}

const partsOf = (a: Pick<AgentAction, "proposal">) => {
  const p = (a.proposal ?? {}) as Record<string, unknown>;
  return {
    key: typeof p.key === "string" ? p.key : null,
    faqId: typeof p.faqId === "string" ? p.faqId : null,
    words: Array.isArray(p.words) ? p.words.filter((w): w is string => typeof w === "string") : [],
    count: typeof p.count === "number" ? p.count : 0,
  };
};

/** What the cards made in the last 30 days are about, in any state (a proposed one past its expiry and not yet swept too). */
interface Busy {
  keys: Set<string>;
  faqIds: Set<string>;
  words: Set<string>;
}

async function recentCards(ctx: TenantContext, now: Date, db?: FirestoreLike): Promise<Busy> {
  const from = new Date(now.getTime() - ASKED_BY_THREE.days * DAY_MS).toISOString();
  // The same index as Work's log (action, state, createdAt desc): equality and a range on createdAt.
  const cards = (await Promise.all((["proposed", "approved", "acted", "declined", "undone"] as const).map((state) => listRecentAgentActions(ctx, { action: ROOM_THREE_ACTION, state, createdFrom: from, limit: 50, db })))).flat();
  const busy: Busy = { keys: new Set(), faqIds: new Set(), words: new Set() };
  for (const c of cards) {
    const p = partsOf(c);
    if (p.key) busy.keys.add(p.key);
    if (p.faqId) busy.faqIds.add(p.faqId);
    for (const w of p.words) busy.words.add(w);
  }
  return busy;
}

/** Whether a group already had a card: the same key, FAQ question or any one of its wordings. Pure. */
export const groupHadCard = (g: Pick<AskedGroup, "key" | "faqId" | "words">, busy: Busy) => busy.keys.has(g.key) || (!!g.faqId && busy.faqIds.has(g.faqId)) || g.words.some((w) => busy.words.has(w));

/** Raise the Asked by three cards that are due. Returns how many were made. */
export async function proposeRoomThree(ctx: TenantContext, rows: readonly RoomQuestion[], faq: readonly FaqQuestion[], deps: { db?: FirestoreLike; now: Date }): Promise<number> {
  const groups = askedByThree(rows, faq, deps.now);
  if (!groups.length) return 0;
  const busy = await recentCards(ctx, deps.now, deps.db);
  const at = deps.now.toISOString();
  let made = 0;
  for (const g of groups) {
    if (groupHadCard(g, busy)) continue;
    const r = await proposeAgentAction(ctx, roomThreeProposal(g, ctx.tenantId, at), { db: deps.db });
    if (r.outcome === "created") made += 1;
    busy.keys.add(g.key);
    if (g.faqId) busy.faqIds.add(g.faqId);
    for (const w of g.words) busy.words.add(w);
  }
  return made;
}

/**
 * Review's rows: questions it couldn't answer, then the Asked by three cards (raised first, as Review
 * opens). Never throws past one read: Review shows what it can.
 */
export async function roomQuestionReviewItems(ctx: TenantContext, db?: FirestoreLike, deps: RoomReviewDeps = {}): Promise<ReviewItem[]> {
  if (!isRoomQuestionsEnabled()) return [];
  const inc = await roomChatIncluded(ctx, deps).catch(() => ({ kit: false, chat: false }));
  if (!inc.kit || !inc.chat) return [];
  const now = deps.now?.() ?? new Date();
  const [rows, faq, tenant] = await Promise.all([
    readRecentQuestions(ctx, new Date(now.getTime() - ASKED_BY_THREE.days * DAY_MS), { db }),
    readFaq(ctx, db).catch(() => []),
    (deps.loadTenant ?? ((id: string) => getTenantById(id, db)))(ctx.tenantId).catch(() => null),
  ]);
  const unanswered = reviewQuestions(rows).map((q) => questionReviewItem(q, tenant?.timeZone, ctx.role === "admin"));

  await proposeRoomThree(ctx, rows, faq, { db, now }).catch((err) => {
    console.warn(`[raise] asked by three for ${ctx.tenantId} failed:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return 0;
  });
  const [proposed, asked] = await Promise.all([
    listOpenAgentActions(ctx, { action: ROOM_THREE_ACTION, limit: 20, now: now.toISOString(), db }),
    // Asked cards stay in Review until their own 14 days are up.
    listRecentAgentActions(ctx, { action: ROOM_THREE_ACTION, state: "approved", createdFrom: new Date(now.getTime() - ROOM_THREE_EXPIRY_DAYS * DAY_MS).toISOString(), limit: 20, db }).then((rows) => rows.filter((a) => a.expiresAt > now.toISOString())),
  ]);
  const open = [...proposed, ...asked].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const three: ReviewItem[] = [];
  for (const a of open) {
    const p = partsOf(a);
    // The words: the FAQ question's, else the newest question of the group still kept.
    const group = groupNow(rows, faq, p, now);
    const words = (p.faqId ? faq.find((f) => f.id === p.faqId)?.q : null) ?? (group ? rows.find((r) => r.id === group.newestId)?.question : null);
    if (!words) continue;
    const copy = { title: W.threeTitle(p.count), detail: W.threeDetail(words), action: W.threeOpen };
    // An asked card (approved) is no open action any more, so its row is built here, with the day it was asked.
    const item = a.state === "approved" ? { id: agentActionReviewItemId(a.id), kind: ROOM_THREE_REVIEW_KIND, href: RAISE_FAQ_HREF, ...copy } : agentActionReviewItem(a, copy);
    if (item) three.push({ ...item, roomThree: { id: a.id, rev: a.rev, questionId: group?.newestId ?? null, askedAt: a.state === "approved" ? (a.decidedAt ?? null) : null } });
  }
  return [...unanswered, ...three];
}

/** A card's group as it is now (matched by key, FAQ question or a wording), or null once none of it is kept. */
function groupNow(rows: readonly RoomQuestion[], faq: readonly FaqQuestion[], p: ReturnType<typeof partsOf>, now: Date): AskedGroup | null {
  const busy: Busy = { keys: new Set(p.key ? [p.key] : []), faqIds: new Set(p.faqId ? [p.faqId] : []), words: new Set(p.words) };
  return askedByThree(rows, faq, now).find((g) => groupHadCard(g, busy)) ?? null;
}

// --- Deciding a card ------------------------------------------------------------------------------

export type ApiResult = { status: number; body: unknown };
const NOT_FOUND: ApiResult = { status: 404, body: { error: "not_found" } };
const STALE: ApiResult = { status: 409, body: { error: "stale" } };

/**
 * Ask Vizzy for a new version ("asked": the card moves to approved, with who and when, and stays in
 * Review), or Not now ("dismiss": declined, asked or not). Names the rev the card showed, so a second
 * click on a card already asked is stale and never asks Vizzy twice.
 */
export async function decideRoomThree(ctx: TenantContext, id: string, input: { decision: "asked" | "dismiss"; rev: number }, deps: { db?: FirestoreLike; now?: () => Date } = {}): Promise<ApiResult> {
  if (!isAgentActionId(id)) return NOT_FOUND;
  const a = await getAgentAction(ctx, id as AgentActionId, { db: deps.db });
  if (!a || a.action !== ROOM_THREE_ACTION) return NOT_FOUND;
  const from = input.decision === "asked" ? ["proposed"] : ["proposed", "approved"];
  if (!from.includes(a.state) || a.rev !== input.rev) return STALE;
  const by: EventActor = { type: "member", id: ctx.userId ?? null };
  const at = (deps.now?.() ?? new Date()).toISOString();
  const r =
    input.decision === "asked"
      ? await transitionAgentAction(ctx, a.id, { to: "approved", by, at, expectRev: input.rev }, { db: deps.db })
      : await transitionAgentAction(ctx, a.id, { to: "declined", reason: "dismissed", by, at, expectRev: input.rev }, { db: deps.db });
  if (!r.ok) return r.error === "not_found" ? NOT_FOUND : STALE;
  return { status: 200, body: { ok: true, rev: r.action.rev } };
}
