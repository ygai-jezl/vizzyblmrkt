import { randomUUID } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { forTenant } from "@/lib/tenant";
import { brandSkillVersionId, changeBrandSkill, type BrandSkillChange } from "@/lib/tenant/brandSkills";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import {
  BRAND_SKILL_LIMITS,
  countWords,
  type BrandSkill,
  type BrandSkillFace,
  type BrandSkillVersion,
  type BrandSkillVersionLine,
  type BrandSkillWords,
} from "@/lib/types/brandSkill";
import { skillSlug, writeSkillMd } from "./format";

/**
 * Brand skills (BRAND_SKILLS_ENABLED). Every save makes a new version and leaves the one in use
 * alone until an admin turns the new one on. Going back copies an old version as the newest, so
 * history is never rewritten. Who may do what is decided in ./api.ts; `admin` here says only
 * whether the person could turn it on, so a member's save waits for an admin.
 */

export interface SkillsDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

export type SkillsResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

const fail = (status: number, error: string) => ({ ok: false as const, status, error });
const NOT_FOUND = fail(404, "not_found");
const nowIso = (deps: SkillsDeps) => (deps.now?.() ?? new Date()).toISOString();
const isSkillId = (id: string) => /^bs_[a-z0-9]{32}$/.test(id);

const faceOf = (v: BrandSkillFace): BrandSkillFace => ({ version: v.version, name: v.name, description: v.description, jobs: v.jobs, words: v.words });

/** A brand's skills: waiting first, then on, then the rest, each newest first. */
export async function listSkills(ctx: TenantContext, deps: SkillsDeps = {}): Promise<BrandSkill[]> {
  // The backstop is above the cap, which two people adding at once can pass by one.
  const skills = await forTenant(ctx, deps.db).brandSkills.find({ limit: BRAND_SKILL_LIMITS.MAX_SKILLS * 2 });
  const rank = (s: BrandSkill) => (s.waiting ? 0 : s.on ? 1 : 2);
  return skills.sort((a, b) => rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt));
}

export async function getSkill(ctx: TenantContext, id: string, deps: SkillsDeps = {}): Promise<BrandSkill | null> {
  return isSkillId(id) ? forTenant(ctx, deps.db).brandSkills.getById(id) : null;
}

/** One version's words. */
export async function getVersion(ctx: TenantContext, id: string, version: number, deps: SkillsDeps = {}): Promise<BrandSkillVersion | null> {
  if (!isSkillId(id) || !Number.isInteger(version) || version < 1) return null;
  return forTenant(ctx, deps.db).brandSkillVersions.getById(brandSkillVersionId(id, version));
}

/** A skill's versions, newest first, without their words. */
export async function listVersions(ctx: TenantContext, id: string, deps: SkillsDeps = {}): Promise<BrandSkillVersionLine[]> {
  if (!isSkillId(id)) return [];
  const rows = await forTenant(ctx, deps.db).brandSkillVersions.findFields(["version", "name", "copyOf", "createdAt"], {
    where: [["skillId", "==", id]],
    limit: BRAND_SKILL_LIMITS.MAX_VERSIONS,
  });
  return rows
    .map((r) => ({ version: r.version, name: r.name, copyOf: r.copyOf ?? null, createdAt: r.createdAt }))
    .sort((a, b) => b.version - a.version);
}

type NewVersion = Omit<BrandSkillVersion, "id" | "tenantId" | "skillId">;

function versionFrom(words: BrandSkillWords, more: { version: number; header: string; copyOf: number | null; by: string | null; at: string }): NewVersion {
  return {
    version: more.version,
    name: words.name,
    description: words.description,
    jobs: words.jobs,
    instructions: words.instructions,
    words: countWords(words.instructions),
    header: more.header,
    copyOf: more.copyOf,
    createdBy: more.by,
    createdAt: more.at,
  };
}

