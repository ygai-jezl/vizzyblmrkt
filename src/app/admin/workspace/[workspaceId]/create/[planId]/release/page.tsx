import { notFound } from "next/navigation";
import { ReleaseEditor } from "@/components/admin/release/ReleaseEditor";
import { ReleaseRead } from "@/components/admin/release/ReleaseRead";
import { requireAdminContext } from "@/lib/auth/session";
import { localDateKey, resolveTimezone } from "@/lib/lifecycle/sendWindow";
import { mayWriteReleases } from "@/lib/pressReleases/access";
import { newRelease, releaseBrand } from "@/lib/pressReleases/brand";
import { pressDetails } from "@/lib/pressReleases/details";
import { isRelease, newsOf } from "@/lib/pressReleases/kind";
import { forTenant, getTenantById } from "@/lib/tenant";
import { getContentPlan } from "@/lib/tenant/workspaceContent";

export const dynamic = "force-dynamic";

/**
 * The page a press release is written on (PRESS_RELEASES_ENABLED, Work task 116). With the feature
 * off for the brand, one already written can still be read and copied here.
 */
export default async function ReleasePage({ params }: { params: Promise<{ workspaceId: string; planId: string }> }) {
  const ctx = await requireAdminContext();
  const { workspaceId, planId } = await params;
  if (!(await forTenant(ctx).workspaces.getById(workspaceId))) notFound();
  const plan = await getContentPlan(ctx, workspaceId, planId);
  const node = plan?.graph.nodes.find((n) => isRelease(plan, n));
  if (!plan || !node) notFound();

  const [tenant, mayWrite, { about, contact }] = await Promise.all([getTenantById(ctx.tenantId), mayWriteReleases(ctx), pressDetails(ctx)]);
  // Words with no parts to them were written by a newer copy of the app.
  const release = node.release ?? (node.body ? null : newRelease(releaseBrand(tenant), about));
  const page = { workspaceId, name: plan.name, contact, admin: ctx.role === "admin" };
  if (!release || !mayWrite) return <ReleaseRead {...page} release={release} body={node.body} />;
  return (
    <ReleaseEditor
      {...page}
      planId={planId}
      nodeId={node.id}
      news={newsOf(plan, node)}
      start={release}
      today={localDateKey(Date.now(), resolveTimezone(tenant?.timeZone))}
      skills={node.skills ?? null}
      ideasUnread={node.warnings.includes("ideas_unread")}
    />
  );
}
