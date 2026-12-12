import { createHash } from "node:crypto";
import { z } from "zod";
import { proposeAgentAction, transitionAgentAction, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Made } from "@/lib/types/loopStamp";
import { deterministicAgentActionId } from "@/lib/crm/identifiers";
import { agentActionReviewItem, getAgentAction, listOpenAgentActions } from "@/lib/ontology/agentActions";
import { agentDedupeKey, isAgentActionId, type AgentAction, type AgentActionId } from "@/lib/types/agentAction";
import type { ReviewItem } from "@/lib/review/summary";
import { ROOM_HREF } from "./paths";
import { changeRoom, readRoom, type RoomState } from "./store";
import { ROOM_ITEM_ID, ROOM_LIMITS as L, cleanRoomNote, roomView, starterItem, type RoomItemState } from "./types";
import { ROOM_STATUS_WORDS, ROOM_VIZZY_WORDS } from "./words";

/**
 * Vizzy's data room suggestions (RAISE_ROOM_VIZZY_ENABLED): one agent action per suggestion, of action
 * `raise_room.suggest`, about one room item, target the brand itself. Vizzy suggests Missing or Not
 * needed with a note (never Ready: a Ready item needs the file's link, which only a person adds) for
 * an item the Room tab shows. It waits under the item and in Review until an admin confirms or
 * dismisses it; nothing in the room changes until then.
 *
 * - One per item: a newer suggestion for the same item sets the waiting one aside as superseded.
 *   The same suggestion again answers with the one waiting, or, once a person decided it, says so
 *   and saves nothing. One set aside by nobody (replaced, out of time or out of date) can be made again.
 * - At most 20 waiting per brand, each for 30 days.
 * - The basis keeps when the item last changed, so Confirm refuses a suggestion made before a later
 *   change (set aside as stale). Confirm writes the status and note as Edit and Save would, by the
 *   admin who confirmed it.
 * - Its words leave the action once it is decided or runs out (clearDetailsOnClose).
 */

export const ROOM_SUGGEST_ACTION = "raise_room.suggest";
export const ROOM_SUGGESTION_DAYS = 30;
export const ROOM_MAX_WAITING = 20;
/** The statuses Vizzy may suggest. */
export const ROOM_SUGGEST_STATUSES = ["missing", "not_needed"] as const;
export type RoomSuggestStatus = (typeof ROOM_SUGGEST_STATUSES)[number];

const DAY_MS = 86_400_000;
const MAX_ROUNDS = 20;
const OPEN_READ = 50;

/** An item's place on the Room tab, which Vizzy's card and Review link to. */
export function roomItemHref(itemId: string): string {
  return `${ROOM_HREF}#room-${itemId}`;
}

const ProposalSchema = z.object({ itemId: z.string().regex(ROOM_ITEM_ID), status: z.enum(ROOM_SUGGEST_STATUSES), note: z.string().max(L.note) });
const BasisSchema = z.object({ itemId: z.string().regex(ROOM_ITEM_ID), at: z.string().max(40).nullable() });

/** A suggestion waiting for an admin, as the Room tab shows it. */
export interface WaitingRoomChange {
  id: AgentActionId;
  rev: number;
  itemId: string;
  status: RoomSuggestStatus;
  note: string | null;
  /** When Vizzy suggested it. */
  at: string;
}

/** A waiting suggestion's words, or null when they are gone or don't read. */
export function waitingRoomChangeOf(a: AgentAction): WaitingRoomChange | null {
  const p = ProposalSchema.safeParse(a.proposal);
  if (!p.success) return null;
  return { id: a.id, rev: a.rev, itemId: p.data.itemId, status: p.data.status, note: p.data.note || null, at: a.createdAt };
}

const isThisBrands = (ctx: TenantContext, a: AgentAction) => a.action === ROOM_SUGGEST_ACTION && a.target.type === "brand" && a.target.id === ctx.tenantId;

export interface RoomSuggestDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

const nowOf = (deps: RoomSuggestDeps) => deps.now?.() ?? new Date();

