import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { forTenant } from "@/lib/tenant";
import { CuratePanel } from "@/components/admin/workspace/CuratePanel";
import { connectedFilesConnectionIds, ownFilesConnections } from "@/lib/connectors/files";
import { isKnowledgeDriveEnabled } from "@/lib/knowledge/flags";
import type { KnowledgeDriveView } from "@/lib/knowledge/driveSource";

export const dynamic = "force-dynamic";

/** Grounding sub-tab: ingest URLs/repos → vector RAG (the original Curate view). */
export default async function GroundingPage({
  params,
}: {
  params: Promise<{ workspaceId: string }>;
}) {
  const ctx = await requireAdminContext();
  const { workspaceId } = await params;
  const ws = await forTenant(ctx).workspaces.getById(workspaceId);
  if (!ws) notFound();

  const sources = await forTenant(ctx).ingestionTickets.find({
    where: [
      ["ownerKind", "==", "workspace"],
      ["ownerId", "==", workspaceId],
    ],
    limit: 200,
  });
  sources.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));

  // Google Drive files in Knowledge: the admin's own Drive connections to pick with, and which of
  // the brand's are still connected, so a file from a disconnected account says so.
  let drive: KnowledgeDriveView | undefined;
  if (isKnowledgeDriveEnabled()) {
    const admin = ctx.role === "admin";
    const [mine, live] = await Promise.all([
      admin ? ownFilesConnections(ctx, ctx.userId ?? "").catch(() => []) : Promise.resolve([]),
      connectedFilesConnectionIds(ctx).catch(() => []),
    ]);
    drive = { mine, live, admin };
  }

  return <CuratePanel workspaceId={workspaceId} initialSources={sources} drive={drive} />;
}
