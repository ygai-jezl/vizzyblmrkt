import { agentFile, MARKDOWN, pageMarkdown } from "@/lib/developers/agentDocs";
import { isBase44ConnectEnabled } from "@/lib/connect/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /developers/base44 as Markdown, for Base44's AI and coding agents (only while BASE44_CONNECT_ENABLED is on). */
export function GET() {
  return agentFile(() => (isBase44ConnectEnabled() ? pageMarkdown("base44") : null), MARKDOWN);
}
