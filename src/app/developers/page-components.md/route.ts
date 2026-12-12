import { agentFile, MARKDOWN, pageMarkdown } from "@/lib/developers/agentDocs";
import { isSitesPanelEnabled } from "@/lib/sites/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /developers/page-components as Markdown, for coding agents (only while the waitlist parts and page keys are on). */
export function GET() {
  return agentFile(() => (isSitesPanelEnabled() ? pageMarkdown("page-components") : null), MARKDOWN);
}
