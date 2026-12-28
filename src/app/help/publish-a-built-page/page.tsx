import { notFound } from "next/navigation";
import PublishABuiltPageHelp from "@/components/help/pages/publish-a-built-page";
import { helpMetadata } from "@/lib/help/metadata";
import { publishesPages } from "@/lib/sites/built/hosts";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return helpMetadata("publish-a-built-page");
}

/** Served only while SITES_HOSTING_ENABLED is on and this copy has an address to publish at. */
export default function Page() {
  if (!publishesPages()) notFound();
  return <PublishABuiltPageHelp />;
}
