import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Made } from "@/lib/types/loopStamp";
import { addListEntries, forTenant, moveListEntry, proposeAgentAction, transitionAgentAction, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { deterministicAgentActionId, deterministicListEntryId } from "@/lib/crm/identifiers";
import { personHref } from "@/lib/audience/paths";
import { getAgentAction, listAgentActionsForPerson, listOpenAgentActions } from "@/lib/ontology/agentActions";
import { isContactPersonId, type ContactPersonId } from "@/lib/ontology/person";
import { agentDedupeKey, isAgentActionId, type AgentAction, type AgentActionId } from "@/lib/types/agentAction";
import type { ReviewItem } from "@/lib/review/summary";
import { agentActionReviewItem } from "@/lib/ontology/agentActions";
import { isViewsEnabled } from "@/lib/views/flags";
import { listSavedViews } from "@/lib/views/savedViews";
import { LIST_LIMITS, liveStages, type ListDefinition, type ListStage } from "@/lib/types/list";
import { readableList, readableLists } from "./definitions";
import { shortlistOnFor } from "@/lib/raise/shortlist/access";
import { firmsLine } from "@/lib/raise/shortlist/words";
import { COMPANY_ID, FIRMS_MAX, resolveFirmPeople, resolveSource, type ListSource } from "./sources";
import { recordLabels } from "./read";
import { LIST_REVIEW, recordNoun } from "./words";

/**
 * Vizzy's proposals for lists (LISTS_VIZZY_ENABLED, piece E). Vizzy proposes; a person decides.
 *
 * - `list_entries.add`: add to a list at a stage, by a reference the server resolves (the person in
 *   view, a team view by name, an idea's sign-ups, a product's people, another list's stage, or,
 *   with RAISE_SHORTLIST_ENABLED, the people at firms Vizzy shortlisted, by the firms' ids), never a
 *   list of people. The server counts them when Vizzy proposes and finds them again when an
 *   admin adds, from one card ("Add 14 people to Design partners at Asked") that opens on its list
 *   as the Add box, which the list's page offers too, and that waits in Review.
 * - `list_entry.suggest`: move the person in view to another stage of a list they are in, shown
 *   among their page's Vizzy suggestions and in Review; an admin confirms, dismisses or undoes it,
 *   each through the entries' one writer with the decision in the same commit.
 *
 * Both are kept 7 days. A proposal about the person in view carries their personId, so their
 * erase finds it. Titles name the list and the stage, never a person. Joining a list never adds
 * consent, and no email goes to a list.
 */

export const LIST_ADD_ACTION = "list_entries.add";
export const LIST_MOVE_ACTION = "list_entry.suggest";
export const PROPOSAL_DAYS = 7;
const DAY_MS = 86_400_000;

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** A list by its id or its name, as Vizzy names it. */
export async function findList(ctx: TenantContext, nameOrId: string, db?: FirestoreLike): Promise<ListDefinition | null> {
  const lists = await readableLists(ctx, {}, db);
  return lists.find((l) => l.key === nameOrId.trim()) ?? lists.find((l) => norm(l.label) === norm(nameOrId)) ?? null;
}

/** A stage in use by its id or name; the list's first in use when none is named. */
export function findStage(list: ListDefinition, nameOrId: string | null | undefined): ListStage | null {
  const live = liveStages(list);
  if (!nameOrId?.trim()) return live[0] ?? null;
  return live.find((s) => s.id === nameOrId.trim()) ?? live.find((s) => norm(s.label) === norm(nameOrId)) ?? null;
}

export const ProposeInputSchema = z
  .object({
    list: z.string().min(1).max(200),
    stage: z.string().max(200).optional(),
    source: z
      .discriminatedUnion("kind", [
        z.object({ kind: z.literal("person") }).strict(),
        z.object({ kind: z.literal("view"), name: z.string().min(1).max(200) }).strict(),
        z.object({ kind: z.literal("idea"), name: z.string().min(1).max(200) }).strict(),
        z.object({ kind: z.literal("product"), name: z.string().min(1).max(200) }).strict(),
        z.object({ kind: z.literal("list_stage"), list: z.string().min(1).max(200), stage: z.string().max(200) }).strict(),
        // Investors that fit (RAISE_SHORTLIST_ENABLED): the people at these firms, by the firms' ids.
        z.object({ kind: z.literal("firms"), firms: z.array(z.string().regex(COMPANY_ID)).min(1).max(FIRMS_MAX) }).strict(),
      ])
      .optional(),
    personId: z.string().max(80).optional(),
    moveTo: z.string().max(200).optional(),
  })
  .strict();
export type ProposeInput = z.infer<typeof ProposeInputSchema>;

export type ProposeError =
  | "list_not_found"
  | "stage_not_found"
  | "source_not_found"
  | "view_not_found"
  | "needs_person"
  | "wrong_object"
  | "nothing_to_add"
  | "not_in_list"
  | "no_change"
  | "views_busy";

/** A stored add's source: ids and the team's words only, never a person's details. */
const StoredSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("person"), personId: z.string() }),
  z.object({ kind: z.literal("view"), viewId: z.string() }),
  z.object({ kind: z.literal("group"), tag: z.string() }),
  z.object({ kind: z.literal("idea"), campaignId: z.string() }),
  z.object({ kind: z.literal("list_stage"), listId: z.string(), stage: z.string() }),
  // Firms by id: a firm's name is the brand's own record, never a person's details.
  z.object({ kind: z.literal("firms"), companyIds: z.array(z.string()) }),
]);