/** Write a new skill: version 1, off. */
export async function createSkill(ctx: TenantContext, words: BrandSkillWords, by: { admin: boolean }, deps: SkillsDeps = {}): Promise<SkillsResult<BrandSkill>> {
  if ((await listSkills(ctx, deps)).length >= BRAND_SKILL_LIMITS.MAX_SKILLS) return fail(409, "too_many_skills");
  const id = `bs_${randomUUID().replace(/-/g, "")}`;
  const at = nowIso(deps);
  const first = versionFrom(words, { version: 1, header: "", copyOf: null, by: ctx.userId ?? null, at });
  const skill: BrandSkill = {
    id,
    tenantId: ctx.tenantId,
    newest: faceOf(first),
    on: null,
    waiting: !by.admin,
    source: "written",
    createdBy: ctx.userId ?? null,
    createdAt: at,
    updatedAt: at,
    turnedOnAt: null,
    turnedOnBy: null,
  };
  return changeBrandSkill<SkillsResult<BrandSkill>>(ctx, id, () => null, () => ({ result: { ok: true, value: skill }, skill, addVersion: first }), deps.db);
}

const sameWords = (a: BrandSkillWords, b: BrandSkillWords) =>
  a.name === b.name && a.description === b.description && a.instructions === b.instructions && a.jobs.join() === b.jobs.join();

/** Add `next` as the newest version. What is on stays on; an admin's own save asks nobody. */
function addNewest(skill: BrandSkill, next: NewVersion, by: { admin: boolean }): BrandSkillChange<SkillsResult<BrandSkill>> {
  const value: BrandSkill = { ...skill, newest: faceOf(next), waiting: skill.waiting || !by.admin, updatedAt: next.createdAt };
  return { result: { ok: true, value }, skill: value, addVersion: next };
}

/** Why a new version can't be added to the skill as it is now, or null. */
function blocked(skill: BrandSkill, base: number) {
  if (skill.newest.version !== base) return fail(409, "newer_version");
  if (skill.newest.version >= BRAND_SKILL_LIMITS.MAX_VERSIONS) return fail(409, "too_many_versions");
  return null;
}

/** Save new words as the next version. `base` is the version they were written from. */
export async function saveSkill(ctx: TenantContext, id: string, words: BrandSkillWords, base: number, by: { admin: boolean }, deps: SkillsDeps = {}): Promise<SkillsResult<BrandSkill>> {
  if (!isSkillId(id)) return NOT_FOUND;
  const at = nowIso(deps);
  return changeBrandSkill<SkillsResult<BrandSkill>>(
    ctx,
    id,
    (skill) => skill.newest.version,
    ({ skill, version }) => {
      if (!skill || !version) return { result: NOT_FOUND };
      const no = blocked(skill, base);
      if (no) return { result: no };
      if (sameWords(version, words)) return { result: { ok: true, value: skill } };
      return addNewest(skill, versionFrom(words, { version: base + 1, header: version.header, copyOf: null, by: ctx.userId ?? null, at }), by);
    },
    deps.db,
  );
}

/** Go back: copy an earlier version as the newest. */
export async function goBack(ctx: TenantContext, id: string, to: number, base: number, by: { admin: boolean }, deps: SkillsDeps = {}): Promise<SkillsResult<BrandSkill>> {
  if (!isSkillId(id)) return NOT_FOUND;
  const at = nowIso(deps);
  return changeBrandSkill<SkillsResult<BrandSkill>>(
    ctx,
    id,
    () => to,
    ({ skill, version }) => {
      if (!skill || !version) return { result: NOT_FOUND };
      const no = blocked(skill, base);
      if (no) return { result: no };
      if (to === base) return { result: { ok: true, value: skill } };
      return addNewest(skill, versionFrom(version, { version: base + 1, header: version.header, copyOf: to, by: ctx.userId ?? null, at }), by);
    },
    deps.db,
  );
}

