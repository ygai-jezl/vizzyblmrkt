import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isRaiseShortlistEnabled } from "@/lib/raise/shortlist/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/investor-shortlist as Markdown, for AI assistants (only while RAISE_SHORTLIST_ENABLED is on). */
export function GET() {
  return helpFile(() => (isRaiseShortlistEnabled() ? helpPageMarkdown("investor-shortlist") : null), MARKDOWN);
}
