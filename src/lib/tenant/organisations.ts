import { randomBytes, randomUUID } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { getDb } from "./firestore";
import { TenantValidationError } from "./errors";
import type { DocRefLike, DocSnapLike, FirestoreLike, TransactionLike } from "./types";
import {
  MAX_ORGANISATION_BRANDS,
  MAX_ORGANISATION_NAME,
  MAX_ORGANISATION_OWNERS,
  FormerBrandSchema,
  OrganisationChangeSchema,
  OrganisationSchema,
  PlanIdSchema,
  type FormerBrand,
  type Organisation,
  type OrganisationChange,
  type PlanId,
} from "@/lib/types/organisation";
import { TenantSchema, WorkLeftSchema, type Tenant, type WorkLeft } from "@/lib/types/tenant";
import { isAiCreditsEnabled } from "@/lib/plans/flags";

/**
 * Organisations in the control database ((default)), above brands (PLANS_ENABLED; the plans are
 * in src/lib/plans/catalog.ts). An organisation lists its brands (`brandIds`) and each brand
 * points back (`tenants.organisationId`) and keeps a copy of the plan (`tenants.orgPlan`). This
 * module is the only writer of all three, and writes them together in one transaction, so the
 * copy never drifts on its own. Brands are combined only on purpose, by an operator script, and
 * never inferred from a brand's ownerId or from the brand someone is in.
 *
 * Every change also writes its organisation_changes rows in the same transaction. That log is
 * append only and holds staff data only: the actor is a Firebase UID, `script:<label>`,
 * `backfill:<label>`, "seed" or "selfhost". Nothing here deletes an organisation, even one a move
 * leaves empty: it goes only with its last brand, when that is deleted (./brandDeletion.ts).
 */

export const ORGANISATIONS = "organisations" as const;
export const ORGANISATION_CHANGES = "organisation_changes" as const;
const TENANTS = "tenants";

function defaultDb(): FirestoreLike {
  return getDb() as unknown as FirestoreLike;
}

/** The organisation a brand starts in. Deterministic, so the backfill can run again safely. */
export function organisationIdFor(tenantId: string): string {
  return `org_${tenantId}`;
}

function parseOrganisation(id: string, data: Record<string, unknown> | undefined): Organisation | null {
  const parsed = OrganisationSchema.safeParse({ ...(data ?? {}), id });
  if (parsed.success) return parsed.data;
  console.warn(`[organisations] ${id} does not parse; read as none`, parsed.error.issues.map((i) => i.path.join(".")).join(", "));
  return null;
}

function organisationOf(snap: DocSnapLike): Organisation | null {
  return snap.exists ? parseOrganisation(snap.id, snap.data()) : null;
}

/** A stored list of ids, tolerantly: anything that isn't a non-empty string is dropped. */
function idsOf(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
}

/** The organisation a brand's record names, or null. */
export function organisationIdOf(snap: DocSnapLike): string | null {
  const v = snap.data()?.organisationId;
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** The fields stored on the document (the id is the document's own). */
function stored(org: Organisation): Record<string, unknown> {
  const { id: _id, ...rest } = OrganisationSchema.parse(org);
  return rest;
}

function checkPlan(plan: unknown): PlanId {
  const parsed = PlanIdSchema.safeParse(plan);
  if (!parsed.success) throw new TenantValidationError(`unknown plan ${String(plan)}`);
  return parsed.data;
}

function cleanOwners(ids: readonly string[] | undefined): string[] {
  const out = [...new Set((ids ?? []).map((s) => s.trim()).filter(Boolean))];
  if (out.length > MAX_ORGANISATION_OWNERS) throw new TenantValidationError(`at most ${MAX_ORGANISATION_OWNERS} owners`);
  if (out.some((s) => s.length > 128)) throw new TenantValidationError("an owner id is too long");
  return out;
}

/**
 * The organisation's former brands with one more that leaves now (AI credits): this month's only,
 * one entry a brand, with its name as it is when it leaves. Null while AI credits are off, so a
 * move writes exactly what it did before.
 */
function withFormerBrand(raw: unknown, brand: { id: string; region: unknown; name: unknown }, now: string): FormerBrand[] | null {
  if (!isAiCreditsEnabled()) return null;
  const month = now.slice(0, 7);
  const kept = (Array.isArray(raw) ? raw : [])
    .map((x) => FormerBrandSchema.safeParse(x))
    .flatMap((r) => (r.success && r.data.month === month && r.data.brandId !== brand.id ? [r.data] : []));
  const name = typeof brand.name === "string" && brand.name.trim() ? brand.name.trim().slice(0, MAX_ORGANISATION_NAME) : undefined;
  const parsed = FormerBrandSchema.safeParse({ brandId: brand.id, region: brand.region, month, ...(name ? { name } : {}) });
  return parsed.success ? [...kept, parsed.data].slice(-MAX_ORGANISATION_BRANDS) : kept;
}

/**
 * What an empty organisation keeps when a brand takes it up again (AI credits):
 * - its agreed allowance (`aiCreditsOverride`), which belongs to the organisation's id until
 *   set-plan --credits changes it, so taking it up again never drops it unlogged;
 * - this month's former brands, whose use here still counts, unless someone who wasn't an owner
 *   takes it up: they never had those brands, so they don't see them or pay for them.
 */
function keptOnTakeUp(current: Organisation | null, tenantId: string, ownerIds: readonly string[], now: string): Pick<Organisation, "aiCreditsOverride" | "formerBrands"> {
  if (!current) return {};
  const month = now.slice(0, 7);
  const newOwners = ownerIds.some((id) => !current.ownerIds.includes(id));
  const former = newOwners ? [] : (current.formerBrands ?? []).filter((f) => f.month === month && f.brandId !== tenantId);
  return {
    ...(typeof current.aiCreditsOverride === "number" ? { aiCreditsOverride: current.aiCreditsOverride } : {}),
    ...(former.length ? { formerBrands: former } : {}),
  };
}

function nameFor(raw: unknown, fallback: string): string {
  const name = typeof raw === "string" ? raw.trim().slice(0, MAX_ORGANISATION_NAME) : "";
  return name || fallback.slice(0, MAX_ORGANISATION_NAME);
}

/**
 * Add one organisation_changes row to the transaction. The id carries the organisation, brand,
 * time and kind for reading the log by eye, plus a random part, so two brands joining in the same
 * millisecond never collide and abort the transaction. Used here and by setBrandStopped (./control.ts).
 */
export function logChange(tx: TransactionLike, db: FirestoreLike, change: OrganisationChange): void {
  const id = `${change.organisationId}_${change.tenantId ?? "org"}_${change.at}_${change.kind}_${randomUUID().slice(0, 8)}`.replace(/[^\w.-]/g, "_");
  const row = Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined));
  tx.create(db.collection(ORGANISATION_CHANGES).doc(id), row);
}

