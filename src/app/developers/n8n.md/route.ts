import { agentFile, MARKDOWN, pageMarkdown } from "@/lib/developers/agentDocs";
import { isN8nConnectEnabled } from "@/lib/connect/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /developers/n8n as Markdown, for coding agents (only while N8N_CONNECT_ENABLED is on). */
export function GET() {
  return agentFile(() => (isN8nConnectEnabled() ? pageMarkdown("n8n") : null), MARKDOWN);
}
