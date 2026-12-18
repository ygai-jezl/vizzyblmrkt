import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isWhatsNewEnabled } from "@/lib/whatsNew/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/whats-new-from-pull-requests as Markdown, for AI assistants (only while NEWSLETTER_WHATS_NEW_ENABLED is on). */
export function GET() {
  return helpFile(() => (isWhatsNewEnabled() ? helpPageMarkdown("whats-new-from-pull-requests") : null), MARKDOWN);
}
