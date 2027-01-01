import { z } from "zod";
import { mayMakeCarousels } from "@/lib/carousel/access";
import { isCarouselsEnabled } from "@/lib/carousel/flags";
import { carouselHref } from "@/lib/carousel/paths";
import { cutsOn, plainHeadline, wordsOn, type Carousel } from "@/lib/carousel/types";
import { CAROUSEL_CHANGE_LIMIT, changeCarousel, type ChangeDeps, type ChangeRefusal, type FollowedSkills, type SlideChange } from "@/lib/carousel/vizzy/change";
import { CAROUSEL_DRAFT_LIMIT, draftCarousel, type Refusal } from "@/lib/carousel/vizzy/draft";
import { DrawingBusyError } from "@/lib/carousel/draw/queue";
import { KINDS } from "@/lib/carousel/edit";
import { KIND_WORDS, saysLeft, VIZZY_WORDS as W } from "@/lib/carousel/words";
import { unfinished } from "@/lib/carousel/checks";
import { isContentChatAuthoringEnabled } from "@/lib/content/chatAuthoring";
import { forTenant, isRateLimited } from "@/lib/tenant";
import type { RateLimitConfig } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant/types";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import type { Workspace } from "@/lib/types/workspace";
import type { CanvasAuthorArgs, CanvasAuthorOutcome, CanvasCard, CanvasKind } from "../types";

/**
 * The `post_carousel` canvas kind (CAROUSELS_ENABLED, Work task 90): Vizzy makes the slides of one
 * LinkedIn post from the chat (`draft`, one Vizzy build), or changes one slide (`change`; writing or
 * choosing what it shows is 2 credits, a move or a delete is free). Both are kept as a draft on the
 * post. What a person approved or scheduled stays as it is, and Vizzy never approves, schedules or
 * posts. The brand comes from the signed token, so another brand's post is simply not found.
 */

const Id = z.string().trim().min(1).max(200);
const CarouselInput = z.object({
  scope: z.object({ kind: z.literal("post_carousel").optional(), workspaceId: Id, planId: Id, /** The post, when its plan has more than one on LinkedIn. */ nodeId: Id.nullish() }),
  mode: z.enum(["draft", "change"]),
  /** What the person asked for, in their words: untrusted, fenced where it's used. */
  ask: z.string().trim().max(1500).default(""),
  /** draft: the person asked to start again, and the slides there are go. */
  replace: z.boolean().optional(),
  what: z.enum(["words", "picture", "add", "remove", "move"]).optional(),
  /** The slide by its number, from 1. For `add`, the one the new slide comes after, and 0 puts it first. */
  slide: z.number().int().min(0).max(40).optional(),
  to: z.number().int().min(1).max(40).optional(),
  slideKind: z.enum(KINDS as [(typeof KINDS)[number], ...(typeof KINDS)[number][]]).optional(),
  /** A screenshot by its name in Brand. */
  screenshot: z.string().trim().max(200).optional(),
});
type Req = z.infer<typeof CarouselInput>;

export interface CarouselKindDeps extends ChangeDeps {
  draft?: typeof draftCarousel;
  change?: typeof changeCarousel;
  granted?: typeof mayMakeCarousels;
  limited?: (ctx: TenantContext, limit: RateLimitConfig) => Promise<boolean>;
}

const refused = (status: number, error: string, issues?: unknown[]): CanvasAuthorOutcome => ({ ok: false, status, error, ...(issues?.length ? { issues } : {}) });
const STATUS: Record<Refusal | ChangeRefusal, number> = {
  not_found: 404,
  not_linkedin: 409,
  post_locked: 409,
  no_post: 409,
  has_slides: 409,
  no_carousel: 409,
  no_slide: 409,
  only_slide: 409,
  too_many: 409,
  changed: 409,
  which_screenshot: 422,
  phone_shows_all: 422,
  screenshot_too_long: 422,
  nothing_to_show: 422,
  no_screenshots: 422,
  screenshots_unread: 503,
  write_failed: 502,
  too_big: 413,
};

/** What is asked of one slide, or what's missing from the request. */
function changeOf({ what, slide, to, ask, slideKind, screenshot }: Req): SlideChange | string {
  if (!what) return "what: words, picture, add, remove or move";
  if (slide === undefined) return "slide: the slide's number, from 1";
  if (what === "move") return to ? { what, slide, to } : "to: the number it should have";
  if (what === "remove") return { what, slide };
  if (!ask) return "ask: what should change, in the person's words";
  if (what === "add") return { what, after: slide, kind: slideKind ?? (screenshot ? "screens" : "words"), ask, screenshot };
  return what === "picture" ? { what, slide, ask, screenshot } : { what, slide, ask };
}

/** The carousel's card: its name, and what each slide says. */
function cardOf(ws: Pick<Workspace, "id" | "name">, planId: string, nodeId: string, { title, slides }: Carousel): CanvasCard {
  return {
    kind: "post_carousel",
    id: nodeId,
    title: title || W.noName,
    subtitle: ws.name,
    url: carouselHref(ws.id, planId, nodeId),
    stats: [{ label: W.slides, value: slides.length }],
    warnings: unfinished({ title, slides })?.slides.length ?? 0,
    note: W.cardNote,
    cta: "Open the carousel",
    outline: slides.map((slide, i) => ({ name: W.slide(i + 1, KIND_WORDS[slide.kind].name), says: plainHeadline(wordsOn(slide)[0] ?? "").slice(0, 120) || W.noWords, shown: true })),
  };
}