/** The brand's open suggestion actions, newest first. */
async function openActions(ctx: TenantContext, deps: RoomSuggestDeps): Promise<AgentAction[]> {
  const open = await listOpenAgentActions(ctx, { action: ROOM_SUGGEST_ACTION, limit: OPEN_READ, now: nowOf(deps).toISOString(), db: deps.db });
  return open.filter((a) => isThisBrands(ctx, a));
}

/** The brand's suggestions waiting for an admin, newest first, one per item (the newest). */
export async function openRoomSuggestions(ctx: TenantContext, deps: RoomSuggestDeps = {}): Promise<WaitingRoomChange[]> {
  const seen = new Set<string>();
  const out: WaitingRoomChange[] = [];
  for (const a of await openActions(ctx, deps)) {
    const w = waitingRoomChangeOf(a);
    if (!w || seen.has(w.itemId)) continue;
    seen.add(w.itemId);
    out.push(w);
  }
  return out;
}

/** A 40 hex hash of the item, status and note as kept. Never the words themselves in the key. */
function suggestionHash(itemId: string, status: RoomSuggestStatus, note: string): string {
  return createHash("sha1").update(`${itemId}\n${status}\n${note}`).digest("hex");
}

const dedupeKeyOf = (hash: string, round: number) => (round ? agentDedupeKey(ROOM_SUGGEST_ACTION, hash, `r${round}`) : agentDedupeKey(ROOM_SUGGEST_ACTION, hash));

/** A person confirmed it (acted, or undone since) or dismissed it; expiry, replacing and out of date are nobody's decision. */
function decidedByAPerson(a: AgentAction): boolean {
  return a.state === "acted" || a.state === "undone" || (a.state === "declined" && a.declined?.reason === "dismissed");
}

export type SuggestRoomError = "not_found" | "no_change" | "too_many_waiting" | "already_decided";
export type SuggestRoomResult =
  | { ok: true; outcome: "created" | "open" | "replaced"; suggestion: WaitingRoomChange; itemName: string }
  | { ok: false; error: SuggestRoomError };

/**
 * Save what Vizzy suggests for one item, for an admin to confirm. The brand and the person who asked
 * come from `ctx` only (the caller checks the role). Refuses an item the Room tab doesn't show
 * (unknown or hidden), a change that is already true, and a brand with 20 waiting.
 */
