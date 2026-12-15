import { notFound } from "next/navigation";
import MakeAPageHelp from "@/components/help/pages/make-a-page";
import { helpMetadata } from "@/lib/help/metadata";
import { isSitesEditorEnabled } from "@/lib/sites/flags";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return helpMetadata("make-a-page");
}

/** Served only while SITES_EDITOR_ENABLED is on (with blocks and publish). */
export default function Page() {
  if (!isSitesEditorEnabled()) notFound();
  return <MakeAPageHelp />;
}
