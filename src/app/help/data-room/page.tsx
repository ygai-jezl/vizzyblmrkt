import { notFound } from "next/navigation";
import DataRoomHelp from "@/components/help/pages/data-room";
import { helpMetadata } from "@/lib/help/metadata";
import { isRaiseRoomEnabled } from "@/lib/raise/room/flags";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("data-room");

/** Served only while RAISE_ROOM_ENABLED is on. */
export default function Page() {
  if (!isRaiseRoomEnabled()) notFound();
  return <DataRoomHelp />;
}
