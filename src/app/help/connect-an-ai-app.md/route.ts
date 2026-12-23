import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isHelpPageShown } from "@/lib/help/pages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/connect-an-ai-app as Markdown, for AI assistants (only while apps may sign in, MCP_SIGN_IN_ENABLED). */
export function GET() {
  return helpFile(() => (isHelpPageShown({ onlyWhen: "mcp_sign_in" }) ? helpPageMarkdown("connect-an-ai-app") : null), MARKDOWN);
}
