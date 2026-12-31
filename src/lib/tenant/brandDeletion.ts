import { FieldValue } from "firebase-admin/firestore";
import { OrganisationChangeSchema } from "@/lib/types/organisation";
import { isStoppedBrand } from "./registry";
import type { Region } from "@/lib/types/tenant";
import { WORK_KEY_ID } from "@/lib/work/keys/types";
import { TenantValidationError } from "./errors";
import { getDb } from "./firestore";
import { laneMarkId, LOOP_LANE } from "./loopLane";
import { deleteOAuthTokensOfGrant, OAUTH_TOKENS } from "./oauthTokens";
import { ifRegionIsHere, provisionedRegions, regionStore, type OrganisationStores } from "./organisationConnections";
import { brandDeletedRowId, isOrganisation, ORGANISATION_CHANGES, organisationIdFor, organisationIdOf, ORGANISATIONS } from "./organisations";
import { databaseIdForRegion } from "./region";
import { TENANT_FIELD, TenantCollection } from "./repository";
import type { DocSnapLike, FirestoreLike, QueryLike, TenantContext } from "./types";
import { WORK_KEYS } from "./workKeys";
import { WORK_SESSIONS } from "./workSessions";

/**
 * The parts of Delete a brand (Work task 81) that only it may use, from src/lib/brands/deleteSteps.ts: every
 * row a brand has in a place, for the places src/lib/brands/deletePlan.ts lists, and what is kept
 * outside any brand: its keys, its organisation and its own record.
 *
 * A row is the brand's when it carries the brand's id in `tenantId`, whatever it sits under. So the
 * worst a mistake in that list can do is miss something, never delete another brand's.
 */

/** A collection in the brand's region or the control database, or one in each of its ideas or programmes. */
export interface RowsPlace {
  db: "control" | "regional";
  collection: string;
  /** The collection whose records it sits under. */
  under?: "campaigns" | "workspaces";
}

export interface BrandRows {
  count(place: RowsPlace): Promise<number>;
  /** Whether one of them says so, going by these fields alone. */
  any(place: RowsPlace, fields: readonly string[], says: (row: Record<string, unknown>) => boolean): Promise<boolean>;
  /** Delete them all, a page at a time, and say how many. Stopped half way, run it again: `onDeleted` has heard how many went by then. */
  deleteAll(place: RowsPlace, onDeleted?: (n: number) => void): Promise<number>;
}

const PAGE = 300;
/** Ideas and programmes looked in at once. */
const AT_ONCE = 10;

type Row = { id: string; tenantId: string };

export function wholeBrandRows(ctx: TenantContext, db?: FirestoreLike): BrandRows {
  if (!ctx.tenantId || !ctx.region) throw new TenantValidationError("a brand's rows need its id and its region");
  const regional = db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);
  const control = db ?? (getDb() as unknown as FirestoreLike);
  const parents = new Map<string, Promise<string[]>>();

  /**
   * The brand's own ideas or programmes, and every deleted one with something left under it. Deleting
   * one doesn't take what sat under it, and nothing says any more whose it was, so each of those is
   * looked in: only the brand's own rows are found there.
   */
  const parentsIn = async (under: string): Promise<string[]> => {
    const all = regional.collection(under);
    if (!all.listDocuments) throw new TenantValidationError("this database can't list what a deleted record left behind");
    const own: string[] = [];
    const here = new Set<string>();
    for (let after: string | null = null; ; ) {
      let page = all.orderBy("__name__", "asc");
      if (page.select) page = page.select(TENANT_FIELD);
      if (after) page = page.startAfter(after);
      const { docs } = await page.limit(PAGE).get();
      for (const d of docs) {
        here.add(d.id);
        if (d.data()[TENANT_FIELD] === ctx.tenantId) own.push(d.id);
      }
      if (docs.length < PAGE) break;
      after = docs[docs.length - 1]!.id;
    }
    const gone = (await all.listDocuments()).map((d) => d.id).filter((id) => !here.has(id));
    return [...own, ...gone];
  };

  const inEach = async (place: RowsPlace, work: (rows: TenantCollection<Row>) => Promise<number>): Promise<number> => {
    const { db: where, collection, under } = place;
    if (!under) return work(new TenantCollection<Row>(where === "control" ? control : regional, collection, ctx.tenantId));
    if (!parents.has(under)) parents.set(under, parentsIn(under));
    const ids = await parents.get(under)!;
    let total = 0;
    for (let i = 0; i < ids.length; i += AT_ONCE) {
      // All ten are waited for, so nothing is still going once this throws.
      for (const done of await Promise.allSettled(ids.slice(i, i + AT_ONCE).map((id) => work(new TenantCollection<Row>(regional, `${under}/${id}/${collection}`, ctx.tenantId))))) {
        if (done.status === "rejected") throw done.reason;
        total += done.value;
      }
    }
    return total;
  };

  return {
    count: (place) => inEach(place, (rows) => rows.count()),
    any: async (place, fields, says) => (await inEach(place, async (rows) => (await rows.findFields(fields as ReadonlyArray<keyof Row & string>, {})).filter((row) => says({ ...row })).length)) > 0,
    deleteAll: (place, onDeleted) => inEach(place, (rows) => rows.deleteWhere([], { onDeleted })),
  };
}

