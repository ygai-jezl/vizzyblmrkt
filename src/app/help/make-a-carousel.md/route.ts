import { isCarouselsEnabled } from "@/lib/carousel/flags";
import { helpFile, helpPageMarkdown, MARKDOWN } from "@/lib/help/agentFiles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/make-a-carousel as Markdown, for AI assistants (only while CAROUSELS_ENABLED is on). */
export function GET() {
  return helpFile(() => (isCarouselsEnabled() ? helpPageMarkdown("make-a-carousel") : null), MARKDOWN);
}
