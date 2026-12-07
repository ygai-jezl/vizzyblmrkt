import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isLoopsRetroOn } from "@/lib/loops/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/weekly-retro as Markdown, for AI assistants (only while LOOPS_RETRO_ENABLED is on). */
export function GET() {
  return helpFile(() => (isLoopsRetroOn() ? helpPageMarkdown("weekly-retro") : null), MARKDOWN);
}
