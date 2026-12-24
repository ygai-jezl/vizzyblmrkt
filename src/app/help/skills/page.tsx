import { notFound } from "next/navigation";
import SkillsHelp from "@/components/help/pages/skills";
import { isBrandSkillsEnabled } from "@/lib/brandSkills/flags";
import { helpMetadata } from "@/lib/help/metadata";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("skills");

/** Served only while BRAND_SKILLS_ENABLED is on. */
export default function Page() {
  if (!isBrandSkillsEnabled()) notFound();
  return <SkillsHelp />;
}
