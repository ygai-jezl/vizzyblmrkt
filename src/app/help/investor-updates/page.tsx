import { notFound } from "next/navigation";
import InvestorUpdatesHelp from "@/components/help/pages/investor-updates";
import { helpMetadata } from "@/lib/help/metadata";
import { isRaiseUpdatesEnabled } from "@/lib/raise/updates/flags";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("investor-updates");

/** Served only while RAISE_UPDATES_ENABLED is on. */
export default function Page() {
  if (!isRaiseUpdatesEnabled()) notFound();
  return <InvestorUpdatesHelp />;
}
