import { z } from "zod";
import { readFieldList } from "@/lib/audience/fieldList";
import { fieldTag } from "@/lib/audience/fieldTags";
import { agentActionReviewItem, getAgentAction, listOpenAgentActions, listRecentAgentActions } from "@/lib/ontology/agentActions";
import { countAction } from "@/lib/plans/meter";
import type { EventActor } from "@/lib/ontology/events";
import type { ReviewItem } from "@/lib/review/summary";
import { forTenant, proposeAgentAction, transitionAgentAction, type AgentProposal, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isAgentActionId, agentDedupeKey, type AgentAction, type AgentActionId } from "@/lib/types/agentAction";
import { REVISE_LIMIT, canUseRaiseKit, overLimit } from "@/lib/raise/docs/adminApi";
import { raiseDocHref } from "@/lib/raise/docs/paths";
import { reviseDeck, type ReviseDeps, type ReviseOp } from "@/lib/raise/docs/revise";
import { listDeckLinks, readRaiseDoc, type StoreDeps } from "@/lib/raise/docs/store";
import { SECTION_KEYS, type RaiseDoc, type SectionKey } from "@/lib/raise/docs/types";
import { SECTION_LABEL } from "@/lib/raise/docs/words";
import { reasonOf } from "@/lib/raise/reasons";
import { raiseFieldsOf, type ReasonOption } from "@/lib/raise/pipeline/fields";
import { parseDeckSent } from "./deckSent";
import { THREE_ALIKE_WORDS as W } from "./words";
import { recordDeckChange } from "@/lib/agentRecord/deckDrafts";

/**
 * Three alike (RAISE_REASONS_ENABLED, decision 7; RULE_DECISIONS.three_alike): when three funds pass
 * for the same reason on the same version of the main deck (their Deck sent names it, or a fund copy
 * made from it, and their Pass reason is a fixed reason whose fix goes in the deck), YouGrow offers
 * the fix in Review. A pass on a fund copy counts against the main deck's version the copy was made
 * from (`copyOf`, followed back to the main deck), so funds sent their own copies pool. Counted from
 * the board's own fields when Review opens; nothing new is stored about a person, and the card holds
 * only the main deck, its version, the reason key and the count. "No reason" and "Something else"
 * never count. Only for a brand with the Raise kit.
 *
 * One card per deck version and reason ever (its dedupe key), and at most one card a week for a
 * deck: none while one is open or one was made in the last 7 days, whatever became of it. A card
 * goes after 14 days. Make the next version runs Vizzy's revise on the main deck's slide the reason
 * is about (one model call, counted like a deck draft) and saves it as a draft version; fund copies
 * already sent stay as they were. Not now declines it. What the team accepts or dismisses stays on
 * the card, for learning later.
 */

export const THREE_ALIKE_ACTION = "raise_three_alike.suggest";
export const THREE_ALIKE_AGENT = "raise_three_alike" as const;
export const THREE_ALIKE_REVIEW_KIND = "raise_three_alike" as const;
export const THREE_ALIKE_RULE = { rule: "three_alike", ruleVersion: 1 } as const;
export const THREE_ALIKE_MIN = 3;
export const THREE_ALIKE_EXPIRY_DAYS = 14;
/** Days after a deck's last card before it can have another. */
export const THREE_ALIKE_QUIET_DAYS = 7;
/** How far copyOf is followed back to the main deck. */
const MAX_HOPS = 8;
/** Passed people read per Passed option. */
const READ_CAP = 500;
const DAY_MS = 86_400_000;
const SYSTEM: EventActor = { type: "system", id: THREE_ALIKE_AGENT };
/** A value's path for a read projection, as the board names it. */
const valuePath = (fieldId: string) => ["fields", fieldId].join(".");

/** The slide a reason's fix goes on: only reasons whose fix is in the deck have one. */
export const FIX_SECTION: Readonly<Record<string, SectionKey>> = Object.freeze({
  retention: "traction",
  unit_economics: "business_model",
  gtm_unclear: "go_to_market",
  market_small: "market",
  crowded: "competition",
  timing: "why_now",
  product_unclear: "solution",
  no_moat: "competition",
  tech_risk: "product",
});

export interface Passed {
  reasonOptionId: unknown;
  deckSent: unknown;
}

export interface AlikeGroup {
  docId: string;
  n: number;
  reason: string;
  count: number;
}

export type DeckLinks = ReadonlyMap<string, { copyOf?: { docId: string; n: number } }>;

/**
 * The main deck and version a sent deck came from: a fund copy's `copyOf`, followed back to a deck
 * that is no copy (a copy of a copy goes back to the version the first copy came from). Null when the
 * sent deck, or a deck on the way, is gone. Pure.
 */
