import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isBase44ConnectEnabled } from "@/lib/connect/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/grow-your-base44-app as Markdown, for AI assistants (only while Built with Base44 is on). */
export function GET() {
  return helpFile(() => (isBase44ConnectEnabled() ? helpPageMarkdown("grow-your-base44-app") : null), MARKDOWN);
}
