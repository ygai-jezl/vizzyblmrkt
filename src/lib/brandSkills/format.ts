import { CORE_SCHEMA, dump, load } from "js-yaml";
import { BRAND_SKILL_LIMITS, BRAND_SKILL_JOBS, type BrandSkillJob, type BrandSkillWords } from "@/lib/types/brandSkill";

/**
 * Reads and writes SKILL.md, the open Agent Skills file: a YAML header between --- lines, then the
 * instructions. The format's `name` is lowercase with hyphens, so the brand's own name for a skill
 * goes in the format's free `metadata` as `title`, and its jobs as `yougrow-jobs`. Every setting we
 * don't use is kept as it was and never obeyed.
 */

export interface ReadSkill {
  name: string;
  description: string;
  jobs: BrandSkillJob[];
  instructions: string;
  /** The settings we don't use, as YAML; "" when there are none. */
  header: string;
}

export type ReadSkillResult = { ok: true; skill: ReadSkill } | { ok: false; error: "bad_header" };

type Settings = Record<string, unknown>;
const isSettings = (v: unknown): v is Settings => !!v && typeof v === "object" && !Array.isArray(v);

/** YAML references let a few lines stand for millions of values, so what a header holds is counted, repeats included: its values, and the length of its words. */
const MAX_VALUES = 2_000;
function small(value: unknown): boolean {
  let seen = 0;
  let long = 0;
  const visit = (v: unknown, depth: number): boolean => {
    seen += 1;
    if (typeof v === "string") long += v.length;
    if (seen > MAX_VALUES || long > BRAND_SKILL_LIMITS.MAX_HEADER || depth > 20) return false;
    return v && typeof v === "object"
      ? Object.entries(v).every(([key, x]) => {
          long += key.length;
          return visit(x, depth + 1);
        })
      : true;
  };
  return visit(value, 0);
}

function settingsOf(yaml: string): Settings | null {
  if (yaml.length > BRAND_SKILL_LIMITS.MAX_HEADER) return null;
  try {
    // The core schema only: no dates, no binary, nothing that builds an object.
    const value = load(yaml, { schema: CORE_SCHEMA });
    if (value === null || value === undefined) return {};
    return isSettings(value) && small(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Many skills have a line such as `description: Use when: a shop asks`, which YAML refuses and the
 * tools they come from accept. Each plain `name: value` line is quoted, for a second try.
 */
const quoted = (yaml: string): string => yaml.replace(/^([\w-]+):[ \t]+([^\s"'|>[{&*!].*)$/gm, (_m, key: string, value: string) => `${key}: ${JSON.stringify(value.trim())}`);

/** The names of the settings in a kept header. */
export const headerSettings = (header: string): string[] => Object.keys((header && settingsOf(header)) || {});

const toYaml = (settings: Settings): string =>
  Object.keys(settings).length ? dump(settings, { schema: CORE_SCHEMA, lineWidth: -1, noRefs: true }) : "";

const text = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");

/** The format's name for a skill: lowercase letters, digits and single hyphens. */
export function skillSlug(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, BRAND_SKILL_LIMITS.MAX_NAME)
    .replace(/^-+|-+$/g, "");
  return slug || "skill";
}

/** Read a SKILL.md. A file with no header is all instructions, with no name or "use when". */
export function readSkillMd(file: string): ReadSkillResult {
  const source = file.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const match = /^---[ \t]*\n(?:([\s\S]*?)\n)??---[ \t]*(?:\n|$)/.exec(source);
  if (!match) return { ok: true, skill: { name: "", description: "", jobs: [], instructions: source.trim(), header: "" } };
  const settings = settingsOf(match[1] ?? "") ?? settingsOf(quoted(match[1] ?? ""));
  if (!settings) return { ok: false, error: "bad_header" };
  const { name, description, metadata, ...rest } = settings;
  const kept: Settings = { ...rest };
  let title = "";
  let jobs: BrandSkillJob[] = [];
  if (isSettings(metadata)) {
    const { title: t, "yougrow-jobs": j, ...others } = metadata;
    title = text(t);
    const named = text(j).split(",").map((x) => x.trim());
    jobs = BRAND_SKILL_JOBS.filter((job) => named.includes(job));
    if (Object.keys(others).length) kept.metadata = others;
  } else if (metadata !== undefined) {
    kept.metadata = metadata;
  }
  const header = toYaml(kept);
  // Written back out it can be longer than it came, and then a later read would lose every setting.
  if (header.length > BRAND_SKILL_LIMITS.MAX_HEADER) return { ok: false, error: "bad_header" };
  return {
    ok: true,
    skill: { name: title || text(name), description: text(description), jobs, instructions: source.slice(match[0].length).trim(), header },
  };
}

/** Write a SKILL.md: the format's own settings first, then the kept ones as they were. */
export function writeSkillMd(skill: BrandSkillWords & { header?: string }): string {
  const { metadata, ...kept } = (skill.header && settingsOf(skill.header)) || {};
  const slug = skillSlug(skill.name);
  const ours: Settings = {
    ...(skill.name === slug ? {} : { title: skill.name }),
    ...(skill.jobs.length ? { "yougrow-jobs": skill.jobs.join(", ") } : {}),
  };
  // Metadata that isn't a list of settings can't carry ours, so it stays as it came.
  const meta = metadata === undefined || isSettings(metadata) ? { ...(metadata ?? {}), ...ours } : metadata;
  const settings: Settings = { name: slug, description: skill.description, ...kept };
  if (!isSettings(meta) || Object.keys(meta).length) settings.metadata = meta;
  return `---\n${toYaml(settings)}---\n\n${skill.instructions}\n`;
}