export function rootOf(sent: { docId: string; n: number }, links: DeckLinks): { docId: string; n: number } | null {
  let at = sent;
  const seen = new Set<string>();
  for (let hop = 0; hop <= MAX_HOPS; hop += 1) {
    const link = links.get(at.docId);
    if (!link) return null;
    if (!link.copyOf || seen.has(at.docId)) return at;
    seen.add(at.docId);
    at = { docId: link.copyOf.docId, n: link.copyOf.n };
  }
  return null;
}

/**
 * The main deck versions three or more passes share a fixable reason on, most first. With `links`, a
 * pass on a fund copy counts against the main deck's version (rootOf); without, against the deck
 * its Deck sent names. Pure.
 */
export function threeAlikeGroups(people: readonly Passed[], reasons: readonly ReasonOption[], links?: DeckLinks): AlikeGroup[] {
  const keyOf = new Map(reasons.map((o) => [o.optionId, o.key]));
  const counts = new Map<string, AlikeGroup>();
  for (const p of people) {
    const key = typeof p.reasonOptionId === "string" ? keyOf.get(p.reasonOptionId) : null;
    if (!key || !FIX_SECTION[key]) continue;
    const named = parseDeckSent(p.deckSent);
    const sent = named && links ? rootOf(named, links) : named;
    if (!sent) continue;
    const id = `${sent.docId}|${sent.n}|${key}`;
    const g = counts.get(id) ?? { docId: sent.docId, n: sent.n, reason: key, count: 0 };
    g.count += 1;
    counts.set(id, g);
  }
  return [...counts.values()].filter((g) => g.count >= THREE_ALIKE_MIN).sort((a, b) => b.count - a.count || a.docId.localeCompare(b.docId) || a.n - b.n);
}

/** The changes the fix makes: rewrite the reason's slide and its talk track, or add that slide. Pure. */
export function fixOps(doc: Pick<RaiseDoc, "current">, reason: string): { ops: ReviseOp[]; words: string } | null {
  const section = FIX_SECTION[reason];
  const r = reasonOf(reason);
  if (!section || !r) return null;
  const slides = doc.current.slides;
  const at = slides.findIndex((s) => s.section === section);
  const ask = W.ask(r.label);
  if (at >= 0) {
    return { ops: [{ change: "rewrite", slide: at + 1, ask }, { change: "notes", slide: at + 1, ask }], words: W.fixSlide(SECTION_LABEL[section], r.label) };
  }
  const order = SECTION_KEYS.indexOf(section);
  let after = 0;
  slides.forEach((s, i) => {
    if (SECTION_KEYS.indexOf(s.section) < order) after = i + 1;
  });
  return { ops: [{ change: "add", after, section, ask }], words: W.addSlide(SECTION_LABEL[section], r.label) };
}

/** One card's proposal. Pure. */
export function threeAlikeProposal(g: AlikeGroup, doc: Pick<RaiseDoc, "id" | "title" | "tenantId">, at: string): AgentProposal {
  return {
    dedupeKey: agentDedupeKey(THREE_ALIKE_ACTION, g.docId, String(g.n), g.reason),
    agent: THREE_ALIKE_AGENT,
    action: THREE_ALIKE_ACTION,
    target: { type: "brand", id: doc.tenantId },
    personId: null,
    proposal: { docId: g.docId, n: g.n, reason: g.reason, count: g.count, title: doc.title.slice(0, 80), ...THREE_ALIKE_RULE },
    basis: null,
    signals: [],
    review: { kind: THREE_ALIKE_REVIEW_KIND, href: raiseDocHref(g.docId) },
    requestedBy: SYSTEM,
    expiresAt: new Date(Date.parse(at) + THREE_ALIKE_EXPIRY_DAYS * DAY_MS).toISOString(),
    at,
  };
}

const partsOf = (a: Pick<AgentAction, "proposal">) => {
  const p = (a.proposal ?? {}) as Record<string, unknown>;
  return {
    docId: typeof p.docId === "string" ? p.docId : null,
    n: typeof p.n === "number" ? p.n : null,
    reason: typeof p.reason === "string" ? p.reason : null,
    count: typeof p.count === "number" ? p.count : 0,
    title: typeof p.title === "string" ? p.title : "",
  };
};

