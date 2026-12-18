import { notFound } from "next/navigation";
import WhatsNewFromPullRequestsHelp from "@/components/help/pages/whats-new-from-pull-requests";
import { helpMetadata } from "@/lib/help/metadata";
import { isWhatsNewEnabled } from "@/lib/whatsNew/flags";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("whats-new-from-pull-requests");

/** Served only while NEWSLETTER_WHATS_NEW_ENABLED is on. */
export default function Page() {
  if (!isWhatsNewEnabled()) notFound();
  return <WhatsNewFromPullRequestsHelp />;
}