/** Turn on the version the admin read. Refused once a newer one exists, so nobody turns on words they haven't seen or skips a newer draft unknowingly. */
export async function turnOn(ctx: TenantContext, id: string, version: number, deps: SkillsDeps = {}): Promise<SkillsResult<BrandSkill>> {
  if (!isSkillId(id)) return NOT_FOUND;
  const others = (await listSkills(ctx, deps)).filter((s) => s.on && s.id !== id).length;
  if (others >= BRAND_SKILL_LIMITS.MAX_ON) return fail(409, "too_many_on");
  const at = nowIso(deps);
  return changeBrandSkill<SkillsResult<BrandSkill>>(
    ctx,
    id,
    () => version,
    ({ skill, version: row }) => {
      if (!skill || !row) return { result: NOT_FOUND };
      if (skill.newest.version !== version) return { result: fail(409, "newer_version") };
      if (row.words > BRAND_SKILL_LIMITS.MAX_WORDS_ON) return { result: fail(409, "too_long") };
      const value: BrandSkill = { ...skill, on: faceOf(row), waiting: false, updatedAt: at, turnedOnAt: at, turnedOnBy: ctx.userId ?? null };
      return { result: { ok: true, value }, skill: value };
    },
    deps.db,
  );
}

/** Turn a skill off. A newer version that waits for an admin still waits: this says nothing about it. */
export async function turnOff(ctx: TenantContext, id: string, deps: SkillsDeps = {}): Promise<SkillsResult<BrandSkill>> {
  if (!isSkillId(id)) return NOT_FOUND;
  const at = nowIso(deps);
  return changeBrandSkill<SkillsResult<BrandSkill>>(
    ctx,
    id,
    () => null,
    ({ skill }) => {
      if (!skill) return { result: NOT_FOUND };
      if (!skill.on) return { result: { ok: true, value: skill } };
      const value: BrandSkill = { ...skill, on: null, updatedAt: at };
      return { result: { ok: true, value }, skill: value };
    },
    deps.db,
  );
}

/** Say no to the waiting version the admin read: it stays as a draft, and what is on stays on. Refused once a newer one exists. */
export async function declineVersion(ctx: TenantContext, id: string, version: number, deps: SkillsDeps = {}): Promise<SkillsResult<BrandSkill>> {
  if (!isSkillId(id)) return NOT_FOUND;
  const at = nowIso(deps);
  return changeBrandSkill<SkillsResult<BrandSkill>>(
    ctx,
    id,
    () => null,
    ({ skill }) => {
      if (!skill) return { result: NOT_FOUND };
      if (skill.newest.version !== version) return { result: fail(409, "newer_version") };
      if (!skill.waiting) return { result: { ok: true, value: skill } };
      const value: BrandSkill = { ...skill, waiting: false, updatedAt: at };
      return { result: { ok: true, value }, skill: value };
    },
    deps.db,
  );
}

/** Whether a member may remove a skill themselves: they wrote it and it was never on. */
export const memberMayRemove = (skill: Pick<BrandSkill, "createdBy" | "turnedOnAt">, userId: string | null | undefined): boolean =>
  !!userId && skill.createdBy === userId && !skill.turnedOnAt;

/** Remove a skill with every version. */
export async function removeSkill(ctx: TenantContext, id: string, by: { admin: boolean }, deps: SkillsDeps = {}): Promise<SkillsResult<null>> {
  if (!isSkillId(id)) return NOT_FOUND;
  return changeBrandSkill<SkillsResult<null>>(
    ctx,
    id,
    () => null,
    ({ skill }) => {
      if (!skill) return { result: NOT_FOUND };
      if (!by.admin && !memberMayRemove(skill, ctx.userId)) return { result: fail(403, "forbidden") };
      return { result: { ok: true, value: null }, remove: true };
    },
    deps.db,
  );
}

/** The whole skill as a .zip that opens in any tool that reads the open format: one folder, SKILL.md inside. */
export async function exportSkill(ctx: TenantContext, id: string, version: number | null, deps: SkillsDeps = {}): Promise<SkillsResult<{ filename: string; zip: Uint8Array }>> {
  const skill = await getSkill(ctx, id, deps);
  const row = skill && (await getVersion(ctx, id, version ?? skill.newest.version, deps));
  if (!row) return NOT_FOUND;
  const slug = skillSlug(row.name);
  const zip = zipSync({ [`${slug}/SKILL.md`]: strToU8(writeSkillMd(row)) }, { mtime: row.createdAt });
  return { ok: true, value: { filename: `${slug}.zip`, zip } };
}