/** The decks with a card open now or made in the last 7 days, in any state: none gets another yet. */
async function decksWithARecentCard(ctx: TenantContext, now: Date, db?: FirestoreLike): Promise<Set<string>> {
  const from = new Date(now.getTime() - THREE_ALIKE_QUIET_DAYS * DAY_MS).toISOString();
  const [open, ...recent] = await Promise.all([
    listOpenAgentActions(ctx, { action: THREE_ALIKE_ACTION, limit: 50, now: now.toISOString(), db }),
    // The same index as Work's log (action, state, createdAt desc): equality and a range on createdAt.
    ...(["approved", "acted", "declined", "undone"] as const).map((state) => listRecentAgentActions(ctx, { action: THREE_ALIKE_ACTION, state, createdFrom: from, limit: 50, db })),
  ]);
  return new Set([...open, ...recent.flat()].map((a) => partsOf(a).docId).filter((d): d is string => Boolean(d)));
}

/**
 * Count the passes and raise the cards that are due: at most one card a week for a deck. Returns how
 * many were made. Never throws: Review shows what it can.
 */
export async function proposeThreeAlike(ctx: TenantContext, deps: StoreDeps & { now?: () => Date } = {}): Promise<number> {
  const db = deps.db;
  const rf = raiseFieldsOf((await readFieldList(ctx, "person", db)).items);
  const deckSent = rf.byPreset["raise.deck_sent"];
  if (!rf.stage || !rf.passReason || !deckSent) return 0;
  const stage = rf.stage;
  const reasonKey = rf.passReason.field.key;
  const contacts = forTenant(ctx, db).contacts;
  const passed = stage.options.filter((o) => o.role === "passed");
  const rows = (
    await Promise.all(
      passed.map((o) =>
        contacts.find({ where: [["memberOf", "array-contains", fieldTag(stage.field.key, o.optionId)]], orderBy: [["sortKey", "desc"]], limit: READ_CAP, select: [valuePath(reasonKey), valuePath(deckSent.key)] }),
      ),
    )
  ).flat() as unknown as Array<{ fields?: Record<string, unknown> }>;
  const links = await listDeckLinks(ctx, deps);
  const groups = threeAlikeGroups(
    rows.map((r) => ({ reasonOptionId: r.fields?.[reasonKey], deckSent: r.fields?.[deckSent.key] })),
    rf.passReason.options,
    links,
  );
  if (!groups.length) return 0;
  const now = deps.now?.() ?? new Date();
  const busy = await decksWithARecentCard(ctx, now, db);
  const at = now.toISOString();
  let made = 0;
  for (const g of groups) {
    if (busy.has(g.docId)) continue;
    const doc = await readRaiseDoc(ctx, g.docId, deps);
    // The version may since have been trimmed from a main deck that was never sent itself: it only has to have been one.
    if (!doc || g.n > doc.version) continue;
    const r = await proposeAgentAction(ctx, threeAlikeProposal(g, doc, at), { db });
    if (r.outcome === "created") made += 1;
    if (r.outcome !== "decided") busy.add(g.docId);
  }
  return made;
}

