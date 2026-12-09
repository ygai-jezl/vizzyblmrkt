import { notFound } from "next/navigation";
import SendTheRoomHelp from "@/components/help/pages/send-the-room";
import { helpMetadata } from "@/lib/help/metadata";
import { isRaiseRoomLinksEnabled } from "@/lib/raise/room/flags";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("send-the-room");

/** Served only while RAISE_ROOM_LINKS_ENABLED is on. */
export default function Page() {
  if (!isRaiseRoomLinksEnabled()) notFound();
  return <SendTheRoomHelp />;
}
