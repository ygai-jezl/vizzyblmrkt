import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson, type AiUsage } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import type { Region } from "@/lib/types/tenant";
import type { Advice } from "../checks";
import type { OpenPicture } from "../crop";
import { forModel } from "../draw/images";
import { asKind, withCovers } from "../edit";
import { drawSlide } from "../files";
import type { SlideBrand } from "../layout";
import { cutsOn, plainHeadline, SLIDE_SIZE, wordsOn, type CarouselSlide, type CarouselWords } from "../types";
import { chooseCuts, nearlyWidest, wideOnPurpose, type Screen } from "./crops";
import { fitted } from "./fit";
import { withCuts } from "./put";
import { rewriteSlide, type StoryFacts } from "./story";

/**
 * Looks at the slides Vizzy made, drawn as they will go out, and puts right what would stop a reader:
 * what code measured, and what the model sees on them. Each fix goes through the same checks as the
 * first try, and the slides that changed are looked at once more. A slide whose fix doesn't hold stays
 * as it was, for a person to change.
 */

const PROMPT = "carousel.look_over";
const ROUNDS = 2;
/** What drawing one slide takes on the server, and what looking and fixing take after that. */
const DRAW_MS = 2_000;
const FIX_MS = 20_000;
const ASK_TIMEOUT_MS = 35_000;

export interface LookDeps {
  ask?: typeof generateJsonWithSchema;
  /** For the look and the words, and for the crops. */
  usage: { words: AiUsage; crops: AiUsage };
  region?: Region;
  /** When to have finished, in milliseconds. A round that wouldn't fit isn't started. */
  until: number;
  now?: () => number;
}

export interface Made {
  words: CarouselWords;
  brand: SlideBrand;
  open: OpenPicture;
  /** The pictures its slides show, opened to choose from. */
  screens: ReadonlyMap<string, Screen>;
  facts: StoryFacts;
}

export interface Looked {
  words: CarouselWords;
  /** The slides that changed, by their numbers. */
  fixed: number[];
  /** The model saw them. Without it, a person is all there is to look. */
  seen: boolean;
}

type Fix = { index: number; fix: "picture" | "words"; wish: string; /** Code found it, and not the model. */ measured?: true; /** Its picture shows the right thing at the wrong size, so it's never taken off. */ sized?: true };

/** What code sees wrong by itself: said to the model, and put right even when the model doesn't say so. */
const MEASURED: Partial<Record<Advice, Omit<Fix, "index"> & { wrong: string }>> = {
  tiny_picture: { wrong: "the words in its picture come out too small to read on a phone", fix: "picture", wish: "Show a narrower part, so that its words are larger." },
  soft_picture: { wrong: "its picture is so small a part that it comes out blurred", fix: "picture", wish: "Show a larger part, with what is round it." },
  tiny_words: { wrong: "it says so much that its words come out too small", fix: "words", wish: "Say the same in half the words." },
  to_fill_in: { wrong: "it has words in brackets, left for somebody to fill in", fix: "words", wish: "Take out the words in brackets that were left to fill in, and say it without them." },
};

const Answer = z.object({ slides: z.array(z.object({ slide: z.number().int(), wrong: z.string().default(""), fix: z.enum(["picture", "words"]), wish: z.string().min(1) })) });
const SCHEMA = {
  type: "object",
  properties: {
    slides: {
      type: "array",
      items: { type: "object", properties: { slide: { type: "integer" }, wrong: { type: "string" }, fix: { type: "string", enum: ["picture", "words"] }, wish: { type: "string" } }, required: ["slide", "wrong", "fix", "wish"] },
    },
  },
  required: ["slides"],
};

export async function lookOver(made: Made, deps: LookDeps): Promise<Looked> {
  const now = deps.now ?? Date.now;
  const fixed = new Set<number>();
  let seen = false;
  let { words } = made;
  let next = [...words.slides.keys()];
  for (let round = 0; round < ROUNDS && next.length; round++) {
    if (now() + next.length * DRAW_MS + FIX_MS > deps.until) break;
    // What was put right already stays so when a second look can't be had.
    const found = await findWrong({ ...made, words }, next, deps).catch((err) => {
      console.error("[carousel] the slides couldn't be looked at:", err);
      return null;
    });
    if (!found) break;
    if (!round) seen = found.seen;
    const wrong = found.fixes;
    const fixes = await Promise.all(wrong.map(async (each) => ({ index: each.index, ...(await putRight({ ...made, words }, each, deps).catch(unfixed)) })));
    next = [];
    for (const { index, slide, covers = [] } of fixes) {
      if (!slide) continue;
      words = withCovers({ ...words, slides: words.slides.map((each, i) => (i === index ? slide : each)) }, covers);
      fixed.add(index + 1);
      next.push(index);
    }
  }
  return { words, fixed: [...fixed].sort((a, b) => a - b), seen };
}

