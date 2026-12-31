import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requireAdminContext } from "@/lib/auth/session";
import { isContentSteeringEnabled, BRAND_KIT_ROUTE } from "@/lib/content/brandKit";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { isPostPatternsInjectEnabled } from "@/lib/distribute/feedback/patterns";
import { getSteeringState, type ChannelSteeringState } from "@/lib/distribute/feedback/steeringState";
import { ContentSteering } from "@/components/admin/brand-kit/ContentSteering";

export const dynamic = "force-dynamic";

/**
 * Brand Kit → Content Steering. The transparent view of how the Distribute performance loop is
 * steering AI-written posts: the learned per-channel directive + the DO/AVOID moves + a version
 * timeline where each version shows the AI judge's rationale and the evidence behind it, with a
 * point-in-time REVERT so an operator can course-correct. Flag-gated (CONTENT_STEERING_ENABLED).
 */
export default async function ContentSteeringPage() {
  const ctx = await requireAdminContext();
  if (!isContentSteeringEnabled()) notFound();

  let channels: ChannelSteeringState[] | null = null;
  try {
    channels = await getSteeringState(ctx);
  } catch (err) {
    console.error("[content-steering] failed to load (index building?)", err);
  }

  return (
    <div className="space-y-5">
      <div>
        {/* Nav v2 phase 3: what the post results are teaching the AI belongs with Insights. */}
        <Link
          href={isNavV2Phase3Enabled() ? "/admin/analytics" : BRAND_KIT_ROUTE}
          className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
        >
          <ChevronLeft size={14} /> {isNavV2Phase3Enabled() ? "Insights" : "Brand Kit"}
        </Link>
        <h1 className="mt-1 text-lg font-semibold">{isNavV2Phase3Enabled() ? "What's working" : "Content Steering"}</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          How your posts&apos; results are teaching the AI what works. A kind of post is set beside your
          other posts from around the same time, by how much people did for each view. Each channel below
          shows what it learned, why that changed and how many posts are behind it, and lets you go back to
          an earlier version.
        </p>
      </div>
      <ContentSteering initialChannels={channels} inUse={isPostPatternsInjectEnabled()} />
    </div>
  );
}
