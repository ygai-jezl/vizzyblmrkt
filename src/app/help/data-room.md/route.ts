import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isRaiseRoomEnabled } from "@/lib/raise/room/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/data-room as Markdown, for AI assistants (only while RAISE_ROOM_ENABLED is on). */
export function GET() {
  return helpFile(() => (isRaiseRoomEnabled() ? helpPageMarkdown("data-room") : null), MARKDOWN);
}
