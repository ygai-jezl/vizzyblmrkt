import { z } from "zod";

/**
 * Organisations and plans (PLANS_ENABLED, src/lib/plans). An organisation sits above brands in
 * the control database ((default)) and holds the plan its brands share. The plans themselves are
 * in code (src/lib/plans/catalog.ts); a record only names one.
 *
 * Zod only, no other imports, so src/lib/types/tenant.ts can import it without a cycle.
 *
 * Room kept for later pieces. Nothing below is written yet:
 * - Settings history (piece O): a `settingsVersion` on the organisation, and
 *   organisations/{id}/settings_versions beside it.
 * - Legal entities and founder profiles (Phase 2): subcollections of the organisation, only after
 *   a residency decision, because (default) is the US database (docs/DECISIONS.md ADR-0002).
 * - Connections owned by an organisation (Connectors 3, ADR-0015) are kept in
 *   `organisation_connections`, in the region each was connected from, never as a list here: an
 *   older build's write of this record would drop a field it doesn't know.
 * - The Enterprise licence (piece P) belongs to the deployment, not the organisation, and is
 *   never stored here.
 */

/** The five plans, in ladder order. */
export const PLAN_IDS = ["self_hosted", "free", "pro", "ultra", "enterprise"] as const;
export const PlanIdSchema = z.enum(PLAN_IDS);
export type PlanId = z.infer<typeof PlanIdSchema>;

/** What an organisation_changes row records. Rows are only ever added. */
export const ORGANISATION_CHANGE_KINDS = [
  "organisation.created",
  "plan.changed",
  "brand.joined",
  "brand.left",
  // Someone stopped the brand, or started it again (src/lib/brands/stop.ts).
  "brand.stopped",
  "brand.started",
  // The brand was deleted (src/lib/brands/delete.ts). The one row that names its region.
  "brand.deleted",
  "organisation.renamed",
  "owners.changed",
  // An organisation's own AI credits a month (aiCreditsOverride): from and to hold the number, or "plan" for none.
  "credits.changed",
  // An organisation's own connections (Connectors 3, ADR-0015): ids only, written after the commit.
  "connection.connected",
  "connection.signed_in_again",
  "connection.paused",
  "connection.resumed",
  "connection.disconnected",
  // Keep full transcripts of coding sessions (K's Work slice): from and to are "on" or "off".
  "work_transcripts.changed",
] as const;
export const OrganisationChangeKindSchema = z.enum(ORGANISATION_CHANGE_KINDS);
export type OrganisationChangeKind = z.infer<typeof OrganisationChangeKindSchema>;

/**
 * The most brands one organisation lists. A plan change reads and writes every brand in one
 * transaction, so this stays under Firestore's 500 writes a transaction.
 */
export const MAX_ORGANISATION_BRANDS = 400;
/** The most owners one organisation lists. */
export const MAX_ORGANISATION_OWNERS = 20;
/** The longest organisation name. */
export const MAX_ORGANISATION_NAME = 120;

const Id = z.string().min(1).max(128);

/**
 * A brand that left the organisation this month (AI credits, AI_CREDITS_ENABLED): its id, the
 * region its usage meter is in, the month ("YYYY-MM", UTC) and its name as it was when it left.
 * The organisation's credits for the month add up that brand's counts up to the move, read from
 * the brand's own meter by id (its `orgParts`), so a move never shifts what was used before it.
 * The name is kept from the move so the owners it left see what they knew, never a name its new
 * organisation gave it later. Only this month's are kept: each move drops the earlier months'. No
 * counts are held here.
 */
export const FormerBrandSchema = z.object({
  brandId: Id,
  region: z.enum(["us", "eu", "asia"]),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  name: z.string().max(MAX_ORGANISATION_NAME).optional(),
});
export type FormerBrand = z.infer<typeof FormerBrandSchema>;

/**
 * organisations/{orgId}. orgId is `org_<first brandId>`, or `org_<tenantId>_<6 characters>` when
 * a brand split back out finds that id taken. It holds plan data and brand links only, never
 * people data.
 */