export async function suggestRoomChange(
  ctx: TenantContext,
  input: { itemId: string; status: RoomSuggestStatus; note?: string | null },
  deps: RoomSuggestDeps & { made?: Made } = {},
): Promise<SuggestRoomResult> {
  const now = nowOf(deps);
  const at = now.toISOString();
  const room = await readRoom(ctx, deps.db);
  const item = roomView(room).items.find((i) => i.id === input.itemId);
  if (!item) return { ok: false, error: "not_found" };
  const note = cleanRoomNote(input.note ?? "");
  if (item.status === input.status && (item.note ?? "") === note) return { ok: false, error: "no_change" };

  // The same suggestion again: the one waiting, or "already decided" once a person decided it. Each
  // earlier one set aside by nobody moves it on to the next round's key.
  const hash = suggestionHash(item.id, input.status, note);
  let dedupeKey: string | null = null;
  for (let round = 0; round < MAX_ROUNDS && !dedupeKey; round += 1) {
    const key = dedupeKeyOf(hash, round);
    const same = await getAgentAction(ctx, deterministicAgentActionId(ctx.tenantId, key), { db: deps.db });
    if (!same) dedupeKey = key;
    else if (same.state === "proposed" || same.state === "approved") {
      const w = waitingRoomChangeOf(same);
      if (w && same.expiresAt > at) return { ok: true, outcome: "open", suggestion: w, itemName: item.name };
      // Out of time and not yet swept: the tick sets it aside, so try the next round.
    } else if (decidedByAPerson(same)) return { ok: false, error: "already_decided" };
  }
  if (!dedupeKey) return { ok: false, error: "already_decided" };

  const open = await openActions(ctx, deps);
  const forItem = open.filter((a) => waitingRoomChangeOf(a)?.itemId === item.id);
  if (open.length - forItem.length >= ROOM_MAX_WAITING) return { ok: false, error: "too_many_waiting" };

  const saved = await proposeAgentAction(
    ctx,
    {
      dedupeKey,
      agent: "vizzy",
      action: ROOM_SUGGEST_ACTION,
      target: { type: "brand", id: ctx.tenantId },
      personId: null,
      proposal: { itemId: item.id, status: input.status, note },
      basis: { itemId: item.id, at: room?.items[item.id]?.at ?? null },
      signals: [],
      review: { kind: "raise_room_suggest", href: roomItemHref(item.id) },
      // The admin who asked Vizzy, by user id.
      requestedBy: { type: "member", id: ctx.userId ?? null },
      expiresAt: new Date(now.getTime() + ROOM_SUGGESTION_DAYS * DAY_MS).toISOString(),
      clearDetailsOnClose: true,
      // What made it (vizzy_chat, by Vizzy): kept only with LOOPS_ENABLED on, so a confirm or dismiss counts against it.
      ...(deps.made ? { made: deps.made } : {}),
      at,
    },
    { db: deps.db },
  );
  if (saved.outcome === "decided") return { ok: false, error: "already_decided" };
  const suggestion = waitingRoomChangeOf(saved.action);
  if (!suggestion) return { ok: false, error: "already_decided" };
  if (saved.outcome === "open") return { ok: true, outcome: "open", suggestion, itemName: item.name };

  // One per item: the one that was waiting for this item is set aside, by Vizzy, as replaced.
  let replaced = false;
  for (const old of forItem) {
    if (old.id === saved.action.id) continue;
    const r = await transitionAgentAction(ctx, old.id, { to: "declined", reason: "superseded", by: { type: "agent", id: "vizzy" }, at, expectRev: old.rev }, { db: deps.db }).catch(() => null);
    if (r?.ok) replaced = true;
  }
  return { ok: true, outcome: replaced ? "replaced" : "created", suggestion, itemName: item.name };
}

export type DecideRoomError = "not_found" | "suggestion_stale" | "suggestion_gone" | "room_unreadable" | "no_user";
export type DecideRoomResult = { ok: true; room: RoomState | null } | { ok: false; error: DecideRoomError };

const knownItem = (id: string, custom: readonly { id: string }[]) => !!starterItem(id) || custom.some((c) => c.id === id);

/** An item's state with nothing in it dropped, as the room's API keeps it (Missing is the start). */
function tidy(s: RoomItemState): RoomItemState | null {
  const { at, by, ...rest } = s;
  const kept = Object.fromEntries(Object.entries(rest).filter(([k, v]) => v !== undefined && v !== "" && v !== false && !(k === "status" && v === "missing")));
  return Object.keys(kept).length ? ({ ...kept, at, ...(by ? { by } : {}) } as RoomItemState) : null;
}

/**
 * Confirm or dismiss one waiting suggestion, by the admin in `ctx` (the caller checks the role).
 * Confirm writes the suggested status and note to the item, as Edit and Save would, unless the item
 * changed after Vizzy suggested it (set aside as stale) or the suggestion ran out of time (set aside
 * as expired). Dismiss sets it aside and changes nothing. Either way its words leave the action.
 */
