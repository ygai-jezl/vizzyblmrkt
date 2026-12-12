import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isSitesPanelEnabled } from "@/lib/sites/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/waitlist-on-any-page as Markdown, for AI assistants (only while the waitlist parts and page keys are on). */
export function GET() {
  return helpFile(() => (isSitesPanelEnabled() ? helpPageMarkdown("waitlist-on-any-page") : null), MARKDOWN);
}
