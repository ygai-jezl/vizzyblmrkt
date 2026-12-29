import { BrandSkillImport } from "@/components/admin/brand-kit/BrandSkillImport";
import { isBrandSkillsWritersEnabled } from "@/lib/brandSkills/flags";
import { skillsPageContext } from "../access";

export const dynamic = "force-dynamic";

/** Brand › Skills › Import: bring a skill from another assistant. It comes in switched off. */
export default async function ImportBrandSkillRoute() {
  await skillsPageContext();
  return <BrandSkillImport writersOn={isBrandSkillsWritersEnabled()} />;
}