const AddProposalSchema = z.object({ listId: z.string(), stage: z.string(), source: StoredSource, sourceName: z.string().nullable(), count: z.number().int().min(0) });
type AddProposal = z.infer<typeof AddProposalSchema>;

const MoveProposalSchema = z.object({ listId: z.string(), entryId: z.string(), from: z.string(), to: z.string() });

/** The reference Vizzy named, as a source the server reads, with its name in the team's words. */
async function sourceOf(ctx: TenantContext, list: ListDefinition, input: ProposeInput, db?: FirestoreLike): Promise<{ ok: true; source: z.infer<typeof StoredSource>; name: string | null } | { ok: false; error: ProposeError }> {
  const s = input.source;
  if (!s) return { ok: false, error: "source_not_found" };
  if (s.kind === "person") {
    if (!input.personId || !isContactPersonId(input.personId)) return { ok: false, error: "needs_person" };
    if (list.object !== "person") return { ok: false, error: "wrong_object" };
    return { ok: true, source: { kind: "person", personId: input.personId }, name: null };
  }
  if (s.kind === "view") {
    if (!isViewsEnabled()) return { ok: false, error: "view_not_found" };
    const { team } = await listSavedViews(ctx, {}, db);
    const v = team.find((x) => norm(x.name) === norm(s.name));
    return v ? { ok: true, source: { kind: "view", viewId: v.id }, name: v.name } : { ok: false, error: "view_not_found" };
  }
  if (s.kind === "idea") {
    const ideas = await forTenant(ctx, db).campaigns.find({ limit: 200 });
    const c = ideas.find((x) => norm(x.waitlistName ?? "") === norm(s.name));
    return c ? { ok: true, source: { kind: "idea", campaignId: c.id }, name: c.waitlistName } : { ok: false, error: "source_not_found" };
  }
  if (s.kind === "firms") {
    if (!(await shortlistOnFor(ctx))) return { ok: false, error: "source_not_found" };
    if (list.object !== "person") return { ok: false, error: "wrong_object" };
    const repo = forTenant(ctx, db);
    const ids = [...new Set(s.firms)];
    const firms = (await Promise.all(ids.map((id) => repo.companies.getById(id).catch(() => null)))).filter((c): c is NonNullable<typeof c> => !!c);
    if (!firms.length) return { ok: false, error: "source_not_found" };
    return { ok: true, source: { kind: "firms", companyIds: firms.map((c) => c.id) }, name: firmsLine(firms.map((c) => c.name || c.domain), firms.length) };
  }
  if (s.kind === "product") {
    const products = await forTenant(ctx, db).productConnections.find({ limit: 50 });
    const p = products.find((x) => norm(x.name ?? "") === norm(s.name));
    return p ? { ok: true, source: { kind: "group", tag: `product:${p.id}` }, name: p.name } : { ok: false, error: "source_not_found" };
  }
  const from = await findList(ctx, s.list, db);
  const stage = from ? findStage(from, s.stage) : null;
  if (!from || !stage) return { ok: false, error: "source_not_found" };
  return { ok: true, source: { kind: "list_stage", listId: from.key, stage: stage.id }, name: `${stage.label} in ${from.label}` };
}

