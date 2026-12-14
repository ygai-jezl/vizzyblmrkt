import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isSitesEditorDoorEnabled } from "@/lib/sites/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/build-in-antigravity as Markdown, for AI assistants (only while Build in Antigravity is on). */
export function GET() {
  return helpFile(() => (isSitesEditorDoorEnabled() ? helpPageMarkdown("build-in-antigravity") : null), MARKDOWN);
}
