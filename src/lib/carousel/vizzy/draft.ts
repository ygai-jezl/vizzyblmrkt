import { countingTokens, keptSkills } from "@/lib/brandSkills/writers/forPieces";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage } from "@/lib/plans/meter";
import { indexPlanAfterSave } from "@/lib/search/writeThrough";
import type { RateLimitConfig } from "@/lib/tenant/rateLimit";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { getContentPlan, saveCarousel } from "@/lib/tenant/workspaceContent";
import type { BrandAsset } from "@/lib/types/brandAsset";
import type { CarouselSkills } from "@/lib/types/brandSkill";
import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import type { Workspace } from "@/lib/types/workspace";
import { loadSlideBrand } from "../brand";
import { unfinished, type LeftToDo } from "../checks";
import { asKind, withCovers, wordsOf } from "../edit";
import { deleteCarouselFiles } from "../keptFiles";
import type { SlideBrand } from "../layout";
import { brandPictures } from "../pictures";
import { carouselOf, cutsOn, wordsOn, type Carousel, type CarouselSlide, type CarouselWords, type Cover, type Cut } from "../types";
import { chooseCuts, phoneShows, type CropDeps, type Screen } from "./crops";
import { fitted } from "./fit";
import { lookOver } from "./look";
import { detailsIn } from "./parts";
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
  /** Slides that show all of a screenshot, by their numbers, since no part of it would do. Somebody's details on it are covered. */
  whole: number[];
  /** Slides with a screenshot that couldn't be looked at, by their numbers: all of it shows, and nobody knows who is on it. */
  unseen: number[];
  /** Slides left without a picture, by their numbers: no part of the screenshot showed what they say. */
  bare: number[];
  /** Slides Vizzy changed after it looked at them, by their numbers. */
  fixed: number[];
  /** `none`: the brand has no screenshots. `unread`: they couldn't be read just now. */
  screens: "used" | "none" | "unread";
  /** The brand's skills its words follow, as the post keeps them. Null where writers don't follow skills. */
  skills: CarouselSkills | null;
  /** Vizzy never saw the slides as they came out, so a person is all there is to look. */
  unlooked?: true;
  /** Why it stopped before it was done: somebody changed the slides or approved the post meanwhile, so it stays as they have it, or there was no room for more. */
  stopped?: "changed" | "post_locked" | "too_big";
}

export type DraftResult = { ok: true; value: Drafted } | { ok: false; error: Refusal };

/** Vizzy waits 170 seconds for this (content_client.py). Looking at the slides stops well before that. */
const FINISH_WITHIN_MS = 130_000;

/** A post that may have its slides changed from the chat. What a person approved, or has sent on its way, is theirs. */
export function lockedFor(node: Pick<ContentNode, "channel" | "status" | "distributionStatus" | "scheduledAt">): Refusal | null {
  if (node.channel !== "linkedin") return "not_linkedin";
  return node.status === "approved" || node.distributionStatus || node.scheduledAt ? "post_locked" : null;
}

