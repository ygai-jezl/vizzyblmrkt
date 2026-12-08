import { z } from "zod";
import { readFieldList } from "@/lib/audience/fieldList";
import { forTenant, getTenantById, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { OPTION_ID } from "@/lib/types/recordField";
import { isViewId } from "@/lib/types/savedView";
import { LIST_ID, LIST_LIMITS, type ListDefinition } from "@/lib/types/list";
import { viewBackend } from "@/lib/views/backend";
import { findSavedView } from "@/lib/views/savedViews";
import { isViewsEnabled } from "@/lib/views/flags";
import { readableList } from "./definitions";

/**
 * Where Add all reads its people from (piece E), always resolved on the server from a reference,
 * never from ids the browser lists: a team view (by id, CRM_VIEWS_ENABLED), a group on People (a
 * product group or any People tag the list filters by), an idea's sign-ups, or another list's
 * stage. Up to 2,000, the newest first; anyone already in the list is left as they are.
 *
 * People lists only, except another list's stage, which a company list can read from another
 * company list. A view or a group is read as People shows it today (only people in Everyone).
 */

/**
 * Everyone, or a group People shows: an idea, a product, a stage, how they joined, a field's option,
 * a product group, or everyone in more than one launch (`launches:many`, as peopleList.ts's tags).
 */
const GROUP_TAG = /^(?:all|launches:many|(?:launch|group|product|stage|via|field|quiet):[A-Za-z0-9_.:-]{1,300})$/;

export const ListSourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("view"), viewId: z.string().refine(isViewId) }).strict(),
  z.object({ kind: z.literal("group"), tag: z.string().regex(GROUP_TAG) }).strict(),
  z.object({ kind: z.literal("idea"), campaignId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) }).strict(),
  z.object({ kind: z.literal("list_stage"), listId: z.string().regex(LIST_ID), stage: z.string().regex(OPTION_ID) }).strict(),
]);
export type ListSource = z.infer<typeof ListSourceSchema>;

export type SourceResult = { ok: true; ids: string[]; capped: boolean; name: string | null } | { ok: false; error: "source_not_found" | "wrong_object" | "views_busy" };

/** The record ids a source names, up to 2,000, newest first, for this list's object. */
export async function resolveSource(ctx: TenantContext, list: ListDefinition, source: ListSource, db?: FirestoreLike): Promise<SourceResult> {
  const cap = LIST_LIMITS.addFromSource;
  if (source.kind === "list_stage") {
    const from = await readableList(ctx, source.listId, db);
    if (!from || !from.stage.options.some((s) => s.id === source.stage)) return { ok: false, error: "source_not_found" };
    if (from.object !== list.object) return { ok: false, error: "wrong_object" };
    const rows = await forTenant(ctx, db).listEntries.find({
      where: [
        ["listId", "==", from.key],
        ["stage", "==", source.stage],
      ],
      orderBy: [
        ["stageAt", "desc"],
        ["__name__", "desc"],
      ],
      limit: cap + 1,
    });
    const stage = from.stage.options.find((s) => s.id === source.stage)!;
    return { ok: true, ids: rows.slice(0, cap).map((r) => r.recordId), capped: rows.length > cap, name: `${stage.label} in ${from.label}` };
  }
  if (list.object !== "person") return { ok: false, error: "wrong_object" };
  if (source.kind === "view") {
    if (!isViewsEnabled()) return { ok: false, error: "source_not_found" };
    const view = await findSavedView(ctx, source.viewId, db);
    if (!view || view.archived) return { ok: false, error: "source_not_found" };
    const [fields, tenant] = await Promise.all([readFieldList(ctx, "person", db), getTenantById(ctx.tenantId).catch(() => null)]);
    const r = await viewBackend().run(ctx, { definition: view.definition, fields: fields.items, timeZone: tenant?.timeZone ?? null }, db);
    if (!r.ok) return { ok: false, error: "views_busy" };
    return { ok: true, ids: r.run.ids.slice(0, cap), capped: r.run.ids.length > cap || r.run.capped, name: view.name };
  }
  const tag = source.kind === "idea" ? `launch:${source.campaignId}` : source.tag;
  const rows = await forTenant(ctx, db).contacts.findFields(["sortKey"] as const, {
    where: [["memberOf", "array-contains", tag]],
    orderBy: [["sortKey", "desc"]],
    limit: cap + 1,
  });
  let name: string | null = null;
  if (source.kind === "idea") name = (await forTenant(ctx, db).campaigns.getById(source.campaignId).catch(() => null))?.waitlistName ?? null;
  return { ok: true, ids: rows.slice(0, cap).map((r) => r.id), capped: rows.length > cap, name };
}

/** A firm's id as the brand's companies have it (`co_`), as the company tools take it. */
export const COMPANY_ID = /^co_[0-9a-f]{16,64}$/;
/** Firms one list proposal can name. */
export const FIRMS_MAX = 50;

/**
 * Everyone linked to these firms (RAISE_SHORTLIST_ENABLED: Vizzy shortlists firms, never people),
 * read again on the server from the firms' ids: People lists only, only people in Everyone, in the
 * firms' order, up to 2,000. Firm by firm, each read only for the room left, stopping once past the
 * cap. A firm another brand has, or one gone since, adds nobody. Not a source the screens send: only
 * Vizzy's list proposals name it (proposals.ts), which check the brand may use it.
 */
export async function resolveFirmPeople(ctx: TenantContext, list: ListDefinition, companyIds: readonly string[], db?: FirestoreLike, cap: number = LIST_LIMITS.addFromSource): Promise<SourceResult> {
  if (list.object !== "person") return { ok: false, error: "wrong_object" };
  const repo = forTenant(ctx, db);
  const ids = [...new Set(companyIds.filter((id) => COMPANY_ID.test(id)))].slice(0, FIRMS_MAX);
  const firms = (await Promise.all(ids.map((id) => repo.companies.getById(id).catch(() => null)))).filter((c): c is NonNullable<typeof c> => !!c);
  if (!firms.length) return { ok: false, error: "source_not_found" };
  const seen = new Set<string>();
  for (const c of firms) {
    // One past the cap is enough to know there are more.
    const room = cap + 1 - seen.size;
    if (room <= 0) break;
    const rows = await repo.contacts.findFields(["memberOf"] as const, { where: [["companyId", "==", c.id]], limit: room }).catch(() => []);
    for (const r of rows) {
      const memberOf = (r as { memberOf?: unknown }).memberOf;
      if (Array.isArray(memberOf) && memberOf.includes("all")) seen.add(r.id);
    }
  }
  const all = [...seen];
  return { ok: true, ids: all.slice(0, cap), capped: all.length > cap, name: null };
}
