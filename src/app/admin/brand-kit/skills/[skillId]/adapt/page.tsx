import { notFound } from "next/navigation";
import { BrandSkillAdapt } from "@/components/admin/brand-kit/BrandSkillAdapt";
import { isBrandSkillsWritersEnabled } from "@/lib/brandSkills/flags";
import { checkVersion, getSkill, getVersion } from "@/lib/brandSkills/store";
import { skillsPageContext } from "../../access";

export const dynamic = "force-dynamic";

/** Brand › Skills › one skill › adapt: Vizzy's draft of the newest version, beside it. */
export default async function AdaptBrandSkillRoute({ params }: { params: Promise<{ skillId: string }> }) {
  const ctx = await skillsPageContext();
  const { skillId } = await params;
  const skill = await getSkill(ctx, skillId);
  const row = skill && (await getVersion(ctx, skillId, skill.newest.version));
  if (!row) notFound();
  return <BrandSkillAdapt skillId={skillId} version={row.version} words={{ name: row.name, description: row.description, jobs: row.jobs, instructions: row.instructions }} check={checkVersion(row)} writersOn={isBrandSkillsWritersEnabled()} />;
}
