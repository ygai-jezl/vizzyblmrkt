import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { isWorkKeysEnabled } from "@/lib/work/flags";
import { refParam } from "@/lib/work/http";
import { planScreen } from "@/lib/work/planScreen";
import { stepParam, versionParam } from "@/lib/work/planView";
import { screenScope } from "@/lib/work/screens";
import { PlanView } from "@/components/admin/work/PlanView";
import { WorkUnavailable } from "@/components/admin/work/WorkTabs";

export const dynamic = "force-dynamic";

/**
 * A task's plan (WORK_KEYS_ENABLED, K's Work slice): /admin/work/76/plans/plan or /plans/build,
 * the newest version, or `?v=2` for one. A task, step or version the person can't see is not
 * found, the same as one that isn't there. Off, the page isn't there.
 */
export default async function WorkPlanPage({ params, searchParams }: { params: Promise<{ ref: string; step: string }>; searchParams?: Promise<{ v?: string | string[] }> }) {
  if (!isWorkKeysEnabled()) notFound();
  const ctx = await requireAdminContext();
  const p = await params;
  const ref = refParam(p.ref);
  const step = stepParam(p.step);
  const version = versionParam(((await searchParams) ?? {}).v);
  if (ref === null || step === null || version === "bad") notFound();
  const gate = await screenScope(ctx);
  if (!gate.ok) return <WorkUnavailable message={gate.message} />;
  const r = await planScreen(gate.scope, { ref, step, version });
  if (!r.ok) notFound();
  return (
    <div className="mx-auto max-w-4xl">
      <PlanView screen={r.screen} />
    </div>
  );
}
