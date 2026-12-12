import { notFound } from "next/navigation";
import PageVisitsHelp from "@/components/help/pages/page-visits";
import { helpMetadata } from "@/lib/help/metadata";
import { isSitesPagesEnabled } from "@/lib/sites/flags";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return helpMetadata("page-visits");
}

/** Served only while SITES_PAGES_ENABLED is on. */
export default function Page() {
  if (!isSitesPagesEnabled()) notFound();
  return <PageVisitsHelp />;
}