/** The row that says a brand was deleted: one a brand, by the brand's own id, so making a brand can look for it. */
export function brandDeletedRowId(tenantId: string): string {
  return `brand_deleted_${tenantId}`;
}

/** Whether a stored organisation is one the app can read. */
export const isOrganisation = (snap: DocSnapLike): boolean => organisationOf(snap) !== null;

/** One organisation, or null when it is missing or does not parse (never a throw). */
export async function getOrganisation(id: string, db: FirestoreLike = defaultDb()): Promise<Organisation | null> {
  if (!id) return null;
  return organisationOf(await db.collection(ORGANISATIONS).doc(id).get());
}

/**
 * Whether an organisation exists and the brands it lists, read as stored (whether or not the rest of
 * it parses): housekeeping's evidence that an organisation is gone or has no brands left, so its
 * connections are disconnected (Connectors 3). A read error throws, so nothing is decided on it.
 */
export async function organisationMembership(id: string, db: FirestoreLike = defaultDb()): Promise<{ exists: boolean; brandIds: string[] }> {
  if (!id) return { exists: false, brandIds: [] };
  const snap = await db.collection(ORGANISATIONS).doc(id).get();
  return snap.exists ? { exists: true, brandIds: idsOf(snap.data()?.brandIds) } : { exists: false, brandIds: [] };
}

/**
 * Whether any brand's own record, but for one, says it is in this organisation, whatever the organisation
 * lists. A move writes both together, so when a brand names one that has an empty list, or no record,
 * that record is damaged or lost: the brand's Work and connections are kept under its id all the same. A
 * read error throws.
 */
export async function isNamedByABrand(id: string, db: FirestoreLike = defaultDb(), butFor?: string): Promise<boolean> {
  return (await db.collection(TENANTS).where("organisationId", "==", id).limit(2).get()).docs.some((d) => d.id !== butFor);
}

/**
 * Whether nobody is in an organisation any more: it is gone or lists no brands, and no brand names it.
 * What an organisation keeps is disconnected or erased only then. A read error throws.
 */
export async function organisationIsEmpty(id: string, db: FirestoreLike = defaultDb()): Promise<boolean> {
  return (await organisationMembership(id, db)).brandIds.length === 0 && !(await isNamedByABrand(id, db));
}

/**
 * How long an empty organisation's id is held for whoever is clearing it: longer than a request lasts. After
 * that somebody else may have it, as the one who had it may be gone.
 */
export const HOLD_MS = 10 * 60_000;

const clearingOf = (snap: DocSnapLike) => OrganisationSchema.shape.clearing.parse(snap.data()?.clearing) ?? null;

/**
 * Whether an empty organisation can't be taken up by this caller: with the hold it cleared it under, once
 * somebody else has one since; with none, while anybody has.
 */
function isHeldFrom(snap: DocSnapLike, hold: string | undefined): boolean {
  const clearing = clearingOf(snap);
  return hold ? clearing?.hold !== hold : clearing !== null && Date.parse(clearing.until) > Date.now();
}

/**
 * Hold an empty organisation's id while what is kept under it is cleared, so that it can be taken up again.
 * Two at once would both find it empty, and the second would then erase what the first had just brought
 * there. Answers the hold, to clear it and to take it up with, or null when it isn't free: a brand is in
 * it, it goes with one that is being deleted, or somebody else is clearing it.
 */
export async function holdOrganisationId(id: string, db: FirestoreLike = defaultDb()): Promise<string | null> {
  if (await isNamedByABrand(id, db)) return null;
  const ref = db.collection(ORGANISATIONS).doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || idsOf(snap.data()?.brandIds).length || snap.data()?.closingFor || isHeldFrom(snap, undefined)) return null;
    const hold = randomUUID();
    tx.update(ref, { clearing: { hold, until: new Date(Date.now() + HOLD_MS).toISOString() } });
    return hold;
  });
}

/** Whether this is still the hold on an organisation's id: not once somebody else has one, or has taken it up. */
export async function hasOrganisationHold(id: string, hold: string, db: FirestoreLike = defaultDb()): Promise<boolean> {
  return clearingOf(await db.collection(ORGANISATIONS).doc(id).get())?.hold === hold;
}

/** Give up a hold that comes to nothing, so the next one to ask needn't wait for it to run out. */
export async function dropOrganisationHold(id: string, hold: string, db: FirestoreLike = defaultDb()): Promise<void> {
  const ref = db.collection(ORGANISATIONS).doc(id);
  await db.runTransaction(async (tx) => {
    if (clearingOf(await tx.get(ref))?.hold === hold) tx.update(ref, { clearing: FieldValue.delete() });
  });
}

/** The organisations a person is an owner of, each with all its owners, as stored. */
export async function organisationsOwnedBy(userId: string, db: FirestoreLike = defaultDb()): Promise<Array<{ id: string; ownerIds: string[] }>> {
  const snap = await db.collection(ORGANISATIONS).where("ownerIds", "array-contains", userId).get();
  return snap.docs.map((d) => ({ id: d.id, ownerIds: idsOf(d.data().ownerIds) }));
}

/** Every organisation that parses (for the backfill's --check and --replan). */
export async function listOrganisations(db: FirestoreLike = defaultDb()): Promise<Organisation[]> {
  const snap = await db.collection(ORGANISATIONS).get();
  return snap.docs.map((d) => parseOrganisation(d.id, d.data())).filter((o): o is Organisation => o !== null);
}

export interface EnsureOrganisationOptions {
  plan: PlanId;
  /** "backfill", "selfhost", "seed", or the Firebase UID of the person making the brand. */
  createdBy: string;
  /** Who sees the whole organisation. Never inferred: the backfill leaves it empty. */
  ownerIds?: string[];
  /** Defaults to the brand's name. */
  name?: string;
  /** Recorded on the change rows. Defaults to createdBy (the backfill passes `backfill:<label>`). */
  actor?: string;
  /** The hold its empty org_<tenantId> was cleared under, when it has one to take up again (holdOrganisationId). */
  hold?: string;
}

