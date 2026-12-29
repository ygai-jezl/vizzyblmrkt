import { createHash } from "node:crypto";
import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { BRAND_SKILL_JOBS, BRAND_SKILL_LIMITS, BRAND_SKILL_WRITERS, type BrandSkill, type BrandSkillJob } from "@/lib/types/brandSkill";
import { isBrandSkillsEnabled, isBrandSkillsWritersEnabled } from "./flags";
import { inTime } from "./inTime";
import { cleanText as clean, mayUseSkills as mayUse, readSkillText, skillsOn, type OnSkill } from "./read";
import { getVersion, type SkillsDeps } from "./store";

/**
 * What Vizzy may read of a brand's skills (BRAND_SKILLS_ENABLED): the ones an admin turned on, in
 * the version they turned on, and the text files that came with it. Never a draft, a script or
 * another kind of file, and never characters nobody can see. The brand comes from the signed canvas
 * token, never from the request.
 */

type ApiResult = { status: number; body: Record<string, unknown> };
const answer = (status: number, body: Record<string, unknown>): ApiResult => ({ status, body });

/** The longest piece of a file Vizzy is given at once. */
const FILE_CHARS = 60_000;
/** The longest a chat waits to learn which skills are on. */
const REV_WAIT_MS = 1_000;

export async function brandSkillsAgentGate(req: Request): Promise<{ ok: true; ctx: TenantContext } | { ok: false; result: ApiResult }> {
  if (!isBrandSkillsEnabled()) return { ok: false, result: answer(503, { error: "unavailable" }) };
  if (!isCanvasAuthConfigured()) return { ok: false, result: answer(503, { error: "canvas_auth_unconfigured" }) };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: answer(401, { error: "unauthorized" }) };
  const ctx = tenantContextFromCanvasToken(verified.claims);
  try {
    if (!(await mayUse(ctx))) return { ok: false, result: answer(503, { error: "unavailable" }) };
  } catch (err) {
    console.warn("[brand-skills] whether the brand has skills couldn't be read", err instanceof Error ? err.message.slice(0, 200) : "error");
    return { ok: false, result: answer(502, { error: "unread" }) };
  }
  return { ok: true, ctx };
}

/** The jobs whose writers read the brand's skills themselves (BRAND_SKILLS_WRITERS_ENABLED), so Vizzy leaves it to them. None with the switch off. */
const writersNow = (): BrandSkillJob[] => (isBrandSkillsWritersEnabled() ? BRAND_SKILL_JOBS.filter((j) => BRAND_SKILL_WRITERS[j]) : []);

/** The writers are part of it, so Vizzy reads the list again, with the words that go with it, when that switch moves. */
const revOf = (rows: ReadonlyArray<Pick<BrandSkill, "id" | "on">>): string => {
  const on = rows.flatMap((r) => (r.on ? [`${r.id}@${r.on.version}`] : [])).sort();
  if (on.length) on.push(...writersNow());
  return on.length ? createHash("sha256").update(on.join(" ")).digest("hex").slice(0, 12) : "";
};
const readRev = async (ctx: TenantContext, deps: SkillsDeps): Promise<string> =>
  (await mayUse(ctx)) ? revOf(await forTenant(ctx, deps.db).brandSkills.findFields(["on"], { limit: BRAND_SKILL_LIMITS.MAX_SKILLS * 2 })) : "";

/** Sent in place of a rev when the skills couldn't be read, so Vizzy can say so. */
export const SKILLS_UNREAD = "x";

/**
 * What the chat proxy sends Vizzy as `skillsRev`: a short hash of which skills are on and in which
 * version, so Vizzy reads their names again only when that changes. "" with none on, undefined with
 * the switch off (the envelope is as before). Never throws, and never holds a chat up past REV_WAIT_MS.
 */
