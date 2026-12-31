import Link from "next/link";
import { requireAdminContext } from "@/lib/auth/session";
import { forTenant } from "@/lib/tenant";
import { computeHybridAnalytics } from "@/lib/analytics/analytics";
import { CampaignAnalyticsView } from "@/components/admin/CampaignAnalyticsView";
import { isInsightsHubEnabled, isNavV2Enabled, isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { redirect } from "next/navigation";
import { InsightsOverviewSection } from "@/components/admin/insights/InsightsOverviewSection";
import { isContentSteeringUiEnabled } from "@/lib/content/brandKit";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ campaign?: string; number?: string }>;
}) {
  const sp = await searchParams;
  // Nav v2 phase 4: this page is the Insights Overview; a launch's analytics moved
  // to the Launches tab (old ?campaign= links still land there).
  if (isInsightsHubEnabled()) {
    if (sp.campaign) redirect(`/admin/analytics/launches?campaign=${encodeURIComponent(sp.campaign)}`);
    // ?number=change: the brand's one number is being changed (BRAND_RESULT_ENABLED).
    return <InsightsOverviewSection changingNumber={sp.number === "change"} />;
  }
  const ctx = await requireAdminContext();

  const campaigns = await forTenant(ctx).campaigns.find({
    orderBy: [["createdAt", "desc"]],
    limit: 50,
  });

  if (campaigns.length === 0) {
    return <p className="text-sm text-neutral-500">No campaigns yet.</p>;
  }

  const selected = campaigns.find((c) => c.id === sp.campaign) ?? campaigns[0]!;
  const analytics = await computeHybridAnalytics(ctx, selected.id);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{isNavV2Enabled() ? "Insights" : "Analytics"}</h1>
          {/* Nav v2 phase 3: content steering is an insight, so it lives here now. */}
          {isNavV2Phase3Enabled() && isContentSteeringUiEnabled() ? (
            <Link href="/admin/brand-kit/steering" className="text-sm font-medium text-blue-700 hover:underline dark:text-blue-300">
              What&rsquo;s working in your content →
            </Link>
          ) : null}
        </div>
        {campaigns.length > 1 ? (
          <div className="flex gap-2 text-sm">
            {campaigns.map((c) => (
              <Link
                key={c.id}
                href={`/admin/analytics?campaign=${c.id}`}
                className={`rounded-md border px-3 py-1 ${
                  c.id === selected.id
                    ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
                    : "border-neutral-300 dark:border-neutral-700"
                }`}
              >
                {c.waitlistName}
              </Link>
            ))}
          </div>
        ) : null}
      </div>

      <CampaignAnalyticsView analytics={analytics} />
    </div>
  );
}