/** The record ids a stored source names now, up to 2,000. */
async function idsOf(ctx: TenantContext, list: ListDefinition, source: z.infer<typeof StoredSource>, db?: FirestoreLike): Promise<{ ok: true; ids: string[] } | { ok: false; error: ProposeError }> {
  if (source.kind === "person") return (await forTenant(ctx, db).contacts.getById(source.personId)) ? { ok: true, ids: [source.personId] } : { ok: false, error: "source_not_found" };
  // Firms are read again only while the brand has investors that fit: a card made before it was turned off, or the grant went, adds nobody.
  const r = source.kind === "firms" ? ((await shortlistOnFor(ctx)) ? await resolveFirmPeople(ctx, list, source.companyIds, db) : ({ ok: false, error: "source_not_found" } as const)) : await resolveSource(ctx, list, source as ListSource, db);
  return r.ok ? { ok: true, ids: r.ids } : { ok: false, error: r.error === "views_busy" ? "views_busy" : r.error === "wrong_object" ? "wrong_object" : "source_not_found" };
}

export type ProposeResult =
  | { ok: true; kind: "add"; action: AgentAction; outcome: "created" | "open"; count: number; list: ListDefinition; stage: ListStage; sourceName: string | null }
  | { ok: true; kind: "move"; action: AgentAction; outcome: "created" | "open"; list: ListDefinition; stage: ListStage }
  | { ok: false; error: ProposeError };

/** Propose an add to a list as one Review card, counted now, or a move of the person in view (`moveTo`). */
export async function proposeListEntries(ctx: TenantContext, input: ProposeInput, deps: { db?: FirestoreLike; nowMs?: number; made?: Made } = {}): Promise<ProposeResult> {
  const nowMs = deps.nowMs ?? Date.now();
  const at = new Date(nowMs).toISOString();
  const list = await findList(ctx, input.list, deps.db);
  if (!list) return { ok: false, error: "list_not_found" };
  const base = { agent: "vizzy" as const, ...(deps.made ? { made: deps.made } : {}), requestedBy: { type: "member" as const, id: ctx.userId ?? null }, expiresAt: new Date(nowMs + PROPOSAL_DAYS * DAY_MS).toISOString(), at };

  if (input.moveTo) {
    if (!input.personId || !isContactPersonId(input.personId)) return { ok: false, error: "needs_person" };
    const stage = findStage(list, input.moveTo);
    if (!stage) return { ok: false, error: "stage_not_found" };
    const entryId = deterministicListEntryId(ctx.tenantId, list.key, input.personId);
    const entry = await forTenant(ctx, deps.db).listEntries.getById(entryId);
    if (!entry || entry.listId !== list.key) return { ok: false, error: "not_in_list" };
    if (entry.stage === stage.id) return { ok: false, error: "no_change" };
    const personId = input.personId as ContactPersonId;
    const saved = await proposeAgentAction(
      ctx,
      {
        ...base,
        // The same move for the same entry again answers the one waiting.
        dedupeKey: agentDedupeKey(LIST_MOVE_ACTION, entryId, stage.id),
        action: LIST_MOVE_ACTION,
        target: { type: "person", id: personId },
        personId,
        proposal: { listId: list.key, entryId, from: entry.stage, to: stage.id },
        basis: null,
        signals: [],
        review: { kind: "list_add", href: personHref(personId) },
      },
      { db: deps.db },
    );
    return { ok: true, kind: "move", action: saved.action, outcome: saved.outcome === "created" ? "created" : "open", list, stage };
  }

  const stage = findStage(list, input.stage);
  if (!stage) return { ok: false, error: "stage_not_found" };
  const src = await sourceOf(ctx, list, input, deps.db);
  if (!src.ok) return src;
  const found = await idsOf(ctx, list, src.source, deps.db);
  if (!found.ok) return found;
  // Only those not yet in the list count: a repeat adds nobody twice.
  const entries = forTenant(ctx, deps.db).listEntries;
  const already = await Promise.all(found.ids.slice(0, LIST_LIMITS.addFromSource).map((id) => entries.getById(deterministicListEntryId(ctx.tenantId, list.key, id))));
  const count = found.ids.length - already.filter(Boolean).length;
  if (!count) return { ok: false, error: "nothing_to_add" };
  const proposal: AddProposal = { listId: list.key, stage: stage.id, source: src.source, sourceName: src.name, count };
  const personId = src.source.kind === "person" ? (src.source.personId as ContactPersonId) : null;
  const dedupeKey = agentDedupeKey(LIST_ADD_ACTION, list.key, randomUUID().replace(/-/g, ""));
  const id = deterministicAgentActionId(ctx.tenantId, dedupeKey);
  const saved = await proposeAgentAction(
    ctx,
    {
      ...base,
      dedupeKey,
      action: LIST_ADD_ACTION,
      target: personId ? { type: "person", id: personId } : { type: "list", id: list.key },
      personId,
      proposal,
      basis: null,
      signals: [],
      review: { kind: "list_add", href: addCardHref(list.key, id) },
    },
    { db: deps.db },
  );
  return { ok: true, kind: "add", action: saved.action, outcome: saved.outcome === "created" ? "created" : "open", count, list, stage, sourceName: src.name };
}

