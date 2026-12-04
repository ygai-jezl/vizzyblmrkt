import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { viewOf, withCurrentComparisons } from "@/lib/raise/updates/adminApi";
import { isRaiseUpdatesEnabled } from "@/lib/raise/updates/flags";
import { readUpdate } from "@/lib/raise/updates/store";
import { UpdateEditor } from "@/components/admin/raise-updates/UpdateEditor";

export const dynamic = "force-dynamic";

/**
 * One investor update (Content › Raise kit › Updates): its words, numbers, checks and, for admins,
 * Send. Not found while RAISE_UPDATES_ENABLED is off or the update isn't this brand's.
 */
export default async function RaiseUpdatePage({ params }: { params: Promise<{ updateId: string }> }) {
  if (!isRaiseUpdatesEnabled()) notFound();
  const ctx = await requireAdminContext();
  const update = await readUpdate(ctx, (await params).updateId);
  if (!update) notFound();
  return <UpdateEditor initial={await viewOf(ctx, await withCurrentComparisons(ctx, update))} />;
}
