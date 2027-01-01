import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage } from "@/lib/plans/meter";
import { indexPlanAfterSave } from "@/lib/search/writeThrough";
import type { RateLimitConfig } from "@/lib/tenant/rateLimit";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { getContentPlan, saveCarousel } from "@/lib/tenant/workspaceContent";
import type { BrandAsset } from "@/lib/types/brandAsset";
import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import type { Workspace } from "@/lib/types/workspace";
import { loadSlideBrand } from "../brand";
import { unfinished, type LeftToDo } from "../checks";
import { withCovers, wordsOf } from "../edit";
import { deleteCarouselFiles } from "../keptFiles";
import type { SlideBrand } from "../layout";
import { brandPictures } from "../pictures";
import { carouselOf, cutsOn, wordsOn, type Carousel, type CarouselSlide, type CarouselWords, type Cover } from "../types";
import { chooseCuts, peopleIn, phoneShows, type CropDeps, type Screen } from "./crops";
import { fitted } from "./fit";
import { lookOver } from "./look";
import { withCuts } from "./put";
import { mapOf } from "./screenMap";
import { gatherSources, openScreen, type SourceDeps } from "./sources";
import { writeStory, type StorySlide } from "./story";

/**
 * Vizzy makes a post's carousel: the words from the post (story.ts), saved; then what each slide
 * shows (crops.ts), saved; then a look at each slide as it's drawn (look.ts), saved when it put
 * something right. A draft that stops halfway is kept as far as it got, for a person to finish. It
 * only ever writes slides: it never approves, schedules or posts, and it never writes over a change
 * somebody made while it worked.
 */

/** Whole carousels by one brand: each several model calls, and about eight slides to draw. */
export const CAROUSEL_DRAFT_LIMIT: RateLimitConfig = { prefix: "carousel_vizzy_draft", burstLimit: 3, hourlyLimit: 12 };

export type PostRef = { workspaceId: string; planId: string; nodeId: string };

export interface DraftDeps extends SourceDeps {
  db?: FirestoreLike;
  brand?: typeof loadSlideBrand;
  pictures?: typeof brandPictures;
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
  /** Slides that show all of a screenshot, by their numbers: it couldn't be looked at, or no part of it would do. */
  whole: number[];
  /** Slides Vizzy changed after it looked at them, by their numbers. */
  fixed: number[];
  /** `none`: the brand has no screenshots. `unread`: they couldn't be read just now. */
  screens: "used" | "none" | "unread";
  /** Somebody changed it while Vizzy worked on, so it stays as they have it. */
  stopped?: true;
}

export type DraftResult = { ok: true; value: Drafted } | { ok: false; error: Refusal };