export async function authorPostCarousel({ ctx, input }: CanvasAuthorArgs, deps: CarouselKindDeps = {}): Promise<CanvasAuthorOutcome> {
  if (!isCarouselsEnabled() || !isContentChatAuthoringEnabled()) return refused(503, "unavailable");
  const parsed = CarouselInput.safeParse(input);
  if (!parsed.success) return refused(400, "invalid_input", parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`));
  const req = parsed.data;
  const change = req.mode === "change" ? changeOf(req) : null;
  if (typeof change === "string") return refused(400, "invalid_input", [change]);
  if (!(await (deps.granted ?? mayMakeCarousels)(ctx, deps.db))) return refused(403, "not_included");

  const { workspaceId, planId } = req.scope;
  const ws = await forTenant(ctx, deps.db).workspaces.getById(workspaceId);
  const plan = ws && !ws.archivedAt ? await getContentPlan(ctx, ws.id, planId, deps.db) : null;
  if (!ws || !plan || plan.status === "archived") return refused(404, "not_found");
  const posts = plan.graph.nodes.filter(({ channel }) => channel === "linkedin");
  const node = req.scope.nodeId ? plan.graph.nodes.find(({ id }) => id === req.scope.nodeId) : posts.length === 1 ? posts[0] : undefined;
  if (!node) return req.scope.nodeId ? refused(404, "not_found") : posts.length ? refused(422, "which_post", posts.slice(0, 20).map(({ id, role }) => `${id}: ${role}`)) : refused(409, "not_linkedin");
  if (await (deps.limited ?? ((c, l) => isRateLimited(`tenant:${c.tenantId}`, l, { db: deps.db })))(ctx, change ? CAROUSEL_CHANGE_LIMIT : CAROUSEL_DRAFT_LIMIT)) return refused(429, "rate_limited");

  const post = { workspace: ws, planId: plan.id, nodeId: node.id };
  try {
    return change ? await changed(ctx, post, change, deps) : await drafted(ctx, post, req, deps);
  } catch (err) {
    if (err instanceof DrawingBusyError) return refused(429, "busy");
    throw err;
  }
}

type Post = { workspace: Workspace; planId: string; nodeId: string };
const url = ({ workspace, planId, nodeId }: Post) => carouselHref(workspace.id, planId, nodeId);

/** Which of the brand's skills the words follow, from our record, or that they couldn't be checked. */
const skillsTold = (skills: FollowedSkills | null | undefined, slide?: number): string[] => (skills?.names.length ? [W.follows(skills.names, slide)] : skills?.unread ? [W.skillsUnread] : []);

async function drafted(ctx: TenantContext, post: Post, { ask, replace }: Req, deps: CarouselKindDeps): Promise<CanvasAuthorOutcome> {
  const made = await (deps.draft ?? draftCarousel)(ctx, { ...post, ask, replace }, deps);
  if (!made.ok) return refused(STATUS[made.error], made.error);
  const { carousel, created, guessed, bare, whole, unseen, leftOut, left, screens, skills, unlooked, stopped } = made.value;
  const count = carousel.slides.length;
  const summary = [
    created ? W.drafted(carousel.title, count) : W.again(carousel.title, count),
    ...(stopped ? [W.stopped[stopped]] : []),
    ...skillsTold(skills && { names: skills.used.map(({ name }) => name), unread: skills.unread }),
    ...(screens === "none" ? [W.noScreens] : screens === "unread" ? [W.unread] : []),
    ...(guessed.length ? [W.guessed(guessed)] : []),
    ...(bare.length ? [W.bare(bare)] : []),
    ...(whole.length ? [W.whole(whole)] : []),
    ...(unseen.length ? [W.unseen(unseen)] : []),
    ...(leftOut.length ? [W.leftOut(leftOut)] : []),
    ...(left ? [saysLeft(left)] : []),
    ...(unlooked && !stopped ? [W.unlooked] : []),
    ...(carousel.slides.some((slide) => cutsOn(slide).length) ? [W.check] : []),
  ].join(" ");
  // Its words count as made under their own kind (carousel_write), so the canvas counts nothing of its own.
  return { ok: true, id: post.nodeId, status: "draft", url: url(post), summary, warnings: [], card: cardOf(post.workspace, post.planId, post.nodeId, carousel), saved: created ? "none" : "rewritten" };
}

async function changed(ctx: TenantContext, post: Post, change: SlideChange, deps: CarouselKindDeps): Promise<CanvasAuthorOutcome> {
  const made = await (deps.change ?? changeCarousel)(ctx, { ...post, change }, deps);
  if (!made.ok) return refused(STATUS[made.error], made.error, made.titles);
  const { carousel, slide, guessed, unseen, off, skills, changed: any } = made.value;
  const done = { words: W.changed, picture: W.changed, add: W.added, move: W.moved, remove: W.removed }[change.what](slide);
  const pictured = any && (change.what === "picture" || (change.what === "add" && cutsOn(carousel.slides[slide - 1]!).length > 0));
  const summary = [any ? done : W.same(slide), ...(any ? skillsTold(skills, slide) : []), ...(off ? [W.off(off)] : []), ...(guessed ? [W.guessed([slide])] : []), ...(unseen ? [W.stillUnseen(slide)] : []), ...(pictured ? [W.check] : [])].join(" ");
  return { ok: true, id: post.nodeId, status: "draft", url: url(post), summary, warnings: [], card: cardOf(post.workspace, post.planId, post.nodeId, carousel), saved: any ? "rewritten" : "none" };
}

export const postCarouselCanvasKind: CanvasKind<"post_carousel"> = {
  kind: "post_carousel",
  label: "LinkedIn carousel",
  authorDraft: (args) => authorPostCarousel(args),
};
