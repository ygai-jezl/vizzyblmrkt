import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { isLifecycleEnabled } from "@/lib/lifecycle/flags";
import { isWaitlistEngineUiEnabled } from "@/lib/lifecycle/waitlist/flags";
import { JourneyEditor } from "@/components/admin/lifecycle/JourneyEditor";

export const dynamic = "force-dynamic";

/**
 * One lifecycle journey: canvas, content, settings, delivery, people, preview, results — or a launch's
 * moved welcome journey. `?pool=…&email=…` opens it at one email's settings, as Review's cards do.
 */
export default async function LifecycleJourneyPage({
  params,
  searchParams,
}: {
  params: Promise<{ journeyId: string }>;
  searchParams: Promise<{ pool?: string | string[]; email?: string | string[] }>;
}) {
  const ctx = await requireAdminContext();
  if (!isLifecycleEnabled() && !isWaitlistEngineUiEnabled()) notFound();
  const { journeyId } = await params;
  const { pool, email } = await searchParams;
  const at = typeof pool === "string" && typeof email === "string" ? { poolId: pool, itemId: email } : null;
  return <JourneyEditor journeyId={journeyId} canEdit={ctx.role === "admin"} openAt={at} />;
}
