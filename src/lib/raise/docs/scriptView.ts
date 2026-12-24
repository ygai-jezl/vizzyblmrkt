import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { CLAIMS_SHOWN, claimsIn } from "./claims";
import { TERMS_RE } from "./checks";
import { DASH_IS_GRAMMAR, deckLanguage, deckLanguageName, readsNotesNumbers } from "./language";
import { isOver } from "./present";
import { agreeWithOne, clock, countWords, renderText, talkSeconds, tokenIdsIn } from "./text";
import type { DeckAudience, MetricBlock, PitchScript, ScriptMinutes, ScriptPartKey, Slide } from "./types";
import { CHECK_WORDS, PRESENT_WORDS, SCRIPT_PART_LABEL, SCRIPT_WORDS, SECTION_LABEL } from "./words";

/**
 * A pitch script as the deck's page and Vizzy read it (RAISE_SCRIPTS_ENABLED): each part with its
 * label, the slides it came from as they stand in the deck now, and its time; the script's words,
 * time and checks; and whether the deck has moved on since it was written. Checks are hints and
 * never block anything. Pure and client safe, so the page's Copy uses the same text.
 */

/** Words a script of each length should have, at about 150 words a minute (WORDS_A_MINUTE). */
export const SCRIPT_BANDS: Record<ScriptMinutes, { min: number; max: number; parts: [number, number] }> = {
  1: { min: 130, max: 160, parts: [3, 5] },
  3: { min: 400, max: 470, parts: [6, 9] },
};

export interface ScriptPartView {
  key: ScriptPartKey;
  label: string;
  /** With the script's number tokens, for chips. */
  text: string;
  /** "From slide 5" or "From slides 3 and 4", from the slides still in the deck; empty when none are. */
  from: string;
  seconds: number;
}

export interface ScriptView {
  minutes: ScriptMinutes;
  fromVersion: number;
  /** The deck has a newer version than the one it was written from. */
  stale: boolean;
  words: number;
  seconds: number;
  parts: ScriptPartView[];
  /** The deck's numbers it names, frozen as they were in that version. */
  blocks: MetricBlock[];
  checks: string[];
  /** Sentences code took out before it was saved. */
  leftOut: number;
  at: string;
  by: "Vizzy" | "You" | "A teammate";
}

/** A deck's claim message, said of a script: "This script says...". */
const ofScript = (message: string) => message.replace(/^This slide says/, "This script says").replace("no number on it", "no number in it");

/** A script's checks: its length against its band, claims beyond a number and terms (English only, as on slides), dashes and stock phrases, and a note where its figures can't be read. Pure. */
export function scriptChecks(script: Pick<PitchScript, "minutes" | "parts" | "blocks">, deck: { audience: DeckAudience; language?: string }, words: number): string[] {
  const lang = deckLanguage(deck.language);
  const band = SCRIPT_BANDS[script.minutes];
  const out: string[] = [];
  if (words < band.min) out.push(SCRIPT_WORDS.checks.short(words, band.min, script.minutes));
  if (words > band.max) out.push(SCRIPT_WORDS.checks.long(words, band.max, script.minutes));
  const said = script.parts.map((p) => renderText(p.text, script.blocks)).join("\n");
  if (lang === "en") {
    // Part by part, each against the numbers it names, as a deck is checked slide by slide; one message a rule.
    const seen = new Set<string>();
    const claims = script.parts.flatMap((p) => {
      const ids = new Set(tokenIdsIn(p.text));
      return claimsIn({ headline: "", points: [p.text], blocks: script.blocks.filter((b) => ids.has(b.id)) });
    });
    for (const c of claims.filter((c) => !seen.has(c.rule) && seen.add(c.rule)).slice(0, CLAIMS_SHOWN)) out.push(ofScript(c.message));
    if (deck.audience === "investor" && TERMS_RE.test(said)) out.push(SCRIPT_WORDS.checks.terms);
  } else if (!readsNotesNumbers(lang)) {
    out.push(SCRIPT_WORDS.checks.figuresUnread(deckLanguageName(lang)));
  }
  const found = [...(DASH_IS_GRAMMAR.has(lang) ? [] : dashesIn(said)), ...aiTellsIn(said)][0];
  if (found) out.push(CHECK_WORDS.house_style(found));
  return out;
}

/** The script as its page shows it, against the deck as it stands now. Pure. */
export function scriptView(script: PitchScript, deck: { version: number; audience: DeckAudience; language?: string; slides: readonly Pick<Slide, "id" | "section">[] }, by: ScriptView["by"]): ScriptView {
  const lang = deckLanguage(deck.language);
  const parts = script.parts.map((p) => {
    const slides = p.slideIds.flatMap((id) => {
      const i = deck.slides.findIndex((s) => s.id === id);
      return i < 0 ? [] : [SCRIPT_WORDS.slideRef(i + 1, SECTION_LABEL[deck.slides[i]!.section])];
    });
    return { key: p.key, label: SCRIPT_PART_LABEL[p.key], text: agreeWithOne(p.text, script.blocks), from: slides.length ? SCRIPT_WORDS.fromSlides(slides) : "", seconds: talkSeconds(countWords(renderText(p.text, script.blocks), lang)) };
  });
  return {
    minutes: script.minutes,
    fromVersion: script.fromVersion,
    stale: script.fromVersion < deck.version,
    words: script.words,
    seconds: talkSeconds(script.words),
    parts,
    blocks: script.blocks,
    checks: scriptChecks(script, deck, script.words),
    leftOut: script.leftOut ?? 0,
    at: script.at,
    by,
  };
}

/** The script as plain words to paste anywhere: each part on its own, numbers filled in. Pure. */
export function scriptText(view: Pick<ScriptView, "parts" | "blocks">): string {
  return view.parts.map((p) => renderText(p.text, view.blocks).trim()).filter(Boolean).join("\n\n");
}

// ----- Rehearse -------------------------------------------------------------------------------

/** A part gets at least this long in Rehearse, in seconds: a short close still gets a moment. */
export const MIN_PART_SECONDS = 3;

/** Each part's target in Rehearse, from how long its words take to say. */
export const partTargets = (parts: readonly Pick<ScriptPartView, "seconds">[]) => parts.map((p) => Math.max(MIN_PART_SECONDS, Math.round(p.seconds)));

/** "This part 0:12 of about 0:10" and "Total 0:41 of about 0:59". */
export function partTimerLines(t: { partElapsed: number; partTarget: number; totalElapsed: number; totalTarget: number }): { part: string; total: string; over: boolean } {
  return {
    part: SCRIPT_WORDS.rehearseWords.partTime(clock(t.partElapsed), clock(t.partTarget)),
    total: PRESENT_WORDS.totalTime(clock(t.totalElapsed), clock(t.totalTarget)),
    over: isOver(t.partElapsed, t.partTarget),
  };
}
