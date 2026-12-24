import { BrandSkillEditor } from "@/components/admin/brand-kit/BrandSkillEditor";
import { skillsPageContext } from "../access";

export const dynamic = "force-dynamic";

/** Brand › Skills › a new one. Anyone in the brand can write it; it starts off. */
export default async function NewBrandSkillRoute() {
  const ctx = await skillsPageContext();
  return <BrandSkillEditor skill={null} words={null} versions={[]} canTurnOn={ctx.role === "admin"} canRemove={false} />;
}
