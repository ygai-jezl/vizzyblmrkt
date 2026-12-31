import type { TenantContext } from "@/lib/tenant/types";
import type { ContentPlan } from "@/lib/types/contentPlan";
import { deleteWorkspaceAsset } from "@/lib/workspace/assetStore";
import type { CarouselFiles } from "./types";

/** Takes away the files a carousel no longer needs. Drawing them is in files.ts, so nothing that only deletes loads the drawing library. */

export const deleteCarouselFiles = (ctx: TenantContext, workspaceId: string, { pdf, slides }: CarouselFiles) => deleteFiles(ctx, workspaceId, [pdf, ...slides]);

type Posts = { graph: { nodes: readonly Pick<ContentPlan["graph"]["nodes"][number], "id" | "carouselFiles">[] } };

/** Those of the posts a save took off the canvas, or of a whole plan that is deleted (`after` is null). Whether the switch is on or not, so no file outlives its post. */
export async function forgetCarouselFiles(ctx: TenantContext, { workspaceId, before, after }: { workspaceId: string; before: Posts; after: Posts | null }): Promise<void> {
  const left = new Set(after?.graph?.nodes.map((node) => node.id));
  await Promise.all((before.graph?.nodes ?? []).flatMap(({ id, carouselFiles }) => (carouselFiles && !left.has(id) ? [deleteCarouselFiles(ctx, workspaceId, carouselFiles)] : [])));
}

/** Those of every post in a programme that is deleted. Its plans stay behind, but nobody can open one any more. */
export async function forgetWorkspaceCarouselFiles(ctx: TenantContext, workspaceId: string): Promise<void> {
  try {
    const { pageContentPlans } = await import("@/lib/tenant/workspaceContent");
    let after: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof pageContentPlans>> = await pageContentPlans(ctx, workspaceId, { after, limit: 100 });
      for (const plan of page.plans) await forgetCarouselFiles(ctx, { workspaceId, before: plan, after: null });
      after = page.next;
    } while (after);
  } catch (err) {
    console.error(`[carousel] couldn't delete the files of programme ${workspaceId}, which is gone:`, err);
  }
}

export async function deleteFiles(ctx: TenantContext, workspaceId: string, names: string[]): Promise<void> {
  await Promise.all(names.map((name) => deleteWorkspaceAsset(ctx.tenantId, workspaceId, name)));
}
