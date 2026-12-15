import { z } from "zod";
import { isRateLimited } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { personHref } from "@/lib/audience/paths";
import { isListsVizzyEnabled } from "@/lib/lists/flags";
import { addCardHref, proposeListEntries, ProposeInputSchema, type ProposeError } from "@/lib/lists/proposals";
import { LIST_AGENT, LIST_REVIEW, recordNoun } from "@/lib/lists/words";
import type { CanvasAuthorArgs, CanvasAuthorOutcome, CanvasKind } from "../types";

/**
 * Vizzy's list canvases (LISTS_VIZZY_ENABLED, piece E). Always a draft or a proposal a person decides:
 *
 * - `list_draft`: New list, or List settings for a list, filled in from the chat. An admin opens
 *   the form ("Open the form") and saves it; Vizzy never saves a list.
 * - `list_entries`: one card to add to a list at a stage, by a reference the server resolves (the
 *   person in view, a team view by name, an idea's sign-ups, a product's people or another list's
 *   stage), counted now and found again when an admin adds. It opens on the list as its Add box,
 *   the list's page offers it, and it waits in Review.
 * - `list_entry`: a move of the person in view to another stage, shown on their page among Vizzy's
 *   suggestions and in Review, which an admin confirms.
 *
 * Admins only, like changing lists: a token without a role fails closed. Lists never send and never
 * add consent: a request that tries is refused. 10 a minute and 60 an hour per brand.
 */

const AUTHOR_LIMIT = { prefix: "lists_author", burstLimit: 10, hourlyLimit: 60 };

const ProposeInput = ProposeInputSchema.extend({ kind: z.enum(["list_entries", "list_entry"]), action: z.literal("save_draft"), brief: z.string().max(4000).optional() }).strict();

const PROPOSE_STATUS: Record<ProposeError, number> = {
  list_not_found: 404,
  stage_not_found: 404,
  source_not_found: 404,
  view_not_found: 404,
  needs_person: 400,
  wrong_object: 400,
  nothing_to_add: 409,
  not_in_list: 409,
  no_change: 409,
  views_busy: 429,
};

/** Lists from chat: the switch, an admin, never consent or a send, and the brand's rate limit. */
export async function listsCanvasGate(args: CanvasAuthorArgs, db?: FirestoreLike): Promise<CanvasAuthorOutcome | null> {
  if (!isListsVizzyEnabled()) return { ok: false, status: 503, error: "lists_vizzy_unavailable", issues: [LIST_AGENT.vizzyOff] };
  if (args.ctx.role !== "admin") return { ok: false, status: 403, error: "forbidden" };
  if ("agreed" in args.input || "consent" in args.input || "send" in args.input) return { ok: false, status: 400, error: "invalid_input", issues: ["Lists never send and never add consent."] };
  if (await isRateLimited(`tenant:${args.ctx.tenantId}`, AUTHOR_LIMIT, { db })) return { ok: false, status: 429, error: "rate_limited" };
  return null;
}

const issuesOf = (e: z.ZodError) => e.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);

export async function authorListEntries(args: CanvasAuthorArgs, deps: { db?: FirestoreLike; nowMs?: number } = {}): Promise<CanvasAuthorOutcome> {
  const parsed = ProposeInput.safeParse(args.input);
  if (!parsed.success) return { ok: false, status: 400, error: "invalid_input", issues: issuesOf(parsed.error) };
  const refused = await listsCanvasGate(args, deps.db);
  if (refused) return refused;
  const { kind, action: _a, brief: _b, ...input } = parsed.data;
  if (kind === "list_entry" && !input.moveTo) return { ok: false, status: 400, error: "invalid_input", issues: ["moveTo: a stage to move the person in view to"] };
  const r = await proposeListEntries(args.ctx, input, { ...deps, made: args.made });
  if (!r.ok) return { ok: false, status: PROPOSE_STATUS[r.error], error: r.error };
  if (r.kind === "move") {
    const url = personHref(r.action.personId ?? "");
    return {
      ok: true,
      id: r.action.id,
      status: "suggested",
      url,
      summary:
        r.outcome === "open"
          ? "That move is already suggested on their page. Nothing moves until an admin confirms."
          : `Suggested moving them to ${r.stage.label} in ${r.list.label}, on their page and in Review. Nothing moves until an admin confirms.`,
      warnings: [],
      card: { kind: "list_entry", id: r.action.id, title: LIST_REVIEW.moveTitle(r.list.label, r.stage.label), url, stats: [], warnings: 0, note: "Nothing moves until an admin confirms.", cta: LIST_REVIEW.moveAction },
      saved: r.outcome === "open" ? "none" : "created",
    };
  }
  const url = addCardHref(r.list.key, r.action.id);
  const title = LIST_REVIEW.addTitle(r.count, r.list.object, r.list.label, r.stage.label);
  return {
    ok: true,
    id: r.action.id,
    status: "proposed",
    url,
    summary: `${r.count === 1 ? "That is 1" : `That is ${r.count.toLocaleString("en-GB")}`} ${recordNoun(r.list.object, r.count)} not yet in ${r.list.label}. The card opens the list with them ready to add, and the list's page offers them too. Nobody is added until an admin adds them.`,
    warnings: [],
    card: { kind: "list_entries", id: r.action.id, title, subtitle: r.sourceName ?? undefined, url, stats: [{ label: recordNoun(r.list.object, r.count), value: r.count }], warnings: 0, note: "An admin adds them on the list.", cta: LIST_REVIEW.addAction },
    saved: r.outcome === "open" ? "none" : "created",
  };
}

export const listEntriesCanvasKind: CanvasKind<"list_entries"> = {
  kind: "list_entries",
  label: "People to add to a list, ready on the list",
  authorDraft: (args) => authorListEntries(args),
};