export type EnsureOrganisationResult = {
  status: "created" | "exists" | "missing_brand" | "conflict";
  organisationId?: string;
};

/**
 * Write a brand's first organisation, `org_<tenantId>`, in the transaction that puts the two fields
 * this gives on the brand's record. Only for an id with no organisation: it creates.
 */
export function startOrganisation(
  tx: TransactionLike,
  db: FirestoreLike,
  start: { tenantId: string; name: string; plan: PlanId; ownerIds: string[]; createdBy: string; actor: string; at: string },
): { organisationId: string; orgPlan: PlanId } {
  const { tenantId, plan, actor, at } = start;
  const id = organisationIdFor(tenantId);
  tx.create(
    db.collection(ORGANISATIONS).doc(id),
    stored({
      id,
      name: start.name,
      plan,
      planSince: at,
      brandIds: [tenantId],
      ownerIds: start.ownerIds,
      createdBy: start.createdBy,
      createdAt: at,
      updatedAt: at,
      workTranscripts: null,
    }),
  );
  logChange(tx, db, { organisationId: id, kind: "organisation.created", to: plan, actor, at });
  logChange(tx, db, { organisationId: id, kind: "brand.joined", tenantId, actor, at });
  return { organisationId: id, orgPlan: plan };
}

/**
 * Give a brand an organisation of its own, `org_<tenantId>`, on `plan`. Safe to run again:
 * - a brand that already has an organisation is left where it is (exists), so a retry never
 *   moves a brand;
 * - an org_<tenantId> that already lists the brand is only relinked (exists);
 * - an empty org_<tenantId>, left behind by a move, is reused on `plan` by the caller who has just
 *   cleared it, and by nobody else (conflict without that `hold`, or once somebody else has one);
 * - an org_<tenantId> that lists other brands, or that another brand's record names, is left alone
 *   (conflict). move-brand --to new gives the brand another.
 */
export async function ensureBrandOrganisation(
  tenantId: string,
  opts: EnsureOrganisationOptions,
  db: FirestoreLike = defaultDb(),
): Promise<EnsureOrganisationResult> {
  const plan = checkPlan(opts.plan);
  const ownerIds = cleanOwners(opts.ownerIds);
  const actor = opts.actor ?? opts.createdBy;
  const brandRef = db.collection(TENANTS).doc(tenantId);
  const orgId = organisationIdFor(tenantId);
  const orgRef = db.collection(ORGANISATIONS).doc(orgId);
  // Another brand's, once this one is seen to have none below. Read before the transaction, which reads
  // only documents: whoever joins it meanwhile is on its list by then.
  const named = await isNamedByABrand(orgId, db);
  return db.runTransaction(async (tx) => {
    const brandSnap = await tx.get(brandRef);
    if (!brandSnap.exists) return { status: "missing_brand" };
    const linked = organisationIdOf(brandSnap);
    if (linked) return { status: "exists", organisationId: linked };
    const orgSnap = await tx.get(orgRef);
    if (isGoing(brandSnap, orgSnap)) return { status: "conflict", organisationId: orgId };
    const now = new Date().toISOString();
    const brandName = brandSnap.data()?.tenantName;

    if (orgSnap.exists) {
      const raw = orgSnap.data() ?? {};
      const brandIds = idsOf(raw.brandIds);
      const current = organisationOf(orgSnap);
      if (brandIds.includes(tenantId)) {
        // The organisation lists the brand but the brand lost its link: relink on the
        // organisation's own plan.
        if (!current) return { status: "conflict", organisationId: orgId };
        tx.update(brandRef, { organisationId: orgId, orgPlan: current.plan, updatedAt: now });
        logChange(tx, db, { organisationId: orgId, kind: "brand.joined", tenantId, actor, at: now });
        return { status: "exists", organisationId: orgId };
      }
      if (brandIds.length > 0 || named || !opts.hold || isHeldFrom(orgSnap, opts.hold)) return { status: "conflict", organisationId: orgId };
      // Empty, left behind by a move: reuse it.
      const reusedOwners = opts.ownerIds ? ownerIds : (current?.ownerIds ?? []);
      const reused: Organisation = {
        id: orgId,
        name: nameFor(opts.name ?? brandName, current?.name ?? tenantId),
        plan,
        planSince: current?.plan === plan ? current.planSince : now,
        brandIds: [tenantId],
        ownerIds: reusedOwners,
        // AI credits: its agreed allowance stays, and this month's former brands unless new owners take it up.
        ...keptOnTakeUp(current, tenantId, reusedOwners, now),
        // Whoever takes it up chose its plan, so --replan (the backfill's only) follows them.
        createdBy: opts.createdBy,
        createdAt: current?.createdAt ?? now,
        updatedAt: now,
        // Taken up again: whoever takes it chooses about transcripts afresh.
        workTranscripts: null,
      };
      tx.set(orgRef, stored(reused));
      tx.update(brandRef, { organisationId: orgId, orgPlan: plan, updatedAt: now });
      if (current?.plan !== plan) logChange(tx, db, { organisationId: orgId, kind: "plan.changed", ...(current ? { from: current.plan } : {}), to: plan, actor, at: now });
      logChange(tx, db, { organisationId: orgId, kind: "brand.joined", tenantId, actor, at: now });
      return { status: "created", organisationId: orgId };
    }

    if (named) return { status: "conflict", organisationId: orgId };
    const link = startOrganisation(tx, db, { tenantId, name: nameFor(opts.name ?? brandName, tenantId), plan, ownerIds, createdBy: opts.createdBy, actor, at: now });
    tx.update(brandRef, { ...link, updatedAt: now });
    return { status: "created", organisationId: orgId };
  });
}

/**
 * Whether a brand is being deleted, or an organisation is going with one that is (closingFor). A move
 * then would put a brand among what is being deleted, or leave part of a deleted one behind with
 * somebody else.
 */
const isGoing = (brand: DocSnapLike, organisation?: DocSnapLike): boolean => Boolean(brand.data()?.deletingAt || organisation?.data()?.closingFor);