export async function decideRoomSuggestion(ctx: TenantContext, actionId: string, decision: "confirm" | "dismiss", deps: RoomSuggestDeps = {}): Promise<DecideRoomResult> {
  const userId = ctx.userId;
  if (!userId || userId.includes("@")) return { ok: false, error: "no_user" };
  if (!isAgentActionId(actionId)) return { ok: false, error: "not_found" };
  const action = await getAgentAction(ctx, actionId, { db: deps.db });
  if (!action || !isThisBrands(ctx, action)) return { ok: false, error: "not_found" };
  if (action.state !== "proposed") return { ok: false, error: "suggestion_gone" };
  const by = { type: "member" as const, id: userId };
  const at = nowOf(deps).toISOString();
  const setAside = (reason: "dismissed" | "stale" | "expired") =>
    transitionAgentAction(
      ctx,
      action.id,
      { to: "declined", reason, by: reason === "expired" ? { type: "system", id: "agent_action_expiry" } : by, at, expectRev: action.rev, clearDetails: true },
      { db: deps.db },
    ).catch(() => null);

  if (decision === "dismiss") {
    const r = await setAside("dismissed");
    if (r?.ok) return { ok: true, room: await readRoom(ctx, deps.db) };
    return { ok: false, error: "suggestion_gone" };
  }

  const proposal = ProposalSchema.safeParse(action.proposal);
  const basis = BasisSchema.safeParse(action.basis);
  if (!proposal.success || !basis.success || basis.data.itemId !== proposal.data.itemId) {
    await setAside("stale");
    return { ok: false, error: "suggestion_stale" };
  }
  if (action.expiresAt <= at) {
    await setAside("expired");
    return { ok: false, error: "suggestion_gone" };
  }
  const { itemId, status, note } = proposal.data;
  let stale = false;
  const changed = await changeRoom(
    ctx,
    (r) => {
      const was = r.items[itemId];
      // The item changed (or went) after Vizzy suggested this: nothing is written.
      if (!knownItem(itemId, r.custom) || was?.hidden || (was?.at ?? null) !== basis.data.at) {
        stale = true;
        return null;
      }
      const kept = tidy({ ...(was ?? { at }), status, note: cleanRoomNote(note), at, by: userId });
      const items = { ...r.items };
      if (kept) items[itemId] = kept;
      else delete items[itemId];
      return { ...r, items };
    },
    at,
    deps.db,
  );
  if (stale) {
    await setAside("stale");
    return { ok: false, error: "suggestion_stale" };
  }
  if (!changed.ok) return { ok: false, error: changed.error === "unreadable" ? "room_unreadable" : "suggestion_stale" };
  // The room is written; the decision follows. A second admin deciding it at the same moment leaves
  // the same item written once, so a refused move here is not an error to show.
  await transitionAgentAction(ctx, action.id, { to: "acted", by, at, expectRev: action.rev, result: { itemId, status } }, { db: deps.db }).catch(() => null);
  return { ok: true, room: changed.room };
}

/** A waiting suggestion as a Review item (src/lib/review/summary.ts), naming its item. */
export function roomSuggestionReviewItem(a: AgentAction, room: RoomState | null): ReviewItem | null {
  const w = waitingRoomChangeOf(a);
  if (!w) return null;
  const item = roomView(room).items.find((i) => i.id === w.itemId);
  if (!item) return null;
  return agentActionReviewItem(a, { title: ROOM_VIZZY_WORDS.reviewTitle, detail: ROOM_VIZZY_WORDS.reviewDetail(item.name, ROOM_STATUS_WORDS[w.status]), action: ROOM_VIZZY_WORDS.reviewAction });
}

/**
 * Review's rows for Vizzy's room suggestions: one per waiting suggestion whose item the Room tab
 * still shows. The caller checks the switch and the grant. Everyone on the team sees them; only
 * admins confirm one, on the Room tab.
 */
export async function roomSuggestionReviewItems(ctx: TenantContext, db?: FirestoreLike, deps: { now?: () => Date } = {}): Promise<ReviewItem[]> {
  const open = await openActions(ctx, { db, now: deps.now });
  if (!open.length) return [];
  const room = await readRoom(ctx, db);
  const seen = new Set<string>();
  const rows: ReviewItem[] = [];
  for (const a of open) {
    const w = waitingRoomChangeOf(a);
    if (!w || seen.has(w.itemId)) continue;
    seen.add(w.itemId);
    const row = roomSuggestionReviewItem(a, room);
    if (row) rows.push(row);
  }
  return rows;
}
