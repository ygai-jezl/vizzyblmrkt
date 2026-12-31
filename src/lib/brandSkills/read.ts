import { brandCanUse } from "@/lib/plans/brandAccess";
import { getTenantById } from "@/lib/tenant";
import { skillFileStore } from "@/lib/tenant/brandSkillStore";
import type { TenantContext } from "@/lib/tenant/types";
import type { BrandSkill, BrandSkillFile } from "@/lib/types/brandSkill";
import { textOf, withoutHidden } from "./check";
import { sha256 } from "./import";
import { listSkills, type SkillsDeps } from "./store";

/**
 * What any model may read of a brand's skills, in one place for Vizzy (./vizzy.ts) and the writers
 * (./writers): the ones an admin turned on, in the version they turned on, and the text files that
 * came with it. Never a draft, a script or another kind of file, and never a character nobody can see.
 */

/** Someone's text as a model may have it: no character nobody can see, and no half of a split one, which would stop Vizzy's stream. */
export const cleanText = (s: string) => withoutHidden(s).replace(/\p{Cs}/gu, "");

/** brandCanUse, but a brand's record that couldn't be read throws instead of reading as "not in the plan". */
export async function mayUseSkills(ctx: TenantContext): Promise<boolean> {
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

export type OnSkill = BrandSkill & { on: NonNullable<BrandSkill["on"]> };

/** A brand's skills that are on, by name. */
export const skillsOn = async (ctx: TenantContext, deps: SkillsDeps): Promise<OnSkill[]> =>
  (await listSkills(ctx, deps)).filter((s): s is OnSkill => !!s.on).sort((a, b) => a.on.name.localeCompare(b.on.name, "en"));

/** One text file of a skill, clean. Throws when it can't be read, or isn't what was kept. */
export async function readSkillText(ctx: TenantContext, skillId: string, file: BrandSkillFile, deps: SkillsDeps): Promise<string> {
  if (file.kind !== "text") throw new Error("not a text file");
  const bytes = await (deps.files ?? skillFileStore).read(ctx.tenantId, skillId, file.hash);
  const text = sha256(bytes) === file.hash ? textOf(bytes) : null;
  if (text === null) throw new Error("changed");
  return cleanText(text);
}