/** Where an add card opens: its list, with the card's id only. */
export function addCardHref(listId: string, id: string): string {
  return `/admin/crm/lists/${listId}?add=${encodeURIComponent(id)}`;
}

/** An add card as Review and the list's page show it: counts and the team's words only. */
export interface AddCardView {
  id: AgentActionId;
  rev: number;
  expiresAt: string;
  listId: string;
  list: string;
  stage: string;
  object: "person" | "company";
  count: number;
  from: string | null;
}

function sourceLine(p: AddProposal): string | null {
  if (p.source.kind === "person") return LIST_REVIEW.fromPerson;
  if (p.source.kind === "view" && p.sourceName) return LIST_REVIEW.fromView(p.sourceName);
  if (p.source.kind === "idea" && p.sourceName) return LIST_REVIEW.fromIdea(p.sourceName);
  if (p.source.kind === "list_stage" && p.sourceName) return p.sourceName;
  if (p.source.kind === "firms" && p.sourceName) return p.sourceName;
  return LIST_REVIEW.fromGroup;
}

/**
 * A person as an admin reads them on a card: "Priya Shah (priya@example.com)", their name or their
 * address, read by id now. Null when they are gone. Only for screens an admin opens (the card, Review):
 * never stored on a card and never sent to Vizzy.
 */
export async function personWords(ctx: TenantContext, personId: string, db?: FirestoreLike): Promise<string | null> {
  if (!isContactPersonId(personId)) return null;
  const label = (await recordLabels(ctx, "person", [personId], db).catch(() => new Map())).get(personId);
  if (!label) return null;
  return label.name && label.sub ? `${label.name} (${label.sub})` : (label.name ?? label.sub ?? null);
}

/** An add card's source line for an admin: a person card names the person, read by id now. */
async function namedSourceLine(ctx: TenantContext, p: AddProposal, db?: FirestoreLike): Promise<string | null> {
  if (p.source.kind !== "person") return sourceLine(p);
  const who = await personWords(ctx, p.source.personId, db);
  return who ? LIST_REVIEW.fromPersonNamed(who) : LIST_REVIEW.fromPerson;
}

/**
 * An open add card, with its list's names as they are now; null once it is decided, gone or another
 * brand's. `named`: for the admin who opens it, a card about one person names them (read now).
 */
