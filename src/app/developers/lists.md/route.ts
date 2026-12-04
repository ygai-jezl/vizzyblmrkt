import { agentFile, MARKDOWN, pageMarkdown } from "@/lib/developers/agentDocs";
import { isListsApiEnabled } from "@/lib/lists/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /developers/lists as Markdown, for coding agents (only while LISTS_API_ENABLED is on). */
export function GET() {
  return agentFile(() => (isListsApiEnabled() ? pageMarkdown("lists") : null), MARKDOWN);
}
