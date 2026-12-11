import { helpFile, MARKDOWN, helpPageMarkdown } from "@/lib/help/agentFiles";
import { isRoomChatEnabled } from "@/lib/raise/room/chat/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** /help/ask-the-room as Markdown, for AI assistants (only while ROOM_CHAT_ENABLED is on). */
export function GET() {
  return helpFile(() => (isRoomChatEnabled() ? helpPageMarkdown("ask-the-room") : null), MARKDOWN);
}
