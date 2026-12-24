import { isBrandSkillsEnabled } from "@/lib/brandSkills/flags";
import { helpFile, helpPageMarkdown, MARKDOWN } from "@/lib/help/agentFiles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/skills as Markdown, for AI assistants (only while BRAND_SKILLS_ENABLED is on). */
export function GET() {
  return helpFile(() => (isBrandSkillsEnabled() ? helpPageMarkdown("skills") : null), MARKDOWN);
}
