import { notFound } from "next/navigation";
import BuildInAntigravityHelp from "@/components/help/pages/build-in-antigravity";
import { helpMetadata } from "@/lib/help/metadata";
import { isSitesEditorDoorEnabled } from "@/lib/sites/flags";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return helpMetadata("build-in-antigravity");
}

/** Served only while SITES_EDITOR_DOOR_ENABLED is on (with the Sites tools and Work keys it needs). */
export default function Page() {
  if (!isSitesEditorDoorEnabled()) notFound();
  return <BuildInAntigravityHelp />;
}
