import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Made } from "@/lib/types/loopStamp";
import { forTenant, proposeAgentAction, transitionAgentAction, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { deterministicAgentActionId } from "@/lib/crm/identifiers";
import { fitsAgentAction } from "@/lib/audience/fieldSuggestions";
import { getAgentAction } from "@/lib/ontology/agentActions";
import { agentDedupeKey, isAgentActionId, type AgentAction, type AgentActionId } from "@/lib/types/agentAction";
import { FIELD_TYPES, type FieldType, type RecordField, type RecordFieldObject } from "@/lib/types/recordField";
import { LIST_LIMITS, newListFieldId, newStageId, type ListDefinition, type ListStage } from "@/lib/types/list";
import { STAGE_ROLES, type StageRole } from "./stages";
import { readableList } from "./definitions";
import { shortlistOnFor } from "@/lib/raise/shortlist/access";
import { SHORTLIST_STAGES, SHORTLIST_WORDS } from "@/lib/raise/shortlist/words";
import { proposeListEntries } from "./proposals";
import { COMPANY_ID, FIRMS_MAX } from "./sources";

/**
 * Vizzy's list drafts (LISTS_VIZZY_ENABLED, piece E): asked to set up a list, or to change one,
 * Vizzy saves what it would make as an agent action of action `list.draft`. An admin opens it as
 * New list or List settings, filled in, checks it and saves it. Vizzy never saves a list on its own.
 *
 * - A draft holds the team's own words for the list (its name, what it is for, its stages and
 *   fields) and nobody in it: never a person, an address or a value.
 * - It is kept 7 days; its details are cleared when it closes (saved, dismissed or expired).
 * - Investors that fit (RAISE_SHORTLIST_ENABLED, for a brand with the Raise kit): a new People list
 *   can carry the firms Vizzy shortlisted (`addFirms`, their ids, never a person), each one the
 *   brand's own. It starts with one stage, Shortlisted: progress stays on the board's Stage. Once an
 *   admin saves it, one card to add the people at those firms is made, as propose_list_entries
 *   makes it, and the save opens the new list with that card's Add box, so the admin decides there
 *   without going to Review (where the card also waits). Nobody is added until an admin adds them.
 * - A change to a list names the list (target `list`); a new list names the brand.
 */

export const LIST_DRAFT_ACTION = "list.draft";
export const DRAFT_DAYS = 7;

const ROLE_WORDS: Record<string, StageRole> = { not_started: "open", in_play: "active", won: "won", out: "passed", open: "open", active: "active", passed: "passed" };

/** What Vizzy sends: the team's words, every part optional but a new list's name. */
export const ListDraftInputSchema = z
  .object({
    listId: z.string().regex(/^lst_[a-z0-9]{12}$/).optional(),
    name: z.string().max(200).optional(),
    holds: z.enum(["people", "companies", "person", "company"]).optional(),
    purpose: z.string().max(1000).optional(),
    stages: z
      .array(z.object({ name: z.string().min(1).max(200), role: z.string().max(40).optional() }).strict())
      .max(LIST_LIMITS.liveStages)
      .optional(),
    fields: z
      .array(z.object({ name: z.string().min(1).max(200), type: z.string().max(40), options: z.array(z.string().max(200)).max(50).optional(), currency: z.string().max(3).optional() }).strict())
      .max(LIST_LIMITS.liveFields)
      .optional(),
    /** Investors that fit: the firms whose people a card offers to add once the new list is saved. */
    addFirms: z.array(z.string().regex(COMPANY_ID)).min(1).max(FIRMS_MAX).optional(),
  })
  .strict();
export type ListDraftInput = z.infer<typeof ListDraftInputSchema>;

/** A draft as the form reads it: the list as Vizzy would make it, or the changes to one. */
export interface ListDraftView {
  id: AgentActionId;
  rev: number;
  expiresAt: string;
  listId: string | null;
  name: string | null;
  object: RecordFieldObject | null;
  description: string | null;
  stages: ListStage[] | null;
  fields: RecordField[] | null;
}

export type DraftListResult = { ok: true; action: AgentAction; outcome: "created" | "open"; warnings: string[]; listId: string | null } | { ok: false; error: "list_not_found" | "needs_name" | "too_large" | "source_not_found" };

const clean = (s: string | undefined, max: number) => (s ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Vizzy's stages and fields as a list would hold them, with new ids. What doesn't fit is a warning. */
function shape(input: ListDraftInput, object: RecordFieldObject, nowIso: string): { stages: ListStage[] | null; fields: RecordField[] | null; warnings: string[] } {
  const warnings: string[] = [];
  const stages = input.stages
    ? input.stages.map((s): ListStage => {
        const role = ROLE_WORDS[(s.role ?? "").toLowerCase().replace(/\s+/g, "_")];
        if (s.role && !role) warnings.push(`"${clean(s.role, 40)}" isn't a stage's meaning: it is In play until the admin changes it.`);
        return { id: newStageId(), label: clean(s.name, LIST_LIMITS.nameChars), role: role ?? "active", archivedAt: null };
      })
    : null;
  const fields = input.fields
    ? input.fields.flatMap((f): RecordField[] => {
        const type = f.type.toLowerCase().replace(/\s+/g, "_") as FieldType;
        if (!(FIELD_TYPES as readonly string[]).includes(type)) {
          warnings.push(`"${clean(f.name, 60)}" has a type lists don't have: the admin can add it in the form.`);
          return [];
        }
        const opts = type === "select" || type === "multi_select" || type === "status" ? [...new Set((f.options ?? []).map((o) => clean(o, 60)).filter(Boolean))].map((label) => ({ id: newStageId(), label })) : undefined;
        return [
          {
            key: newListFieldId(),
            label: clean(f.name, 60),
            type,
            object,
            ...(opts ? { options: opts } : {}),
            ...(type === "currency" ? { currency: /^[A-Z]{3}$/.test(f.currency ?? "") ? f.currency! : "GBP" } : {}),
            archivedAt: null,
            createdAt: nowIso,
            createdBy: null,
          },
        ];
      })
    : null;
  if (stages && STAGE_ROLES.length && !stages.length) warnings.push("A list needs a stage: the admin adds one in the form.");
  return { stages, fields, warnings };
}

/**
 * Save a draft of a new list, or of a change to one (`listId`), for an admin to open and save. The
 * same draft for the same list again answers the one waiting.
 */
export async function draftList(ctx: TenantContext, raw: ListDraftInput, deps: { db?: FirestoreLike; nowMs?: number; made?: Made } = {}): Promise<DraftListResult> {
  const nowMs = deps.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let list: ListDefinition | null = null;
  if (raw.listId) {
    list = await readableList(ctx, raw.listId, deps.db);
    if (!list || list.archivedAt) return { ok: false, error: "list_not_found" };
  } else if (!clean(raw.name, LIST_LIMITS.nameChars)) return { ok: false, error: "needs_name" };
  const object: RecordFieldObject = list?.object ?? (raw.holds === "companies" || raw.holds === "company" ? "company" : "person");
  // Firms ride only on a new People list, with investors that fit on for the brand, and only its own
  // firms that are still there: none left is refused. A shortlist starts at its one stage.
  let firms: string[] | null = null;
  if (!list && object === "person" && raw.addFirms?.length && (await shortlistOnFor(ctx))) {
    const repo = forTenant(ctx, deps.db);
    const ids = [...new Set(raw.addFirms)];
    const found = await Promise.all(ids.map((id) => repo.companies.getById(id).catch(() => null)));
    firms = ids.filter((_, i) => !!found[i]);
    if (!firms.length) return { ok: false, error: "source_not_found" };
  }
  const { stages, fields, warnings } = shape(firms && !raw.stages?.length ? { ...raw, stages: SHORTLIST_STAGES.map((st) => ({ ...st })) } : raw, object, nowIso);
  const proposal = {
    listId: list?.key ?? null,
    name: clean(raw.name, LIST_LIMITS.nameChars) || null,
    object,
    description: clean(raw.purpose, LIST_LIMITS.descriptionChars) || null,
    stages,
    fields,
    ...(firms ? { then: { firms } } : {}),
  };
  if (!fitsAgentAction(proposal, null)) return { ok: false, error: "too_large" };
  // A one off: each request its own key, so a dismissed draft never blocks asking again.
  const dedupeKey = agentDedupeKey(LIST_DRAFT_ACTION, list?.key ?? "new", randomUUID().replace(/-/g, ""));
  const id = deterministicAgentActionId(ctx.tenantId, dedupeKey);
  const saved = await proposeAgentAction(
    ctx,
    {
      dedupeKey,
      agent: "vizzy",
      action: LIST_DRAFT_ACTION,
      ...(deps.made ? { made: deps.made } : {}),
      target: list ? { type: "list", id: list.key } : { type: "brand", id: ctx.tenantId },
      personId: null,
      proposal,
      basis: null,
      signals: [],
      review: { kind: "list_draft", href: draftHref(id, list?.key ?? null) },
      requestedBy: { type: "member", id: ctx.userId ?? null },
      expiresAt: new Date(nowMs + DRAFT_DAYS * 86_400_000).toISOString(),
      clearDetailsOnClose: true,
      at: nowIso,
    },
    { db: deps.db },
  );
  return { ok: true, action: saved.action, outcome: saved.outcome === "open" ? "open" : "created", warnings, listId: list?.key ?? null };
}

/** Where a draft opens: New list on People › Lists, or List settings on the list, with the draft's id only. */
export function draftHref(id: string, listId: string | null): string {
  return listId ? `/admin/crm/lists/${listId}?view=settings&draft=${encodeURIComponent(id)}` : `/admin/crm?tab=lists&draft=${encodeURIComponent(id)}`;
}

const ProposalSchema = z.object({
  listId: z.string().nullable(),
  name: z.string().nullable(),
  object: z.enum(["person", "company"]),
  description: z.string().nullable(),
  stages: z.array(z.unknown()).nullable(),
  fields: z.array(z.unknown()).nullable(),
});

/** A draft as the form reads it, or null once it is closed, cleared or past its 7 days. */
export async function readListDraft(ctx: TenantContext, id: string, deps: { db?: FirestoreLike; nowMs?: number } = {}): Promise<ListDraftView | null> {
  if (!isAgentActionId(id)) return null;
  const a = await getAgentAction(ctx, id, { db: deps.db });
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  if (!a || a.action !== LIST_DRAFT_ACTION || a.state !== "proposed" || !a.proposal || a.expiresAt <= at) return null;
  const p = ProposalSchema.safeParse(a.proposal);
  if (!p.success) return null;
  return {
    id: a.id,
    rev: a.rev,
    expiresAt: a.expiresAt,
    listId: p.data.listId,
    name: p.data.name,
    object: p.data.object,
    description: p.data.description,
    stages: p.data.stages as ListStage[] | null,
    fields: p.data.fields as RecordField[] | null,
  };
}

const ThenSchema = z.object({ then: z.object({ firms: z.array(z.string().regex(COMPANY_ID)).min(1).max(FIRMS_MAX) }) });

/** Close a draft once its form is saved: acted, keeping only the list's id, its details cleared. */
export async function closeListDraft(ctx: TenantContext, id: string, listId: string, deps: { db?: FirestoreLike; nowMs?: number } = {}): Promise<boolean> {
  if (!isAgentActionId(id) || !ctx.userId) return false;
  const a = await getAgentAction(ctx, id, { db: deps.db });
  if (!a || a.action !== LIST_DRAFT_ACTION || a.state !== "proposed") return false;
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  const r = await transitionAgentAction(ctx, a.id, { to: "acted", by: { type: "member", id: ctx.userId }, at, expectRev: a.rev, result: { listId }, clearDetails: true }, { db: deps.db });
  return r.ok;
}

/**
 * Close a new list's draft once it is saved (closeListDraft), then, for a draft that carried firms
 * (investors that fit), make one card to add the people at those firms to the list, while the brand
 * still has it. `cardId` is that card, for the save to open on the new list as its Add box (it also
 * waits in Review). `notice` is what the save says about that card, in plain words: there, or why
 * not. Nobody is added until an admin adds them.
 */
export async function closeListDraftWithShortlist(
  ctx: TenantContext,
  id: string,
  listId: string,
  deps: { db?: FirestoreLike; nowMs?: number } = {},
): Promise<{ closed: boolean; notice: string | null; cardId: AgentActionId | null }> {
  // Read before closing clears the details.
  const a = isAgentActionId(id) ? await getAgentAction(ctx, id, { db: deps.db }) : null;
  const then = ThenSchema.safeParse(a?.proposal);
  const closed = await closeListDraft(ctx, id, listId, deps);
  if (!closed || !then.success) return { closed, notice: null, cardId: null };
  if (!(await shortlistOnFor(ctx))) return { closed, notice: SHORTLIST_WORDS.off, cardId: null };
  const r = await proposeListEntries(ctx, { list: listId, source: { kind: "firms", firms: then.data.then.firms } }, { db: deps.db, nowMs: deps.nowMs }).catch(() => null);
  if (r?.ok && r.kind === "add") return { closed, notice: SHORTLIST_WORDS.cardWaiting(r.count), cardId: r.action.id };
  return { closed, notice: SHORTLIST_WORDS.notAdded, cardId: null };
}

/** Dismiss a draft: declined, with its details cleared. False when it is no longer open. */
export async function dismissListDraft(ctx: TenantContext, id: string, deps: { db?: FirestoreLike; nowMs?: number } = {}): Promise<boolean> {
  if (!isAgentActionId(id) || !ctx.userId) return false;
  const a = await getAgentAction(ctx, id, { db: deps.db });
  if (!a || a.action !== LIST_DRAFT_ACTION || a.state !== "proposed") return false;
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  const r = await transitionAgentAction(ctx, a.id, { to: "declined", reason: "dismissed", by: { type: "member", id: ctx.userId }, at, expectRev: a.rev, clearDetails: true }, { db: deps.db });
  return r.ok;
}
