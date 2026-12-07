import { notFound } from "next/navigation";
import InvestorIntrosHelp from "@/components/help/pages/investor-intros";
import { helpMetadata } from "@/lib/help/metadata";
import { isRaiseReasonsEnabled } from "@/lib/raise/said/flags";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("investor-intros");

/** Served only while RAISE_REASONS_ENABLED is on. */
export default function Page() {
  if (!isRaiseReasonsEnabled()) notFound();
  return <InvestorIntrosHelp />;
}
