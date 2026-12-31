import { z } from "zod";
import { answer, carouselGate, refuse, refuseInput, type PostParams } from "./api";
import { DrawingBusyError } from "./draw/queue";
import { FontTooDetailedError } from "./draw/wordShapes";
import { PicturesGoneError } from "./files";
import { filesOf } from "./filesOf";
import { previewCarousel } from "./preview";
import { CAROUSEL_LIMITS, CarouselWordsSchema } from "./types";

/** The two APIs of the carousel editor that lay slides out: how they look while somebody writes, and the files. Apart from api.ts, so a save doesn't load the drawing library. */

/** What stands in the way of a slide, as an answer the editor can explain. */
async function drawn(make: () => Promise<Response>): Promise<Response> {
  try {
    return await make();
  } catch (err) {
    if (err instanceof DrawingBusyError) return refuse("busy", 429);
    if (err instanceof FontTooDetailedError) return refuse("font_too_detailed", 409);
    if (err instanceof PicturesGoneError) return refuse("pictures_gone", 409, { slides: err.slides });
    throw err;
  }
}

const PreviewSchema = z.object({ carousel: CarouselWordsSchema, /** The ids of the slides to look at. All of them when left out. */ only: z.array(z.string().max(40)).max(CAROUSEL_LIMITS.slides).optional() });

/** How slides look, from words that needn't be saved. */
export async function previewFromRequest(req: Request, params: PostParams): Promise<Response> {
  const gate = await carouselGate(req, params);
  if (!gate.ok) return gate.response;
  const sent = PreviewSchema.safeParse(await req.json().catch(() => null));
  if (!sent.success) return refuseInput(sent.error);
  return drawn(async () => answer(await previewCarousel(gate.ctx, sent.data.carousel, sent.data.only)));
}

const FilesSchema = z.object({ /** The saved version to draw. */ version: z.number().int().min(1) });
const STATUS = { not_found: 404, not_linkedin: 409, no_slides: 409, unfinished: 409, changed: 409, not_kept: 502 } as const;

/** The PDF and the pictures of a saved carousel, by their names in the workspace's private storage. */
export async function filesFromRequest(req: Request, params: PostParams): Promise<Response> {
  const gate = await carouselGate(req, params);
  if (!gate.ok) return gate.response;
  const sent = FilesSchema.safeParse(await req.json().catch(() => null));
  if (!sent.success) return refuseInput(sent.error);
  return drawn(async () => {
    const made = await filesOf(gate.ctx, gate.post, sent.data.version);
    if (!made.ok) return refuse(made.error, STATUS[made.error], made.error === "changed" ? { carousel: made.carousel } : made.error === "unfinished" ? { ...made.left } : {});
    return answer({ pdf: made.files.pdf, slides: made.files.slides });
  });
}
