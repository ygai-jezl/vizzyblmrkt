import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requireAdminContext } from "@/lib/auth/session";
import { BRAND_KIT_COLOURS_ROUTE, BRAND_KIT_FONTS_ROUTE, BRAND_KIT_ROUTE } from "@/lib/content/brandKit";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { isSitesLooksEnabled } from "@/lib/sites/flags";
import { fontFacesCss } from "@/lib/looks/css";
import { lookOriginFrom, lookView } from "@/lib/looks/view";
import { LOOK_PAGE_WORDS } from "@/lib/looks/words";
import { LookCard } from "@/components/admin/brand-kit/LookCard";

export const dynamic = "force-dynamic";

/**
 * Brand › Look (SITES_LOOKS_ENABLED): six looks drawn in the brand's colour and fonts, the one it
 * uses, the colour and fonts they start from, and the public links once a look is picked. Members
 * can view; only admins pick a look.
 */
export default async function LookPage() {
  const ctx = await requireAdminContext();
  if (!isSitesLooksEnabled()) notFound();
  const view = await lookView(ctx, {}, lookOriginFrom(await headers()));
  return (
    <div className="space-y-5">
      <div>
        <Link
          href={BRAND_KIT_ROUTE}
          className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
        >
          <ChevronLeft size={14} /> {isNavV2Phase3Enabled() ? "Brand" : "Brand Kit"}
        </Link>
        <h1 className="mt-1 text-lg font-semibold">{LOOK_PAGE_WORDS.title}</h1>
        <p className="max-w-3xl text-sm text-neutral-500 dark:text-neutral-400">{LOOK_PAGE_WORDS.intro}</p>
      </div>
      <LookCard
        initial={view}
        canEdit={ctx.role === "admin"}
        facesCss={fontFacesCss(view.fontFaces)}
        coloursHref={BRAND_KIT_COLOURS_ROUTE}
        fontsHref={BRAND_KIT_FONTS_ROUTE}
      />
    </div>
  );
}
