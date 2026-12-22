import { notFound, redirect } from "next/navigation";
import BuildInAntigravityHelp from "@/components/help/pages/build-in-antigravity";
import { helpMetadata } from "@/lib/help/metadata";
import { isSitesEditorDoorEnabled, isSitesMoreEditorsEnabled } from "@/lib/sites/flags";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return helpMetadata("build-in-antigravity");
}

/**
 * Served only while SITES_EDITOR_DOOR_ENABLED is on (with the Sites tools and Work keys it needs).
 * While SITES_MORE_EDITORS_ENABLED is on too, Build your page in your editor covers Antigravity and
 * the other editors, so this address sends people there.
 */
export default function Page() {
  if (isSitesMoreEditorsEnabled()) redirect("/help/build-in-your-editor");
  if (!isSitesEditorDoorEnabled()) notFound();
  return <BuildInAntigravityHelp />;
}
