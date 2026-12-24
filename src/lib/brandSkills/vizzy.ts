import { createHash } from "node:crypto";
import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { forTenant, getTenantById } from "@/lib/tenant";
import { skillFileStore } from "@/lib/tenant/brandSkillStore";
import type { TenantContext } from "@/lib/tenant/types";
import { BRAND_SKILL_LIMITS, type BrandSkill } from "@/lib/types/brandSkill";
import { textOf, withoutHidden } from "./check";
import { isBrandSkillsEnabled } from "./flags";
import { sha256 } from "./import";
import { getVersion, listSkills, type SkillsDeps } from "./store";
import { inTime } from "./inTime";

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

/** Someone's text as a model may have it: no character nobody can see, and no half of a split one, which would stop Vizzy's stream. */
const clean = (s: string) => withoutHidden(s).replace(/\p{Cs}/gu, "");

/** brandCanUse, but a brand's record that couldn't be read throws instead of reading as "not in the plan". */
async function mayUse(ctx: TenantContext): Promise<boolean> {
  let failed: unknown;
  const may = await brandCanUse(ctx, "brand_skills", (id) =>
    getTenantById(id).catch((err: unknown) => {
      failed = err ?? new Error("unread");
      return null;
    }),
  );
  if (failed) throw failed;
  return may;
}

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

const revOf = (rows: ReadonlyArray<Pick<BrandSkill, "id" | "on">>): string => {
  const on = rows.flatMap((r) => (r.on ? [`${r.id}@${r.on.version}`] : [])).sort();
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

type OnSkill = BrandSkill & { on: NonNullable<BrandSkill["on"]> };
const skillsOn = async (ctx: TenantContext, deps: SkillsDeps): Promise<OnSkill[]> => (await listSkills(ctx, deps)).filter((s): s is OnSkill => !!s.on).sort((a, b) => a.on.name.localeCompare(b.on.name, "en"));
const faceOf = (s: OnSkill) => ({ id: s.id, version: s.on.version, name: clean(s.on.name), useWhen: clean(s.on.description), jobs: s.on.jobs });

/** The names and "use when" of the skills that are on, with the rev they make, so Vizzy keeps the list only under its own. */
export async function agentListSkills(ctx: TenantContext, deps: SkillsDeps = {}): Promise<ApiResult> {
  const on = await skillsOn(ctx, deps);
  return answer(200, { rev: revOf(on), skills: on.map(faceOf) });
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
    const bytes = await (deps.files ?? skillFileStore).read(ctx.tenantId, got.skill.id, file.hash);
    const text = sha256(bytes) === file.hash ? textOf(bytes) : null;
    if (text === null) throw new Error("changed");
    const seen = clean(text);
    // Never cut a character in two: a half can't be sent on, and would end Vizzy's answer.
    const whole = (at: number) => (/[\uDC00-\uDFFF]/.test(seen[at] ?? "") ? at - 1 : at);
    const end = whole(from + FILE_CHARS);
    return answer(200, { skill: faceOf(got.skill), path: wanted, text: seen.slice(whole(from), end), ...(end < seen.length ? { next: end } : {}) });
  } catch (err) {
    console.error("[brand-skills] a file couldn't be read for Vizzy", got.skill.id, err);
    return answer(502, { error: "file_unavailable" });
  }
}