export async function readAddCard(ctx: TenantContext, id: string, deps: { db?: FirestoreLike; nowMs?: number; named?: boolean } = {}): Promise<{ action: AgentAction; view: AddCardView; proposal: AddProposal; list: ListDefinition } | null> {
  if (!isAgentActionId(id)) return null;
  const a = await getAgentAction(ctx, id, { db: deps.db });
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  if (!a || a.action !== LIST_ADD_ACTION || a.state !== "proposed" || !a.proposal || a.expiresAt <= at) return null;
  const p = AddProposalSchema.safeParse(a.proposal);
  if (!p.success) return null;
  const list = await readableList(ctx, p.data.listId, deps.db);
  if (!list || list.archivedAt) return null;
  const stage = list.stage.options.find((s) => s.id === p.data.stage);
  return {
    action: a,
    proposal: p.data,
    list,
    view: { id: a.id, rev: a.rev, expiresAt: a.expiresAt, listId: list.key, list: list.label, stage: stage?.label ?? "", object: list.object, count: p.data.count, from: deps.named ? await namedSourceLine(ctx, p.data, deps.db) : sourceLine(p.data) },
  };
}

/** An open add card as its list's page offers it: counts and the stage only, never who. */
export interface WaitingAdd {
  id: AgentActionId;
  count: number;
  stage: string;
}

/**
 * The open add cards for one list, newest first, for its page to offer (admins open one as its Add
 * box, the same one Review opens). Read from the newest 50 of the brand's open adds, more than
 * Review's 20, by the same query (a card's proposal isn't indexed, so there is no read by list): no
 * person is read, the box names them when it opens.
 */
export async function openAddCardsFor(ctx: TenantContext, list: ListDefinition, deps: { db?: FirestoreLike; nowMs?: number } = {}): Promise<WaitingAdd[]> {
  const now = new Date(deps.nowMs ?? Date.now()).toISOString();
  const open = await listOpenAgentActions(ctx, { action: LIST_ADD_ACTION, limit: 50, now, db: deps.db });
  return open.flatMap((a) => {
    const p = AddProposalSchema.safeParse(a.proposal);
    if (!p.success || p.data.listId !== list.key) return [];
    return [{ id: a.id, count: p.data.count, stage: list.stage.options.find((s) => s.id === p.data.stage)?.label ?? "" }];
  });
}

export type CardDecision = { ok: true; added: number; already: number } | { ok: true; dismissed: true } | { ok: false; error: "card_gone" | "changed" | "stage_gone" | ProposeError };

/**
 * Add an open card (admins): its source is read again now, so who is added is who is in it today,
 * through the entries' one writer with the card's decision in the same commit as the first page.
 */
export async function addFromCard(ctx: TenantContext, id: string, rev: number, deps: { db?: FirestoreLike; nowMs?: number } = {}): Promise<CardDecision> {
  const card = await readAddCard(ctx, id, deps);
  if (!card || !ctx.userId) return { ok: false, error: "card_gone" };
  if (card.action.rev !== rev) return { ok: false, error: "changed" };
  const stage = card.list.stage.options.find((s) => s.id === card.proposal.stage && !s.archivedAt);
  if (!stage) return { ok: false, error: "stage_gone" };
  const found = await idsOf(ctx, card.list, card.proposal.source, deps.db);
  if (!found.ok) return found;
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  const by = { type: "member" as const, id: ctx.userId };
  const r = await addListEntries(
    ctx,
    { listId: card.list.key, recordIds: found.ids, stage: stage.id, by, how: "vizzy", nowIso: at, agentAction: { id: card.action.id, transition: { to: "acted", by, at, expectRev: rev, clearDetails: true } } },
    { db: deps.db },
  );
  if (!r.ok) return { ok: false, error: r.error.startsWith("agent_action") ? "changed" : "card_gone" };
  return { ok: true, added: r.added, already: r.already };
}

/** Dismiss an open card: declined, nobody added. */
export async function dismissCard(ctx: TenantContext, id: string, rev: number, deps: { db?: FirestoreLike; nowMs?: number } = {}): Promise<CardDecision> {
  if (!isAgentActionId(id) || !ctx.userId) return { ok: false, error: "card_gone" };
  const a = await getAgentAction(ctx, id, { db: deps.db });
  if (!a || (a.action !== LIST_ADD_ACTION && a.action !== LIST_MOVE_ACTION) || a.state !== "proposed") return { ok: false, error: "card_gone" };
  if (a.rev !== rev) return { ok: false, error: "changed" };
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  const r = await transitionAgentAction(ctx, a.id, { to: "declined", reason: "dismissed", by: { type: "member", id: ctx.userId }, at, expectRev: rev, clearDetails: true }, { db: deps.db });
  return r.ok ? { ok: true, dismissed: true } : { ok: false, error: "changed" };
}

