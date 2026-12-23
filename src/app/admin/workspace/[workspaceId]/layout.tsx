import { notFound } from "next/navigation";
import Link from "next/link";
import { requireAdminContext } from "@/lib/auth/session";
import { forTenant } from "@/lib/tenant";
import { WorkspaceTabs } from "@/components/admin/workspace/WorkspaceTabs";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { isOneNewsletterEnabled } from "@/lib/newsletter/flags";
import { CARD_WORDS } from "@/lib/newsletter/words";
import { workspaceKind } from "@/lib/types/workspace";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ workspaceId: string }>;
}) {
  const ctx = await requireAdminContext();
  const { workspaceId } = await params;
  const workspace = await forTenant(ctx).workspaces.getById(workspaceId);
  if (!workspace) notFound();
  // The brand's one newsletter (NEWSLETTER_ONE_PER_BRAND_ENABLED) says so, and its Drafts are Issues.
  const newsletter = isOneNewsletterEnabled() && workspaceKind(workspace) === "newsletter";

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <Link href="/admin/workspace" className="text-xs text-neutral-500 hover:underline">
            {isNavV2Phase3Enabled() ? "← Content" : "← Workspaces"}
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold">{workspace.name}</h1>
            {newsletter ? (
              <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                {CARD_WORDS.badge}
              </span>
            ) : null}
          </div>
        </div>
      </div>
      <WorkspaceTabs workspaceId={workspace.id} newsletter={newsletter} />
      <div className="pt-2">{children}</div>
    </div>
  );
}