/**
 * What may stop Bring in (Connectors 3 group 4, ADR-0015) inside the move's own transaction:
 * - `expectFrom`: the organisation the brand must still be in, the one whose owners the caller
 *   checked; a brand moved meanwhile is refused as "changed";
 * - `narrower`: whether taking `plan` would narrow what the brand may use (the caller passes the
 *   plans preview's answer, src/lib/plans/preview.ts accessChanges, read only), checked against
 *   the brand and the target's plan as they are inside the transaction; refused as "narrower", so
 *   an in-app join never narrows (decision 20).
 */
export interface AttachGuards {
  expectFrom?: string;
  narrower?: (brand: Tenant, plan: PlanId) => boolean;
}

/**
 * Move a brand into another organisation (combining brands, when an owner asks). The brand takes
 * the target's plan. The organisation it leaves is kept, even when empty. With `maxBrands` (the
 * target plan's brands allowance) the move is refused as full when the target already has that
 * many; the check is inside the transaction, so two moves can't both pass it. The guards are
 * checked there too (AttachGuards). A brand that is being deleted, and an organisation that is going
 * with one, are refused ("going"), and so is an empty one that somebody is clearing ("held"): what
 * the brand brought there would be erased.
 */
export async function attachBrandToOrganisation(
  tenantId: string,
  organisationId: string,
  opts: { actor: string; maxBrands?: number | null } & AttachGuards,
  db: FirestoreLike = defaultDb(),
): Promise<"moved" | "already" | "missing" | "full" | "changed" | "narrower" | "going" | "held"> {
  const brandRef = db.collection(TENANTS).doc(tenantId);
  const targetRef = db.collection(ORGANISATIONS).doc(organisationId);
  return db.runTransaction(async (tx) => {
    const brandSnap = await tx.get(brandRef);
    const targetSnap = await tx.get(targetRef);
    const target = organisationOf(targetSnap);
    if (!brandSnap.exists || !target) return "missing";
    if (isGoing(brandSnap, targetSnap)) return "going";
    if (!target.brandIds.length && isHeldFrom(targetSnap, undefined)) return "held";
    const fromId = organisationIdOf(brandSnap);
    const fromRef = fromId && fromId !== organisationId ? db.collection(ORGANISATIONS).doc(fromId) : null;
    const fromSnap = fromRef ? await tx.get(fromRef) : null;

    if (opts.expectFrom !== undefined && fromId !== opts.expectFrom) return "changed";
    if (fromId === organisationId && target.brandIds.includes(tenantId)) return "already";
    const others = target.brandIds.filter((id) => id !== tenantId);
    const limit = Math.min(opts.maxBrands ?? MAX_ORGANISATION_BRANDS, MAX_ORGANISATION_BRANDS);
    if (others.length >= limit) return "full";
    if (opts.narrower) {
      // A brand record that doesn't read counts as narrower: nothing is moved on a guess.
      const brand = TenantSchema.safeParse({ id: brandSnap.id, ...(brandSnap.data() ?? {}) });
      if (!brand.success || opts.narrower(brand.data, target.plan)) return "narrower";
    }

    const now = new Date().toISOString();
    if (fromRef && fromSnap?.exists) {
      const left = idsOf(fromSnap.data()?.brandIds);
      if (left.includes(tenantId)) {
        // AI credits: the organisation it leaves keeps the month's counts up to now (formerBrands).
        const former = withFormerBrand(fromSnap.data()?.formerBrands, { id: tenantId, region: brandSnap.data()?.region, name: brandSnap.data()?.tenantName }, now);
        tx.update(fromRef, { brandIds: left.filter((id) => id !== tenantId), ...(former ? { formerBrands: former } : {}), updatedAt: now });
      }
      logChange(tx, db, { organisationId: fromId!, kind: "brand.left", tenantId, to: organisationId, actor: opts.actor, at: now });
    }
    // Whoever was clearing it for longer than a hold lasts finds that it isn't theirs any more.
    tx.update(targetRef, { brandIds: [...others, tenantId], clearing: FieldValue.delete(), updatedAt: now });
    tx.update(brandRef, { organisationId, orgPlan: target.plan, ...noteWorkLeft(brandSnap, fromId ?? organisationIdFor(tenantId), organisationId, now), updatedAt: now });
    logChange(tx, db, { organisationId, kind: "brand.joined", tenantId, ...(fromId && fromId !== organisationId ? { from: fromId } : {}), actor: opts.actor, at: now });
    return "moved";
  });
}

/** How long after a move the scheduled run looks through what the brand left. The move's own try is over by then. */
export const WORK_LOOK_AFTER_MS = 5 * 60_000;

const lookAgain = (now: string) => new Date(Date.parse(now) + WORK_LOOK_AFTER_MS).toISOString();
const workLeftOf = (snap: DocSnapLike): WorkLeft | null => WorkLeftSchema.safeParse(snap.data()?.workLeft).data ?? null;

/**
 * A move's note on the brand's own record of the organisation it left: some of its Work may still be there
 * when the move ends, or stops part way (./workMoves.ts). In the move's transaction, so no move lacks one.
 */
function noteWorkLeft(brandSnap: DocSnapLike, left: string, joined: string, now: string): { workLeft?: WorkLeft } {
  if (left === joined) return {};
  const others = (workLeftOf(brandSnap)?.from ?? []).filter((x) => x.organisationId !== left && x.organisationId !== joined);
  return { workLeft: { from: [...others, { organisationId: left, at: now }], nextAt: lookAgain(now) } };
}

/**
 * Note on a brand's record an organisation it isn't in that still has some of its Work, as a move would
 * have: one from before moves were noted, or that was looked through too soon, has no note there. Nothing
 * for a brand in no organisation, which has nowhere to take it yet.
 */
export async function noteWorkIn(tenantId: string, organisationId: string, db: FirestoreLike = defaultDb()): Promise<void> {
  const ref = db.collection(TENANTS).doc(tenantId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const home = organisationIdOf(snap);
    if (home && home !== organisationId) tx.update(ref, noteWorkLeft(snap, organisationId, home, new Date().toISOString()));
  });
}

/**
 * Take off a brand's note the organisations that were looked through, each only as it was noted then, and
 * say when to look next. When the brand has moved again meanwhile, the one its Work was just brought to
 * goes on the note: some may have come in after the brand left it. Answers what is still to be looked through.
 */
