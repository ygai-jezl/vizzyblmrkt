import { randomUUID } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { forTenant } from "@/lib/tenant";
import { brandSkillVersionId, changeBrandSkill, type BrandSkillChange } from "@/lib/tenant/brandSkills";
import { skillFileStore, type SkillFileStore } from "@/lib/tenant/brandSkillStore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import {
  BRAND_SKILL_LIMITS,
  BrandSkillSchema,
  BrandSkillVersionSchema,
  countWords,
  type BrandSkill,
  type BrandSkillFace,
  type BrandSkillVersion,
  type BrandSkillVersionLine,
  type BrandSkillWords,
} from "@/lib/types/brandSkill";
import { checkSkill } from "./check";
import { headerSettings, skillSlug, writeSkillMd } from "./format";
import { sha256, type BroughtSkill } from "./import";
import type { SkillPackage } from "./unpack";

/**
 * Brand skills (BRAND_SKILLS_ENABLED). Every save makes a new version and leaves the one in use
 * alone until an admin turns the new one on. Going back copies an old version as the newest, so
 * history is never rewritten. Who may do what is decided in ./api.ts; `admin` here says only
 * whether the person could turn it on, so a member's save waits for an admin.
 */

export interface SkillsDeps {
  db?: FirestoreLike;
  now?: () => Date;
  files?: SkillFileStore;
}

export type SkillsResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

const fail = (status: number, error: string) => ({ ok: false as const, status, error });
const NOT_FOUND = fail(404, "not_found");
const nowIso = (deps: SkillsDeps) => (deps.now?.() ?? new Date()).toISOString();
const isSkillId = (id: string) => /^bs_[a-z0-9]{32}$/.test(id);

const faceOf = (v: BrandSkillFace): BrandSkillFace => ({ version: v.version, name: v.name, description: v.description, jobs: v.jobs, words: v.words, look: v.look, checked: v.checked });

/** A brand's skills: waiting first, then on, then the rest, each newest first. */
export async function listSkills(ctx: TenantContext, deps: SkillsDeps = {}): Promise<BrandSkill[]> {
  // The backstop is above the cap, which two people adding at once can pass by one.
  const rows = await forTenant(ctx, deps.db).brandSkills.find({ limit: BRAND_SKILL_LIMITS.MAX_SKILLS * 2 });
  const skills = rows.map((r) => BrandSkillSchema.parse(r));
  const rank = (s: BrandSkill) => (s.waiting ? 0 : s.on ? 1 : 2);
  return skills.sort((a, b) => rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt));
}

export async function getSkill(ctx: TenantContext, id: string, deps: SkillsDeps = {}): Promise<BrandSkill | null> {
  const row = isSkillId(id) ? await forTenant(ctx, deps.db).brandSkills.getById(id) : null;
  return row ? BrandSkillSchema.parse(row) : null;
}