const unfixed = (err: unknown): { slide: null; covers?: undefined } => {
  console.error("[carousel] a slide couldn't be put right:", err);
  return { slide: null };
};

/** What would stop a reader, at most one thing a slide. `seen`: the model said so, and not only what was measured. */
async function findWrong({ words, brand, open, screens, facts }: Made, which: readonly number[], { ask = generateJsonWithSchema, usage, region, until, now = Date.now }: LookDeps): Promise<{ fixes: Fix[]; seen: boolean }> {
  const pictures: { image: Uint8Array; mimeType: string }[] = [];
  const measured: (Fix & { wrong: string })[] = [];
  for (const index of which) {
    const { png, advice, missing } = await drawSlide(words, index, brand, open);
    pictures.push(await forModel(png, SLIDE_SIZE.height));
    const slide = words.slides[index]!;
    const cuts = cutsOn(slide).flatMap((cut) => (screens.has(cut.picture) ? [[cut, screens.get(cut.picture)!] as const] : []));
    const meant: Partial<Record<Advice, boolean>> = { tiny_picture: cuts.some((cut) => wideOnPurpose(...cut)), soft_picture: slide.kind === "screens" && cuts.length > 0 && cuts.every((cut) => nearlyWidest(...cut)) };
    for (const each of advice) if (MEASURED[each] && !meant[each]) measured.push({ index, measured: true, ...MEASURED[each] });
    if (missing.length) measured.push({ index, measured: true, wrong: `the brand's letters have no ${missing.join(" ")}`, fix: "words", wish: `Say it without ${missing.join(" ")}.` });
  }
  const prompt = renderPrompt(PROMPT, {
    brand_name: facts.brandName.replace(/[<>]/g, " ").slice(0, 120) || "the brand",
    slides: which.map((index) => lineOf(index, words.slides[index]!)).join("\n"),
    measured: measured.length ? `\n\nMeasured already, so name these slides:\n${measured.map(({ index, wrong }) => `- Slide ${index + 1}: ${wrong}.`).join("\n")}` : "",
  });
  const timeoutMs = Math.min(ASK_TIMEOUT_MS, until - now());
  const said = timeoutMs < 3_000 ? null : await ask(prompt, { schema: SCHEMA, timeoutMs, temperature: 0, pictures, thinksLittle: true, usage: usage.words, region });
  const answer = Answer.safeParse(said && parseFirstJson(said)).data;
  const named = (answer?.slides ?? []).map(({ slide, fix, wish }): Fix => ({ index: slide - 1, fix, wish }));
  // What the model says about a slide is about this slide. What was measured is the same sentence every time.
  const fixes = which.flatMap((index): Fix[] => {
    const [fix, found] = [named, measured].map((all) => all.find((each) => each.index === index));
    const sized = measured.some((each) => each.index === index && each.fix === "picture");
    return fix || found ? [{ ...(fix ?? found!), ...(sized ? { sized } : {}) }] : [];
  });
  return { fixes, seen: !!answer };
}

const lineOf = (index: number, slide: CarouselSlide) =>
  `Slide ${index + 1} | ${cutsOn(slide).length ? "words and a picture" : "words"} | ${plainHeadline(wordsOn(slide)[0] ?? "").replace(/[<>\s]+/g, " ")}`;

/** The slide with its one fix. No slide when the fix doesn't hold: it stays as it was. */
async function putRight({ words, brand, screens, facts }: Made, { index, fix, wish, measured, sized }: Fix, { ask, usage, region, until, now = Date.now }: LookDeps): Promise<{ slide: CarouselSlide | null; covers?: CarouselWords["covers"] }> {
  const slide = words.slides[index]!;
  const timeoutMs = Math.min(FIX_MS, until - now());
  const open = [...new Set(cutsOn(slide).map(({ picture }) => picture))].flatMap((id) => screens.get(id) ?? []);
  if (fix === "picture" && open.length && (slide.kind === "cover" || slide.kind === "screens")) {
    const chosen = await chooseCuts(slide, open, { ask, usage: usage.crops, region, timeoutMs }, { wanted: wish, orNone: !sized });
    // The largest part that fits is no better an answer to what was wrong.
    if (!chosen || chosen.guessed) return { slide: null };
    if (chosen.none) return { slide: slide.kind === "cover" ? null : asKind(slide, "words") };
    return { slide: fitted(withCuts(slide, chosen.cuts), { number: index + 1, of: words.slides.length }, brand, screens), covers: chosen.covers };
  }
  const written = fix === "words" ? await rewriteSlide(slide, { by: "vizzy", says: wish }, facts, { ask, usage: usage.words, region, timeoutMs }) : null;
  // The headline is a step of the story. Written again to suit its picture, it would tell another one.
  return { slide: written && !measured && open.length && "headline" in written && "headline" in slide ? { ...written, headline: slide.headline } : written };
}
