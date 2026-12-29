import { notFound } from "next/navigation";
import { BrandSkillEditor } from "@/components/admin/brand-kit/BrandSkillEditor";
import { BrandSkillPastVersion } from "@/components/admin/brand-kit/BrandSkillPastVersion";
import { isBrandSkillsWritersEnabled } from "@/lib/brandSkills/flags";
import { checkVersion, getSkill, getVersion, listVersions, memberMayRemove } from "@/lib/brandSkills/store";
import { skillsPageContext } from "../access";

export const dynamic = "force-dynamic";

/** Brand › Skills › one skill: its newest version to edit, or an earlier one to read (`?version=`). */
export default async function BrandSkillRoute({ params, searchParams }: { params: Promise<{ skillId: string }>; searchParams: Promise<{ version?: string }> }) {
  const ctx = await skillsPageContext();
  const [{ skillId }, { version: asked }] = await Promise.all([params, searchParams]);
  const skill = await getSkill(ctx, skillId);
  if (!skill) notFound();
  const wanted = asked === undefined ? skill.newest.version : Number(asked);
  const row = await getVersion(ctx, skillId, wanted);
  if (!row) notFound();
  const words = { name: row.name, description: row.description, jobs: row.jobs, instructions: row.instructions };
  if (wanted !== skill.newest.version) {
    return <BrandSkillPastVersion skillId={skill.id} version={wanted} newest={skill.newest.version} isOn={skill.on?.version === wanted} words={words} />;
  }
  const canTurnOn = ctx.role === "admin";
  return (
    <BrandSkillEditor
      skill={skill}
      words={words}
      versions={await listVersions(ctx, skillId)}
      check={checkVersion(row)}
      files={row.files.map(({ path, size, kind }) => ({ path, size, kind }))}
      canTurnOn={canTurnOn}
      canRemove={canTurnOn || memberMayRemove(skill, ctx.userId)}
      writersOn={isBrandSkillsWritersEnabled()}
    />
  );
}
