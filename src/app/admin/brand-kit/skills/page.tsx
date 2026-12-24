import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { BrandSkillsList } from "@/components/admin/brand-kit/BrandSkillsList";
import { listSkills } from "@/lib/brandSkills/store";
import { BRAND_KIT_ROUTE, BRAND_KIT_VOICE_ROUTE } from "@/lib/content/brandKit";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { skillsPageContext } from "./access";

export const dynamic = "force-dynamic";

/** Brand › Skills (BRAND_SKILLS_ENABLED): how the brand's team does a job. A failed read shows the error page, never an empty list. */
export default async function BrandSkillsRoute() {
  const ctx = await skillsPageContext();
  const skills = await listSkills(ctx);
  return (
    <div className="space-y-5">
      <div>
        <Link href={BRAND_KIT_ROUTE} className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
          <ChevronLeft size={14} /> {isNavV2Phase3Enabled() ? "Brand" : "Brand Kit"}
        </Link>
        <h1 className="mt-1 text-lg font-semibold">Skills</h1>
        <p className="max-w-2xl text-sm text-neutral-500 dark:text-neutral-400">
          How your team does a job, written down once. For things that are always true, use{" "}
          <Link href={BRAND_KIT_VOICE_ROUTE} className="underline underline-offset-2">
            Brand voice
          </Link>
          .
        </p>
      </div>
      <BrandSkillsList skills={skills} />
    </div>
  );
}
