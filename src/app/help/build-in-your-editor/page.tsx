import { notFound } from "next/navigation";
import BuildInYourEditorHelp from "@/components/help/pages/build-in-your-editor";
import { helpMetadata } from "@/lib/help/metadata";
import { isSitesMoreEditorsEnabled } from "@/lib/sites/flags";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return helpMetadata("build-in-your-editor");
}

/** Served only while SITES_MORE_EDITORS_ENABLED is on (with the Build in Antigravity sheet it needs). */
export default function Page() {
  if (!isSitesMoreEditorsEnabled()) notFound();
  return <BuildInYourEditorHelp />;
}
