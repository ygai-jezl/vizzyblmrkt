import { aiUsage, countAction } from "@/lib/plans/meter";
import type { RateLimitConfig } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant/types";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import type { BrandAsset } from "@/lib/types/brandAsset";
import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import type { Workspace } from "@/lib/types/workspace";
import { loadSlideBrand } from "../brand";
import { addSlide, asKind, changeSlide, emptySlide, isPhoneScreen, removeSlide, sameWords, withCovers, wordsOf } from "../edit";
import { CAROUSEL_LIMITS, carouselOf, cutsOn, wordsOn, type Carousel, type CarouselSlide, type CarouselWords, type Cover, type Cut, type SlideKind } from "../types";
import { densityOf } from "../crop";
import { chooseCuts, phoneShows, type Chosen, type Screen } from "./crops";
import { keepSlides, lockedFor, type DraftDeps, type Refusal } from "./draft";
import { fitted } from "./fit";
import { detailsIn } from "./parts";
import { besides, offOf, withCuts } from "./put";
import { mapOf, tooLong, withMaps } from "./screenMap";
import { gatherSources, openScreen, SCREENS_TOLD } from "./sources";
import { rewriteSlide, type StoryScreen } from "./story";

/**
 * Vizzy changes one slide of a post's carousel: its words, what it shows, or where it stands. Each
 * change is asked for, and the other slides stay exactly as they were. From the chat it's saved as the
 * next version (changeCarousel). In the editor it's handed back, for the person to keep or undo
 * (askForSlide).
 */

/** Changes to one slide by one brand, from the chat and in the editor together. */
export const CAROUSEL_CHANGE_LIMIT: RateLimitConfig = { prefix: "carousel_vizzy_change", burstLimit: 10, hourlyLimit: 60 };

type Post = { workspace: Pick<Workspace, "id" | "brandVoice" | "audience">; plan: ContentPlan; node: ContentNode };

export type AskRefusal =
  | "no_slide"
  /** It isn't clear which screenshot is meant, or the brand has none of that name. `titles` are the ones it has. */
  | "which_screenshot"
  | "no_screenshots"
  /** A phone shows all of its screen, and this one shows the screenshot that was meant already. */
  | "phone_shows_all"
  /** The page is so long that its words can't be read when all of it is looked at. */
  | "screenshot_too_long"
  /** Every part that reads on a phone shows somebody's details. */
  | "nothing_to_show"
  /** The brand's screenshots couldn't be read just now. */
  | "screenshots_unread"
  /** The model didn't answer, or its answer didn't hold. The slide stays as it was. */
  | "write_failed";

export interface Asked {
  words: CarouselWords;
  /** The slide, by its id. */
  slide: string;
  what: "words" | "picture";
  /** What should change, as the person said it. Empty for a picture: the part that best shows what the slide says. */
  ask: string;
  /** Another screenshot to show, by its id in Brand or its title. The slide's own when left out. */
  screenshot?: string;
}

/** `names` of the skills some words follow. `unread`: they couldn't be checked, so the words were written without them. */
export interface FollowedSkills {
  names: string[];
  unread: boolean;
}

export type AskAnswer = { ok: true; slide: CarouselSlide; covers: Cover[]; /** The crop is only the largest part that fits. */ guessed?: true; /** It still shows a picture nobody could look at, so there may be somebody on it. */ unseen?: true; /** What the slide had and hasn't any more, in words: another picture, a ring, a line. */ off?: string[]; /** The brand's skills its new words follow. Left out for a picture, and where writers don't follow skills. */ skills?: FollowedSkills } | { ok: false; error: AskRefusal; titles?: string[] };