export const OrganisationSchema = z.object({
  id: z.string().min(1).max(160),
  name: z.string().min(1).max(MAX_ORGANISATION_NAME),
  plan: PlanIdSchema,
  /** When the plan last changed (ISO). */
  planSince: z.string().min(1),
  /** The brands in it. Each brand points back with tenants.organisationId. */
  brandIds: z.array(Id).max(MAX_ORGANISATION_BRANDS),
  /**
   * Firebase UIDs who see the whole organisation on Plan and usage (pseudonymous staff data, like
   * tenant_users.userId). Never inferred from a brand's ownerId: the backfill leaves it empty, a
   * brand made in the app lists its creator, and operators add owners with scripts/set-plan.ts.
   */
  ownerIds: z.array(Id).max(MAX_ORGANISATION_OWNERS).default([]),
  /**
   * AI credits a month set for this organisation by agreement (scripts/set-plan.ts --credits),
   * used instead of its plan's allowance: a backfilled organisation keeps what it uses until it
   * chooses a plan (decision 33). Plan data only; each change is logged in organisation_changes.
   * Unset: the plan's allowance. A damaged value reads as unset.
   */
  aiCreditsOverride: z.number().int().min(0).max(10_000_000).optional().catch(undefined),
  /** Brands that left this month, for the month's AI credits (FormerBrandSchema). A damaged list reads as none. */
  formerBrands: z.array(FormerBrandSchema).max(MAX_ORGANISATION_BRANDS).optional().catch(undefined),
  /**
   * "backfill", "selfhost", "seed", a script's actor (script:<label>), or the Firebase UID of the
   * person who made it. An empty organisation taken up again records who took it up, since they
   * chose its plan: backfill-organisations --replan changes only those "backfill" set up.
   */
  createdBy: z.string().min(1).max(160),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  /**
   * The brand whose deletion takes this organisation with it, once that is on its way: no other brand
   * may join it from then on, or theirs would go too. Written by closeOrganisation
   * (src/lib/tenant/brandDeletion.ts), and gone with the organisation.
   */
  closingFor: Id.optional().catch(undefined),
  /**
   * While it is empty and somebody is clearing it, so that its id can be taken up again: whose hold on it
   * that is, and until when nobody else may have one (holdOrganisationId in
   * src/lib/tenant/organisations.ts). Gone once it is taken up. Damaged reads as none.
   */
  clearing: z.object({ hold: z.string().min(1).max(60), until: z.string().max(40) }).optional().catch(undefined),
  /**
   * Keep full transcripts of coding sessions (K's Work slice, decision S15): an owner's choice for
   * the whole organisation, with who made it and when. Missing or null reads as off.
   */
  workTranscripts: z
    .object({ on: z.boolean(), by: Id, at: z.string().min(1) })
    .nullable()
    .default(null),
});
export type Organisation = z.infer<typeof OrganisationSchema>;

/**
 * organisation_changes/{orgId_tenantId_at_kind_rand}, append only. `actor` is a Firebase UID,
 * `script:<label>`, `backfill:<label>`, "seed" or "selfhost": staff data only, never an end user.
 * `from` and `to` hold plan ids, names, or the owners added and removed. A `connection.*` row names
 * the organisation's connection (`connectionId`, an `ocn_` id) and, in `tenantId`, the brand it
 * was connected from: ids only, never a part, a token or an address. A `brand.deleted` row's id is
 * the brand's own (brandDeletedRowId in src/lib/tenant/organisations.ts), and it says which region
 * the brand's data was in: it is all that is left of the brand, and why its id is never used again.
 */
const ChangeValue = z.union([z.string().max(200), z.array(Id).max(MAX_ORGANISATION_OWNERS)]);
export const OrganisationChangeSchema = z.object({
  organisationId: z.string().min(1).max(160),
  kind: OrganisationChangeKindSchema,
  from: ChangeValue.optional(),
  to: ChangeValue.optional(),
  tenantId: Id.optional(),
  connectionId: z.string().regex(/^ocn_[a-z2-7]{20}$/).optional(),
  region: z.enum(["us", "eu", "asia"]).optional(),
  actor: z.string().min(1).max(200),
  at: z.string().min(1),
});
export type OrganisationChange = z.infer<typeof OrganisationChangeSchema>;
