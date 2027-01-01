import { z } from "zod";
import { countAction } from "@/lib/plans/meter";
import { forTenant, isRateLimited } from "@/lib/tenant";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import { answer, carouselGate, refuse, refuseInput, type PostParams } from "./api";
import { drawn } from "./drawApi";
import { changeSlide, sameWords, withCovers } from "./edit";
import { CarouselWordsSchema } from "./types";
import { askForSlide, CAROUSEL_CHANGE_LIMIT, type AskRefusal } from "./vizzy/change";

/** "Ask Vizzy to change this slide" and "Suggest the crop" in the carousel editor. */

/** The longest thing to ask of one slide. */
const ASK_MAX = 1_000;
const AskSchema = z
  .object({
    /** As it is on screen, saved or not. */
    carousel: CarouselWordsSchema,
    /** The slide, by its id. */
    slide: z.string().min(1).max(40),
    what: z.enum(["words", "picture"]),
    /** What should change. Empty for a picture asks for the part that best shows what the slide says. */
    ask: z.string().trim().max(ASK_MAX).default(""),
  })
  .refine(({ what, ask }) => what === "picture" || ask, { message: "Say what should change.", path: ["ask"] });
const STATUS: Record<AskRefusal, number> = { no_slide: 409, which_screenshot: 422, no_screenshots: 422, phone_shows_all: 422, screenshot_too_long: 422, nothing_to_show: 422, screenshots_unread: 503, write_failed: 502 };

/** One slide, changed as somebody asked. It's handed back for the editor to show, and nothing is saved here. Counted once it's different, and a crop that is only a guess is free. */
export async function askFromRequest(req: Request, params: PostParams): Promise<Response> {
  const gate = await carouselGate(req, params);
  if (!gate.ok) return gate.response;
  const { ctx, post } = gate;
  const sent = AskSchema.safeParse(await req.json().catch(() => null));
  if (!sent.success) return refuseInput(sent.error);
  const { carousel, ...asked } = sent.data;
  const [workspace, plan] = await Promise.all([forTenant(ctx).workspaces.getById(post.workspaceId), getContentPlan(ctx, post.workspaceId, post.planId)]);
  const node = plan?.graph.nodes.find((n) => n.id === post.nodeId);
  if (!workspace || !plan || !node) return refuse("not_found", 404);
  if (node.channel !== "linkedin") return refuse("not_linkedin", 409);
  if (await isRateLimited(`tenant:${ctx.tenantId}`, CAROUSEL_CHANGE_LIMIT)) return refuse("rate_limited", 429);
  return drawn(async () => {
    const made = await askForSlide(ctx, { workspace, plan, node }, { words: carousel, ...asked });
    if (!made.ok) return refuse(made.error, STATUS[made.error]);
    const { slide, covers, guessed, unseen, off, skills } = made;
    if (sameWords(withCovers(changeSlide(carousel, asked.slide, () => slide), covers), carousel)) return answer({ same: true });
    if (!guessed) await countAction(ctx, "carousel_change").catch(() => undefined);
    return answer({ slide, covers, guessed, unseen, off, skills });
  });
}