/** Review's "Your deck": the open cards, with what the fix would do and the next version's number. Only with the Raise kit. */
export async function threeAlikeReviewItems(ctx: TenantContext, db?: FirestoreLike, deps: { now?: () => Date; granted?: (ctx: TenantContext) => Promise<boolean> } = {}): Promise<ReviewItem[]> {
  if (!(await canUseRaiseKit(ctx, deps).catch(() => false))) return [];
  // One clock for raising the cards and reading which are open.
  const now = deps.now?.() ?? new Date();
  await proposeThreeAlike(ctx, { db, now: () => now }).catch((err) => {
    console.warn(`[raise] three alike for ${ctx.tenantId} failed:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return 0;
  });
  const open = await listOpenAgentActions(ctx, { action: THREE_ALIKE_ACTION, limit: 50, now: now.toISOString(), db });
  const out: ReviewItem[] = [];
  for (const a of open) {
    const p = partsOf(a);
    const r = reasonOf(p.reason);
    if (!p.docId || !p.n || !r) continue;
    const doc = await readRaiseDoc(ctx, p.docId, { db });
    const fix = doc ? fixOps(doc, r.key) : null;
    if (!doc || !fix) continue;
    const item = agentActionReviewItem(a, { title: W.title(p.n, r.label), detail: W.detail(p.count, doc.title, p.n), action: W.open });
    if (item) out.push({ ...item, details: [`${W.fixLabel}: ${fix.words}`], threeAlike: { id: a.id, rev: a.rev, next: doc.version + 1, fix: fix.words } });
  }
  return out;
}

// --- Deciding one ------------------------------------------------------------------------------

export type ApiResult = { status: number; body: unknown };
export const DECIDE_LIMIT: RateLimitConfig = { prefix: "raise_three_alike", burstLimit: 10, hourlyLimit: 60 };
const DecideBody = z.object({ op: z.enum(["make", "dismiss"]), rev: z.number().int().min(0) }).strict();
const NOT_FOUND: ApiResult = { status: 404, body: { error: "not_found" } };
const STALE: ApiResult = { status: 409, body: { error: "stale" } };

export interface DecideDeps extends StoreDeps {
  revise?: Omit<ReviseDeps, keyof StoreDeps>;
  /** AI credits (tests pass their own). */
  count?: (ctx: TenantContext, action: "deck_draft") => Promise<void>;
  granted?: (ctx: TenantContext) => Promise<boolean>;
  limited?: (ctx: TenantContext, limit: RateLimitConfig) => Promise<boolean>;
  forget?: (tenantId: string) => void;
}

/**
 * Make the next version with the fix (one revise, a draft version; the plan and the revise limit are
 * asked first), or Not now. Both name the rev the card showed. Admins only (the gate).
 */
export async function decideThreeAlike(ctx: TenantContext, id: string, raw: unknown, deps: DecideDeps = {}): Promise<ApiResult> {
  if (!isAgentActionId(id)) return NOT_FOUND;
  const body = DecideBody.safeParse(raw);
  if (!body.success) return { status: 400, body: { error: "invalid_input" } };
  if (await overLimit(ctx, DECIDE_LIMIT, deps)) return { status: 429, body: { error: "rate_limited" } };
  const a = await getAgentAction(ctx, id as AgentActionId, { db: deps.db });
  if (!a || a.action !== THREE_ALIKE_ACTION) return NOT_FOUND;
  if (a.state !== "proposed" || a.rev !== body.data.rev) return STALE;
  const by: EventActor = { type: "member", id: ctx.userId ?? null };
  const at = (deps.now?.() ?? new Date()).toISOString();
  const done = (r: ApiResult) => {
    if (deps.forget) deps.forget(ctx.tenantId);
    else void import("@/lib/review/summary").then((m) => m.forgetReviewCount(ctx.tenantId)).catch(() => null);
    return r;
  };
  if (body.data.op === "dismiss") {
    const r = await transitionAgentAction(ctx, a.id, { to: "declined", reason: "dismissed", by, at, expectRev: body.data.rev }, { db: deps.db });
    return r.ok ? done({ status: 200, body: { ok: true } }) : r.error === "not_found" ? NOT_FOUND : STALE;
  }
  const p = partsOf(a);
  const doc = p.docId ? await readRaiseDoc(ctx, p.docId, deps) : null;
  const fix = doc && p.reason ? fixOps(doc, p.reason) : null;
  if (!doc || !fix) return { status: 404, body: { error: "deck_not_found" } };
  if (!(await canUseRaiseKit(ctx, deps))) return { status: 403, body: { error: "not_included" } };
  if (await overLimit(ctx, REVISE_LIMIT, deps)) return { status: 429, body: { error: "rate_limited" } };
  const reason = reasonOf(p.reason)!;
  const r = await reviseDeck(ctx, doc, { ops: fix.ops, baseVersion: doc.version, note: `Fix for three passes: ${reason.label}.` }, { db: deps.db, now: deps.now, ...deps.revise });
  // A fix that would put a cap table figure on the deck isn't saved, in the card's own words (capTableMatch.ts).
  if (!r.ok) return { status: r.status, body: { error: r.error } };
  // An answer that named none of the changes saves nothing: the card stays open to try again.
  if (!r.value.saved) return { status: 502, body: { error: "revise_failed" } };
  // Agent record (AGENT_RECORD_DECKS_ENABLED): the fix is Vizzy's version, waiting for a person.
  await recordDeckChange(ctx, doc.current, r.value.doc, { db: deps.db });
  // AI credits: the fix counts like a deck draft (decision 7).
  await (deps.count ?? ((c, action) => countAction(c, action, 1, { db: deps.db, now: deps.now }).then(() => undefined)))(ctx, "deck_draft").catch(() => undefined);
  const t = await transitionAgentAction(ctx, a.id, { to: "acted", by, at, expectRev: body.data.rev, result: { docId: doc.id, version: r.value.doc.version } }, { db: deps.db });
  if (!t.ok) return STALE;
  // The cap table tool couldn't be read: the fix is saved, and the card says its numbers went unchecked before the deck opens.
  return done({ status: 200, body: { ok: true, version: r.value.doc.version, href: raiseDocHref(doc.id), ...(r.value.capNotice ? { capNotice: r.value.capNotice } : {}) } });
}
