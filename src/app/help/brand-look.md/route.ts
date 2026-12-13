import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isSitesLooksEnabled } from "@/lib/sites/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/brand-look as Markdown, for AI assistants (only while Brand › Look is on). */
export function GET() {
  return helpFile(() => (isSitesLooksEnabled() ? helpPageMarkdown("brand-look") : null), MARKDOWN);
}
