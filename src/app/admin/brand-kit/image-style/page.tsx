import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requireAdminContext } from "@/lib/auth/session";
import { getTenantById } from "@/lib/tenant";
import { BRAND_KIT_ROUTE } from "@/lib/content/brandKit";
import { isImageStyleVersionsOn } from "@/lib/content/imageStyle/flags";
import { styleOffers, type StyleOffer } from "@/lib/content/imageStyle/offers";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { ImageStyleCard, type PendingImageStyleSuggestion } from "@/components/admin/brand-kit/ImageStyleCard";
import { WhatItLearnedCard } from "@/components/admin/brand-kit/WhatItLearnedCard";
import { learnedCardView, type LearnedCardView } from "@/lib/loops/learnedView";

export const dynamic = "force-dynamic";

/**
 * Brand › Image style: the look every new image starts from. Members
 * can view, including a pending Vizzy suggestion; only admins save or dismiss it. With image style
 * versions on (IMAGE_STYLE_VERSIONS_ENABLED), What it learned sits below it: what each painted
 * style learned from votes, read in the brand's region. With image style learning on
 * (IMAGE_PICKS_LEARNING_ENABLED), a style the team keeps picking for a channel is offered above the
 * rest. A read that fails leaves its card out.
 */
export default async function ImageStylePage() {
  const ctx = await requireAdminContext();

  const versions = isImageStyleVersionsOn();
  const [tenant, learned] = await Promise.all([
    getTenantById(ctx.tenantId),
    versions
      ? learnedCardView(ctx).catch((err: unknown): LearnedCardView | null => {
          console.warn("[image style] What it learned didn't load", err instanceof Error ? err.message.slice(0, 200) : "error");
          return null;
        })
      : Promise.resolve(null),
  ]);
  const offers = await styleOffers(ctx, tenant?.imageStyle ?? null).catch((err: unknown): StyleOffer[] => {
    console.warn("[image style] the styles the team keeps picking didn't load", err instanceof Error ? err.name : "error");
    return [];
  });
  const suggestion = tenant?.imageStyleSuggestion;
  const pending: PendingImageStyleSuggestion | null = suggestion
    ? {
        defaultStyleId: suggestion.defaultStyleId,
        ...(suggestion.channels ? { channels: suggestion.channels } : {}),
        reason: suggestion.reason,
        suggestedAt: suggestion.suggestedAt,
      }
    : null;
  // The brand's own colours, for the accent choice (valid 6-digit hex only, no repeats).
  const palette = [
    ...new Set(
      (tenant?.brandKit?.palette ?? [])
        .map((c) => c.hex.trim().toLowerCase())
        .filter((hex) => /^#[0-9a-f]{6}$/.test(hex)),
    ),
  ].slice(0, 10);

  return (
    <div className="space-y-5">
      <div>
        <Link
          href={BRAND_KIT_ROUTE}
          className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
        >
          <ChevronLeft size={14} /> {isNavV2Phase3Enabled() ? "Brand" : "Brand Kit"}
        </Link>
        <h1 className="mt-1 text-lg font-semibold">Image style</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          The look every new image starts from: social posts, blog heroes, eBook and email images.
        </p>
      </div>
      <ImageStyleCard
        initial={tenant?.imageStyle ?? null}
        suggestion={pending}
        palette={palette}
        canEdit={ctx.role === "admin"}
        versions={versions}
        offers={offers}
      />
      {learned ? <WhatItLearnedCard initial={learned} /> : null}
    </div>
  );
}
