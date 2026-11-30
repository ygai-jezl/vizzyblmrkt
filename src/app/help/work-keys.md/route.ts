import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isWorkKeysEnabled } from "@/lib/work/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/work-keys as Markdown, for AI assistants (only while WORK_KEYS_ENABLED is on). */
export function GET() {
  return helpFile(() => (isWorkKeysEnabled() ? helpPageMarkdown("work-keys") : null), MARKDOWN);
}