/** Vizzy waits 170 seconds for this (content_client.py). Looking at the slides stops well before that. */
const FINISH_WITHIN_MS = 130_000;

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
  const clock = deps.now ?? Date.now;
  const started = clock();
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
  const now = new Date(clock());
  const created = !node.carousel?.slides.length;
  const made = created && (await learnedFor(ctx, "carousel_write", { promptId: "carousel.write_story", by: "vizzy" }, { now }).catch(() => null))?.stamp;
  if (made) await countMade(ctx, "carousel_write", made, { type: "content_piece", db: deps.db, now }).catch(() => undefined);

  let kept: { plan: ContentPlan; carousel: Carousel } = words;
  let guessed: number[] = [];
  let whole = plain.slides.flatMap((slide, i) => (choosesPart(slide) && cutsOn(slide).length ? [i + 1] : []));
  let fixed: number[] = [];
  /** Keeps what Vizzy made of them since. False when somebody has changed them or taken the post away: theirs stays. */
  const keep = async (next: CarouselWords): Promise<boolean> => {
    const saved = await keepSlides(ctx, post, next, kept.carousel.version, deps.db);
    if (saved.ok) kept = saved;
    return saved.ok;
  };
  const model = { ask: deps.ask, region: ctx.region };
  const crops = aiUsage(ctx, "carousel_crops", { db: deps.db, tenant });
  const finish = async (): Promise<boolean> => {
    const [screens, brand] = await Promise.all([openAll(ctx, story.slides, deps, assets), (deps.brand ?? loadSlideBrand)(ctx, tenant, first.slides.flatMap(wordsOn))]);
    if (screens.size) {
      const shown = await showScreens({ words: plain, story: story.slides, screens, brand }, { ...model, usage: crops });
      if (!(await keep(shown.words))) return false;
      ({ guessed, whole } = shown);
    }
    const before = wordsOf(kept.carousel);
    const looked = await lookOver({ words: before, brand, open: (deps.pictures ?? brandPictures)(ctx), screens, facts }, { ...model, usage: { words: writing.usage, crops }, until: started + FINISH_WITHIN_MS, now: clock });
    if (!looked.fixed.length) return true;
    if (!(await keep(looked.words))) return false;
    fixed = looked.fixed;
    const showsTheSame = (number: number) => cutsOn(looked.words.slides[number - 1]!).every((cut, i) => cut === cutsOn(before.slides[number - 1]!)[i]);
    [guessed, whole] = [guessed.filter(showsTheSame), whole.filter(showsTheSame)];
    return true;
  };
  const mine = await finish().catch((err) => {
    // What is kept so far is a carousel already. A person can finish it.
    console.error("[carousel] Vizzy couldn't finish its slides:", err);
    return true;
  });
  return {
    ok: true,
    value: { ...kept, created, left: unfinished(kept.carousel), leftOut: story.leftOut, guessed, whole, fixed, screens: unread ? "unread" : assets.length ? "used" : "none", ...(mine ? {} : { stopped: true }) },
  };
}

/** A phone shows its screen as it is. Of anything else a slide shows a part. */
const choosesPart = (slide: CarouselSlide): slide is Extract<CarouselSlide, { kind: "cover" | "screens" }> => slide.kind === "cover" || slide.kind === "screens";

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
async function showScreens({ words, story, screens, brand }: { words: CarouselWords; story: readonly StorySlide[]; screens: ReadonlyMap<string, Screen>; brand: SlideBrand }, deps: CropDeps): Promise<{ words: CarouselWords; guessed: number[]; whole: number[] }> {
  const [guessed, whole]: [number[], number[]] = [[], []];
  const chosen = await Promise.all(
    words.slides.map(async (slide, i) => {
      const open = story[i]!.screens.flatMap((id) => screens.get(id) ?? []);
      if (!open.length) return null;
      if (slide.kind === "phone") return phoneShows(open[0]!);
      return choosesPart(slide) ? chooseCuts(slide, open, deps) : null;
    }),
  );
  const slides = words.slides.map((slide, i) => {
    const shown = chosen[i];
    if (!shown) {
      if (choosesPart(slide) && cutsOn(slide).length) whole.push(i + 1);
      return slide;
    }
    if (shown.guessed) guessed.push(i + 1);
    return fitted(withCuts(slide, shown.cuts), { number: i + 1, of: words.slides.length }, brand, screens);
  });
  return { words: withCovers({ ...words, slides }, chosen.flatMap((each) => each?.covers ?? [])), guessed, whole };
}

/** Every screenshot a slide shows all of, with somebody's details on it covered. */
function detailsOn(slides: readonly StorySlide[], assets: readonly BrandAsset[]): Cover[] {
  const shown = new Set(slides.flatMap(({ screens }) => screens));
  return assets.flatMap((asset) => {
    const map = shown.has(asset.id) && mapOf(asset);
    return map ? peopleIn({ x: 0, y: 0, width: Infinity, height: Infinity }, { map, madeUp: asset.madeUp ?? false }).map(({ area }) => ({ picture: asset.id, ...area })) : [];
  });
}