export async function settleWorkLeft(
  tenantId: string,
  o: { through: WorkLeft["from"]; broughtTo: string | null; nextAt: string; now: string },
  db: FirestoreLike = defaultDb(),
): Promise<string[]> {
  const ref = db.collection(TENANTS).doc(tenantId);
  const looked = new Set(o.through.map((x) => `${x.organisationId} ${x.at}`));
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const note = workLeftOf(snap);
    if (!note) return [];
    const from = note.from.filter((x) => !looked.has(`${x.organisationId} ${x.at}`));
    const movedOn = o.broughtTo !== null && organisationIdOf(snap) !== o.broughtTo;
    if (movedOn && !from.some((x) => x.organisationId === o.broughtTo)) from.push({ organisationId: o.broughtTo!, at: o.now });
    tx.update(ref, { workLeft: from.length ? { from, nextAt: movedOn ? lookAgain(o.now) : o.nextAt } : FieldValue.delete() });
    return from.map((x) => x.organisationId);
  });
}

/**
 * Look through what a brand left later, whatever its note says. For one that can't be looked through now, by
 * its own record or its note, or that is being deleted: it mustn't stay due and keep the others waiting.
 */
export async function putOffWorkLeft(tenantId: string, nextAt: string, db: FirestoreLike = defaultDb()): Promise<void> {
  const ref = db.collection(TENANTS).doc(tenantId);
  await db.runTransaction(async (tx) => {
    if ((await tx.get(ref)).data()?.workLeft) tx.update(ref, { "workLeft.nextAt": nextAt });
  });
}

/** The brands whose Work is due to be looked for in an organisation they left, the longest due first. */
export async function listBrandsWithWorkLeft(now: Date, limit: number, db: FirestoreLike = defaultDb()): Promise<string[]> {
  const snap = await db.collection(TENANTS).where("workLeft.nextAt", "<=", now.toISOString()).orderBy("workLeft.nextAt").limit(limit).get();
  return snap.docs.map((d) => d.id);
}

function randomSuffix(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  return [...randomBytes(6)].map((b) => alphabet[b % alphabet.length]).join("");
}

/** Whether a brand has just left an empty organisation: a move of it to there may still be writing, and what comes in while it is cleared would be erased. */
const wasJustLeft = (snap: DocSnapLike): boolean => Date.now() - Date.parse(String(snap.data()?.updatedAt)) < WORK_LOOK_AFTER_MS;

/**
 * The organisation id a brand's organisation of its own would take up again: its org_<tenantId>,
 * when that exists and nobody is in it (a move left it empty). Null when there is none to take up, when
 * it is going with a brand that is being deleted, in the first five minutes after a brand left it, and
 * when any brand's record still names it, this one's own too: what is kept under it is that brand's.
 * Before anything takes one up (Move out, move-brand --to new, the backfill, a new brand), the
 * caller clears it (clearOrganisationIdForReuse in src/lib/connectors/organisation.ts), so a later
 * claimant of the id never inherits a sign in (Connectors 3 pick 21), and passes the id as
 * moveBrandToNewOrganisation's `takeUp`, with the `hold` it was cleared under. A read error throws.
 */
export async function reusableOrganisationId(tenantId: string, db: FirestoreLike = defaultDb()): Promise<string | null> {
  const id = organisationIdFor(tenantId);
  const snap = await db.collection(ORGANISATIONS).doc(id).get();
  const isEmpty = snap.exists && !idsOf(snap.data()?.brandIds).length && !snap.data()?.closingFor;
  return isEmpty && !wasJustLeft(snap) && !(await isNamedByABrand(id, db)) ? id : null;
}

/**
 * Split a brand back out into an organisation of its own, on `plan` (undoing a combine). The new
 * organisation is org_<tenantId> when that is absent or empty, else org_<tenantId>_<6 characters>.
 * One that another brand's record names isn't free, whatever its own record says, or if it has lost it.
 * The organisation it leaves is kept. A brand already alone in its organisation stays put
 * (moved: false). Null when there is no such brand.
 *
 * Move out (Connectors 3 group 4) also passes:
 * - `expectFrom`: the organisation the brand must still be in, whose owners the caller checked; a
 *   brand moved meanwhile is left where it is (moved: false, changed: true);
 * - `takeUp`: the one existing empty organisation it may take up again, the one the caller has just
 *   cleared (reusableOrganisationId), or null for none: any other existing organisation is passed
 *   over for a new id, so a move never takes up an id that may still carry a sign in;
 * - `hold`: the hold `takeUp` was cleared under (holdOrganisationId). When somebody else has one by
 *   now, that one is passed over too.
 *
 * A brand that is being deleted stays where it is (moved: false, going: true), but when Delete a brand
 * itself takes it out of an organisation it shares (`toDelete`): then `takeUp` is the one of its own
 * that has its Work by now, and nobody joins that any more. An organisation that is going with another
 * brand is never taken up.
 */
