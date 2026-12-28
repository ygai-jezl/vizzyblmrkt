import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isN8nConnectEnabled } from "@/lib/connect/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/connect-your-n8n-product as Markdown, for AI assistants (only while Built with n8n is on). */
export function GET() {
  return helpFile(() => (isN8nConnectEnabled() ? helpPageMarkdown("connect-your-n8n-product") : null), MARKDOWN);
}
