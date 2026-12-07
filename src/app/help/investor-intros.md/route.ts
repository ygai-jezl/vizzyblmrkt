import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isRaiseReasonsEnabled } from "@/lib/raise/said/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/investor-intros as Markdown, for AI assistants (only while RAISE_REASONS_ENABLED is on). */
export function GET() {
  return helpFile(() => (isRaiseReasonsEnabled() ? helpPageMarkdown("investor-intros") : null), MARKDOWN);
}
