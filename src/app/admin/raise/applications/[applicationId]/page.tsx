import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { applicationRead } from "@/lib/raise/applications/api";
import { isRaiseApplicationsEnabled, isVizzyRaiseApplicationsEnabled } from "@/lib/raise/applications/flags";
import { isApplicationsCapTableEnabled } from "@/lib/raise/capTable/flags";
import type { ApplicationView } from "@/lib/raise/applications/types";
import { ApplicationEditor } from "@/components/admin/raise-applications/ApplicationEditor";

export const dynamic = "force-dynamic";

/**
 * One application (Content › Raise kit › Applications): its questions, the answers with what to
 * check in each, and Copy. Not found while RAISE_APPLICATIONS_ENABLED is off or the application isn't
 * this brand's.
 */
export default async function RaiseApplicationPage({ params }: { params: Promise<{ applicationId: string }> }) {
  if (!isRaiseApplicationsEnabled()) notFound();
  const ctx = await requireAdminContext();
  const r = await applicationRead(ctx, (await params).applicationId);
  if (r.status !== 200) notFound();
  const { application, granted } = r.body as { application: ApplicationView; granted: boolean };
  return (
    <ApplicationEditor initial={application} granted={granted} isAdmin={ctx.role === "admin"} vizzy={isVizzyRaiseApplicationsEnabled()} capTable={granted && isApplicationsCapTableEnabled()} />
  );
}