/** Keeps the slides as the post's next version, and the search index and the files that showed the old ones in step. Not once somebody has approved the post. `skills` with a whole new carousel: what its words follow. */
export async function keepSlides(ctx: TenantContext, post: PostRef, words: CarouselWords, base: number, db?: FirestoreLike, skills?: CarouselSkills | null): Promise<{ ok: true; plan: ContentPlan; carousel: Carousel } | { ok: false; error: "changed" | "too_big" | "not_found" | "not_linkedin" | "post_locked" }> {
  const saved = await saveCarousel(ctx, post, words, base, db, { unless: (stored) => lockedFor(stored) !== null, skills });
  if (!saved.ok) return { ok: false, error: saved.error === "locked" ? "post_locked" : saved.error };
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

  const { tenant, facts, assets, unread, skills: follows } = await gatherSources(ctx, { workspace, plan, node }, ask, { look: true, skillsFor: ask }, deps);
  const counting = countingTokens(aiUsage(ctx, "carousel_write", { db: deps.db, tenant }));
  const writing = { ask: deps.ask, usage: counting.usage, region: ctx.region };
  const from = clock();
  const story = await writeStory(facts, writing);
  if (!story) return { ok: false, error: "write_failed" };
  const skills = follows && { ...(await keptSkills(ctx, follows, { job: "posts", ms: clock() - from, tokens: counting.tokens() }, { db: deps.db })), ask: ask.slice(0, 1_500) };

  // The words first, each slide with all of its picture, so that whatever happens next there is something to work on.
  // What is covered stays covered, also on pictures this story doesn't show: somebody may have done it by hand, and may show them again.
  const covers = node.carousel?.covers ?? [];
  const plain: CarouselWords = { title: story.title, slides: story.slides.map((each) => wholePictures(each, assets)), ...(covers.length ? { covers } : {}) };
  const first = withCovers(plain, detailsOn(story.slides, assets));
  const words = await keepSlides(ctx, post, first, node.carousel?.version ?? 0, deps.db, skills);
  if (!words.ok) return { ok: false, error: words.error };
  const now = new Date(clock());
  const created = !node.carousel?.slides.length;
  const made = created && (await learnedFor(ctx, "carousel_write", { promptId: "carousel.write_story", by: "vizzy" }, { now }).catch(() => null))?.stamp;
  if (made) await countMade(ctx, "carousel_write", made, { type: "content_piece", db: deps.db, now }).catch(() => undefined);

  let kept: { plan: ContentPlan; carousel: Carousel } = words;
  let guessed: number[] = [];
  let { whole, unseen } = wholeOn(plain.slides, assets);
  let fixed: number[] = [];
  let seen = false;
  const end: { why?: Exclude<Awaited<ReturnType<typeof keepSlides>>, { ok: true }>["error"] } = {};
  /** Keeps what Vizzy made of them since. False when it can't, as when somebody has changed them: theirs stays. */
  const keep = async (next: CarouselWords): Promise<boolean> => {
    const saved = await keepSlides(ctx, post, next, kept.carousel.version, deps.db);
    if (saved.ok) kept = saved;
    else end.why = saved.error;
    return saved.ok;
  };
  const model = { ask: deps.ask, region: ctx.region };
  const crops = aiUsage(ctx, "carousel_crops", { db: deps.db, tenant });
  const finish = async (): Promise<void> => {
    const [screens, brand] = await Promise.all([openAll(ctx, story.slides, deps, assets), (deps.brand ?? loadSlideBrand)(ctx, tenant, first.slides.flatMap(wordsOn))]);
    if (screens.size) {
      const shown = await showScreens({ words: plain, story: story.slides, screens, assets, brand }, { ...model, usage: crops });
      if (!(await keep(shown.words))) return;
      ({ guessed, whole, unseen } = shown);
    }
    const before = wordsOf(kept.carousel);
    const looked = await lookOver({ words: before, brand, open: (deps.pictures ?? brandPictures)(ctx), screens, facts }, { ...model, usage: { words: writing.usage, crops }, until: started + FINISH_WITHIN_MS, now: clock });
    ({ seen } = looked);
    if (!looked.fixed.length || !(await keep(looked.words))) return;
    fixed = looked.fixed;
    const showsTheSame = (number: number) => {
      const [now, then] = [looked.words, before].map(({ slides }) => cutsOn(slides[number - 1]!)) as [Cut[], Cut[]];
      return now.length === then.length && now.every((cut, i) => cut === then[i]);
    };
    [guessed, whole] = [guessed.filter(showsTheSame), whole.filter(showsTheSame)];
  };
  // What is kept so far is a carousel already. A person can finish it.
  await finish().catch((err) => console.error("[carousel] Vizzy couldn't finish its slides:", err));
  const bare = story.slides.flatMap(({ screens }, i) => (screens.length && first.slides[i] && cutsOn(first.slides[i]).length && kept.carousel.slides[i] && !cutsOn(kept.carousel.slides[i]).length ? [i + 1] : []));
  // The post is gone, or went to another channel, and its slides with it.
  if (end.why === "not_found" || end.why === "not_linkedin") return { ok: false, error: end.why };
  return {
    ok: true,
    value: {
      ...kept,
      created,
      left: unfinished(kept.carousel),
      leftOut: story.leftOut,
      guessed,
      whole,
      unseen,
      bare,
      fixed,
      screens: unread ? "unread" : assets.length ? "used" : "none",
      skills,
      ...(seen ? {} : { unlooked: true }),
      ...(end.why ? { stopped: end.why } : {}),
    },
  };
}