// --- Its own record ---------------------------------------------------------------------------

const TENANTS = "tenants";

function controlDb(db?: FirestoreLike): FirestoreLike {
  return db ?? (getDb() as unknown as FirestoreLike);
}

/** Every page of a query, by document id: equality filters only, so no index is needed. */
async function everyPage(build: () => QueryLike, each: (docs: ReadonlyArray<{ id: string; data: () => Record<string, unknown> }>) => Promise<void> | void): Promise<void> {
  for (let after: string | null = null; ; ) {
    let page = build().orderBy("__name__", "asc");
    if (after) page = page.startAfter(after);
    const { docs } = await page.limit(PAGE).get();
    if (docs.length) await each(docs);
    if (docs.length < PAGE) return;
    after = docs[docs.length - 1]!.id;
  }
}

/** When a brand's deletion began, or why it can't begin. */
export type DeletionStart = { ok: true; at: string; before: boolean } | { ok: false; why: "missing" | "not_stopped" | "too_soon" };

/**
 * Mark a brand as being deleted, before anything of it goes. It must have been stopped no later than
 * `stoppedBy`, checked in the same transaction, so one started again a moment before is left as it is.
 * From here it can't be started again (setBrandStopped). Asked again, this gives the time it first
 * began (`before`).
 */
export async function beginBrandDeletion(tenantId: string, opts: { stoppedBy: string; now?: Date }, db?: FirestoreLike): Promise<DeletionStart> {
  const store = controlDb(db);
  const ref = store.collection(TENANTS).doc(tenantId);
  return store.runTransaction(async (tx): Promise<DeletionStart> => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false, why: "missing" };
    const brand = snap.data() ?? {};
    if (typeof brand.deletingAt === "string" && brand.deletingAt) return { ok: true, at: brand.deletingAt, before: true };
    if (!isStoppedBrand(brand) || typeof brand.stoppedAt !== "string") return { ok: false, why: "not_stopped" };
    if (!(Date.parse(brand.stoppedAt) <= Date.parse(opts.stoppedBy))) return { ok: false, why: "too_soon" };
    const at = (opts.now ?? new Date()).toISOString();
    tx.update(ref, { deletingAt: at, updatedAt: at });
    return { ok: true, at, before: false };
  });
}

/** What is left of a deleted brand. */
export interface DeletedBrand {
  tenantId: string;
  region: Region;
  organisationId: string;
  at: string;
}

/** The brand that had this id, when it was deleted; null when there was none. */
export async function findDeletedBrand(tenantId: string, db?: FirestoreLike): Promise<DeletedBrand | null> {
  const snap = await controlDb(db).collection(ORGANISATION_CHANGES).doc(brandDeletedRowId(tenantId)).get();
  const row = snap.exists ? OrganisationChangeSchema.safeParse(snap.data()) : null;
  if (!row?.success || row.data.kind !== "brand.deleted" || row.data.tenantId !== tenantId || !row.data.region) return null;
  return { tenantId, region: row.data.region, organisationId: row.data.organisationId, at: row.data.at };
}