export async function skillsRevFor(ctx: TenantContext, deps: SkillsDeps = {}): Promise<string | undefined> {
  if (!isBrandSkillsEnabled()) return undefined;
  try {
    return await inTime(readRev(ctx, deps), REV_WAIT_MS);
  } catch (err) {
    console.warn("[brand-skills] which are on couldn't be read", err instanceof Error ? err.message.slice(0, 200) : "error");
    return SKILLS_UNREAD;
  }
}

const faceOf = (s: OnSkill) => ({ id: s.id, version: s.on.version, name: clean(s.on.name), useWhen: clean(s.on.description), jobs: s.on.jobs });

/**
 * The names and "use when" of the skills that are on, with the rev they make, so Vizzy keeps the list
 * only under its own, and which jobs have a writer that reads skills. Left out with that switch off:
 * then Vizzy says, as before, that writers don't.
 */
export async function agentListSkills(ctx: TenantContext, deps: SkillsDeps = {}): Promise<ApiResult> {
  const on = await skillsOn(ctx, deps);
  const writers = writersNow();
  return answer(200, { rev: revOf(on), skills: on.map(faceOf), ...(writers.length ? { writers } : {}) });
}

const plain = (s: string) => clean(s).replace(/\s+/g, " ").trim().toLowerCase();

/** The skill that is on by this id or name, or why there isn't one. */
async function find(ctx: TenantContext, asked: string, deps: SkillsDeps): Promise<{ skill: OnSkill } | { no: ApiResult }> {
  const all = await skillsOn(ctx, deps);
  const found = all.filter((s) => s.id === asked.trim() || (!!plain(asked) && plain(s.on.name) === plain(asked)));
  if (found.length === 1) return { skill: found[0]! };
  return { no: answer(found.length ? 409 : 404, { error: found.length ? "same_name" : "not_on", skills: (found.length ? found : all).map(faceOf) }) };
}

/** One skill's instructions, in the version that is on, with the names of what came with it. */
export async function agentLoadSkill(ctx: TenantContext, asked: string, deps: SkillsDeps = {}): Promise<ApiResult> {
  const got = await find(ctx, asked, deps);
  if ("no" in got) return got.no;
  const row = await getVersion(ctx, got.skill.id, got.skill.on.version, deps);
  if (!row) return answer(404, { error: "not_on", skills: [] });
  return answer(200, {
    skill: faceOf(got.skill),
    instructions: clean(row.instructions),
    files: row.files.filter((f) => f.kind === "text").map((f) => clean(f.path)),
    scripts: row.files.filter((f) => f.kind === "script").map((f) => clean(f.path)),
  });
}

/** One text file that came with a skill that is on. `from` reads on from where the last piece stopped. */
export async function agentReadFile(ctx: TenantContext, asked: string, path: string, from: number, deps: SkillsDeps = {}): Promise<ApiResult> {
  const got = await find(ctx, asked, deps);
  if ("no" in got) return got.no;
  const row = await getVersion(ctx, got.skill.id, got.skill.on.version, deps);
  const readable = row?.files.filter((f) => f.kind === "text") ?? [];
  const wanted = clean(path).trim().replace(/^\.\//, "");
  const file = readable.find((f) => clean(f.path) === wanted);
  if (!file) return answer(404, { error: row?.files.some((f) => clean(f.path) === wanted && f.kind === "script") ? "script" : "no_file", files: readable.map((f) => clean(f.path)) });
  try {
    const seen = await readSkillText(ctx, got.skill.id, file, deps);
    // Never cut a character in two: a half can't be sent on, and would end Vizzy's answer.
    const whole = (at: number) => (/[\uDC00-\uDFFF]/.test(seen[at] ?? "") ? at - 1 : at);
    const end = whole(from + FILE_CHARS);
    return answer(200, { skill: faceOf(got.skill), path: wanted, text: seen.slice(whole(from), end), ...(end < seen.length ? { next: end } : {}) });
  } catch (err) {
    console.error("[brand-skills] a file couldn't be read for Vizzy", got.skill.id, err);
    return answer(502, { error: "file_unavailable" });
  }
}
