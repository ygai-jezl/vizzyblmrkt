import { getDb } from "./firestore";
import { databaseIdForRegion } from "./region";
import type { FirestoreLike, TenantContext } from "./types";
import { BrandSkillSchema, BrandSkillVersionSchema, type BrandSkill, type BrandSkillVersion } from "@/lib/types/brandSkill";

/**
 * Tenant-layer writes for brand skills (`brand_skills` and `brand_skill_versions`, top-level
 * REGIONAL): the skill and its version always change in one transaction. Reads go through
 * forTenant(ctx). A version is only ever created, or deleted with its skill, never updated.
 */
const SKILLS = "brand_skills" as const;
const VERSIONS = "brand_skill_versions" as const;

const regionalDb = (ctx: TenantContext, db?: FirestoreLike): FirestoreLike =>
  db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);

export const brandSkillVersionId = (skillId: string, version: number): string => `${skillId}_v${version}`;

export interface BrandSkillChange<T> {
  result: T;
  /** The skill as it should be after this change. Left out: unchanged. */
  skill?: Omit<BrandSkill, "id" | "tenantId">;
  addVersion?: Omit<BrandSkillVersion, "id" | "tenantId" | "skillId">;
  /** Delete the skill with every version. */
  remove?: boolean;
}

/**
 * Take one adapted draft from the brand's day (`day` is the UTC date), as takeTranslationCall. The
 * count is the brand's, not a skill's, so removing a skill gives none back. False once `cap` are used.
 */
export async function takeSkillAdapt(tenantId: string, day: string, cap: number, db: FirestoreLike = getDb() as unknown as FirestoreLike): Promise<boolean> {
  const ref = db.collection("tenants").doc(tenantId);
  return db.runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    if (!snap.exists) return false;
    const raw = snap.data()?.skillAdapts as { day?: unknown; count?: unknown } | undefined;
    const used = raw?.day === day && typeof raw.count === "number" ? raw.count : 0;
    if (used >= cap) return false;
    txn.update(ref, { skillAdapts: { day, count: used + 1 } });
    return true;
  });
}

/**
 * Read a skill, and one of its versions when `versionOf` names one, then write what `decide`
 * answers, all in one transaction. Another brand's skill or version reads as missing. `decide` can
 * run more than once, so it must only work out the answer.
 */
export async function changeBrandSkill<T>(
  ctx: TenantContext,
  skillId: string,
  versionOf: (skill: BrandSkill) => number | null,
  decide: (now: { skill: BrandSkill | null; version: BrandSkillVersion | null }) => BrandSkillChange<T>,
  db?: FirestoreLike,
): Promise<T> {
  const store = regionalDb(ctx, db);
  const skillRef = store.collection(SKILLS).doc(skillId);
  const versionRef = (n: number) => store.collection(VERSIONS).doc(brandSkillVersionId(skillId, n));
  return store.runTransaction(async (txn) => {
    const snap = await txn.get(skillRef);
    const data = snap.exists ? (snap.data() ?? {}) : null;
    // An id that exists for another brand is never written, whatever `decide` says.
    const taken = !!data && data.tenantId !== ctx.tenantId;
    const skill = data && !taken ? BrandSkillSchema.parse({ ...data, id: skillId }) : null;
    const wanted = skill ? versionOf(skill) : null;
    let version: BrandSkillVersion | null = null;
    if (wanted !== null) {
      const v = await txn.get(versionRef(wanted));
      const vData = v.exists ? (v.data() ?? {}) : null;
      if (vData && vData.tenantId === ctx.tenantId && vData.skillId === skillId) version = BrandSkillVersionSchema.parse({ ...vData, id: v.id });
    }
    const change = decide({ skill, version });
    if (taken) return change.result;
    if (change.remove) {
      if (skill) {
        for (let n = 1; n <= skill.newest.version; n += 1) txn.delete(versionRef(n));
        txn.delete(skillRef);
      }
      return change.result;
    }
    if (change.addVersion) {
      const id = brandSkillVersionId(skillId, change.addVersion.version);
      const { id: _id, ...row } = BrandSkillVersionSchema.parse({ ...change.addVersion, id, skillId, tenantId: ctx.tenantId });
      void _id;
      txn.create(versionRef(change.addVersion.version), row);
    }
    if (change.skill) {
      const { id: _id, ...row } = BrandSkillSchema.parse({ ...change.skill, id: skillId, tenantId: ctx.tenantId });
      void _id;
      if (skill) txn.set(skillRef, row);
      else txn.create(skillRef, row);
    }
    return change.result;
  });
}
