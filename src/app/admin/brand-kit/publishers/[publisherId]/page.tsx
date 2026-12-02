import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requireAdminContext } from "@/lib/auth/session";
import { BRAND_KIT_PUBLISHERS_TAB } from "@/lib/content/brandKit";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { isPublishersEnabled } from "@/lib/publishers/flags";
import { publisherDetail } from "@/lib/publishers/read";
import { PublisherDetail } from "@/components/admin/brand-kit/PublisherDetail";

export const dynamic = "force-dynamic";

/** Brand › Who we watch › one publisher (PUBLISHERS_ENABLED). Members view; admins change it. */
export default async function PublisherRoute({ params }: { params: Promise<{ publisherId: string }> }) {
  const ctx = await requireAdminContext();
  if (!isPublishersEnabled() || !(await brandCanUse(ctx, "publishers"))) notFound();
  const detail = await publisherDetail(ctx, (await params).publisherId);
  if (!detail) notFound();
  return (
    <div className="space-y-5">
      <Link href={BRAND_KIT_PUBLISHERS_TAB} className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
        <ChevronLeft size={14} /> Who we watch
      </Link>
      <PublisherDetail initial={detail} canEdit={ctx.role === "admin"} />
    </div>
  );
}