/** One slide, changed as somebody asked. Nothing is saved. */
export async function askForSlide(ctx: TenantContext, post: Post, asked: Asked, deps: DraftDeps = {}): Promise<AskAnswer> {
  const slide = asked.words.slides.find(({ id }) => id === asked.slide);
  if (!slide) return { ok: false, error: "no_slide" };
  // A slide follows the skills the others were written with, so it still sounds like them. One of a carousel made by hand follows what fits what is asked.
  const kept = post.node.carouselSkills;
  const skillsFor = asked.what === "words" ? (kept?.from || kept?.unread || kept?.ask ? kept.ask : asked.ask) : undefined;
  const { tenant, facts, all, unread, skills } = await gatherSources(ctx, post, asked.ask, { look: false, skillsFor }, deps);
  if (asked.what === "words") {
    const written = await rewriteSlide(slide, { by: "person", says: asked.ask }, facts, { ask: deps.ask, usage: aiUsage(ctx, "carousel_write", { db: deps.db, tenant }), region: ctx.region });
    if (!written) return { ok: false, error: "write_failed" };
    const off = offOf(slide, written, "words", () => undefined);
    return { ok: true, slide: written, covers: [], ...(off.length ? { off } : {}), ...(skills ? { skills: { names: skills.used.map(({ name }) => name), unread: skills.unread } } : {}) };
  }

  if (unread) return { ok: false, error: "screenshots_unread" };
  const wanted = pick(all, slide, asked.screenshot);
  if (!wanted.length) return all.length ? { ok: false, error: "which_screenshot", titles: all.slice(0, SCREENS_TOLD).map(({ title }) => title) } : { ok: false, error: "no_screenshots" };
  // On a phone, anything else would only undo what somebody did to its crop.
  const shownWhole = (id: string, size: { width: number; height: number }) => slide.kind === "phone" && slide.cut?.picture === id && isPhoneScreen(size);
  if (wanted.length === 1 && shownWhole(wanted[0]!.id, sizeOf(wanted[0]!))) return { ok: false, error: "phone_shows_all" };
  const crops = { ask: deps.ask, usage: aiUsage(ctx, "carousel_crops", { db: deps.db, tenant }), region: ctx.region };
  /** Each screenshot with what was found on it, and the ones that could be opened. */
  const known = new Map(all.map((asset) => [asset.id, asset]));
  const opened = new Map<string, Screen>();
  const show = async (assets: readonly BrandAsset[], others: readonly StoryScreen[]): Promise<{ showing: CarouselSlide; chosen: Chosen } | AskRefusal> => {
    const mapped = await withMaps(ctx, assets, { ask: deps.ask, read: deps.read });
    mapped.forEach((asset) => known.set(asset.id, asset));
    const open = (await Promise.all(mapped.map((asset) => openScreen(ctx, asset, deps)))).flatMap((screen) => screen ?? []);
    open.forEach((screen) => opened.set(screen.id, screen));
    const [first] = open;
    if (!first) return mapped.every(tooLong) ? "screenshot_too_long" : "screenshots_unread";
    if (shownWhole(first.id, first)) return "phone_shows_all";
    // Words, figures and the ask make room for a picture on a slide of screens. So does a phone, for a screen that isn't one's.
    const showing = slide.kind === "cover" || slide.kind === "screens" || (slide.kind === "phone" && isPhoneScreen(first)) ? slide : asKind(slide, "screens");
    const chosen = showing.kind === "cover" || showing.kind === "screens" ? await chooseCuts(showing, open, crops, { wanted: asked.ask, others }) : phoneShows(first);
    const instead = all.find(({ id }) => id === chosen?.instead);
    return instead ? show([instead], []) : chosen ? { showing, chosen } : "nothing_to_show";
  };
  // Nobody has to know which screenshot has what they want to see. One they named is the one they mean.
  const others = asked.ask && !asked.screenshot ? facts.screens.filter(({ id }) => !wanted.some((own) => own.id === id)) : [];
  const shown = await show(wanted, others);
  if (typeof shown === "string") return { ok: false, error: shown };
  const { showing, chosen } = shown;
  const brand = await (deps.brand ?? loadSlideBrand)(ctx, tenant, wordsOn(showing));
  const place = { number: asked.words.slides.indexOf(slide) + 1, of: asked.words.slides.length };

  // A picture nobody asked about stays as it is: a badge, one beside the screenshot they named, one that couldn't be
  // opened, and, when Vizzy was only to choose, one with no part that will do.
  const named = !!asked.screenshot && cutsOn(slide).some(({ picture }) => picture === wanted[0]!.id);
  const stays = ({ picture }: Cut) => named || !all.some(({ id }) => id === picture) || (wanted.some(({ id }) => id === picture) && (!opened.has(picture) || !asked.ask));
  const cuts = showing.kind === "screens" ? besides(showing.cuts, chosen.cuts, stays) : chosen.cuts;
  const staying = cuts.filter((cut) => !chosen.cuts.includes(cut));
  // What stays may show somebody too. Of one that was never looked at, nobody knows.
  const covers = [...chosen.covers, ...staying.flatMap((cut) => coversOn(cut, known.get(cut.picture)))];
  const unseen = staying.some(({ picture }) => known.has(picture) && !mapOf(known.get(picture)!));
  const made = fitted(withCuts(showing, cuts), place, brand, opened, staying);
  const off = offOf(slide, made, "picture", (picture) => known.get(picture)?.title);
  return { ok: true, slide: made, covers, ...(chosen.guessed ? { guessed: true } : {}), ...(unseen ? { unseen } : {}), ...(off.length ? { off } : {}) };
}

