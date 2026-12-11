import { personHref } from "@/lib/audience/paths";
import type { EventActor } from "@/lib/ontology/events";
import { agentActionReviewItem, getAgentAction, listOpenAgentActions, listRecentAgentActions } from "@/lib/ontology/agentActions";
import { readFaq, type FaqQuestion } from "@/lib/raise/said/faq";
import type { ReviewItem } from "@/lib/review/summary";
import { getTenantById, proposeAgentAction, transitionAgentAction, type AgentProposal, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { agentDedupeKey, isAgentActionId, type AgentAction, type AgentActionId } from "@/lib/types/agentAction";
import { RAISE_FAQ_HREF } from "../paths";
import { roomChatIncluded, type ChatAccessDeps } from "./access";
import { ASKED_BY_THREE, askedByThree, isUnanswered, readRecentQuestions, type AskedGroup } from "./questions";
import { ROOM_CHAT_LIMITS as L, type RoomQuestion } from "./types";
import { ROOM_QUESTIONS_REVIEW_WORDS as W } from "./words";

/**
 * Review's rows for Ask the room (ROOM_QUESTIONS_ENABLED), only for a brand with the plan feature
 * room_chat and the Raise kit:
 *
 * - "Questions from investors": one row for each question it couldn't answer in the last 30 days that
 *   nobody answered or set aside, newest first, at most 20. Counted when Review opens from the
 *   questions themselves, so nothing else is stored, and a person's erase takes their rows. The
 *   question's words are read from the row as Review opens; no name. Answer it opens their page.
 * - "Asked by three" (RULE_DECISIONS.room_asked_three): one card when the same question came from
 *   three investors (different room links) in 30 days and the deck doesn't answer it (questions.ts
 *   askedByThree). One card a question a calendar month (its dedupe key), and none while one for it is
 *   open or one was made in the last 30 days, whatever became of it. A card goes after 14 days. It
 *   holds only the group's key, its FAQ question's id and the count; the words are read as Review
 *   opens, from the FAQ or the newest question. Ask Vizzy for a new version, and Not now.
 */

export const ROOM_THREE_ACTION = "raise_room_three.suggest";
export const ROOM_THREE_AGENT = "raise_room_three" as const;
export const ROOM_THREE_REVIEW_KIND = "raise_room_three" as const;
export const ROOM_THREE_RULE = { rule: "room_asked_three", ruleVersion: 1 } as const;
export const ROOM_THREE_EXPIRY_DAYS = 14;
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

/** One question it couldn't answer as a Review row. Pure. */
export function questionReviewItem(q: RoomQuestion, timeZone?: string | null): ReviewItem {
  return {
    id: `raise_room_question:${q.id}`,
    kind: "raise_room_question",
    title: W.title,
    detail: W.detail(q.question, shortDay(q.createdAt, timeZone)),
    href: `${personHref(q.personId)}#room-questions`,
    action: W.open,
    roomQuestion: { id: q.id, question: q.question },
  };
}

/** One card's proposal. Pure. */
export function roomThreeProposal(g: AskedGroup, tenantId: string, at: string): AgentProposal {
  return {
    dedupeKey: agentDedupeKey(ROOM_THREE_ACTION, g.key, at.slice(0, 7)),
    agent: ROOM_THREE_AGENT,
    action: ROOM_THREE_ACTION,
    target: { type: "brand", id: tenantId },
    personId: null,
    proposal: { key: g.key, faqId: g.faqId, count: g.links, ...ROOM_THREE_RULE },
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
  return { key: typeof p.key === "string" ? p.key : null, faqId: typeof p.faqId === "string" ? p.faqId : null, count: typeof p.count === "number" ? p.count : 0 };
};

/** The groups with a card open now or made in the last 30 days, in any state: none gets another yet. */
async function groupsWithARecentCard(ctx: TenantContext, now: Date, db?: FirestoreLike): Promise<Set<string>> {
  const from = new Date(now.getTime() - ASKED_BY_THREE.days * DAY_MS).toISOString();
  const [open, ...recent] = await Promise.all([
    listOpenAgentActions(ctx, { action: ROOM_THREE_ACTION, limit: 50, now: now.toISOString(), db }),
    // The same index as Work's log (action, state, createdAt desc): equality and a range on createdAt.
    ...(["approved", "acted", "declined", "undone"] as const).map((state) => listRecentAgentActions(ctx, { action: ROOM_THREE_ACTION, state, createdFrom: from, limit: 50, db })),
  ]);
  return new Set([...open, ...recent.flat()].map((a) => partsOf(a).key).filter((k): k is string => Boolean(k)));
}

/** Raise the Asked by three cards that are due. Returns how many were made. */
export async function proposeRoomThree(ctx: TenantContext, rows: readonly RoomQuestion[], faq: readonly FaqQuestion[], deps: { db?: FirestoreLike; now: Date }): Promise<number> {
  const groups = askedByThree(rows, faq, deps.now);
  if (!groups.length) return 0;
  const busy = await groupsWithARecentCard(ctx, deps.now, deps.db);
  const at = deps.now.toISOString();
  let made = 0;
  for (const g of groups) {
    if (busy.has(g.key)) continue;
    const r = await proposeAgentAction(ctx, roomThreeProposal(g, ctx.tenantId, at), { db: deps.db });
    if (r.outcome === "created") made += 1;
    busy.add(g.key);
  }
  return made;
}

/**
 * Review's rows: questions it couldn't answer, then the Asked by three cards (raised first, as Review
 * opens). Never throws past one read: Review shows what it can.
 */
export async function roomQuestionReviewItems(ctx: TenantContext, db?: FirestoreLike, deps: RoomReviewDeps = {}): Promise<ReviewItem[]> {
  const inc = await roomChatIncluded(ctx, deps).catch(() => ({ kit: false, chat: false }));
  if (!inc.kit || !inc.chat) return [];
  const now = deps.now?.() ?? new Date();
  const [rows, faq, tenant] = await Promise.all([
    readRecentQuestions(ctx, new Date(now.getTime() - ASKED_BY_THREE.days * DAY_MS), { db }),
    readFaq(ctx, db).catch(() => []),
    (deps.loadTenant ?? ((id: string) => getTenantById(id, db)))(ctx.tenantId).catch(() => null),
  ]);
  const unanswered = rows
    .filter((q) => isUnanswered(q) && !q.answer && !q.notNow && !q.trick)
    .slice(0, L.reviewRows)
    .map((q) => questionReviewItem(q, tenant?.timeZone));

  await proposeRoomThree(ctx, rows, faq, { db, now }).catch((err) => {
    console.warn(`[raise] asked by three for ${ctx.tenantId} failed:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return 0;
  });
  const open = await listOpenAgentActions(ctx, { action: ROOM_THREE_ACTION, limit: 20, now: now.toISOString(), db });
  const three: ReviewItem[] = [];
  for (const a of open) {
    const p = partsOf(a);
    // The words: the FAQ question's, else the newest question of the group still kept.
    const words = (p.faqId ? faq.find((f) => f.id === p.faqId)?.q : null) ?? newestWords(rows, faq, p.key, now);
    if (!words) continue;
    const item = agentActionReviewItem(a, { title: W.threeTitle(p.count), detail: W.threeDetail(words), action: W.threeOpen });
    if (item) three.push({ ...item, roomThree: { id: a.id, rev: a.rev, question: words } });
  }
  return [...unanswered, ...three];
}

/** The newest kept question's words in a group, or null once none is kept. */
function newestWords(rows: readonly RoomQuestion[], faq: readonly FaqQuestion[], key: string | null, now: Date): string | null {
  if (!key) return null;
  const g = askedByThree(rows, faq, now).find((x) => x.key === key);
  return g ? (rows.find((r) => r.id === g.newestId)?.question ?? null) : null;
}

// --- Deciding a card ------------------------------------------------------------------------------

export type ApiResult = { status: number; body: unknown };
const NOT_FOUND: ApiResult = { status: 404, body: { error: "not_found" } };
const STALE: ApiResult = { status: 409, body: { error: "stale" } };

/** Asked Vizzy for a new version (acted), or Not now (declined). Names the rev the card showed. */
export async function decideRoomThree(ctx: TenantContext, id: string, input: { decision: "asked" | "dismiss"; rev: number }, deps: { db?: FirestoreLike; now?: () => Date } = {}): Promise<ApiResult> {
  if (!isAgentActionId(id)) return NOT_FOUND;
  const a = await getAgentAction(ctx, id as AgentActionId, { db: deps.db });
  if (!a || a.action !== ROOM_THREE_ACTION) return NOT_FOUND;
  if (a.state !== "proposed" || a.rev !== input.rev) return STALE;
  const by: EventActor = { type: "member", id: ctx.userId ?? null };
  const at = (deps.now?.() ?? new Date()).toISOString();
  const r =
    input.decision === "dismiss"
      ? await transitionAgentAction(ctx, a.id, { to: "declined", reason: "dismissed", by, at, expectRev: input.rev }, { db: deps.db })
      : await transitionAgentAction(ctx, a.id, { to: "acted", by, at, expectRev: input.rev, result: { askedVizzy: true } }, { db: deps.db });
  if (!r.ok) return r.error === "not_found" ? NOT_FOUND : STALE;
  return { status: 200, body: { ok: true } };
}