/** One version's words. */
export async function getVersion(ctx: TenantContext, id: string, version: number, deps: SkillsDeps = {}): Promise<BrandSkillVersion | null> {
  if (!isSkillId(id) || !Number.isInteger(version) || version < 1) return null;
  const row = await forTenant(ctx, deps.db).brandSkillVersions.getById(brandSkillVersionId(id, version));
  // Parsed, so a version saved before files were kept reads with none.
  return row ? BrandSkillVersionSchema.parse(row) : null;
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

/** What a version carries besides its words. */
type Baggage = Pick<BrandSkillVersion, "header" | "files" | "fileFindings" | "filesWhole" | "original">;
const NO_BAGGAGE: Baggage = { header: "", files: [], fileFindings: [], filesWhole: true, original: null };
const baggageOf = (v: BrandSkillVersion): Baggage => ({ header: v.header, files: v.files, fileFindings: v.fileFindings, filesWhole: v.filesWhole, original: v.original });

/** The check of a version's words, as the page shows it. */
export const checkVersion = (v: Pick<BrandSkillVersion, "name" | "description" | "instructions"> & Baggage) =>
  checkSkill({ name: v.name, description: v.description, instructions: v.instructions, settings: headerSettings(v.header), files: v.files, fileFindings: v.fileFindings, filesWhole: v.filesWhole });

function versionFrom(words: BrandSkillWords, bag: Baggage, more: { version: number; copyOf: number | null; by: string | null; at: string }): NewVersion {
  const check = checkVersion({ ...bag, name: words.name, description: words.description, instructions: words.instructions });
  return {
    ...bag,
    version: more.version,
    name: words.name,
    description: words.description,
    jobs: words.jobs,
    instructions: words.instructions,
    words: countWords(words.instructions),
    look: check.look,
    checked: check.whole,
    copyOf: more.copyOf,
    createdBy: more.by,
    createdAt: more.at,
  };
}

const newId = () => `bs_${randomUUID().replace(/-/g, "")}`;

/** Write version 1 of a new skill, off. */
async function startSkill(ctx: TenantContext, id: string, words: BrandSkillWords, bag: Baggage, source: BrandSkill["source"], by: { admin: boolean }, deps: SkillsDeps): Promise<SkillsResult<BrandSkill>> {
  const at = nowIso(deps);
  const first = versionFrom(words, bag, { version: 1, copyOf: null, by: ctx.userId ?? null, at });
  const skill: BrandSkill = {
    id,
    tenantId: ctx.tenantId,
    newest: faceOf(first),
    on: null,
    waiting: !by.admin,
    source,
    removing: false,
    createdBy: ctx.userId ?? null,
    createdAt: at,
    updatedAt: at,
    turnedOnAt: null,
    turnedOnBy: null,
  };
  return changeBrandSkill<SkillsResult<BrandSkill>>(ctx, id, () => null, () => ({ result: { ok: true, value: skill }, skill, addVersion: first }), deps.db);
}

const isFull = async (ctx: TenantContext, deps: SkillsDeps) => (await listSkills(ctx, deps)).length >= BRAND_SKILL_LIMITS.MAX_SKILLS;

/** Write a new skill: version 1, off. */
export async function createSkill(ctx: TenantContext, words: BrandSkillWords, by: { admin: boolean }, deps: SkillsDeps = {}): Promise<SkillsResult<BrandSkill>> {
  if (await isFull(ctx, deps)) return fail(409, "too_many_skills");
  return startSkill(ctx, newId(), words, NO_BAGGAGE, "written", by, deps);
}

/** Run `job` over `items`, a few at a time. When one fails, the ones beside it finish first, so nothing is still being written after it throws. */
async function each<T, R>(items: readonly T[], job: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += 10) {
    for (const r of await Promise.allSettled(items.slice(i, i + 10).map(job))) {
      if (r.status === "rejected") throw r.reason;
      out.push(r.value);
    }
  }
  return out;
}

/**
 * Keep a brought skill: its files first, then version 1, off. The words are the file's own; only
 * the name, "use when" and jobs can be the person's. Without somewhere to keep files, a skill that
 * is one SKILL.md still comes in, and one with files is refused rather than kept without them.
 */
