import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isListsEnabled } from "@/lib/lists/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/lists-and-boards as Markdown, for AI assistants (only while LISTS_ENABLED is on). */
export function GET() {
  return helpFile(() => (isListsEnabled() ? helpPageMarkdown("lists-and-boards") : null), MARKDOWN);
}
