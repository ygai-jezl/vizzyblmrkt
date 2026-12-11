import { notFound } from "next/navigation";
import AskTheRoomHelp from "@/components/help/pages/ask-the-room";
import { helpMetadata } from "@/lib/help/metadata";
import { isRoomChatEnabled } from "@/lib/raise/room/chat/flags";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("ask-the-room");

/** Served only while ROOM_CHAT_ENABLED is on. */
export default function Page() {
  if (!isRoomChatEnabled()) notFound();
  return <AskTheRoomHelp />;
}
