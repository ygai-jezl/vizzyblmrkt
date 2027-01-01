import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage } from "@/lib/plans/meter";
import { indexPlanAfterSave } from "@/lib/search/writeThrough";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { getContentPlan, saveCarousel } from "@/lib/tenant/workspaceContent";
import type { BrandAsset } from "@/lib/types/brandAsset";
import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import type { Workspace } from "@/lib/types/workspace";
import { loadSlideBrand } from "../brand";
import { unfinished, type LeftToDo } from "../checks";
import { coverPicture, coversOf } from "../edit";
import { deleteCarouselFiles } from "../keptFiles";
import type { SlideBrand } from "../layout";
import { carouselOf, wordsOn, type Carousel, type CarouselSlide, type CarouselWords, type Cover } from "../types";
import { chooseCuts, held, peopleIn, phoneShows, unionOf, type Chosen, type CropDeps, type Screen } from "./crops";
import { fitted } from "./fit";
import { mapOf } from "./screenMap";
import { gatherSources, openScreen, type SourceDeps } from "./sources";
import { writeStory, type StorySlide } from "./story";

/**
 * Vizzy makes a post's carousel: the words from the post (story.ts), saved; then what each slide
 * shows (crops.ts), saved. A draft that stops halfway is kept as far as it got, for a person to
 * finish. It only ever writes slides: it never approves, schedules or posts, and it never writes
 * over a change somebody made while it worked.
 */

export type PostRef = { workspaceId: string; planId: string; nodeId: string };

export interface DraftDeps extends SourceDeps {
  db?: FirestoreLike;
  brand?: typeof loadSlideBrand;
  now?: () => number;
}

export type Refusal =
  | "not_found"
  | "not_linkedin"
  /** A person has approved it, or it's on its way out. */
  | "post_locked"
  /** The post has no words yet. */
  | "no_post"
  /** It has slides already, and nobody said to start again. */
  | "has_slides"
  /** The model didn't answer, or nothing of it held. Nothing was saved. */
  | "write_failed"
  /** Somebody changed it meanwhile. Theirs stays. */
  | "changed"
  | "too_big";

export interface Drafted {
  plan: ContentPlan;
  carousel: Carousel;
  /** It had none before. */
  created: boolean;
  /** What a person has to finish before it can go out. */
  left: LeftToDo | null;
  /** Figures Vizzy wanted to say that nobody had given it. */
  leftOut: string[];
  /** Slides whose crop is only the largest part that fits, by their numbers. */
  guessed: number[];
  /** `none`: the brand has no screenshots. `unread`: they couldn't be read just now. */
  screens: "used" | "none" | "unread";
  /** Somebody changed it while the pictures were being chosen, so it stays as they have it. */
  stopped?: true;
}

export type DraftResult = { ok: true; value: Drafted } | { ok: false; error: Refusal };

/** A post that may have its slides changed from the chat. What a person approved, or has sent on its way, is theirs. */
export function lockedFor(node: Pick<ContentNode, "channel" | "status" | "distributionStatus" | "scheduledAt">): Refusal | null {
  if (node.channel !== "linkedin") return "not_linkedin";
  return node.status === "approved" || node.distributionStatus || node.scheduledAt ? "post_locked" : null;
}

/** Keeps the slides as the post's next version, and the search index and the files that showed the old ones in step. */
export async function keepSlides(ctx: TenantContext, post: PostRef, words: CarouselWords, base: number, db?: FirestoreLike): Promise<{ ok: true; plan: ContentPlan; carousel: Carousel } | { ok: false; error: "changed" | "too_big" | "not_found" | "not_linkedin" }> {
  const saved = await saveCarousel(ctx, post, words, base, db);
  if (!saved.ok) return { ok: false, error: saved.error };
  indexPlanAfterSave(ctx, saved.plan);
  if (saved.old) await deleteCarouselFiles(ctx, post.workspaceId, saved.old);
  return saved;
}

