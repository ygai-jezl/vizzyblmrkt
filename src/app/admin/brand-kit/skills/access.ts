import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { isBrandSkillsEnabled } from "@/lib/brandSkills/flags";
import { brandCanUse } from "@/lib/plans/brandAccess";
import type { TenantContext } from "@/lib/tenant/types";

/** The signed in person's brand, or a 404 while skills are off or not in the brand's plan. */
export async function skillsPageContext(): Promise<TenantContext> {
  const ctx = await requireAdminContext();
  if (!isBrandSkillsEnabled() || !(await brandCanUse(ctx, "brand_skills"))) notFound();
  return ctx;
}
