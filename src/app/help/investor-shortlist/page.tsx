import { notFound } from "next/navigation";
import InvestorShortlistHelp from "@/components/help/pages/investor-shortlist";
import { helpMetadata } from "@/lib/help/metadata";
import { isRaiseShortlistEnabled } from "@/lib/raise/shortlist/flags";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("investor-shortlist");

/** Served only while RAISE_SHORTLIST_ENABLED is on. */
export default function Page() {
  if (!isRaiseShortlistEnabled()) notFound();
  return <InvestorShortlistHelp />;
}