export async function draftCarousel(ctx: TenantContext, { workspace, planId, nodeId, ask, replace }: { workspace: Pick<Workspace, "id" | "brandVoice" | "audience">; planId: string; nodeId: string; ask: string; replace?: boolean }, deps: DraftDeps = {}): Promise<DraftResult> {
  const post: PostRef = { workspaceId: workspace.id, planId, nodeId };
  const plan = await getContentPlan(ctx, workspace.id, planId, deps.db);
  const node = plan && plan.status !== "archived" ? plan.graph.nodes.find((n) => n.id === nodeId) : undefined;
  if (!plan || !node) return { ok: false, error: "not_found" };
  const locked = lockedFor(node);
  if (locked) return { ok: false, error: locked };
  if (!node.body.trim()) return { ok: false, error: "no_post" };
  if (carouselOf(node) && !replace) return { ok: false, error: "has_slides" };

  const { tenant, facts, assets, unread } = await gatherSources(ctx, { workspace, plan, node }, ask, { look: true }, deps);
  const writing = { ask: deps.ask, usage: aiUsage(ctx, "carousel_write", { db: deps.db, tenant }), region: ctx.region };
  const story = await writeStory(facts, writing);
  if (!story) return { ok: false, error: "write_failed" };

  // The words first, each slide with all of its picture, so that whatever happens next there is something to work on.
  const plain: CarouselWords = { title: story.title, slides: story.slides.map((each) => wholePictures(each, assets)) };
  const first = withCovers(plain, detailsOn(story.slides, assets));
  const words = await keepSlides(ctx, post, first, node.carousel?.version ?? 0, deps.db);
  if (!words.ok) return { ok: false, error: words.error };
  const now = new Date(deps.now?.() ?? Date.now());
  const made = (await learnedFor(ctx, "carousel_write", { promptId: "carousel.write_story", by: "vizzy" }, { now }).catch(() => null))?.stamp;
  if (made) await countMade(ctx, "carousel_write", made, { type: "content_piece", db: deps.db, now }).catch(() => undefined);

  const done = (now: { plan: ContentPlan; carousel: Carousel }, guessed: number[], stopped?: true): DraftResult => ({
    ok: true,
    value: { ...now, created: !node.carousel?.slides.length, left: unfinished(now.carousel), leftOut: story.leftOut, guessed, screens: unread ? "unread" : assets.length ? "used" : "none", ...(stopped ? { stopped } : {}) },
  });
  if (!story.slides.some(({ screens }) => screens.length)) return done(words, []);

  const choose = async () => {
    const [screens, brand] = await Promise.all([openAll(ctx, story.slides, deps, assets), (deps.brand ?? loadSlideBrand)(ctx, tenant, first.slides.flatMap(wordsOn))]);
    return showScreens({ words: plain, story: story.slides, screens, brand }, { ask: deps.ask, usage: aiUsage(ctx, "carousel_crops", { db: deps.db, tenant }), region: ctx.region });
  };
  const shown = await choose().catch((err) => {
    console.error("[carousel] what its slides show couldn't be chosen:", err);
    return null;
  });
  if (!shown) return done(words, []);
  const saved = await keepSlides(ctx, post, shown.words, words.carousel.version, deps.db);
  // The words are kept, and somebody has changed them since or taken the post away: theirs stays.
  return saved.ok ? done(saved, shown.guessed) : done(words, shown.guessed, true);
}

/** A slide with all of each picture on it, until its crop is chosen. */
function wholePictures({ slide, screens }: StorySlide, assets: readonly { id: string; width?: number; height?: number }[]): CarouselSlide {
  const cuts = screens.flatMap((id) => {
    const { width, height } = assets.find((asset) => asset.id === id) ?? {};
    return width && height ? [{ picture: id, area: { x: 0, y: 0, width, height } }] : [];
  });
  if (slide.kind === "screens") return { ...slide, cuts };
  return (slide.kind === "cover" || slide.kind === "phone") && cuts[0] ? { ...slide, cut: cuts[0] } : slide;
}

async function openAll(ctx: TenantContext, slides: readonly StorySlide[], deps: SourceDeps, assets: Parameters<typeof openScreen>[1][]): Promise<Map<string, Screen>> {
  const wanted = new Set(slides.flatMap(({ screens }) => screens));
  const open = await Promise.all(
    assets.filter(({ id }) => wanted.has(id)).map((asset) =>
      openScreen(ctx, asset, deps).catch((err) => {
        console.error("[carousel] a screenshot couldn't be opened:", err);
        return null;
      }),
    ),
  );
  return new Map(open.flatMap((screen) => (screen ? [[screen.id, screen]] : [])));
}

/** Chooses what every slide shows, all at once, and covers somebody's details wherever they are still in a crop. */
async function showScreens({ words, story, screens, brand }: { words: CarouselWords; story: readonly StorySlide[]; screens: ReadonlyMap<string, Screen>; brand: SlideBrand }, deps: CropDeps): Promise<{ words: CarouselWords; guessed: number[] }> {
  const guessed: number[] = [];
  const chosen = await Promise.all(
    words.slides.map(async (slide, i) => {
      const open = story[i]!.screens.flatMap((id) => screens.get(id) ?? []);
      if (!open.length || slide.kind === "numbers" || slide.kind === "words" || slide.kind === "close") return null;
      if (slide.kind === "phone") return phoneShows(open[0]!);
      return chooseCuts(slide, open, deps);
    }),
  );
  const slides = words.slides.map((slide, i) => {
    const shown = chosen[i];
    if (!shown) return slide;
    if (shown.guessed) guessed.push(i + 1);
    return fitted(withCuts(slide, shown.cuts), { number: i + 1, of: words.slides.length }, brand, screens);
  });
  return { words: withCovers({ ...words, slides }, chosen.flatMap((each) => each?.covers ?? [])), guessed };
}

export function withCuts(slide: CarouselSlide, cuts: Chosen["cuts"]): CarouselSlide {
  if (slide.kind === "screens") return { ...slide, cuts };
  return slide.kind === "cover" || slide.kind === "phone" ? { ...slide, cut: cuts[0] } : slide;
}

/** Somebody's details, covered on every slide that shows their picture. With no room for one more, one cover goes over all of that picture's. */
export function withCovers(words: CarouselWords, covers: readonly Cover[]): CarouselWords {
  return covers.reduce((now, { picture, ...area }) => {
    const covered = coversOf(now, picture);
    if (covered.some((each) => held(area, each) === 1)) return now;
    const more = coverPicture(now, picture, [...covered, area]);
    return more === now ? coverPicture(now, picture, [unionOf([...covered, area])]) : more;
  }, words);
}

/** Every screenshot a slide shows all of, with somebody's details on it covered. */
function detailsOn(slides: readonly StorySlide[], assets: readonly BrandAsset[]): Cover[] {
  const shown = new Set(slides.flatMap(({ screens }) => screens));
  return assets.flatMap((asset) => {
    const map = shown.has(asset.id) && mapOf(asset);
    return map ? peopleIn({ x: 0, y: 0, width: Infinity, height: Infinity }, { map, madeUp: asset.madeUp ?? false }).map(({ area }) => ({ picture: asset.id, ...area })) : [];
  });
}
