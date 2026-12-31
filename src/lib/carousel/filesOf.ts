import { createHash } from "node:crypto";
import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { getContentPlan, keepCarouselFiles } from "@/lib/tenant/workspaceContent";
import { loadSlideBrand } from "./brand";
import { unfinished, type LeftToDo } from "./checks";
import { lookInTurn } from "./draw/queue";
import { makeCarouselFiles, PicturesGoneError } from "./files";
import { deleteCarouselFiles } from "./keptFiles";
import type { SlideBrand } from "./layout";
import { brandPictures, measuredPictures } from "./pictures";
import { lookAt, type SlidePreview } from "./preview";
import { carouselOf, wordsOn, type Carousel, type CarouselFiles, type CarouselWords } from "./types";

export type FilesMade =
  | { ok: true; files: CarouselFiles }
  /** `not_kept`: the storage didn't take them. */
  | { ok: false; error: "not_found" | "not_linkedin" | "no_slides" | "not_kept" }
  /** Something is left to do on it, so nothing half done goes out. */
  | { ok: false; error: "unfinished"; left: LeftToDo }
  /** Somebody has changed it since `version`: theirs. */
  | { ok: false; error: "changed"; carousel: Carousel | null };

/**
 * The files of a post's carousel, as a PDF and a picture of each slide. Drawing them takes a second
 * or two a slide, so they are kept, and made again only when they would come out different: another
 * word, or another font, colour or logo in Brand. `version` is the one whoever asks has read. Throws
 * PicturesGoneError when a slide's picture is gone, so no file ever lacks one.
 */
export async function filesOf(ctx: TenantContext, post: { workspaceId: string; planId: string; nodeId: string }, version: number): Promise<FilesMade> {
  const node = await nodeOf(ctx, post);
  if (!node) return { ok: false, error: "not_found" };
  if (node.channel !== "linkedin") return { ok: false, error: "not_linkedin" };
  if ((node.carousel?.version ?? 0) !== version) return { ok: false, error: "changed", carousel: node.carousel ?? null };
  const carousel = carouselOf(node);
  if (!carousel) return { ok: false, error: "no_slides" };
  const left = unfinished(carousel);
  if (left) return { ok: false, error: "unfinished", left };

  const brand = await loadSlideBrand(ctx, await getTenantById(ctx.tenantId), carousel.slides.flatMap(wordsOn));
  const looks = await lookInTurn(() => lookAt(carousel, brand, measuredPictures(ctx)));
  const gone = looks.flatMap((look, i) => (look.gone.length ? [i + 1] : []));
  if (gone.length) throw new PicturesGoneError(gone);
  const key = keyOf(carousel, brand, looks);
  if (node.carouselFiles?.key === key) return { ok: true, files: node.carouselFiles };

  const made = await makeCarouselFiles({ ctx, workspaceId: post.workspaceId }, carousel, brand, brandPictures(ctx));
  if (!made) return { ok: false, error: "not_kept" };
  return keep(ctx, post, { key, ...made }, version);
}

/** Keeps new files on the post and deletes the ones nobody needs: the old ones, or the new ones when they can't be kept. */
async function keep(ctx: TenantContext, post: Parameters<typeof filesOf>[1], files: CarouselFiles, version: number): Promise<FilesMade> {
  const drop = (spare: CarouselFiles) => deleteCarouselFiles(ctx, post.workspaceId, spare);
  let kept: Awaited<ReturnType<typeof keepCarouselFiles>> = null;
  try {
    kept = await keepCarouselFiles(ctx, post, files, version);
  } catch (err) {
    console.error("[carousel] couldn't keep its files on the post:", err);
  }
  if (kept) {
    if (kept.spare) await drop(kept.spare);
    return { ok: true, files: kept.files };
  }
  const now = await nodeOf(ctx, post);
  // They were kept, and only the answer was lost.
  if (now?.carouselFiles?.pdf === files.pdf) return { ok: true, files };
  await drop(files);
  return now?.carousel?.version === version ? { ok: false, error: "not_kept" } : { ok: false, error: "changed", carousel: now?.carousel ?? null };
}

const nodeOf = async (ctx: TenantContext, { workspaceId, planId, nodeId }: Parameters<typeof filesOf>[1]) =>
  (await getContentPlan(ctx, workspaceId, planId))?.graph.nodes.find((node) => node.id === nodeId) ?? null;

/** Everything the files show: the slides as they look, the words behind them, and the logo itself, which a look only names. */
function keyOf({ title, slides }: CarouselWords, { language, logos }: SlideBrand, looks: SlidePreview[]): string {
  const hash = createHash("sha256").update(JSON.stringify({ title, language, slides, looks: looks.map(({ view, alt }) => ({ view, alt })) }));
  for (const logo of [logos.dark, logos.light]) hash.update(logo?.image ?? "none");
  return hash.digest("hex").slice(0, 32);
}