/** A move suggestion as the person's page shows it. */
export interface MoveSuggestion {
  id: AgentActionId;
  rev: number;
  state: AgentAction["state"];
  listId: string;
  entryId: string;
  list: string;
  from: string;
  to: string;
  fromId: string;
  toId: string;
}

/** The person's move suggestions, open and recently confirmed (for Undo), with each list's names. */
export async function moveSuggestionsFor(ctx: TenantContext, personId: string, deps: { db?: FirestoreLike; nowMs?: number } = {}): Promise<MoveSuggestion[]> {
  if (!isContactPersonId(personId)) return [];
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  const [open, acted, lists] = await Promise.all([
    listAgentActionsForPerson(ctx, personId, { state: "proposed", limit: 50, db: deps.db }),
    listAgentActionsForPerson(ctx, personId, { state: "acted", limit: 50, db: deps.db }),
    readableLists(ctx, {}, deps.db),
  ]);
  const byKey = new Map(lists.map((l) => [l.key, l]));
  // A confirmed move can be undone for a day after it was made, then it is history.
  const undoSince = new Date((deps.nowMs ?? Date.now()) - DAY_MS).toISOString();
  return [...open.actions.filter((a) => a.expiresAt > at), ...acted.actions.filter((a) => (a.actedAt ?? "") > undoSince)]
    .filter((a) => a.action === LIST_MOVE_ACTION)
    .flatMap((a) => {
      const p = MoveProposalSchema.safeParse(a.proposal ?? a.result);
      const list = p.success ? byKey.get(p.data.listId) : undefined;
      if (!p.success || !list) return [];
      const name = (id: string) => list.stage.options.find((s) => s.id === id)?.label ?? "a stage no longer in use";
      return [{ id: a.id, rev: a.rev, state: a.state, listId: list.key, entryId: p.data.entryId, list: list.label, from: name(p.data.from), to: name(p.data.to), fromId: p.data.from, toId: p.data.to }];
    });
}

/**
 * Decide a move suggestion (admins): confirm moves the entry from the stage it was suggested from
 * (a move since answers stale and declines it), dismiss declines it, undo moves it back. Each
 * through the entries' one writer with the decision in the same commit.
 */
export async function decideMove(ctx: TenantContext, id: string, decision: "confirm" | "dismiss" | "undo", rev: number, deps: { db?: FirestoreLike; nowMs?: number } = {}): Promise<{ ok: true } | { ok: false; error: "card_gone" | "changed" | "stale" }> {
  if (!isAgentActionId(id) || !ctx.userId) return { ok: false, error: "card_gone" };
  const a = await getAgentAction(ctx, id, { db: deps.db });
  if (!a || a.action !== LIST_MOVE_ACTION) return { ok: false, error: "card_gone" };
  if (decision === "dismiss") {
    const r = await dismissCard(ctx, id, rev, deps);
    return r.ok ? { ok: true } : { ok: false, error: r.error === "changed" ? "changed" : "card_gone" };
  }
  const p = MoveProposalSchema.safeParse(decision === "undo" ? (a.result ?? a.proposal) : a.proposal);
  if (!p.success) return { ok: false, error: "card_gone" };
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  const by = { type: "member" as const, id: ctx.userId };
  if (decision === "confirm") {
    if (a.state !== "proposed" || a.rev !== rev) return { ok: false, error: a.state === "proposed" ? "changed" : "card_gone" };
    const r = await moveListEntry(
      ctx,
      { listId: p.data.listId, entryId: p.data.entryId, to: p.data.to, expect: p.data.from, by, source: "agent", nowIso: at, agentAction: { id: a.id, transition: { to: "acted", by, at, expectRev: rev, result: p.data } } },
      { db: deps.db },
    );
    if (r.ok) return { ok: true };
    if (r.error === "stale" || r.error === "entry_not_found" || r.error === "archived_stage") {
      // Moved or gone since: the suggestion no longer fits, so it is set aside.
      await transitionAgentAction(ctx, a.id, { to: "declined", reason: "stale", by: { type: "system", id: "list_move" }, at, expectRev: rev }, { db: deps.db }).catch(() => null);
      return { ok: false, error: "stale" };
    }
    return { ok: false, error: "changed" };
  }
  if (a.state !== "acted" || a.rev !== rev) return { ok: false, error: "card_gone" };
  const r = await moveListEntry(
    ctx,
    { listId: p.data.listId, entryId: p.data.entryId, to: p.data.from, expect: p.data.to, by, source: "undo", nowIso: at, agentAction: { id: a.id, transition: { to: "undone", by, at, expectRev: rev } } },
    { db: deps.db },
  );
  return r.ok ? { ok: true } : { ok: false, error: r.error === "stale" ? "stale" : "changed" };
}

