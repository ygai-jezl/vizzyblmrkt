import { z } from "zod";
import type { FirestoreLike } from "@/lib/tenant/types";
import { draftHref, draftList, ListDraftInputSchema } from "@/lib/lists/drafts";
import { HOLDS, LIST_REVIEW } from "@/lib/lists/words";
import { SHORTLIST_WORDS } from "@/lib/raise/shortlist/words";
import type { CanvasAuthorArgs, CanvasAuthorOutcome, CanvasKind } from "../types";
import { listsCanvasGate } from "./listEntries";

/**
 * The `list_draft` canvas kind (LISTS_VIZZY_ENABLED, piece E): New list, or List settings for a list,
 * filled in from the chat. An admin opens the form ("Open the form") and saves it; Vizzy never saves
 * a list. Admins only; lists never send and never add consent. The gate is listsCanvasGate.
 */

const DraftInput = ListDraftInputSchema.extend({ kind: z.literal("list_draft"), action: z.literal("save_draft"), brief: z.string().max(4000).optional() }).strict();
const issuesOf = (e: z.ZodError) => e.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);

export async function authorListDraft(args: CanvasAuthorArgs, deps: { db?: FirestoreLike; nowMs?: number } = {}): Promise<CanvasAuthorOutcome> {
  const parsed = DraftInput.safeParse(args.input);
  if (!parsed.success) return { ok: false, status: 400, error: "invalid_input", issues: issuesOf(parsed.error) };
  const refused = await listsCanvasGate(args, deps.db);
  if (refused) return refused;
  const { kind: _k, action: _a, brief: _b, ...input } = parsed.data;
  const r = await draftList(args.ctx, input, { ...deps, made: args.made });
  if (!r.ok) return { ok: false, status: r.error === "list_not_found" || r.error === "source_not_found" ? 404 : 400, error: r.error };
  const url = draftHref(r.action.id, r.listId);
  const p = r.action.proposal as { name?: string | null; object?: "person" | "company"; stages?: unknown[] | null; fields?: unknown[] | null; then?: { firms?: unknown[] } } | null;
  // Investors that fit: a shortlist's card to add its firms' people follows the save.
  const then = p?.then?.firms?.length ? ` ${SHORTLIST_WORDS.draftNote}` : "";
  const title = r.listId ? LIST_REVIEW.draftChangeTitle : LIST_REVIEW.draftTitle;
  return {
    ok: true,
    id: r.action.id,
    status: "draft",
    url,
    summary:
      r.outcome === "open"
        ? "That form is already filled in and waiting. Nothing is made until an admin opens it and saves it."
        : `Filled in the form. Nothing is made or changed until an admin opens it and saves it. It is kept for 7 days.${then}`,
    warnings: r.warnings,
    card: {
      kind: "list_draft",
      id: r.action.id,
      title,
      subtitle: [p?.name, p?.object ? HOLDS[p.object] : null].filter(Boolean).join(" · "),
      url,
      stats: [
        { label: "stages", value: p?.stages?.length ?? 0 },
        { label: "fields", value: p?.fields?.length ?? 0 },
      ],
      warnings: r.warnings.length,
      note: then ? `Nothing is made until you save it.${then}` : "Nothing is made until you save it.",
      cta: LIST_REVIEW.draftAction,
    },
    saved: r.outcome === "open" ? "none" : "created",
  };
}

export const listDraftCanvasKind: CanvasKind<"list_draft"> = {
  kind: "list_draft",
  label: "New list or List settings, filled in",
  authorDraft: (args) => authorListDraft(args),
};
