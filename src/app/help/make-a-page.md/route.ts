import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isSitesEditorEnabled } from "@/lib/sites/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/make-a-page as Markdown, for AI assistants (only while idea pages can be made and published). */
export function GET() {
  return helpFile(() => (isSitesEditorEnabled() ? helpPageMarkdown("make-a-page") : null), MARKDOWN);
}