/** A phone shows its screen as it is. Of anything else a slide shows a part. */
const choosesPart = (slide: CarouselSlide): slide is Extract<CarouselSlide, { kind: "cover" | "screens" }> => slide.kind === "cover" || slide.kind === "screens";

/** Of the slides that still show all of their pictures, by their numbers: the ones nobody has looked at, and the others that should show a part. */
function wholeOn(slides: readonly (CarouselSlide | null)[], assets: readonly BrandAsset[]): { whole: number[]; unseen: number[] } {
  const [whole, unseen]: [number[], number[]] = [[], []];
  slides.forEach((slide, i) => {
    const pictures = slide ? cutsOn(slide).map(({ picture }) => assets.find(({ id }) => id === picture)) : [];
    if (pictures.some((asset) => !asset || !mapOf(asset))) unseen.push(i + 1);
    else if (slide && pictures.length && choosesPart(slide)) whole.push(i + 1);
  });
  return { whole, unseen };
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
async function showScreens({ words, story, screens, assets, brand }: { words: CarouselWords; story: readonly StorySlide[]; screens: ReadonlyMap<string, Screen>; assets: readonly BrandAsset[]; brand: SlideBrand }, deps: CropDeps): Promise<{ words: CarouselWords; guessed: number[]; whole: number[]; unseen: number[] }> {
  const guessed: number[] = [];
  const chosen = await Promise.all(
    words.slides.map(async (slide, i) => {
      const open = story[i]!.screens.flatMap((id) => screens.get(id) ?? []);
      if (!open.length) return null;
      if (slide.kind === "phone") return phoneShows(open[0]!);
      return choosesPart(slide) ? chooseCuts(slide, open, deps, { orNone: true }) : null;
    }),
  );
  const slides = words.slides.map((slide, i) => {
    const shown = chosen[i];
    if (!shown) return slide;
    if (shown.none) return slide.kind === "cover" ? { ...slide, cut: undefined } : asKind(slide, "words");
    if (shown.guessed) guessed.push(i + 1);
    return fitted(withCuts(slide, shown.cuts), { number: i + 1, of: words.slides.length }, brand, screens);
  });
  const covers = [...chosen.flatMap((each) => each?.covers ?? []), ...detailsOn(story.filter((_, i) => !chosen[i]), assets)];
  return { words: withCovers({ ...words, slides }, covers), guessed, ...wholeOn(words.slides.map((slide, i) => (chosen[i] ? null : slide)), assets) };
}

/** Every screenshot a slide shows all of, with somebody's details on it covered. */
function detailsOn(slides: readonly StorySlide[], assets: readonly BrandAsset[]): Cover[] {
  const shown = new Set(slides.flatMap(({ screens }) => screens));
  return assets.flatMap((asset) => {
    const map = shown.has(asset.id) && mapOf(asset);
    return map ? detailsIn({ x: 0, y: 0, width: Infinity, height: Infinity }, { map, madeUp: asset.madeUp ?? false, density: 1 }).map((area) => ({ picture: asset.id, ...area })) : [];
  });
}
