import { notFound } from "next/navigation";
import ApplicationDraftsHelp from "@/components/help/pages/application-drafts";
import { helpMetadata } from "@/lib/help/metadata";
import { isRaiseApplicationsEnabled } from "@/lib/raise/applications/flags";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("application-drafts");

/** Served only while RAISE_APPLICATIONS_ENABLED is on. */
export default function Page() {
  if (!isRaiseApplicationsEnabled()) notFound();
  return <ApplicationDraftsHelp />;
}
