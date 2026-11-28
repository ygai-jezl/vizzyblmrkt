import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { isWorkKeysEnabled } from "@/lib/work/flags";
import { screenScope } from "@/lib/work/screens";
import { isWorkSessionId } from "@/lib/work/sessions/ids";
import { sessionPage } from "@/lib/work/sessions/page";
import { SessionPage } from "@/components/admin/work/SessionPage";
import { WorkUnavailable } from "@/components/admin/work/WorkTabs";

export const dynamic = "force-dynamic";

/**
 * A coding session's page (WORK_KEYS_ENABLED, K's Work slice, plan screen 9): /admin/work/sessions/
 * ws_ and 20 letters. Its static `sessions` segment wins over a task's `[ref]`, and the id takes
 * ws_ ids only. A session the person can't see is not found, the same as one that isn't there. Its
 * transcript shows with WORK_TRANSCRIPTS_ENABLED, for the people who may open it.
 */
export default async function WorkSessionRoute({ params }: { params: Promise<{ id: string }> }) {
  if (!isWorkKeysEnabled()) notFound();
  const ctx = await requireAdminContext();
  const { id } = await params;
  if (!isWorkSessionId(id)) notFound();
  const gate = await screenScope(ctx);
  if (!gate.ok) return <WorkUnavailable message={gate.message} />;
  const view = await sessionPage(gate.scope, id);
  if (!view) notFound();
  return (
    <div className="mx-auto max-w-6xl">
      <SessionPage view={view} />
    </div>
  );
}