export async function moveBrandToNewOrganisation(
  tenantId: string,
  opts: { plan: PlanId; actor: string; ownerIds?: string[]; expectFrom?: string; takeUp?: string | null; hold?: string; toDelete?: true },
  db: FirestoreLike = defaultDb(),
): Promise<{ organisationId: string; moved: boolean; changed?: true; going?: true } | null> {
  const plan = checkPlan(opts.plan);
  const ownerIds = cleanOwners(opts.ownerIds);
  const brandRef = db.collection(TENANTS).doc(tenantId);
  const first = opts.takeUp ?? organisationIdFor(tenantId);
  // Read before the transaction, which reads only documents: whoever joins it meanwhile is on its list by then.
  const isAnothers = await isNamedByABrand(first, db, tenantId);
  return db.runTransaction(async (tx) => {
    const brandSnap = await tx.get(brandRef);
    if (!brandSnap.exists) return null;
    const fromId = organisationIdOf(brandSnap);
    if (opts.expectFrom !== undefined && fromId !== opts.expectFrom) return { organisationId: fromId ?? "", moved: false, changed: true };
    if (!opts.toDelete && isGoing(brandSnap)) return { organisationId: fromId ?? "", moved: false, going: true };
    const fromRef = fromId ? db.collection(ORGANISATIONS).doc(fromId) : null;
    const fromSnap = fromRef ? await tx.get(fromRef) : null;
    const fromBrands = fromSnap?.exists ? idsOf(fromSnap.data()?.brandIds) : [];
    if (fromId && fromBrands.length === 1 && fromBrands[0] === tenantId) return { organisationId: fromId, moved: false };

    // Find the target, reading every candidate before any write. An existing one is taken up only
    // when it is empty and, with `takeUp` given, is the one the caller cleared, and still holds.
    const goesWithAnother = (snap: DocSnapLike) => Boolean(snap.data()?.closingFor) && !(opts.toDelete && snap.data()?.closingFor === tenantId);
    const isntCleared = (snap: DocSnapLike) => (opts.takeUp !== undefined && snap.id !== opts.takeUp) || (!opts.toDelete && isHeldFrom(snap, opts.hold));
    const taken = (snap: DocSnapLike) => (snap.id === first && isAnothers) || (snap.exists && (idsOf(snap.data()?.brandIds).length > 0 || goesWithAnother(snap) || isntCleared(snap)));
    let targetRef: DocRefLike = db.collection(ORGANISATIONS).doc(first);
    let targetSnap = await tx.get(targetRef);
    for (let tries = 0; taken(targetSnap); tries += 1) {
      if (tries >= 5) throw new Error(`no free organisation id for ${tenantId}`);
      targetRef = db.collection(ORGANISATIONS).doc(`${organisationIdFor(tenantId)}_${randomSuffix()}`);
      targetSnap = await tx.get(targetRef);
    }

    const now = new Date().toISOString();
    const current = targetSnap.exists ? organisationOf(targetSnap) : null;
    const targetOwners = opts.ownerIds ? ownerIds : (current?.ownerIds ?? []);
    const org: Organisation = {
      id: targetRef.id,
      name: nameFor(brandSnap.data()?.tenantName, tenantId),
      plan,
      planSince: current?.plan === plan ? current.planSince : now,
      brandIds: [tenantId],
      ownerIds: targetOwners,
      // An id taken up again keeps its agreed AI credits, and this month's former brands (what they
      // used here still counts) unless new owners take it up.
      ...keptOnTakeUp(current, tenantId, targetOwners, now),
      // A reused one too: the operator chose its plan, so --replan (the backfill's only) leaves it.
      createdBy: opts.actor,
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
      // A brand moved out starts with transcripts off: its new owners choose.
      workTranscripts: null,
      ...(opts.toDelete ? { closingFor: tenantId } : {}),
    };
    if (fromRef && fromSnap?.exists && fromBrands.includes(tenantId)) {
      // AI credits: the organisation it leaves keeps the month's counts up to now (formerBrands).
      const former = withFormerBrand(fromSnap.data()?.formerBrands, { id: tenantId, region: brandSnap.data()?.region, name: brandSnap.data()?.tenantName }, now);
      tx.update(fromRef, { brandIds: fromBrands.filter((id) => id !== tenantId), ...(former ? { formerBrands: former } : {}), updatedAt: now });
    }
    if (fromId) logChange(tx, db, { organisationId: fromId, kind: "brand.left", tenantId, to: targetRef.id, actor: opts.actor, at: now });
    if (targetSnap.exists) {
      tx.set(targetRef, stored(org));
      if (current?.plan !== plan) logChange(tx, db, { organisationId: targetRef.id, kind: "plan.changed", ...(current ? { from: current.plan } : {}), to: plan, actor: opts.actor, at: now });
    } else {
      tx.create(targetRef, stored(org));
      logChange(tx, db, { organisationId: targetRef.id, kind: "organisation.created", to: plan, actor: opts.actor, at: now });
    }
    // Not for a brand that is being deleted: its Work is there already.
    const note = opts.toDelete ? {} : noteWorkLeft(brandSnap, fromId ?? organisationIdFor(tenantId), targetRef.id, now);
    tx.update(brandRef, { organisationId: targetRef.id, orgPlan: plan, ...note, updatedAt: now });
    logChange(tx, db, { organisationId: targetRef.id, kind: "brand.joined", tenantId, ...(fromId ? { from: fromId } : {}), actor: opts.actor, at: now });
    return { organisationId: targetRef.id, moved: true };
  });
}

/**
 * An organisation for a brand that is being deleted, when others are in the first it had: its Work goes
 * there before the brand does (moveBrandToNewOrganisation, `toDelete`), so that nobody in the one it
 * leaves is ever shown it. It has nobody in it, and nobody can join it. Its row on the change log names
 * the brand, so a run that stops here finds it again.
 */
export async function makeOrganisationToLeaveFor(tenantId: string, actor: string, db: FirestoreLike = defaultDb()): Promise<string> {
  const brandRef = db.collection(TENANTS).doc(tenantId);
  return db.runTransaction(async (tx) => {
    const brand = (await tx.get(brandRef)).data();
    if (!brand?.deletingAt) throw new TenantValidationError(`the deletion of ${tenantId} never began`);
    const ref = db.collection(ORGANISATIONS).doc(`${organisationIdFor(tenantId)}_${randomSuffix()}`);
    const now = new Date().toISOString();
    tx.create(ref, stored({ id: ref.id, name: nameFor(brand.tenantName, tenantId), plan: "free", planSince: now, brandIds: [], ownerIds: [], createdBy: actor, createdAt: now, updatedAt: now, closingFor: tenantId, workTranscripts: null }));
    logChange(tx, db, { organisationId: ref.id, kind: "organisation.created", to: "free", tenantId, actor, at: now });
    return ref.id;
  });
}

export interface SetPlanResult {
  organisation: Organisation;
  /** Listed brands with no brand record: skipped, for the operator to look at. */
  missingBrands: string[];
  /** Listed brands that point at another organisation (or none): skipped, for --check. */
  unlinkedBrands: string[];
}

/**
 * Put an organisation on a plan, and copy it onto every brand it lists, in one transaction (all
 * reads first). Brands that are missing, or that point elsewhere, are skipped and reported
 * rather than failing the change. Setting the same plan again repairs the copies and logs
 * nothing. Null when there is no such organisation.
 */
