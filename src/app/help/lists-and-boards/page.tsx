import { notFound } from "next/navigation";
import ListsAndBoardsHelp from "@/components/help/pages/lists-and-boards";
import { helpMetadata } from "@/lib/help/metadata";
import { isListsEnabled } from "@/lib/lists/flags";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("lists-and-boards");

/** Served only while LISTS_ENABLED is on (piece E). */
export default function Page() {
  if (!isListsEnabled()) notFound();
  return <ListsAndBoardsHelp />;
}
