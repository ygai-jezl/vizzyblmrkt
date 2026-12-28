import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isLovableConnectEnabled } from "@/lib/connect/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/grow-your-lovable-app as Markdown, for AI assistants (only while Built with Lovable is on). */
export function GET() {
  return helpFile(() => (isLovableConnectEnabled() ? helpPageMarkdown("grow-your-lovable-app") : null), MARKDOWN);
}