export async function setOrganisationPlan(
  organisationId: string,
  plan: PlanId,
  actor: string,
  db: FirestoreLike = defaultDb(),
): Promise<SetPlanResult | null> {
  const next = checkPlan(plan);
  const orgRef = db.collection(ORGANISATIONS).doc(organisationId);
  return db.runTransaction(async (tx) => {
    const org = organisationOf(await tx.get(orgRef));
    if (!org) return null;
    // One read at a time: every read comes before the first write.
    const brands: Array<{ id: string; ref: DocRefLike; snap: DocSnapLike }> = [];
    for (const id of org.brandIds) {
      const ref = db.collection(TENANTS).doc(id);
      brands.push({ id, ref, snap: await tx.get(ref) });
    }
    const now = new Date().toISOString();
    const changed = org.plan !== next;
    const updated: Organisation = { ...org, plan: next, planSince: changed ? now : org.planSince, updatedAt: now };
    tx.update(orgRef, { plan: next, planSince: updated.planSince, updatedAt: now });
    const missingBrands: string[] = [];
    const unlinkedBrands: string[] = [];
    for (const b of brands) {
      if (!b.snap.exists) missingBrands.push(b.id);
      else if (organisationIdOf(b.snap) !== organisationId) unlinkedBrands.push(b.id);
      else tx.update(b.ref, { orgPlan: next, updatedAt: now });
    }
    if (changed) logChange(tx, db, { organisationId, kind: "plan.changed", from: org.plan, to: next, actor, at: now });
    return { organisation: updated, missingBrands, unlinkedBrands };
  });
}

/** Rename an organisation. Null when there is no such organisation. */
export async function setOrganisationName(
  organisationId: string,
  name: string,
  actor: string,
  db: FirestoreLike = defaultDb(),
): Promise<Organisation | null> {
  const next = name.trim();
  if (!next || next.length > MAX_ORGANISATION_NAME) throw new TenantValidationError(`a name is 1 to ${MAX_ORGANISATION_NAME} characters`);
  const orgRef = db.collection(ORGANISATIONS).doc(organisationId);
  return db.runTransaction(async (tx) => {
    const org = organisationOf(await tx.get(orgRef));
    if (!org) return null;
    if (org.name === next) return org;
    const now = new Date().toISOString();
    tx.update(orgRef, { name: next, updatedAt: now });
    logChange(tx, db, { organisationId, kind: "organisation.renamed", from: org.name, to: next, actor, at: now });
    return { ...org, name: next, updatedAt: now };
  });
}

/**
 * Turn Keep full transcripts of coding sessions on or off for an organisation (K's Work slice,
 * decision S15), with who did it, and its change row. The caller checks the actor is an owner.
 * Null when there is no such organisation.
 */
export async function setOrganisationWorkTranscripts(
  organisationId: string,
  on: boolean,
  actor: string,
  db: FirestoreLike = defaultDb(),
): Promise<Organisation | null> {
  if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(actor)) throw new TenantValidationError("an actor is a user id");
  const orgRef = db.collection(ORGANISATIONS).doc(organisationId);
  return db.runTransaction(async (tx) => {
    const org = organisationOf(await tx.get(orgRef));
    if (!org) return null;
    const was = org.workTranscripts?.on === true;
    if (was === on) return org;
    const now = new Date().toISOString();
    const workTranscripts = { on, by: actor, at: now };
    tx.update(orgRef, { workTranscripts, updatedAt: now });
    logChange(tx, db, { organisationId, kind: "work_transcripts.changed", from: was ? "on" : "off", to: on ? "on" : "off", actor, at: now });
    return { ...org, workTranscripts, updatedAt: now };
  });
}

/**
 * Set the AI credits a month agreed for an organisation (`aiCreditsOverride`), used instead of its
 * plan's allowance, or take it off (`null`: the plan's allowance again). Logged as credits.changed,
 * with "plan" for none, in the same transaction. Setting what is there already changes nothing and
 * logs nothing. Null when there is no such organisation.
 */
export async function setOrganisationCredits(
  organisationId: string,
  credits: number | null,
  actor: string,
  db: FirestoreLike = defaultDb(),
): Promise<Organisation | null> {
  if (credits !== null && (!Number.isInteger(credits) || credits < 0 || credits > 10_000_000)) throw new TenantValidationError("credits are a whole number from 0 to 10,000,000");
  const orgRef = db.collection(ORGANISATIONS).doc(organisationId);
  return db.runTransaction(async (tx) => {
    const org = organisationOf(await tx.get(orgRef));
    if (!org) return null;
    const was = org.aiCreditsOverride ?? null;
    if (was === credits) return org;
    const now = new Date().toISOString();
    tx.update(orgRef, { aiCreditsOverride: credits === null ? FieldValue.delete() : credits, updatedAt: now });
    logChange(tx, db, { organisationId, kind: "credits.changed", from: was === null ? "plan" : String(was), to: credits === null ? "plan" : String(credits), actor, at: now });
    const { aiCreditsOverride: _gone, ...rest } = org;
    return { ...rest, ...(credits === null ? {} : { aiCreditsOverride: credits }), updatedAt: now };
  });
}

/**
 * Add or remove the owners who see the whole organisation on Plan and usage. At most 20; a change
 * that would pass that is refused ("too_many") with no writes. Null when there is no such
 * organisation.
 */
export async function setOrganisationOwners(
  organisationId: string,
  change: { add?: string[]; remove?: string[] },
  actor: string,
  db: FirestoreLike = defaultDb(),
): Promise<Organisation | "too_many" | null> {
  const add = cleanOwners(change.add);
  const remove = new Set(cleanOwners(change.remove));
  const orgRef = db.collection(ORGANISATIONS).doc(organisationId);
  return db.runTransaction(async (tx) => {
    const org = organisationOf(await tx.get(orgRef));
    if (!org) return null;
    const next = [...new Set([...org.ownerIds.filter((id) => !remove.has(id)), ...add.filter((id) => !remove.has(id))])];
    if (next.length > MAX_ORGANISATION_OWNERS) return "too_many";
    if (next.length === org.ownerIds.length && next.every((id) => org.ownerIds.includes(id))) return org;
    const now = new Date().toISOString();
    tx.update(orgRef, { ownerIds: next, updatedAt: now });
    logChange(tx, db, { organisationId, kind: "owners.changed", from: org.ownerIds, to: next, actor, at: now });
    return { ...org, ownerIds: next, updatedAt: now };
  });
}

/**
 * The people with a membership in any of the organisation's brands, each counted once
 * (tenant_users, by tenantId in chunks of 30: a single field `in` query on the default index).
 */
