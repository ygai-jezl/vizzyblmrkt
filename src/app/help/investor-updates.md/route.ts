import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isRaiseUpdatesEnabled } from "@/lib/raise/updates/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/investor-updates as Markdown, for AI assistants (only while RAISE_UPDATES_ENABLED is on). */
export function GET() {
  return helpFile(() => (isRaiseUpdatesEnabled() ? helpPageMarkdown("investor-updates") : null), MARKDOWN);
}
