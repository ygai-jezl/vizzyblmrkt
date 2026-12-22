import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isSitesEditorDoorEnabled, isSitesMoreEditorsEnabled } from "@/lib/sites/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * /help/build-in-antigravity as Markdown, for AI assistants (only while Build in Antigravity is on,
 * and Build in your editor, which replaces it, is off).
 */
export function GET() {
  return helpFile(() => (isSitesEditorDoorEnabled() && !isSitesMoreEditorsEnabled() ? helpPageMarkdown("build-in-antigravity") : null), MARKDOWN);
}