export async function importSkill(
  ctx: TenantContext,
  brought: BroughtSkill,
  pkg: SkillPackage,
  said: Pick<BrandSkillWords, "name" | "description" | "jobs">,
  by: { admin: boolean },
  deps: SkillsDeps = {},
): Promise<SkillsResult<BrandSkill>> {
  if (await isFull(ctx, deps)) return fail(409, "too_many_skills");
  const files = deps.files ?? skillFileStore;
  if (!files.ready() && brought.files.length) return fail(503, "no_file_store");
  const id = newId();
  const original = files.ready() ? { path: pkg.skillMd.path, size: pkg.skillMd.bytes.length, hash: sha256(pkg.skillMd.bytes), kind: "text" as const } : null;
  const bag: Baggage = { header: brought.header, files: brought.files, fileFindings: brought.fileFindings, filesWhole: brought.filesWhole, original };
  try {
    if (original) await each([...new Map([pkg.skillMd, ...pkg.files].map((f) => [sha256(f.bytes), f.bytes]))], ([hash, bytes]) => files.put(ctx.tenantId, id, hash, bytes));
    return await startSkill(ctx, id, { ...said, instructions: brought.instructions }, bag, "imported", by, deps);
  } catch (err) {
    console.error("[brand-skills] import failed", err);
    await files.removeAll(ctx.tenantId, id).catch((e) => console.error("[brand-skills] files left behind by a failed import", id, e));
    return fail(502, "not_kept");
  }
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
  if (skill.removing) return fail(409, "being_removed");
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
      return addNewest(skill, versionFrom(words, { ...baggageOf(version), original: null }, { version: base + 1, copyOf: null, by: ctx.userId ?? null, at }), by);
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
      return addNewest(skill, versionFrom(version, baggageOf(version), { version: base + 1, copyOf: to, by: ctx.userId ?? null, at }), by);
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
      if (skill.removing) return { result: fail(409, "being_removed") };
      if (row.words > BRAND_SKILL_LIMITS.MAX_WORDS_ON) return { result: fail(409, "too_long") };
      if (!row.checked) return { result: fail(409, "not_checked") };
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

/**
 * Remove a skill with its files and every version. One with files is first turned off and marked,
 * so nobody can turn it on while its files go; the files go next and the skill last, so no file is
 * left with no skill to find it by. If the files can't go, it stays marked and can be removed again.
 */
export async function removeSkill(ctx: TenantContext, id: string, by: { admin: boolean }, deps: SkillsDeps = {}): Promise<SkillsResult<null>> {
  if (!isSkillId(id)) return NOT_FOUND;
  const step = (then: (skill: BrandSkill) => BrandSkillChange<SkillsResult<BrandSkill>>) =>
    changeBrandSkill<SkillsResult<BrandSkill>>(
      ctx,
      id,
      () => null,
      ({ skill }) => {
        if (!skill) return { result: NOT_FOUND };
        if (!by.admin && !memberMayRemove(skill, ctx.userId)) return { result: fail(403, "forbidden") };
        return then(skill);
      },
      deps.db,
    );
  const first = await step((skill) => {
    const result = { ok: true as const, value: skill };
    return skill.source === "imported" ? { result, skill: { ...skill, on: null, waiting: false, removing: true } } : { result, remove: true };
  });
  if (!first.ok) return first;
  if (first.value.source !== "imported") return { ok: true, value: null };
  try {
    await (deps.files ?? skillFileStore).removeAll(ctx.tenantId, id);
  } catch (err) {
    console.error("[brand-skills] removing files failed", id, err);
    return fail(502, "not_removed");
  }
  const last = await step((skill) => ({ result: { ok: true, value: skill }, remove: true }));
  return last.ok ? { ok: true, value: null } : last;
}

/**
 * The whole skill as a .zip that opens in any tool that reads the open format: one folder, SKILL.md
 * and every file that came with it, scripts included. Version 1 of an import gives back the
 * SKILL.md it came with, byte for byte. If one file can't be read, there is no .zip, never a part of one.
 */
export async function exportSkill(ctx: TenantContext, id: string, version: number | null, deps: SkillsDeps = {}): Promise<SkillsResult<{ filename: string; zip: Uint8Array }>> {
  const skill = await getSkill(ctx, id, deps);
  const row = skill && (await getVersion(ctx, id, version ?? skill.newest.version, deps));
  if (!row) return NOT_FOUND;
  const slug = skillSlug(row.name);
  const kept = row.original ? [row.original, ...row.files] : row.files;
  let bytes: Array<[string, Uint8Array]>;
  try {
    bytes = await each(kept, async (f): Promise<[string, Uint8Array]> => {
      const got = await (deps.files ?? skillFileStore).read(ctx.tenantId, id, f.hash);
      if (sha256(got) !== f.hash) throw new Error(`changed: ${f.hash}`);
      return [`${slug}/${f.path}`, got];
    });
  } catch (err) {
    console.error("[brand-skills] export failed", id, err);
    return fail(502, "files_unavailable");
  }
  if (!row.original) bytes.unshift([`${slug}/SKILL.md`, strToU8(writeSkillMd(row))]);
  return { ok: true, value: { filename: `${slug}.zip`, zip: zipSync(Object.fromEntries(bytes), { mtime: row.createdAt }) } };
}
