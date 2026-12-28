import { agentFile, MARKDOWN, pageMarkdown } from "@/lib/developers/agentDocs";
import { isLovableConnectEnabled } from "@/lib/connect/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /developers/lovable as Markdown, for Lovable's AI and coding agents (only while LOVABLE_CONNECT_ENABLED is on). */
export function GET() {
  return agentFile(() => (isLovableConnectEnabled() ? pageMarkdown("lovable") : null), MARKDOWN);
}
