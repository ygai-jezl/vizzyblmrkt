import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isSitesPagesEnabled } from "@/lib/sites/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/page-visits as Markdown, for AI assistants (only while the Page card is on). */
export function GET() {
  return helpFile(() => (isSitesPagesEnabled() ? helpPageMarkdown("page-visits") : null), MARKDOWN);
}