// --- Review ------------------------------------------------------------------------------------

/**
 * Open add cards and move suggestions as Review items for admins: the list and the stage in the
 * title, and a card about one person names them in its detail, read by id now (never stored). A
 * move suggestion carries its id and rev for Review's Dismiss.
 */
export async function listReviewItems(ctx: TenantContext, db?: FirestoreLike): Promise<ReviewItem[]> {
  const [adds, moves, drafts, lists] = await Promise.all([
    listOpenAgentActions(ctx, { action: LIST_ADD_ACTION, limit: 20, db }),
    listOpenAgentActions(ctx, { action: LIST_MOVE_ACTION, limit: 20, db }),
    listOpenAgentActions(ctx, { action: "list.draft", limit: 20, db }),
    readableLists(ctx, {}, db),
  ]);
  const byKey = new Map(lists.map((l) => [l.key, l]));
  const items: Array<ReviewItem | null> = [];
  for (const a of adds) {
    const p = AddProposalSchema.safeParse(a.proposal);
    const list = p.success ? byKey.get(p.data.listId) : undefined;
    if (!p.success || !list) continue;
    const stage = list.stage.options.find((s) => s.id === p.data.stage)?.label ?? "";
    items.push(agentActionReviewItem(a, { title: LIST_REVIEW.addTitle(p.data.count, list.object, list.label, stage), detail: (await namedSourceLine(ctx, p.data, db)) ?? "", action: LIST_REVIEW.addAction }));
  }
  for (const a of moves) {
    const p = MoveProposalSchema.safeParse(a.proposal);
    const list = p.success ? byKey.get(p.data.listId) : undefined;
    if (!p.success || !list) continue;
    const stage = list.stage.options.find((s) => s.id === p.data.to)?.label ?? "";
    const who = a.personId ? await personWords(ctx, a.personId, db) : null;
    const item = agentActionReviewItem(a, { title: LIST_REVIEW.moveTitle(list.label, stage), detail: who ? LIST_REVIEW.moveDetailNamed(who) : LIST_REVIEW.moveDetail, action: LIST_REVIEW.moveAction });
    // Dismiss beside Open their page: the same decision their page's Dismiss sends (decideMove).
    items.push(item ? { ...item, listMove: { id: a.id, rev: a.rev } } : null);
  }
  for (const a of drafts) {
    const p = a.proposal as { name?: unknown; listId?: unknown; object?: unknown } | null;
    if (!p) continue;
    const list = typeof p.listId === "string" ? byKey.get(p.listId) : undefined;
    const name = list?.label ?? (typeof p.name === "string" ? p.name : "");
    items.push(
      agentActionReviewItem(a, {
        title: list ? LIST_REVIEW.draftChangeTitle : LIST_REVIEW.draftTitle,
        detail: `${name}${p.object === "company" || p.object === "person" ? ` · ${recordNoun(p.object, 2)}` : ""}`,
        action: LIST_REVIEW.draftAction,
      }),
    );
  }
  return items.filter((i): i is ReviewItem => !!i);
}
