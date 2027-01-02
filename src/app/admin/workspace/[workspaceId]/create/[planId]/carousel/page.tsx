import { notFound } from "next/navigation";
import { CarouselEditor } from "@/components/admin/carousel/CarouselEditor";
import { editorPicture } from "@/components/admin/carousel/pictures";
import { listBrandAssets } from "@/lib/admin/brandAssets";
import { requireAdminContext } from "@/lib/auth/session";
import { mayMakeCarousels } from "@/lib/carousel/access";
import { firstWords, wordsOf } from "@/lib/carousel/edit";
import { carouselOf } from "@/lib/carousel/types";
import { showOptions } from "@/lib/productScreens/access";
import { forTenant } from "@/lib/tenant";
import { getContentPlan } from "@/lib/tenant/workspaceContent";

export const dynamic = "force-dynamic";

/** The carousel of one LinkedIn post, to make by hand (CAROUSELS_ENABLED). `post` is the post on the workflow's canvas. */
export default async function CarouselPage({ params, searchParams }: { params: Promise<{ workspaceId: string; planId: string }>; searchParams: Promise<{ post?: string }> }) {
  const ctx = await requireAdminContext();
  if (!(await mayMakeCarousels(ctx))) notFound();
  const [{ workspaceId, planId }, { post }] = await Promise.all([params, searchParams]);
  if (!(await forTenant(ctx).workspaces.getById(workspaceId))) notFound();
  const plan = await getContentPlan(ctx, workspaceId, planId);
  const node = plan?.graph.nodes.find((n) => n.id === post && n.channel === "linkedin");
  if (!plan || !node) notFound();

  // The slides show their own pictures without these, so the editor opens and says so where they're chosen.
  const pictures = await Promise.all((["screenshot", "graphic"] as const).map((kind) => listBrandAssets(ctx, kind))).catch((err) => {
    console.error("[carousel] the brand's pictures can't be listed", err);
    return null;
  });
  const saved = carouselOf(node);
  return (
    <CarouselEditor
      workspaceId={workspaceId}
      planId={planId}
      nodeId={node.id}
      start={saved ? wordsOf(saved) : firstWords(plan.name, node.body)}
      saved={!!saved}
      version={node.carousel?.version ?? 0}
      approved={node.status === "approved"}
      body={node.body}
      pictures={pictures && pictures.flat().map(editorPicture)}
      show={await showOptions(ctx)}
    />
  );
}