export async function organisationUserIds(
  org: Pick<Organisation, "brandIds">,
  db: FirestoreLike = defaultDb(),
): Promise<Set<string>> {
  const users = new Set<string>();
  const ids = [...new Set(org.brandIds)];
  for (let i = 0; i < ids.length; i += 30) {
    const snap = await db.collection("tenant_users").where("tenantId", "in", ids.slice(i, i + 30)).get();
    for (const d of snap.docs) {
      const userId = d.data().userId;
      if (typeof userId === "string" && userId) users.add(userId);
    }
  }
  return users;
}

/** The kinds an organisation's own connection records on its organisation's change log. */
export type OrganisationConnectionChangeKind = Extract<OrganisationChange["kind"], `connection.${string}`>;

/**
 * Record a change to an organisation's own connection (Connectors 3, ADR-0015) on its change log:
 * connected, signed in again, paused, resumed or disconnected, naming the organisation, the
 * connection and the brand it was connected from, by id only. organisation_changes is in
 * (default) and can't join a transaction in another region's database, so this is written after
 * the change itself, best effort, like the activity log: a failure is logged and changes nothing
 * else. Returns whether the row was written.
 */
export async function recordOrganisationConnectionChange(
  change: { organisationId: string; kind: OrganisationConnectionChangeKind; connectionId: string; tenantId: string; actor: string; at: string },
  db: FirestoreLike = defaultDb(),
): Promise<boolean> {
  try {
    const row = OrganisationChangeSchema.parse(change);
    const id = `${row.organisationId}_${row.tenantId ?? "org"}_${row.at}_${row.kind}_${randomUUID().slice(0, 8)}`.replace(/[^\w.-]/g, "_");
    await db.collection(ORGANISATION_CHANGES).doc(id).create(Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)));
    return true;
  } catch (err) {
    console.warn(`[organisations] recording ${change.kind} for ${change.connectionId} failed:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return false;
  }
}

/**
 * The operator label a script records (`--by <label>`): lower case letters, digits, `_` and `-`,
 * up to 40 characters. No `@` and no dots, so no email address or domain is ever stored.
 */
export const OPERATOR_LABEL = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/**
 * The actor an operator script records on organisation_changes rows: `script:<label>` (set-plan,
 * move-brand) or `backfill:<label>` (backfill-organisations). Throws on a label that isn't plain.
 */
export function scriptActor(tool: "script" | "backfill", label: string | undefined): string {
  if (!label || !OPERATOR_LABEL.test(label)) {
    throw new TenantValidationError("--by takes a short label: lower case letters, digits, _ and -, up to 40 characters, with no @ or dots");
  }
  return `${tool}:${label}`;
}

/** A brand as the drift report reads it. */
export type DriftBrand = { id: string; organisationId?: string; orgPlan?: PlanId };

/**
 * What `scripts/backfill-organisations.ts --check` reports. Everything but `ownerless` is drift
 * (the check exits 1); `ownerless` is a warning.
 */
export interface OrganisationDrift {
  /** Brands with no organisation. They are open (no plan) until the backfill gives them one. */
  open: string[];
  /** A brand points at an organisation that is missing or does not parse. */
  missingOrganisation: Array<{ tenantId: string; organisationId: string }>;
  /** A brand points at an organisation that does not list it. */
  notListed: Array<{ tenantId: string; organisationId: string }>;
  /** A brand's orgPlan copy differs from its organisation's plan (null: no copy, or damaged). */
  planDrift: Array<{ tenantId: string; organisationId: string; orgPlan: PlanId | null; plan: PlanId }>;
  /** An organisation lists a brand that does not exist. */
  missingBrands: Array<{ organisationId: string; tenantId: string }>;
  /** An organisation lists a brand that points at another organisation, or at none. */
  listedElsewhere: Array<{ organisationId: string; tenantId: string; linkedTo: string | null }>;
  /** A brand with no organisation whose org_<tenantId> lists other brands, so the backfill can't use it. */
  conflicts: Array<{ tenantId: string; organisationId: string }>;
  /** Warning: organisations with more than one brand and no owners, so nobody sees their totals. */
  ownerless: string[];
}

/** Whether a drift report has anything to repair (the ownerless warning does not count). */
export function hasDrift(d: OrganisationDrift): boolean {
  return [d.open, d.missingOrganisation, d.notListed, d.planDrift, d.missingBrands, d.listedElsewhere, d.conflicts].some((list) => list.length > 0);
}

/**
 * Compare every brand with every organisation: the links both ways, the plan copies and the
 * org_<id> each unlinked brand would take. Pure; the backfill's --check reads both lists once.
 */
export function organisationDrift(brands: readonly DriftBrand[], organisations: readonly Organisation[]): OrganisationDrift {
  const orgs = new Map(organisations.map((o) => [o.id, o]));
  const brandById = new Map(brands.map((b) => [b.id, b]));
  const drift: OrganisationDrift = { open: [], missingOrganisation: [], notListed: [], planDrift: [], missingBrands: [], listedElsewhere: [], conflicts: [], ownerless: [] };

  for (const b of brands) {
    if (!b.organisationId) {
      drift.open.push(b.id);
      const own = orgs.get(organisationIdFor(b.id));
      if (own && own.brandIds.length > 0 && !own.brandIds.includes(b.id)) drift.conflicts.push({ tenantId: b.id, organisationId: own.id });
      continue;
    }
    const org = orgs.get(b.organisationId);
    if (!org) {
      drift.missingOrganisation.push({ tenantId: b.id, organisationId: b.organisationId });
      continue;
    }
    if (!org.brandIds.includes(b.id)) drift.notListed.push({ tenantId: b.id, organisationId: org.id });
    if (b.orgPlan !== org.plan) drift.planDrift.push({ tenantId: b.id, organisationId: org.id, orgPlan: b.orgPlan ?? null, plan: org.plan });
  }

  for (const org of organisations) {
    for (const id of org.brandIds) {
      const b = brandById.get(id);
      if (!b) drift.missingBrands.push({ organisationId: org.id, tenantId: id });
      else if (b.organisationId !== org.id) drift.listedElsewhere.push({ organisationId: org.id, tenantId: id, linkedTo: b.organisationId ?? null });
    }
    if (org.brandIds.length > 1 && org.ownerIds.length === 0) drift.ownerless.push(org.id);
  }
  return drift;
}
