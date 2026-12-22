import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isSitesMoreEditorsEnabled } from "@/lib/sites/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/build-in-your-editor as Markdown, for AI assistants (only while Build in your editor is on). */
export function GET() {
  return helpFile(() => (isSitesMoreEditorsEnabled() ? helpPageMarkdown("build-in-your-editor") : null), MARKDOWN);
}