/** Somebody's details on what a slide already shows of a screenshot, by what was found on it. */
function coversOn({ picture, area }: Cut, asset?: BrandAsset): Cover[] {
  const map = asset && mapOf(asset);
  return map ? detailsIn(area, { map, madeUp: asset.madeUp ?? false, density: asset.density ?? densityOf(sizeOf(asset)) }).map((each) => ({ picture, ...each })) : [];
}

const sizeOf = ({ width = 1, height = 1 }: BrandAsset) => ({ width, height });

/** The screenshot somebody named, by its id, its title or the one title that holds their words. Without a name, the slide's own. */
function pick(assets: readonly BrandAsset[], slide: CarouselSlide, named?: string): BrandAsset[] {
  const plain = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
  const name = plain(named ?? "");
  if (!name) return assets.filter(({ id }) => cutsOn(slide).some(({ picture }) => picture === id));
  const exact = assets.find(({ id, title }) => id === named || plain(title) === name);
  const like = assets.filter(({ title }) => plain(title).includes(name));
  return exact ? [exact] : like.length === 1 ? like : [];
}

export type SlideChange =
  | { what: "words"; slide: number; ask: string }
  | { what: "picture"; slide: number; ask: string; screenshot?: string }
  /** A new slide after this one, or before them all after 0. */
  | { what: "add"; after: number; kind: SlideKind; ask: string; screenshot?: string }
  | { what: "remove"; slide: number }
  | { what: "move"; slide: number; to: number };

export type ChangeRefusal = Exclude<Refusal, "no_post" | "has_slides"> | AskRefusal | "no_carousel" | "too_many" | "only_slide";

export interface ChangedCarousel {
  plan: ContentPlan;
  carousel: Carousel;
  /** The slide it was about, by its number now. For one taken out, the number it had. */
  slide: number;
  /** False when the slide came out just as it was: nothing was saved. */
  changed: boolean;
  guessed?: true;
  unseen?: true;
  off?: string[];
  skills?: FollowedSkills;
}

export type ChangeResult = { ok: true; value: ChangedCarousel } | { ok: false; error: ChangeRefusal; titles?: string[] };

export interface ChangeDeps extends DraftDeps {
  counted?: typeof countAction;
}

