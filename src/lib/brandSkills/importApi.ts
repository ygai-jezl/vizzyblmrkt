import { isRateLimited } from "@/lib/tenant";
import { BrandSkillWordsSchema } from "@/lib/types/brandSkill";
import { act, invalid, refuse } from "./api";
import { readPackage, type BroughtSkill } from "./import";
import { importSkill } from "./store";
import { UNPACK_LIMITS, unpack, type SkillPackage } from "./unpack";

/**
 * Bringing a skill in, in two calls that each carry the file: one to look, which keeps nothing, and
 * one to save. The second reads and checks the file again, so what is saved is never what the
 * browser says was in it.
 */

/** Reading a file takes work, so looks and saves share one limit per brand. */
const LIMIT = { prefix: "brand_skills_import", burstLimit: 20, hourlyLimit: 200 };
/** The form around the file. */
const FORM_ROOM = 64 * 1024;

type Brought = { response: Response } | { form: FormData; packages: SkillPackage[]; outside: number };

async function broughtFrom(req: Request, tenantId: string): Promise<Brought> {
  if (Number(req.headers.get("content-length") ?? 0) > UNPACK_LIMITS.PACKED + FORM_ROOM) return { response: refuse("too_big", 413) };
  if (await isRateLimited(`tenant:${tenantId}`, LIMIT)) return { response: refuse("rate_limited", 429) };
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const text = form?.get("text");
  if (!form || (!(file instanceof File) && typeof text !== "string")) return { response: refuse("empty", 400) };
  if (file instanceof File && file.size > UNPACK_LIMITS.PACKED) return { response: refuse("too_big", 413) };
  // A browser sends pasted line breaks as Windows ones, which the person never wrote.
  const opened = file instanceof File ? unpack(Buffer.from(await file.arrayBuffer()), file.name) : unpack(Buffer.from((text as string).replace(/\r\n/g, "\n").trim(), "utf8"), "SKILL.md");
  if (!opened.ok) return { response: refuse(opened.error, opened.error.startsWith("too_big") ? 413 : 400) };
  return { form, packages: opened.packages, outside: opened.outside };
}

/** The skill the person picked, or the only one. */
function pickFrom(b: { form: FormData; packages: SkillPackage[] }): SkillPackage | null {
  const pick = b.form.get("pick");
  if (typeof pick === "string") return b.packages.find((p) => p.dir === pick) ?? null;
  return b.packages.length === 1 ? b.packages[0]! : null;
}

/** What the import screen shows of a brought skill. */
const previewOf = (s: BroughtSkill, outside: number) => ({
  name: s.name,
  description: s.description,
  jobs: s.jobs,
  instructions: s.instructions,
  words: s.words,
  files: s.files.map(({ path, size, kind }) => ({ path, size, kind })),
  check: s.check,
  outside,
});
export type SkillPreview = ReturnType<typeof previewOf>;
export type LookAnswer = { choices: string[] } | { preview: SkillPreview };

/** Look inside: the skills to choose from, or one skill and what the check marked. Keeps nothing. */
export const lookFromRequest = (req: Request) =>
  act<LookAnswer>(
    req,
    async (g) => {
      const b = await broughtFrom(req, g.ctx.tenantId);
      if ("response" in b) return b.response;
      const pkg = pickFrom(b);
      if (!pkg) return b.form.has("pick") ? refuse("no_skill", 400) : { ok: true, value: { choices: b.packages.map((p) => p.dir) } };
      const read = readPackage(pkg);
      return read.ok ? { ok: true, value: { preview: previewOf(read.skill, b.outside) } } : refuse(read.error, 400);
    },
    (v) => v,
    { change: false },
  );

/** Save it: version 1, always off. */
export const importFromRequest = (req: Request) =>
  act(
    req,
    async (g) => {
      const b = await broughtFrom(req, g.ctx.tenantId);
      if ("response" in b) return b.response;
      const pkg = pickFrom(b);
      if (!pkg) return refuse("no_skill", 400);
      const read = readPackage(pkg);
      if (!read.ok) return refuse(read.error, 400);
      const jobs = b.form.get("jobs");
      const said = BrandSkillWordsSchema.safeParse({ name: b.form.get("name"), description: b.form.get("description"), jobs: typeof jobs === "string" && jobs ? jobs.split(",") : [], instructions: read.skill.instructions });
      if (!said.success) return invalid(said.error);
      return importSkill(g.ctx, read.skill, pkg, said.data, { admin: await g.isAdmin() });
    },
    (skill) => ({ skill }),
    { change: true, status: 201 },
  );