/**
 * The last thing that goes: the brand's record, with the organisations that were its own, leaving one
 * row that says it was deleted, all in one transaction. An organisation somebody else's brand joined
 * since stays, without this one on its list, and so does any the brand is in that isn't in `own`. One
 * that only became its own just now, as the last other brand left it, hasn't been looked through, so
 * nothing goes yet ("another").
 */
export async function removeBrandRecord(tenantId: string, opts: { own: readonly string[]; actor: string; now?: Date }, db?: FirestoreLike): Promise<"removed" | "missing" | "another"> {
  const store = controlDb(db);
  const ref = store.collection(TENANTS).doc(tenantId);
  return store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return "missing";
    const brand = snap.data() ?? {};
    if (!brand.deletingAt) throw new TenantValidationError(`the deletion of ${tenantId} never began`);
    const current = organisationIdOf(snap);
    const organisations = [];
    // Every read comes before the first write.
    for (const id of new Set([...opts.own, ...(current ? [current] : [])])) {
      const org = store.collection(ORGANISATIONS).doc(id);
      organisations.push({ id, ref: org, snap: await tx.get(org) });
    }
    const at = (opts.now ?? new Date()).toISOString();
    const othersIn = (org: DocSnapLike) => idsIn(org.data()?.brandIds).filter((id) => id !== tenantId);
    const goes = (org: { id: string; snap: DocSnapLike }) => !othersIn(org.snap).length && opts.own.includes(org.id);
    const there = organisations.filter((org) => org.snap.exists);
    if (there.some((org) => goes(org) && org.snap.data()?.closingFor !== tenantId)) return "another";
    for (const org of there) {
      if (goes(org)) tx.delete(org.ref);
      else tx.update(org.ref, { brandIds: othersIn(org.snap), updatedAt: at });
    }
    const row = OrganisationChangeSchema.parse({ organisationId: current ?? organisationIdFor(tenantId), kind: "brand.deleted", tenantId, region: brand.region, actor: opts.actor, at });
    tx.set(store.collection(ORGANISATION_CHANGES).doc(brandDeletedRowId(tenantId)), { ...row });
    tx.delete(ref);
    return "removed";
  });
}

// --- Its organisations ------------------------------------------------------------------------

export interface BrandOrganisations {
  /** Its own, with no other brand in them: these go with it, and so does what they keep. The one it is in comes first. */
  own: string[];
  /** The one it shares with other brands: it leaves that one, once its Work has. */
  shared: string | null;
  /** The others it was in before, or is still on the list of. What it left there comes along, and they stay. */
  left: string[];
  /**
   * Ones that would be its own, going by their list of brands, when that list can't be believed:
   * `others` say by their own records that they are in it, or, with none named, it can't be read.
   * Deleting one would take what is theirs, so somebody has to put it right first. `reads` is whether
   * there is a record that a brand can be put back in.
   */
  tangled: Array<{ organisationId: string; others: string[]; reads: boolean }>;
}

const idsIn = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : []);

