import { agentFile, MARKDOWN, pageMarkdown } from "@/lib/developers/agentDocs";
import { isSitesMcpEnabled } from "@/lib/sites/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /developers/editor-tools as Markdown, for coding agents (only while SITES_MCP_ENABLED is on). */
export function GET() {
  return agentFile(() => (isSitesMcpEnabled() ? pageMarkdown("editor-tools") : null), MARKDOWN);
}
