import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isBrandResultEnabled } from "@/lib/results/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/see-what-moved as Markdown, for AI assistants (only while BRAND_RESULT_ENABLED is on). */
export function GET() {
  return helpFile(() => (isBrandResultEnabled() ? helpPageMarkdown("see-what-moved") : null), MARKDOWN);
}