/** Every organisation a brand is in or has been in, from its record, their lists and their change log. */
export async function organisationsOfBrand(tenantId: string, db?: FirestoreLike): Promise<BrandOrganisations> {
  const store = controlDb(db);
  // Once it is deleted, the row that says so has which one it was in last.
  const current = organisationIdOf(await store.collection(TENANTS).doc(tenantId).get()) ?? (await findDeletedBrand(tenantId, db))?.organisationId ?? null;
  const first = organisationIdFor(tenantId);
  const ids = new Set([...(current ? [current] : []), first]);
  for (const org of (await store.collection(ORGANISATIONS).where("brandIds", "array-contains", tenantId).get()).docs) ids.add(org.id);
  await everyPage(
    () => store.collection(ORGANISATION_CHANGES).where(TENANT_FIELD, "==", tenantId),
    (rows) => {
      for (const row of rows) {
        const { organisationId } = row.data();
        if (typeof organisationId === "string" && organisationId.startsWith("org_")) ids.add(organisationId);
      }
    },
  );
  const out: BrandOrganisations = { own: [], shared: null, left: [], tangled: [] };
  for (const id of ids) {
    const snap = await store.collection(ORGANISATIONS).doc(id).get();
    const listed = snap.exists ? snap.data()?.brandIds : [];
    const alone = !Array.isArray(listed) || listed.every((other) => other === tenantId);
    // An id made for this brand: org_<its id>, or with 6 characters after it when that was taken.
    const its = id === current || id === first || (id.startsWith(`${first}_`) && /^[a-z0-9]{6}$/.test(id.slice(first.length + 1)));
    if (alone && its) {
      const pointing = await store.collection(TENANTS).where("organisationId", "==", id).limit(PAGE).get();
      const others = pointing.docs.map((d) => d.id).filter((other) => other !== tenantId);
      if (others.length || !Array.isArray(listed)) out.tangled.push({ organisationId: id, others, reads: isOrganisation(snap) });
      else out.own.push(id);
    } else if (id === current) out.shared = id;
    else out.left.push(id);
  }
  return out;
}

/**
 * Keep everybody else out of an organisation that goes with a brand, from before anything in it does:
 * nobody joins one with this on it (./organisations.ts). False when another brand is on its list by now.
 */
export async function closeOrganisation(organisationId: string, tenantId: string, db?: FirestoreLike): Promise<boolean> {
  const store = controlDb(db);
  const ref = store.collection(ORGANISATIONS).doc(organisationId);
  return store.runTransaction(async (tx) => {
    const org = (await tx.get(ref)).data();
    // One that was never made has nothing to join.
    if (!org) return true;
    if (!Array.isArray(org.brandIds) || org.brandIds.some((id) => id !== tenantId)) return false;
    if (org.closingFor !== tenantId) tx.update(ref, { closingFor: tenantId });
    return true;
  });
}

/** What an organisation keeps in every region, or in the ones asked for, by its id. */
export interface OrganisationRows {
  count(collection: string): Promise<number>;
  deleteAll(collection: string): Promise<number>;
}

export function organisationRows(organisationId: string, stores: OrganisationStores = {}, regions: readonly Region[] = provisionedRegions()): OrganisationRows {
  if (!organisationId.startsWith("org_")) throw new TenantValidationError("an organisation's rows need its id");
  const inEachRegion = async (collection: string, work: (rows: () => QueryLike, store: FirestoreLike) => Promise<number>): Promise<number> => {
    let total = 0;
    for (const region of regions) {
      const store = regionStore(region, stores);
      total += await ifRegionIsHere(0, () => work(() => store.collection(collection).where("organisationId", "==", organisationId), store));
    }
    return total;
  };
  return {
    count: (collection) => inEachRegion(collection, async (rows) => (await rows().count().get()).data().count),
    deleteAll: (collection) =>
      inEachRegion(collection, async (rows, store) => {
        let gone = 0;
        for (;;) {
          const { docs } = await rows().limit(PAGE).get();
          // One by one, not in a transaction: that takes 10 MiB at most, and a plan can be long.
          await Promise.all(docs.map((d) => store.collection(collection).doc(d.id).delete()));
          gone += docs.length;
          if (docs.length < PAGE) return gone;
        }
      }),
  };
}

/**
 * Whether anything said in a brand's coding sessions is kept in one region's transcript bucket, by the
 * sessions' own records: its sessions, whichever organisation has them, and all that its own organisations
 * have. Its parts are named by their session, so once the records are gone nobody can find them.
 */
