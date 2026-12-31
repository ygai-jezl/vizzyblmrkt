import type { TenantContext } from "@/lib/tenant/types";
import type { ContentPlan } from "@/lib/types/contentPlan";
import { deleteWorkspaceAsset } from "@/lib/workspace/assetStore";
import type { CarouselFiles } from "./types";

/** Takes away the files a carousel no longer needs. Drawing them is in files.ts, so nothing that only deletes loads the drawing library. */

export const deleteCarouselFiles = (ctx: TenantContext, workspaceId: string, { pdf, slides }: CarouselFiles) => deleteFiles(ctx, workspaceId, [pdf, ...slides]);

/** Those of the posts a save took off the canvas, or of a whole plan that is deleted (`after` is null). Whether the switch is on or not, so no file outlives its post. */
export async function forgetCarouselFiles(
  ctx: TenantContext,
  { workspaceId, before, after }: { workspaceId: string; before: Pick<ContentPlan, "graph">; after: Pick<ContentPlan, "graph"> | null },
): Promise<void> {
  const left = new Set(after?.graph?.nodes.map((node) => node.id));
  await Promise.all((before.graph?.nodes ?? []).flatMap(({ id, carouselFiles }) => (carouselFiles && !left.has(id) ? [deleteCarouselFiles(ctx, workspaceId, carouselFiles)] : [])));
}

export async function deleteFiles(ctx: TenantContext, workspaceId: string, names: string[]): Promise<void> {
  await Promise.all(names.map((name) => deleteWorkspaceAsset(ctx.tenantId, workspaceId, name)));
}
