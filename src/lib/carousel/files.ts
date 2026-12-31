import sharp from "sharp";
import type { TenantContext } from "@/lib/tenant/types";
import { deleteWorkspaceAsset, storeWorkspaceImage, storeWorkspacePdf } from "@/lib/workspace/assetStore";
import type { Picture } from "./crop";
import { paintSlide } from "./draw/paint";
import { inTurn } from "./draw/queue";
import { layOut, type SlideBrand } from "./layout";
import { carouselPdf, linesOn, type PdfPage } from "./pdf";
import { SLIDE_SIZE, type Carousel } from "./types";

/** What a carousel is posted and downloaded as, by the names its files have in the workspace's private storage. */
export interface CarouselFiles {
  /** The version of the carousel they show. */
  version: number;
  pdf: string;
  /** Each slide as a PNG, in order. */
  slides: string[];
}

export interface DrawnSlide {
  png: Buffer;
  page: PdfPage;
  /** Characters no font could draw, and pictures that are gone. */
  missing: string[];
  gone: string[];
}

/** One slide of a carousel, drawn when its turn comes. Throws DrawingBusyError when too many are waiting. */
export async function drawSlide(carousel: Carousel, index: number, brand: SlideBrand, pictures: ReadonlyMap<string, Picture>): Promise<DrawnSlide> {
  const slide = carousel.slides[index]!;
  const { slide: marks, missing, gone } = layOut(slide, { number: index + 1, of: carousel.slides.length }, brand, pictures);
  return inTurn(async () => {
    const png = await paintSlide(marks, brand.fonts);
    // Every pixel keeps its own colour: halved, as JPEGs usually have it, small coloured words smear.
    const { data, info } = await sharp(png).jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toBuffer({ resolveWithObject: true });
    return { png, page: { ...SLIDE_SIZE, jpeg: { data, width: info.width, height: info.height }, lines: linesOn(marks, brand.fonts, slide.alt) }, missing, gone };
  });
}

/** Draws every slide and keeps the files. All of them, or none: null when one couldn't be kept. */
export async function makeCarouselFiles(
  { ctx, workspaceId, language }: { ctx: TenantContext; workspaceId: string; language?: string },
  carousel: Carousel,
  brand: SlideBrand,
  pictures: ReadonlyMap<string, Picture>,
): Promise<CarouselFiles | null> {
  const kept: string[] = [];
  const keep = (stored: Awaited<ReturnType<typeof storeWorkspacePdf>>) => {
    if (!stored.ok) throw new NotKept(stored.reason);
    kept.push(stored.filename);
    return stored.filename;
  };
  try {
    const pages: PdfPage[] = [];
    for (const index of carousel.slides.keys()) {
      const { png, page } = await drawSlide(carousel, index, brand, pictures);
      keep(await storeWorkspaceImage(ctx.tenantId, workspaceId, png, "image/png"));
      pages.push(page);
    }
    const slides = [...kept];
    const pdf = keep(await storeWorkspacePdf(ctx.tenantId, workspaceId, carouselPdf(carousel.title, pages, language)));
    return { version: carousel.version, pdf, slides };
  } catch (err) {
    await deleteFiles(ctx, workspaceId, kept);
    if (!(err instanceof NotKept)) throw err;
    console.error("[carousel] couldn't keep its files:", err.message);
    return null;
  }
}
class NotKept extends Error {}

export const deleteCarouselFiles = (ctx: TenantContext, workspaceId: string, { pdf, slides }: CarouselFiles) => deleteFiles(ctx, workspaceId, [pdf, ...slides]);

async function deleteFiles(ctx: TenantContext, workspaceId: string, names: string[]): Promise<void> {
  await Promise.all(names.map((name) => deleteWorkspaceAsset(ctx.tenantId, workspaceId, name)));
}
