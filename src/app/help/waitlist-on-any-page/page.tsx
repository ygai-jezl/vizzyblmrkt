import { notFound } from "next/navigation";
import WaitlistOnAnyPageHelp from "@/components/help/pages/waitlist-on-any-page";
import { helpMetadata } from "@/lib/help/metadata";
import { isSitesPanelEnabled } from "@/lib/sites/flags";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return helpMetadata("waitlist-on-any-page");
}

/** Served only while SITES_COMPONENTS_ENABLED and SITES_PAGE_KEYS_ENABLED are on. */
export default function Page() {
  if (!isSitesPanelEnabled()) notFound();
  return <WaitlistOnAnyPageHelp />;
}
