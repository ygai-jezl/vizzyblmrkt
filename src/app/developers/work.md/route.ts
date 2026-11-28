import { agentFile, MARKDOWN, pageMarkdown } from "@/lib/developers/agentDocs";
import { isWorkKeysEnabled } from "@/lib/work/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /developers/work as Markdown, for coding agents (only while WORK_KEYS_ENABLED is on). */
export function GET() {
  return agentFile(() => (isWorkKeysEnabled() ? pageMarkdown("work") : null), MARKDOWN);
}
