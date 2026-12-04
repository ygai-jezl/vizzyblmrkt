import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { isOneViewEnabled } from "@/lib/audience/flags";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { canPaste } from "@/lib/crm/paste/flags";
import { isListsEnabled, isListsVizzyEnabled } from "@/lib/lists/flags";
import { readableList } from "@/lib/lists/definitions";
import { isListId } from "@/lib/types/list";
import { ListPage } from "@/components/admin/lists/ListPage";

export const dynamic = "force-dynamic";

/**
 * One list (LISTS_ENABLED, with the one People list on screen): its table, its board (?view=board)
 * and, for admins, List settings (?view=settings). Under People in the sidebar, so People stays lit.
 * Another brand's list, or one that is gone, is 404.
 */
export default async function ListRoute({ params, searchParams }: { params: Promise<{ listId: string }>; searchParams: Promise<{ view?: string; draft?: string; add?: string }> }) {
  const ctx = await requireAdminContext();
  if (!isListsEnabled() || !isNavV2Phase3Enabled() || !isOneViewEnabled()) notFound();
  const { listId } = await params;
  const { view, draft, add } = await searchParams;
  // Vizzy's List settings draft and Review's add card (LISTS_VIZZY_ENABLED), by id only: admins.
  const vizzy = ctx.role === "admin" && isListsVizzyEnabled();
  if (!isListId(listId)) notFound();
  const list = await readableList(ctx, listId);
  if (!list || list.archivedAt) notFound();
  const initial = view === "board" ? "board" : view === "settings" && ctx.role === "admin" ? "settings" : "table";
  return (
    <ListPage
      listId={listId}
      initialView={vizzy && draft ? "settings" : initial}
      canPaste={canPaste(ctx.role)}
      draftId={vizzy && draft ? draft.slice(0, 64) : null}
      addCardId={vizzy && add ? add.slice(0, 64) : null}
    />
  );
}