export async function hasTranscripts(tenantId: string, own: readonly string[], region: Region, stores: OrganisationStores = {}): Promise<boolean> {
  let has = false;
  const look = (field: string, id: string) =>
    everyPage(
      () => {
        const its: QueryLike = regionStore(region, stores).collection(WORK_SESSIONS).where(field, "==", id);
        return its.select?.("transcript") ?? its;
      },
      (rows) => {
        has ||= rows.some((row) => Number((row.data().transcript as { parts?: unknown } | null | undefined)?.parts) > 0);
      },
    );
  await ifRegionIsHere(undefined, async () => {
    await look("brandId", tenantId);
    for (const id of own) await look("organisationId", id);
  });
  return has;
}

/**
 * What the control database keeps about a deleted brand's own organisations besides their records: the
 * weekly marks they counted under, and the names on their change log, which itself stays. `onMark`
 * hears of each mark that went.
 */
export async function eraseOrganisationTraces(tenantId: string, organisationIds: readonly string[], onMark: () => void, db?: FirestoreLike): Promise<void> {
  const store = controlDb(db);
  for (const markId of [laneMarkId({ tenantId }), ...organisationIds.map((organisationId) => laneMarkId({ tenantId, organisationId }))]) {
    const ref = store.collection(LOOP_LANE).doc(markId);
    if (!(await ref.get()).exists) continue;
    await ref.delete();
    onMark();
  }
  for (const organisationId of organisationIds) {
    await everyPage(
      () => store.collection(ORGANISATION_CHANGES).where("organisationId", "==", organisationId).where("kind", "==", "organisation.renamed"),
      async (rows) => {
        for (const row of rows) await store.collection(ORGANISATION_CHANGES).doc(row.id).update({ from: FieldValue.delete(), to: FieldValue.delete() });
      },
    );
  }
}

/**
 * Take a deleted brand off an organisation that stays: its name among the ones that left this month
 * (formerBrands, for its AI credits), and its id when a list still has it that its own record doesn't name.
 */
export async function forgetBrandIn(organisationId: string, tenantId: string, db?: FirestoreLike): Promise<void> {
  const store = controlDb(db);
  const ref = store.collection(ORGANISATIONS).doc(organisationId);
  await store.runTransaction(async (tx) => {
    const { formerBrands: former, brandIds } = (await tx.get(ref)).data() ?? {};
    const patch: Record<string, unknown> = {};
    if (Array.isArray(former) && former.some((f) => f?.brandId === tenantId)) patch.formerBrands = former.filter((f) => f?.brandId !== tenantId);
    if (idsIn(brandIds).includes(tenantId)) patch.brandIds = idsIn(brandIds).filter((id) => id !== tenantId);
    if (Object.keys(patch).length) tx.update(ref, patch);
  });
}

// --- Its Work keys ----------------------------------------------------------------------------

/** The Work keys made in a brand, and what apps signed in through them hold. */
export interface BrandKeys {
  keys: number;
  tokens: number;
}

async function eachBrandKey(tenantId: string, store: FirestoreLike, work: (keyId: string) => Promise<number>): Promise<BrandKeys> {
  const out: BrandKeys = { keys: 0, tokens: 0 };
  await everyPage(
    () => store.collection(WORK_KEYS).where("brandId", "==", tenantId),
    async (rows) => {
      for (const row of rows) {
        out.tokens += await work(row.id);
        out.keys += 1;
      }
    },
  );
  return out;
}

export async function countBrandKeys(tenantId: string, db?: FirestoreLike): Promise<BrandKeys> {
  const store = controlDb(db);
  return eachBrandKey(tenantId, store, async (keyId) => (await store.collection(OAUTH_TOKENS).where("grantId", "==", keyId).count().get()).data().count);
}

/** Delete them: a key's tokens before the key, so a run that stops half way finds them again. */
export async function eraseBrandKeys(tenantId: string, db?: FirestoreLike): Promise<BrandKeys> {
  const store = controlDb(db);
  return eachBrandKey(tenantId, store, async (keyId) => {
    const tokens = WORK_KEY_ID.test(keyId) ? await deleteOAuthTokensOfGrant(keyId, store) : 0;
    await store.collection(WORK_KEYS).doc(keyId).delete();
    return tokens;
  });
}