/** Makes one change to a post's slides and keeps it as their next version. Writing or choosing is a paid action, counted once it's kept. A move or a delete is free, and so is a crop that is only a guess. */
export async function changeCarousel(ctx: TenantContext, { workspace, planId, nodeId, change }: { workspace: Post["workspace"]; planId: string; nodeId: string; change: SlideChange }, deps: ChangeDeps = {}): Promise<ChangeResult> {
  const plan = await getContentPlan(ctx, workspace.id, planId, deps.db);
  const node = plan && plan.status !== "archived" ? plan.graph.nodes.find((n) => n.id === nodeId) : undefined;
  if (!plan || !node) return { ok: false, error: "not_found" };
  const locked = lockedFor(node);
  if (locked === "not_linkedin" || locked === "post_locked") return { ok: false, error: locked };
  const now = carouselOf(node);
  if (!now) return { ok: false, error: "no_carousel" };
  const words = wordsOf(now);
  const { slides } = words;
  const at = change.what === "add" ? change.after : change.slide;
  if (at < (change.what === "add" ? 0 : 1) || at > slides.length) return { ok: false, error: "no_slide" };

  let next: CarouselWords;
  let told: Pick<ChangedCarousel, "guessed" | "unseen" | "off" | "skills"> = {};
  let number = at;
  if (change.what === "remove") {
    if (slides.length === 1) return { ok: false, error: "only_slide" };
    next = removeSlide(words, slides[at - 1]!.id);
  } else if (change.what === "move") {
    number = Math.min(Math.max(1, change.to), slides.length);
    const moved = slides.filter((_, i) => i !== at - 1);
    moved.splice(number - 1, 0, slides[at - 1]!);
    next = { ...words, slides: moved };
  } else {
    let base = words;
    let id = slides[at - 1]?.id ?? "";
    if (change.what === "add") {
      if (slides.length >= CAROUSEL_LIMITS.slides) return { ok: false, error: "too_many" };
      const fresh = emptySlide(change.kind);
      base = at ? addSlide(words, fresh, id) : { ...words, slides: [fresh, ...slides] };
      id = fresh.id;
      number = at + 1;
    }
    const asked = async (what: Asked["what"], from: CarouselWords, ask: string) => askForSlide(ctx, { workspace, plan, node }, { words: from, slide: id, what, ask, screenshot: "screenshot" in change ? change.screenshot : undefined }, deps);
    const showing = change.what === "picture" || (change.what === "add" && (change.kind === "screens" || change.kind === "phone" || !!change.screenshot));
    next = base;
    // A new slide's words come first, since what it shows is chosen to prove them.
    for (const what of [...(change.what === "picture" ? [] : ["words" as const]), ...(showing ? ["picture" as const] : [])]) {
      const answer = await asked(what, next, change.what === "add" && what === "words" ? `This slide is new and has no words yet. Write all of it: ${change.ask}` : change.ask);
      if (!answer.ok) return answer;
      next = withCovers(changeSlide(next, id, () => answer.slide), answer.covers);
      const { guessed, unseen, off, skills = told.skills } = answer;
      // A new slide had nothing on it to make way.
      told = { ...(skills ? { skills } : {}), ...(guessed ? { guessed } : {}), ...(unseen ? { unseen } : {}), ...(off && change.what !== "add" ? { off } : {}) };
    }
  }
  if (sameWords(next, words)) return { ok: true, value: { plan, carousel: now, slide: number, changed: false } };
  const saved = await keepSlides(ctx, { workspaceId: workspace.id, planId, nodeId }, next, now.version, deps.db);
  if (!saved.ok) return { ok: false, error: saved.error };
  if (change.what !== "remove" && change.what !== "move" && !(change.what === "picture" && told.guessed)) await (deps.counted ?? countAction)(ctx, "carousel_change", 1, { db: deps.db }).catch(() => undefined);
  return { ok: true, value: { plan: saved.plan, carousel: saved.carousel, slide: number, changed: true, ...told } };
}
