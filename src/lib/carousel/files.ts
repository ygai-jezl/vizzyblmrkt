import sharp from "sharp";
import type { TenantContext } from "@/lib/tenant/types";
import { deleteWorkspaceAsset, MAX_SCREENSHOT_BYTES, storeWorkspaceImage, storeWorkspacePdf } from "@/lib/workspace/assetStore";
import type { Picture } from "./crop";
import { paintSlide } from "./draw/paint";
import { inTurn } from "./draw/queue";
import { layOut, type SlideBrand } from "./layout";
import { carouselPdf, linesOn, type PdfPage } from "./pdf";
import { cutsOn, SLIDE_SIZE, type Carousel } from "./types";

/** What a carousel is posted and downloaded as, by the names its files have in the workspace's private storage. */
export interface CarouselFiles {
  /** The version of the carousel they show. */
  version: number;
  pdf: string;
  /** Each slide in order: a PNG, or a JPEG when its photos make the PNG too large to keep. */
  slides: string[];
}

/** Opens one of the brand's pictures by its id. Null when it's gone. */
export type OpenPicture = (id: string) => Promise<Picture | null>;

export interface DrawnSlide {
  png: Buffer;
  page: PdfPage;
  /** Characters no font could draw, and pictures that are gone. */
  missing: string[];
  gone: string[];
}

/** One slide of a carousel, drawn when its turn comes. Its pictures are opened only then, so the slides that wait take no memory. Throws DrawingBusyError when too many are waiting. */
export async function drawSlide(carousel: Carousel, index: number, brand: SlideBrand, open: OpenPicture): Promise<DrawnSlide> {
  const slide = carousel.slides[index]!;
  return inTurn(async () => {
    const pictures = new Map<string, Picture>();
    for (const { picture: id } of cutsOn(slide)) {
      const picture = pictures.get(id) ?? (await open(id));
      if (picture) pictures.set(id, picture);
    }
    const { slide: marks, missing, gone } = layOut(slide, { number: index + 1, of: carousel.slides.length }, brand, pictures);
    const png = await paintSlide(marks, brand.fonts);
    const alt = slide.alt || [...pictures.values()].flatMap(({ shows }) => (shows ? [shows.replace(/[.\s]*$/, ".")] : [])).join(" ");
    return { png, page: { ...SLIDE_SIZE, jpeg: await pageJpeg(png), lines: linesOn(marks, brand.fonts, alt) }, missing, gone };
  });
}

/** With the first of these every pixel keeps its own colour: halved, as JPEGs usually have it, small coloured words smear. The others are for grainy photos, where nobody can tell. */
const JPEGS = [
  { quality: 92, chromaSubsampling: "4:4:4" },
  { quality: 82, chromaSubsampling: "4:2:0" },
  { quality: 65, chromaSubsampling: "4:2:0" },
  { quality: 45, chromaSubsampling: "4:2:0" },
];
/** So that the longest carousel fits in the largest document we keep. A usual slide takes a tenth of it. */
const MOST_A_PAGE = 2_000_000;

async function pageJpeg(png: Buffer): Promise<PdfPage["jpeg"]> {
  let page!: PdfPage["jpeg"];
  for (const how of JPEGS) {
    const { data, info } = await sharp(png).jpeg(how).toBuffer({ resolveWithObject: true });
    page = { data, width: info.width, height: info.height };
    if (data.length <= MOST_A_PAGE) break;
  }
  return page;
}

/** Draws every slide and keeps the files. All of them, or none: null when one couldn't be kept. */
export async function makeCarouselFiles(
  { ctx, workspaceId }: { ctx: TenantContext; workspaceId: string },
  carousel: Carousel,
  brand: SlideBrand,
  open: OpenPicture,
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
      const { png, page } = await drawSlide(carousel, index, brand, open);
      const small = png.length <= MAX_SCREENSHOT_BYTES;
      keep(await storeWorkspaceImage(ctx.tenantId, workspaceId, small ? png : Buffer.from(page.jpeg.data), small ? "image/png" : "image/jpeg"));
      pages.push(page);
    }
    const slides = [...kept];
    const pdf = keep(await storeWorkspacePdf(ctx.tenantId, workspaceId, carouselPdf(carousel.title, pages, brand.language)));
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
