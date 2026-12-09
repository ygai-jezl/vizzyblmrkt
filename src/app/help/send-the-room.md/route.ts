import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isRaiseRoomLinksEnabled } from "@/lib/raise/room/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/send-the-room as Markdown, for AI assistants (only while RAISE_ROOM_LINKS_ENABLED is on). */
export function GET() {
  return helpFile(() => (isRaiseRoomLinksEnabled() ? helpPageMarkdown("send-the-room") : null), MARKDOWN);
}
