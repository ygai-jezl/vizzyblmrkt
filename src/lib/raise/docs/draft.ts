import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { TEXT_MODEL } from "@/lib/agents/modelConfig";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage, countAction } from "@/lib/plans/meter";
import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { readMeasure } from "@/lib/metrics/measureReader";
import { isConnectorMonthsEnabled } from "@/lib/connectors/flags";
import { measureOf, monthOnly, readsOf, windowsAt, type MeasureEntry, type MeasureGrain, type MeasureKey, type MeasureMonths } from "@/lib/metrics/measures";
import { LAYOUTS, pointsCap } from "./layouts";
import type { Band, Trend } from "./claims";
import { EVIDENCE_ITEMS, STAND_INS, connectionOf, reachesMonths, type EvidenceKey, type EvidenceRow, type MenuLine } from "./evidence";
import { isRaiseDeckLanguagesEnabled, isRaiseNumbersEnabled } from "./flags";
import { deckLanguage, isEnglishDeck, sentencesOf } from "./language";
import { languageName } from "@/lib/i18n/locale";
import { withWritingLanguage } from "@/lib/i18n/writingLanguage";
import { fillBlock, metricReader, type BlockRequest, type MetricDeps, type MetricReader, type NumberOptions } from "./metrics";
import { AMOUNT_NEED, DEFAULT_LAYOUT, MISSING_SECTION, SECTION_BRIEF, guidanceFor, kindLabel, outlineFor, outlineIdFor, type Outline } from "./outlines";
import { raiseContext, type RaisePack, type RaisePackDeps } from "./pack";
import { createRaiseDoc, type RaiseResult, type StoreDeps } from "./store";
import { capTableCheck, capTableIssueLines, capWordsWithoutTakeOut, type CapMatchDeps } from "@/lib/raise/capTableMatch";
import { capLeftOutWords, capPartsWithBlocks, deckPlaces, withoutCapParts } from "./capPlaces";
import { defaultLookOf } from "./looks";
import { isRaiseReasonsEnabled } from "@/lib/raise/said/flags";
import {
  LAYOUT_KEYS,
  RAISE_DOC_LIMITS as L,
  SECTION_KEYS,
  newId,
  stageFor,
  type Currency,
  type DeckAudience,
  type DeckStage,
  type DeckWords,
  type LayoutKey,
  type MetricBlock,
  type RaiseDoc,
  type SectionKey,
  type Slide,
  type SlideNeed,
} from "./types";
import { BLOCK_SHORT, CHANGE_WARNINGS, MISSING_WORDS, NOTE_WORDS, OUTLINE_NEED, SECTION_IN_SENTENCE, SECTION_LABEL, SOURCE_LABEL_WORDS } from "./words";

/**
 * Drafting a deck: the context pack, one call to the default text model (prompt raise.deck_draft,
 * counted under raise_write) with structured output, then code checks the answer. The model never
 * writes a figure: it asks for number blocks by meaning, and the server fills each one with its
 * source and date. Team people come only from the brand's own author list. Without a model, or on
 * any failure, the same outline is saved with Needs and the server's numbers, and no model words.
 * Saved as version 1, a draft: nothing is sent or shared.
 *
 * With RAISE_NUMBERS_ENABLED the model's numbers are the menu (what this deck's readers look for and
 * what the brand holds of it, evidence.ts), the expected items missing are each slide's first Needs,
 * a tool's numbers are read once before the slides, and a slide whose words claim more than its
 * numbers is rewritten once in one batched call (the fix pass, rewrite.ts) while there is time.
 */

export const DRAFT_PROMPT = { id: "raise.deck_draft", version: 6 } as const;
export const DRAFT_PROMPT_TAG = `${DRAFT_PROMPT.id}@${DRAFT_PROMPT.version}`;
export const DRAFT_TIMEOUT_MS = 75_000;
const THINKING = 512;
/** The deck routes' time limit (src/app/api/admin/raise/docs/route.ts maxDuration). */
export const ROUTE_MS = 120_000;
/** The fix pass runs only with at least this much of the route's time left. */
export const FIX_MIN_LEFT_MS = 35_000;

export interface DraftInput {
  audience: DeckAudience;
  stage?: DeckStage | null;
  title?: string | null;
  /** The person's own words: untrusted, fenced in the prompt. */
  brief?: string | null;
  /** "vizzy" or the person's user id: who asked for the draft. */
  by: string;
  /**
   * The deck's language (RAISE_DECK_LANGUAGES_ENABLED), checked by the caller against the brand's
   * languages. Left out, English; read only while the switch is on.
   */
  language?: string | null;
}

export interface DraftDeps extends StoreDeps {
  pack?: Omit<RaisePackDeps, "reader">;
  metrics?: MetricDeps;
  generate?: typeof generateJsonWithSchema;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  /** Milliseconds, for the fix pass's time budget (tests pass their own). */
  clock?: () => number;
  /** The cap table match's read (tests pass their own). */
  capTable?: CapMatchDeps;
}

export interface Drafted {
  doc: RaiseDoc;
  /** False when the outline was saved without the model's words. */
  drafted: boolean;
  warnings: string[];
  /** RAISE_NUMBERS_ENABLED: what the deck's readers look for, as read for the draft (Vizzy's summary names what is missing). */
  menu?: RaisePack["menu"];
  /** The cap table tool couldn't be read, so the draft went through unchecked in part: the words that tell the person (also in `warnings`). */
  capNotice?: string;
}

/** Text on one line, cut to `n` characters; "" for anything that isn't text. */
export const clip = (s: unknown, n: number) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, n) : "");

/**
 * Untrusted words as one line inside the prompt's fences: no < or >, so nothing in a pack line, a
 * brief, a name or a deck's words can open or close <pack>, <brief>, <deck> or <tasks>.
 */
export const fenced = (s: string | null | undefined) => (s ?? "").replace(/[<>]/g, "").replace(/[\s\u0085]+/g, " ").trim();

/** The team list for a prompt: A1 to A4, name and role, each fenced. */
export function authorsText(pack: RaisePack): string {
  if (!pack.authors.length) return "(none)";
  return pack.authors.map((a) => `${a.ref}: ${fenced(a.name)}${a.role ? `, ${fenced(a.role)}` : ""}`).join("\n");
}

// ----- The prompt ------------------------------------------------------------------------------

export function audienceWords(audience: DeckAudience, stage: DeckStage): string {
  if (audience === "lender") {
    return "a bank or other lender, for a business loan. A loan is not an investment: use no equity words such as shares, valuation, round, equity or investors.";
  }
  return `investors, for a ${stage === "seed" ? "seed" : "pre-seed"} round.`;
}

function outlineText(outline: Outline): string {
  return outline.sections
    .map((s, i) => `${i + 1}. ${s} (layout ${DEFAULT_LAYOUT[s]}): ${SECTION_BRIEF[s]}. ${guidanceFor(s, outline.audience)}`)
    .join("\n");
}

/** The brand's name for the prompt's first line, inside its quotes. */
export const brandForPrompt = (name: string | null | undefined) => fenced(name).replace(/"/g, "'").slice(0, 80) || "the business";

export function packText(pack: RaisePack): string {
  if (!pack.lines.length) return "(nothing yet)";
  return pack.lines.map((l) => `${l.id} [${SOURCE_LABEL_WORDS[l.label]}] ${fenced(l.text)}`).join("\n");
}

/** A number the prompt offers, by its N ref: what a block ask names. */
export interface NumberRef {
  /** "N1", "N2"... in the order the prompt lists them. */
  ref: string;
  meaning: MeasureKey;
  launchId?: string;
  launchName?: string;
  productId?: string;
  connectionId?: string;
  band?: Band | null;
  trend?: Trend;
}

/** The numbers with data, as N refs: sign-ups, their growth, then one per launch (at most 9). */
export function numberRefs(numbers: NumberOptions): NumberRef[] {
  const out: Omit<NumberRef, "ref">[] = [];
  if (numbers.waitlist.hasData) out.push({ meaning: "waitlistSignups", band: numbers.waitlist.band, trend: numbers.waitlist.trend });
  if (numbers.growth.hasData) out.push({ meaning: "signupGrowth" });
  for (const l of (numbers.launches ?? []).slice(0, 9)) out.push({ meaning: "launchSignups", launchId: l.id, launchName: l.name, band: l.band });
  return out.map((r, i) => ({ ref: `N${i + 1}`, ...r }));
}

/** What a number counts, said to the model: the noun to write after its figure, and what it isn't. */
export const NUMBER_TELL: Record<MeasureKey, string> = {
  waitlistSignups: "Counts sign-ups to all your launches, with removed ones left out, not people or teams: one person on two launches counts twice.",
  signupGrowth: "The change in sign-ups between the first and second half of the weeks, as a percent: never a count of anything.",
  launchSignups: "Counts people on this one launch's list, not sign-ups, teams or customers.",
  waitlistPeople: "Counts different people on at least one of your launch lists, each once, as of today: not sign-ups, teams or customers.",
  reachablePeople: "Counts people on your launch lists you may email, as of today: not sign-ups, teams or customers.",
  siteSignups: "Counts people who joined through a form on your own site, as of today: not teams or customers.",
  activeProductUsers: "Counts people who used this one product within its quiet clock: not customers or teams.",
  productUsers: "Counts people signed up to this one product, all time, active or not: never a sign of use.",
  activationRate: "The share of this product's people who finished getting started, a percent with no sign: not a count.",
  inviteSignupRate: "The share of the people you invited who signed up, a percent with no sign: not a count.",
  ga4Sessions: "Counts visits to the whole website: not people or customers.",
  cfVisits: "Counts visits to the whole website, an estimate: not people or customers.",
  searchClicks: "Counts clicks from search results to the website: not people or customers.",
  ga4KeyEvents: "Counts key actions people took on the website: not people or customers.",
  mrr: "An amount of money each month from subscriptions or retainers, as of one month: not a count.",
  monthlyRevenue: "An amount of money taken in each whole month, less refunds: not a count.",
  payingCustomers: "Counts customers paying now: not people, users or teams.",
  arr: "An amount of money a year, as its source states it, not money already earned: never work one out as one month times 12.",
  customerChurn: "The share of the customers a month started with who left in it, a percent with no sign: one month's figure, never a year's, and lower is better.",
  netRevenueRetention: "What existing customers, with any who came back, pay now as a share of what customers paid a year ago, new customers left out, a percent with no sign that can pass 100: money, not a count of customers.",
  retainedShare: "The share still using it after 3 months, a percent with no sign.",
  grossMargin: "Revenue less direct costs as a share of revenue, a percent with no sign.",
  netBurn: "An amount of money: money out less money in over one month.",
  runwayMonths: "Counts months the cash lasts at the current burn.",
  netProfit12m: "An amount of money: profit over 12 months.",
  debtRepayments: "An amount of money paid each month on loans the business already has.",
  cashFlowForecast: "Amounts of money expected to be left each month ahead: a forecast, not what happened.",
  salesForecast: "Amounts of money expected in sales each month ahead: a forecast, not what happened.",
};

/**
 * Words true for a number read by month from a tool (CONNECTOR_MONTHS_ENABLED): a payments tool
 * counts a month's money before refunds, and a typed figure as its source does.
 */
const MONTHS_NUMBER_TELL: Partial<Record<MeasureKey, string>> = {
  monthlyRevenue: "An amount of money taken in each whole month, as its source counts it: not a count.",
};

/** Words true for a level read by month from a tool: each month's figure is where it stood at that month's end. */
const LEVEL_MONTH_TELL: Partial<Record<MeasureKey, string>> = {
  mrr: "An amount of money each month from subscriptions or retainers, as it stood at each month's end: not a count.",
  payingCustomers: "Counts customers paying at each month's end: not people, users or teams.",
  arr: "An amount of money a year, as its source states it at each month's end, not money already earned: never work one out as one month times 12.",
};

/**
 * What a number counts, said to the model (NUMBER_TELL). With month rows on, MONTHS_NUMBER_TELL's
 * words where it has them, and a level read by month (`grain` "month") as it stood at each month's end.
 */
export function numberTell(key: MeasureKey, grain?: MeasureGrain): string {
  if (!isConnectorMonthsEnabled()) return NUMBER_TELL[key];
  return (grain === "month" ? LEVEL_MONTH_TELL[key] : undefined) ?? MONTHS_NUMBER_TELL[key] ?? NUMBER_TELL[key];
}

/** A size for the model in words, never the figure. */
const BAND_TELL: Record<Band, string> = { under_10: "under 10", tens: "tens", hundreds: "hundreds", thousands: "thousands or more" };
const TREND_TELL: Record<Trend, string> = { rising: "rising", falling: "falling", flat: "flat", too_few: "too few to tell" };

/**
 * The grains and windows a number can be asked for, from the registry (with a tool's month rows when
 * on), for its menu line. A level's months are only a chart month by month: its one number is today's.
 */
function grainsTell(e: MeasureEntry, monthRows = false): string {
  const { grains, windows: w } = readsOf(e, monthRows);
  if (!w) return monthOnly(e) ? "One number, for the last finished month, no chart." : "One number as of today, no chart.";
  const levelMonths = !!w.months?.length && !windowsAt(e, monthRows, "total")?.months;
  const parts = [levelMonths ? '"total" for one number as of today, with no months' : '"total" for one number'];
  if (grains.includes("week") && w.weeks?.length) parts.push(`"week" for a chart week by week, "weeks" ${w.weeks.join(", ")}`);
  else if (w.weeks?.length) parts.push(`"weeks" ${w.weeks.join(", ")}`);
  if (grains.includes("month") && w.months?.length) parts.push(`"month" for a chart month by month${levelMonths ? ", each month's figure where it stood at that month's end" : ""}, "months" ${w.months.join(", ")}`);
  else if (w.months?.length) parts.push(`"months" ${w.months.join(", ")}`);
  if (w.days?.length) parts.push(`"days" ${w.days.join(" or ")}`);
  return `Grains: ${parts.join("; ")}.`;
}

/** Who reads this deck, for the menu's slide lines. */
const READERS: Record<Outline["id"], string> = { investor_pre_seed: "Investors at pre-seed", investor_seed: "Investors at seed", lender_loan: "Lenders" };

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * The words to write after a number's token: its noun for a count ("people"), "of" its noun for a
 * share ("41% of people"), and none for a change or an amount. Empty when there are none.
 */
export function nounTell(unit: string, noun: string | null | undefined): string {
  if (!noun) return "";
  if (unit === "count") return ` Write "${noun}" after it.`;
  if (unit === "share") return ` Write "of ${noun}" after it.`;
  return "";
}

/** How big a number is for the model: a share's or a change's size is its base's, so it says "Out of". */
const sizeTell = (unit: string, band: Band | null | undefined) => (band ? ` ${unit === "share" || unit === "change" ? "Out of" : "Size"}: ${BAND_TELL[band]}.` : "");

/**
 * One menu line: what it counts, its scope, period, grains, size and trend, never its figure or the
 * tool. A number the slide wants over whole months (`months`: a lender's 12 months of sales, with
 * month rows on) says how to ask for it.
 */
function menuLineText(l: MenuLine, months?: number): string {
  const e = measureOf(l.key);
  const scope = l.subject ? (e.scope === "launch" ? `, launch "${fenced(l.subject).replace(/"/g, "'")}"` : `, product "${fenced(l.subject).replace(/"/g, "'")}"`) : "";
  const clock = l.key === "activeProductUsers" && l.clockDays ? ` Active means used in the last ${l.clockDays} days.` : "";
  const trend = e.kind === "flow" && l.trend ? ` Trend: ${TREND_TELL[l.trend]}.` : "";
  const wants = months ? ` This slide wants it for each of the last ${months} months: ask "grain" "month", "months" ${months}.` : "";
  return `${l.ref} ${l.key}${scope}: ${numberTell(l.key)}${clock}${nounTell(e.unit, e.noun)} ${grainsTell(e, l.monthRows === true)}${wants}${sizeTell(e.unit, l.band)}${trend}`;
}

/**
 * The menu for a prompt (RAISE_NUMBERS_ENABLED): slide by slide, who reads it and what they look
 * for, the numbers held for it by N ref, then what YouGrow adds as Needs. At most 16 numbers.
 * `slides`, a saved deck's (a rewrite or the fix pass): a number a section's slide already holds over
 * the months it wants isn't asked for again.
 */
function menuText(pack: RaisePack, outline: Outline, slides?: readonly Slide[]): string {
  const menu = pack.menu!;
  const out: string[] = [];
  outline.sections.forEach((section, i) => {
    const rows = menu.evidence.rows.filter((r) => r.section === section);
    const lines = menu.lines.filter((l) => l.section === section);
    const missing = menu.evidence.missing.filter((r) => r.section === section);
    if (!lines.length && !missing.length) return;
    const expected = rows.filter((r) => r.priority === "expected").map((r) => lower(r.label));
    const helps = rows.filter((r) => r.priority === "helps").map((r) => lower(r.label));
    const look = [expected.length ? `look first for ${expected.join(", ")}` : "", helps.length ? `${expected.length ? "then " : "look for "}${helps.join(", ")}` : ""].filter(Boolean).join(", ");
    out.push(`Slide ${i + 1}, ${SECTION_IN_SENTENCE[section]}. ${READERS[outline.id]} ${look}.`);
    const shown = slides?.filter((s) => s.section === section).flatMap((s) => s.blocks) ?? [];
    for (const l of lines) {
      const row = wantedRow(section, pack, l.key);
      out.push(menuLineText(l, row && !holdsItem(row, shown) ? row.months : undefined));
    }
    if (missing.length) out.push(`Missing, YouGrow adds a Needs (never write around it): ${missing.map((r) => r.ask).join("; ")}.`);
  });
  return out.length ? out.join("\n") : "(none has data yet: YouGrow adds the Needs for numbers)";
}

/** A menu line as the N ref a block ask names. */
const refOfLine = (l: MenuLine): NumberRef => ({
  ref: l.ref,
  meaning: l.key,
  ...(l.launchId ? { launchId: l.launchId, launchName: l.subject } : {}),
  ...(l.productId ? { productId: l.productId } : {}),
  ...(l.connectionId ? { connectionId: l.connectionId } : {}),
  band: l.band,
  ...(l.trend ? { trend: l.trend } : {}),
});

/** The N refs a block ask may name: the menu's, or S1's three while real numbers are off. */
export function refsOf(pack: RaisePack): NumberRef[] {
  return pack.menu ? pack.menu.lines.map(refOfLine) : numberRefs(pack.numbers);
}

/**
 * The numbers list for a prompt, one N ref a line, each with what it counts, its grains, its size
 * and its trend: the menu with real numbers on, else S1's lines.
 */
export function numbersText(pack: RaisePack, outline?: Outline, slides?: readonly Slide[]): string {
  if (pack.menu && outline) return menuText(pack, outline, slides);
  const out = numberRefs(pack.numbers).map((r) => {
    const size = r.band ? ` Size: ${BAND_TELL[r.band]}.` : "";
    if (r.meaning === "waitlistSignups") {
      const trend = r.trend ? ` Trend: ${TREND_TELL[r.trend]}.` : "";
      return `${r.ref} waitlistSignups: ${NUMBER_TELL.waitlistSignups} Grains: "total" for one number, "week" for a chart week by week; "weeks" 4, 8 or 12 (12 when left out).${size}${trend}`;
    }
    if (r.meaning === "signupGrowth") return `${r.ref} signupGrowth: ${NUMBER_TELL.signupGrowth} Grain: "total"; "weeks" 4, 8 or 12.`;
    return `${r.ref} launchSignups, launch "${fenced(r.launchName).replace(/"/g, "'")}": ${NUMBER_TELL.launchSignups} Grain: "total" only: one count as of today, no weekly figure.${size}`;
  });
  return out.length ? out.join("\n") : "(none has data yet: YouGrow adds the Needs for numbers)";
}

/**
 * The prompts' rule for Needs. With the menu (RAISE_NUMBERS_ENABLED) YouGrow adds the Needs for
 * numbers, so the model writes them only for words; without it, as S1 said, the model writes the
 * Needs for numbers too, since nothing else adds them.
 */
export const NEEDS_RULE = {
  draft: {
    menu: '- Needs for numbers are added by YouGrow: write a need only for words that are missing. When a slide\'s line says what is missing, never write around it.\n- When words a slide needs are not in the pack, leave them out and add a short "needs" line saying what is missing, such as "team bios" or "who you compete with". Never guess.',
    s1: '- When something a slide needs is not in the pack or the numbers, leave it out and add a short "needs" line saying what is missing, such as "monthly sales" or "how much you\'re raising". Never guess.',
  },
  revise: {
    menu: '- Needs for numbers are added by YouGrow: write a need only for words that are missing.\n- When words the slide needs are not in the deck or the pack, leave them out and add a short "needs" line saying what is missing. Never guess.',
    s1: '- When something the slide needs is not in the deck, the pack or the numbers, leave it out and add a short "needs" line saying what is missing. Never guess.',
  },
} as const;

/** An English deck's language rule: version 4's words, so its prompt is byte for byte as it was. */
export const ENGLISH_RULE = "Plain words any business owner would use, in plain English, whatever language the pack is in: decks are in English for now.";

/**
 * The draft's language rule: English's sentence, or for another language its lines (each after the
 * first starts "- ", as the prompt's rules do): every word in it, a number's noun in it, a name in it
 * for each number (`names`) and, for a lender pack, its ask slide's two headings (`heads`).
 */
export function languageRule(lang: string, audience: DeckAudience): string {
  if (isEnglishDeck(lang)) return ENGLISH_RULE;
  const name = languageName(lang);
  return [
    `Plain words any business owner would use, all in ${name}: the title and every headline, point, compare cell, person line, note and need, whatever language the pack is in.`,
    `The noun a number's line gives is in English: write it in ${name}, right after its token.`,
    `"names": one for each N ref you were given, as {"ref":"N1","name":"..."}, its name being what the number counts in ${name}, as a slide would label it, with no period or "a week" (the slide adds its period), at most 6 words and never a figure.`,
    ...(audience === "lender" ? [`"heads": two short headings in ${name} for the ask slide, "useOfFunds" for what the money is for and "repayment" for how it repays.`] : []),
  ].join("\n- ");
}

export function draftPrompt(pack: RaisePack, outline: Outline, input: Pick<DraftInput, "brief">, today: Date, lang: string = "en"): string {
  return withWritingLanguage(draftPromptText(pack, outline, input, today, lang), lang);
}

function draftPromptText(pack: RaisePack, outline: Outline, input: Pick<DraftInput, "brief">, today: Date, lang: string): string {
  return renderPrompt(DRAFT_PROMPT.id, {
    brand_name: brandForPrompt(pack.brandName),
    audience_words: audienceWords(outline.audience, outline.stage),
    outline: outlineText(outline),
    voice: fenced(pack.voice) || "(none set: plain, warm and direct)",
    pack: packText(pack),
    authors: authorsText(pack),
    numbers: numbersText(pack, outline),
    needs_rule: pack.menu ? NEEDS_RULE.draft.menu : NEEDS_RULE.draft.s1,
    brief: fenced(clip(input.brief, 1500)) || "(none)",
    today: today.toISOString().slice(0, 10),
    language_rule: languageRule(lang, outline.audience),
  });
}

/**
 * The answer's shape: enums for section, layout and grain, a number asked for by its N ref, no item
 * counts (counts are checked in code). A deck in another language (`lang`) also has `names`, and a
 * lender pack's `heads`; an English deck's shape is as it was.
 */
export function responseSchema(lang: string = "en", audience: DeckAudience = "investor"): Record<string, unknown> {
  const base = englishSchema();
  if (isEnglishDeck(lang)) return base;
  const text = { type: "string" };
  const props = base.properties as Record<string, unknown>;
  return {
    ...base,
    properties: {
      ...props,
      names: { type: "array", items: { type: "object", properties: { ref: text, name: text }, required: ["ref", "name"] } },
      ...(audience === "lender" ? { heads: { type: "object", properties: { useOfFunds: text, repayment: text } } } : {}),
    },
  };
}

function englishSchema(): Record<string, unknown> {
  const text = { type: "string" };
  const list = { type: "array", items: text };
  return {
    type: "object",
    properties: {
      title: text,
      slides: {
        type: "array",
        items: {
          type: "object",
          properties: {
            section: { type: "string", enum: [...SECTION_KEYS] },
            layout: { type: "string", enum: [...LAYOUT_KEYS] },
            headline: text,
            points: list,
            compare: {
              type: "object",
              properties: { leftTitle: text, rightTitle: text, rows: { type: "array", items: { type: "object", properties: { left: text, right: text }, required: ["left", "right"] } } },
            },
            people: { type: "array", items: { type: "object", properties: { author: text, line: text }, required: ["author", "line"] } },
            notes: text,
            blocks: {
              type: "array",
              items: {
                type: "object",
                properties: { key: text, ref: text, grain: { type: "string", enum: ["total", "week", "month"] }, weeks: { type: "integer" }, months: { type: "integer" }, days: { type: "integer" } },
                required: ["key", "ref", "grain"],
              },
            },
            needs: list,
            sources: list,
          },
          required: ["section", "layout", "headline", "points", "notes"],
        },
      },
    },
    required: ["title", "slides"],
  };
}

// ----- Checking the answer ---------------------------------------------------------------------

const Str = z.string().catch("");
/** One slide as the model wrote it, every field read softly (a draft's and a revise's answer share it). */
export const ModelSlideSchema = z.object({
  section: Str,
  layout: Str,
  headline: Str,
  points: z.array(Str).catch([]),
  compare: z
    .object({ leftTitle: Str, rightTitle: Str, rows: z.array(z.object({ left: Str, right: Str })).catch([]) })
    .nullish()
    .catch(null),
  people: z.array(z.object({ author: Str, line: Str })).catch([]),
  notes: Str,
  blocks: z
    .array(
      z.object({
        key: Str,
        ref: Str,
        grain: Str,
        weeks: z.number().nullish().catch(null),
        months: z.number().nullish().catch(null),
        days: z.number().nullish().catch(null),
        /** A revise in another language: the block's name in it (rewrite.ts). */
        name: z.string().optional().catch(undefined),
      }),
    )
    .catch([]),
  needs: z.array(Str).catch([]),
  sources: z.array(Str).catch([]),
});
const ModelAnswer = z.object({
  title: Str,
  slides: z.array(ModelSlideSchema),
  /** A deck in another language: each number's name in it, by N ref. */
  names: z.array(z.object({ ref: Str, name: Str })).catch([]),
  /** A lender pack in another language: its ask slide's two headings. */
  heads: z.object({ useOfFunds: Str, repayment: Str }).partial().nullish().catch(null),
});
export type ModelSlide = z.infer<typeof ModelSlideSchema>;

const MODEL_TOKEN = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** A capital letter no deck uses, standing for a token while text is cut into sentences: a sentence may start with a number. */
const STAND_IN = "\u{10400}";

/**
 * The model's {{b1}} tokens renamed to the blocks' ids. A token for one of the slide's own blocks
 * (`keep`, when a revise shows the model the slide as it is) stays. Any other names a number the
 * slide doesn't have (one it never asked for, or one with no data), so its whole sentence is left
 * out: without the number, "{{b1}} customers paying today." would say something else, or nothing.
 */
export function renameTokens(text: string, ids: ReadonlyMap<string, string>, dropped: string[], lang: string, keep: ReadonlySet<string> = new Set()): string {
  /** Each token renamed, in order; null for one the slide has no number for. */
  const tokens: Array<string | null> = [];
  const marked = text.replaceAll(STAND_IN, "").replace(MODEL_TOKEN, (m, inner: string) => {
    const own = /^(mb_[a-z0-9]{8})(?::(period))?$/.exec(inner);
    const t = /^(b[1-3])(?::(period))?$/.exec(inner);
    const id = own && keep.has(own[1]!) ? own[1]! : t ? ids.get(t[1]!) : undefined;
    if (!id) dropped.push(m);
    tokens.push(id ? `{{${id}${(own ?? t)![2] ? ":period" : ""}}}` : null);
    return STAND_IN;
  });
  let next = 0;
  const filled = (tokens.includes(null) ? sentencesOf(marked, lang) : [marked]).map((sentence) => {
    let gap = false;
    const out = sentence.replaceAll(STAND_IN, () => {
      const token = tokens[next++] ?? null;
      gap ||= token === null;
      return token ?? "";
    });
    return gap ? "" : out;
  });
  return filled
    .join("")
    .replace(/ {2,}/g, " ")
    .trim();
}

/** Comparison rows with their tokens renamed (`t`): a row that lost the words on one side is left out whole. */
export function compareRows(rows: ReadonlyArray<{ left: string; right: string }>, t: (text: string) => string): Array<{ left: string; right: string }> {
  return rows.flatMap((r) => {
    const [left, right] = [t(r.left), t(r.right)];
    const lost = (!left && r.left.trim()) || (!right && r.right.trim());
    return lost || !(left || right) ? [] : [{ left, right }];
  });
}

/** What the person is told when words were left out for a number the slide doesn't have. */
export const gapWarning = (n: number) => `Slide ${n}: YouGrow left out a sentence, as it named a number YouGrow doesn't have.`;

export interface BuildCtx {
  outline: Outline;
  pack: RaisePack;
  reader: MetricReader;
  now: Date;
  /** The currencies the deck already holds, which its new numbers may show whatever the switch says (deckCurrencies). */
  held?: ReadonlySet<Currency>;
  /** The deck's language when it isn't English (language.ts): its numbers, dates and fallbacks follow it. */
  language?: string;
  /** A deck in another language: each number's name in it, by numberKey. */
  names?: ReadonlyMap<string, string>;
}

/** A number's key for its name in a deck's language: its meaning, and its launch or product. */
export const numberKey = (r: Pick<BlockRequest, "meaning" | "launchId" | "productId">) => [r.meaning, r.launchId ?? r.productId].filter(Boolean).join(":");

/**
 * A request with its name in the deck's language: the deck's own for that number when it has one,
 * so one number is named one way throughout, else the name the model gave the block.
 */
export function named(req: BlockRequest, c: Pick<BuildCtx, "language" | "names">): BlockRequest {
  if (isEnglishDeck(c.language)) return req;
  const name = c.names?.get(numberKey(req));
  return name ? { ...req, name } : req;
}

/** The names the model gave, by numberKey, for a deck in another language: each ref it was offered, once. */
export function namesFrom(answer: ReadonlyArray<{ ref: string; name: string }>, pack: RaisePack): Map<string, string> {
  const refs = new Map(refsOf(pack).map((r) => [r.ref, r]));
  const out = new Map<string, string>();
  for (const a of answer) {
    const r = refs.get(a.ref.trim().toUpperCase());
    const name = clip(a.name, 80).replace(/[<>{}]/g, "");
    if (!r || !name) continue;
    const key = numberKey({ meaning: r.meaning, launchId: r.launchId, productId: r.productId });
    if (!out.has(key)) out.set(key, name);
  }
  return out;
}

/** A deck's names as kept on it (DeckWords.numbers), and back. */
export const namesToWords = (names: ReadonlyMap<string, string>): DeckWords["numbers"] => [...names].slice(0, L.namedNumbers).map(([key, name]) => ({ key, name }));
export const namesOfWords = (words: DeckWords | null | undefined): Map<string, string> => new Map((words?.numbers ?? []).map((n) => [n.key, n.name]));

const WEEKS = new Set([4, 8, 12]);

/**
 * A menu number as a server request: the grain asked when the registry offers it, else one figure,
 * with the one window that fits the grain (the registry's default when the ask names none).
 */
export function requestFor(r: NumberRef, ask: { grain?: string; weeks?: number | null; months?: number | null; days?: number | null }): BlockRequest {
  const e = measureOf(r.meaning);
  // A tool's month rows, when on, offer more months and a chart by month (the reader checks again);
  // a level's months only as a chart, so one figure of it over months is never asked.
  const monthRows = isConnectorMonthsEnabled();
  const reads = readsOf(e, monthRows);
  const grain = (ask.grain === "week" || ask.grain === "month") && reads.grains.includes(ask.grain) ? ask.grain : "total";
  const w = windowsAt(e, monthRows, grain);
  const pick = <T extends number>(list: readonly T[] | undefined, v: number | null | undefined) => (v != null && list?.includes(v as T) ? (v as T) : undefined);
  const weeks = pick(w?.weeks, ask.weeks);
  const months = pick(w?.months, ask.months);
  const days = pick(w?.days, ask.days);
  const win = grain === "month" ? { months } : grain === "week" ? { weeks } : months ? { months } : days ? { days } : weeks ? { weeks } : {};
  const req: BlockRequest = { meaning: r.meaning, grain, ...win };
  for (const k of ["weeks", "months", "days"] as const) if (req[k] === undefined) delete req[k];
  if (r.launchId) req.launchId = r.launchId;
  if (r.productId) req.productId = r.productId;
  if (r.connectionId) req.connectionId = r.connectionId;
  return req;
}

/**
 * The model's block asks, as server requests: each number by its N ref in the prompt's list, the
 * default window 12 weeks. An unknown ref is left out with a warning. At most `room` of them (a
 * slide holds 3 blocks).
 */
export function requestsOf(m: ModelSlide, pack: RaisePack, warnings: string[], n: number, room: number = L.blocks): Array<{ key: string; req: BlockRequest }> {
  const refs = new Map(refsOf(pack).map((r) => [r.ref, r]));
  const out: Array<{ key: string; req: BlockRequest }> = [];
  for (const b of m.blocks) {
    if (out.length >= room) break;
    if (!/^b[1-3]$/.test(b.key) || out.some((o) => o.key === b.key)) continue;
    const r = refs.get(b.ref.trim().toUpperCase());
    if (!r) {
      warnings.push(`Slide ${n} asked for a number YouGrow doesn't hold, so it was left out.`);
      continue;
    }
    // A block's own name (a revise in another language) goes with its request; fills read it only for such a deck.
    const own = clip(b.name, 80).replace(/[<>{}]/g, "");
    if (pack.menu) {
      out.push({ key: b.key, req: { ...requestFor(r, b), ...(own ? { name: own } : {}) } });
      continue;
    }
    const weeks = (b.weeks && WEEKS.has(b.weeks) ? b.weeks : 12) as 4 | 8 | 12;
    if (r.meaning === "launchSignups") {
      out.push({ key: b.key, req: { meaning: r.meaning, grain: "total", launchId: r.launchId, ...(own ? { name: own } : {}) } });
      continue;
    }
    out.push({ key: b.key, req: { meaning: r.meaning, grain: r.meaning === "waitlistSignups" && b.grain === "week" ? "week" : "total", weeks, ...(own ? { name: own } : {}) } });
  }
  return out;
}

/** The item a slide wants a number over whole months for (a lender's 12 months of sales), when it is held and the number's source reaches them. */
function wantedRow(section: SectionKey, pack: RaisePack, meaning: MeasureKey): (EvidenceRow & { months: MeasureMonths }) | undefined {
  const row = pack.menu?.evidence.rows.find((r) => r.section === section && r.months && r.state === "held" && EVIDENCE_ITEMS[r.key].measures.includes(meaning));
  return row?.months && reachesMonths(meaning, row.months) ? (row as EvidenceRow & { months: MeasureMonths }) : undefined;
}

/**
 * The whole months a slide wants a number over (a lender's 12 months of sales), when the item it
 * shows is held and the number's source reaches them; else undefined.
 */
export function wantedMonths(section: SectionKey, pack: RaisePack, meaning: MeasureKey): MeasureMonths | undefined {
  return wantedRow(section, pack, meaning)?.months;
}

/**
 * Whether a number shown holds the item a slide wants: YouGrow's, over at least the whole months it
 * is wanted over when it is, or one the person typed of it, which meets its Need as before (meetsMonths).
 */
function holdsItem(row: Pick<EvidenceRow, "key" | "months">, shown: readonly MetricBlock[]): boolean {
  const measures: readonly string[] = EVIDENCE_ITEMS[row.key].measures;
  return shown.some((x) => (x.meaning === "typed" ? !!x.about && measures.includes(x.about) : measures.includes(x.meaning) && (x.months ?? 0) >= (row.months ?? 0)));
}

/**
 * The Needs of whole months a slide wants (a lender's 12 months of sales) whose default the model's
 * asks left no room for: the asks keep their place, and the Need stays unless a number on the slide
 * holds those months.
 */
function crowdedOut(section: SectionKey, pack: RaisePack, left: readonly MetricBlock[], shown: readonly MetricBlock[]): Array<{ text: string; evidence: string }> {
  return left.flatMap((b) => {
    const row = b.meaning === "typed" ? undefined : wantedRow(section, pack, b.meaning);
    return !row || holdsItem(row, shown) ? [] : [{ text: row.ask, evidence: row.key }];
  });
}

/** The names of an item's numbers, as a Need for one of them says it: the item's own Need covers them all. None for a Need with no item. */
export const itemNames = (evidence: string | undefined): string[] => (evidence && Object.hasOwn(EVIDENCE_ITEMS, evidence) ? EVIDENCE_ITEMS[evidence as EvidenceKey].measures.map((k) => BLOCK_SHORT[k]) : []);

/**
 * The expected items the menu counted as held only because a tool gives them (nothing of theirs was
 * read yet) that gave no figure when read for this slide: they are missing after all. Each becomes
 * its item's Need, never a second one in the number's own name (`names`), and the reason is said
 * once. One that does have a figure, left out by the model, is no Need: the person can insert it.
 */
async function emptied(section: SectionKey, c: BuildCtx, shown: readonly MetricBlock[], warnings: string[]): Promise<{ wanted: Array<{ text: string; evidence: string }>; names: Set<string> }> {
  const wanted: Array<{ text: string; evidence: string }> = [];
  const names = new Set<string>();
  for (const row of c.pack.menu?.evidence.rows ?? []) {
    if (row.section !== section || row.priority !== "expected" || row.state !== "held") continue;
    const numbers = row.offered.filter((a) => !STAND_INS.has(a.key));
    if (!numbers.length || numbers.some((a) => a.state !== "readable") || holdsItem(row, shown)) continue;
    const said: string[] = [];
    let holds = false;
    for (const a of numbers) {
      const window = row.months ? { grain: readsOf(measureOf(a.key), isConnectorMonthsEnabled()).grains.includes("month") ? "month" : "total", months: row.months } : {};
      const f = await fillBlock(c.reader, requestFor({ ref: "", meaning: a.key, connectionId: connectionOf(a) }, window), { held: c.held, language: c.language });
      if (f.block.value !== null) {
        holds = true;
        break;
      }
      if (f.warning) said.push(f.warning);
    }
    if (holds) continue;
    wanted.push({ text: row.ask, evidence: row.key });
    for (const name of itemNames(row.key)) names.add(name);
    for (const w of said) if (!warnings.includes(w)) warnings.push(w);
  }
  return { wanted, names };
}

/**
 * A slide's default numbers. With the menu: its first held number, over the whole months the slide
 * wants it when its source reaches them (a lender's 12 months of sales, by month), else as a chart
 * when the registry's own grains have a series and the layout draws one, else as one figure; none
 * on a layout that shows no numbers, and never people signed up to a product. A tool's month rows
 * (CONNECTOR_MONTHS_ENABLED) change only the wanted months: every other default is as before, so a
 * read by month happens only when asked for or wanted. Off: the traction slide's weekly sign-ups
 * chart and its total, when there are sign-ups.
 */
function defaultRequests(section: SectionKey, pack: RaisePack, layout: LayoutKey = DEFAULT_LAYOUT[section]): BlockRequest[] {
  if (pack.menu) {
    const line = pack.menu.lines.find((l) => l.section === section && l.key !== "productUsers");
    if (!line || LAYOUTS[layout].blocks === 0) return [];
    const e = measureOf(line.key);
    const months = wantedMonths(section, pack, line.key);
    if (months) return [requestFor(refOfLine(line), { grain: readsOf(e, isConnectorMonthsEnabled()).grains.includes("month") ? "month" : "total", months })];
    const chart = LAYOUTS[layout].chart ? (e.grains.includes("week") ? "week" : e.grains.includes("month") ? "month" : null) : null;
    return [requestFor(refOfLine(line), { grain: chart ?? "total" })];
  }
  if (section !== "traction" || !pack.numbers.waitlist.hasData) return [];
  return [
    { meaning: "waitlistSignups", grain: "week", weeks: 12 },
    { meaning: "waitlistSignups", grain: "total", weeks: 12 },
  ];
}

/**
 * A slide's Needs. With the menu, YouGrow's first: each expected number missing here (with its
 * evidence key), the whole months the slide wants that the model's asks left no room for and the
 * expected numbers a tool turned out not to have (`wanted`: crowdedOut and emptied), what the pack
 * couldn't see for this section and the amount, then what the model
 * said; one of each evidence key and each text, at most 4. Off, as S1: the model's, then the pack's,
 * then the amount.
 */
export function needsFor(section: SectionKey, pack: RaisePack, extra: string[], wanted: ReadonlyArray<{ text: string; evidence: string }> = []): SlideNeed[] {
  if (pack.menu) {
    const server: SlideNeed[] = [];
    const add = (text: string, evidence?: string) => {
      const t = clip(text, L.need);
      if (!t || server.length >= L.needs || server.some((x) => x.text === t || (evidence && x.evidence === evidence))) return;
      server.push({ id: newId("nd"), text: t, ...(evidence ? { evidence } : {}) });
    };
    for (const r of pack.menu.evidence.missing) if (r.section === section) add(r.ask, r.key);
    for (const w of wanted) add(w.text, w.evidence);
    for (const k of pack.missing) if (MISSING_SECTION[k] === section) add(MISSING_WORDS[k]);
    if (AMOUNT_NEED[section]) add(AMOUNT_NEED[section]!);
    for (const t of extra) add(t);
    return server;
  }
  const texts = [
    ...extra,
    ...pack.missing.filter((k) => MISSING_SECTION[k] === section).map((k) => MISSING_WORDS[k]),
    ...(AMOUNT_NEED[section] ? [AMOUNT_NEED[section]!] : []),
  ]
    .map((t) => clip(t, L.need))
    .filter(Boolean);
  return [...new Set(texts)].slice(0, L.needs).map((text) => ({ id: newId("nd"), text }));
}

/** Server blocks filled now; one with no data becomes the words of a Needs instead, never a 0. */
export async function filled(
  reqs: BlockRequest[],
  reader: MetricReader,
  warnings: string[],
  held?: ReadonlySet<Currency>,
  lang?: Pick<BuildCtx, "language" | "names">,
): Promise<{ blocks: MetricBlock[]; needs: string[] }> {
  const blocks: MetricBlock[] = [];
  const needs: string[] = [];
  for (const req of reqs) {
    const f = await fillBlock(reader, lang ? named(req, lang) : req, { held, language: lang?.language });
    if (f.warning) warnings.push(f.warning);
    if (f.block.value === null) {
      if (f.need) needs.push(f.need);
      continue;
    }
    blocks.push(f.block);
  }
  return { blocks, needs };
}

/** A team slide's people, only from the brand's own team list by A number; with none named, the whole list. */
export function teamPeople(asked: ModelSlide["people"], pack: RaisePack, n: number, warnings: string[]): NonNullable<Slide["people"]> {
  const byRef = new Map(pack.authors.map((a) => [a.ref, a]));
  const picked: NonNullable<Slide["people"]> = [];
  for (const p of asked) {
    const a = byRef.get(p.author.trim());
    if (!a) {
      warnings.push(`Slide ${n} named someone who isn't on your team list, so they were left out.`);
      continue;
    }
    if (picked.some((x) => x.authorId === a.id)) continue;
    picked.push({ name: a.name, role: a.role, line: clip(p.line, L.personLine) || clip(a.bio, L.personLine), authorId: a.id });
  }
  if (!picked.length) for (const a of pack.authors) picked.push({ name: a.name, role: a.role, line: clip(a.bio, L.personLine), authorId: a.id });
  return picked.slice(0, L.people);
}

export interface BuildSlide {
  section: SectionKey;
  /** The slide's number, for warnings. */
  n: number;
  /** The layout asked for; else the model's, else the section's default. */
  layout?: LayoutKey;
  /** The prompt stamped on the slide's AI original. */
  prompt?: string;
}

/** One slide from the model's answer: checked, capped, numbers filled by the server. */
export async function buildSlide(m: ModelSlide, at: BuildSlide, c: BuildCtx, warnings: string[]): Promise<Slide> {
  const { section, n } = at;
  const layout: LayoutKey = at.layout ?? ((LAYOUT_KEYS as readonly string[]).includes(m.layout) ? (m.layout as LayoutKey) : DEFAULT_LAYOUT[section]);

  // Numbers: the model's asks, then the slide's defaults, all filled here. A block with no data
  // becomes a need, and its tokens go.
  const asked = requestsOf(m, c.pack, warnings, n);
  const ids = new Map<string, string>();
  const blocks: MetricBlock[] = [];
  const needTexts: string[] = [];
  for (const { key, req } of asked) {
    const f = await fillBlock(c.reader, named(req, c), { held: c.held, language: c.language });
    if (f.warning) warnings.push(f.warning);
    if (f.block.value === null) {
      if (f.need) needTexts.push(f.need);
      continue;
    }
    ids.set(key, f.block.id);
    blocks.push(f.block);
  }
  // A default the model's asks already give is left out: the same number and grain. For the 12
  // months a slide wants (a lender's sales, with month rows on), the same grain and months, or on a
  // layout that draws no chart a flow's total over those months, so 3 months asked keep the 12.
  const gives = (r: BlockRequest, d: BlockRequest) =>
    wantedMonths(section, c.pack, d.meaning) === undefined
      ? r.grain === d.grain
      : r.months === d.months && (r.grain === d.grain || (!LAYOUTS[layout].chart && r.grain === "total" && measureOf(d.meaning).kind === "flow"));
  const defaults = defaultRequests(section, c.pack, layout).filter((d) => !asked.some((a) => a.req.meaning === d.meaning && gives(a.req, d)));
  const more = await filled(defaults, c.reader, warnings, c.held, c);
  const room = Math.max(0, L.blocks - blocks.length);
  blocks.push(...more.blocks.slice(0, room));
  needTexts.push(...more.needs);
  const none = await emptied(section, c, blocks, warnings);
  const wanted = [...crowdedOut(section, c.pack, more.blocks.slice(room), blocks), ...none.wanted];

  const dropped: string[] = [];
  const t = (s: string, max: number) => clip(renameTokens(s, ids, dropped, deckLanguage(c.language)), max);
  const headline = t(m.headline, L.headline);
  const points = m.points.map((p) => t(p, L.point)).filter(Boolean).slice(0, pointsCap(layout, section, c.outline.stage));
  // A deck in another language never falls back to English words: a heading left out stays empty.
  const english = isEnglishDeck(c.language);
  const rows = layout === "compare" && m.compare ? compareRows(m.compare.rows, (cell) => t(cell, L.compareCell)).slice(0, L.compareRows) : [];
  const compare =
    m.compare && rows.length
      ? {
          leftTitle: clip(m.compare.leftTitle, L.compareTitle) || (english ? "Today" : ""),
          rightTitle: clip(m.compare.rightTitle, L.compareTitle) || (english ? "With us" : ""),
          rows,
        }
      : undefined;
  // The notes name their numbers as the slide does, so they show the block's figure and change with it.
  const notes = t(m.notes, L.notes);
  if (dropped.length) warnings.push(gapWarning(n));

  const people = section === "team" || layout === "team" ? teamPeople(m.people, c.pack, n, warnings) : undefined;

  const known = new Set(c.pack.lines.map((l) => l.id));
  return {
    id: newId("sl"),
    section,
    layout,
    headline: headline || (section === "cover" ? c.pack.brandName || (english ? SECTION_LABEL.cover : "") : english ? SECTION_LABEL[section] : ""),
    points,
    ...(compare ? { compare } : {}),
    ...(people ? { people } : {}),
    blocks,
    notes,
    needs: needsFor(section, c.pack, [...m.needs, ...needTexts].filter((x) => !none.names.has(x)), wanted),
    sources: [...new Set(m.sources.map((s) => s.trim()).filter((s) => known.has(s)))].slice(0, L.sources),
    ai: { headline: clip(headline, L.headline), points, notes, at: c.now.toISOString(), prompt: at.prompt ?? DRAFT_PROMPT_TAG },
  };
}

/** One slide of the outline from the model's answer, or the outline alone when the model left it out. */
async function slideFrom(m: ModelSlide | undefined, i: number, c: BuildCtx, warnings: string[]): Promise<Slide> {
  const section = c.outline.sections[i]!;
  if (!m) return outlineSlide(section, c, "", warnings);
  return buildSlide(m, { section, n: i + 1 }, c, warnings);
}

/** A slide of the outline alone: its section, its layout, the server's numbers and what it needs. No model words. */
export async function outlineSlide(section: SectionKey, c: BuildCtx, title: string, warnings: string[], layout: LayoutKey = DEFAULT_LAYOUT[section]): Promise<Slide> {
  const { blocks, needs } = await filled(defaultRequests(section, c.pack, layout), c.reader, warnings, c.held, c);
  const none = await emptied(section, c, blocks, warnings);
  const slideNeeds = needsFor(section, c.pack, needs.filter((x) => !none.names.has(x)), none.wanted);
  const people = section === "team" && c.pack.authors.length ? c.pack.authors.map((a) => ({ name: a.name, role: a.role, line: clip(a.bio, L.personLine), authorId: a.id })) : undefined;
  return {
    id: newId("sl"),
    section,
    layout,
    // In another language a slide's English section name is never its headline: it stays empty, and the studio names the section.
    headline: section === "cover" ? title : isEnglishDeck(c.language) ? SECTION_LABEL[section] : "",
    points: [],
    ...(people ? { people } : {}),
    blocks,
    notes: "",
    needs: slideNeeds.length ? slideNeeds : [{ id: newId("nd"), text: OUTLINE_NEED }],
    sources: [],
  };
}

/** The outline as slides: what New deck saves without a model. */
export async function outlineDeck(c: BuildCtx, title: string, warnings: string[] = []): Promise<Slide[]> {
  const out: Slide[] = [];
  for (const section of c.outline.sections) out.push(await outlineSlide(section, c, title, warnings));
  return out;
}

/** The model's answer as slides, one per outline line in order; null when it can't be read at all. */
export async function slidesFromAnswer(answer: unknown, c: BuildCtx): Promise<{ title: string; slides: Slide[]; warnings: string[]; words?: DeckWords } | null> {
  const parsed = ModelAnswer.safeParse(answer);
  if (!parsed.success || !parsed.data.slides.length) return null;
  const warnings: string[] = [];
  // A deck in another language: the model's names go on every number it fills, and are kept on the deck.
  let words: DeckWords | undefined;
  if (!isEnglishDeck(c.language)) {
    const names = namesFrom(parsed.data.names, c.pack);
    c.names = names;
    const heads = parsed.data.heads ?? {};
    const head = (s: string | undefined) => clip(s, 60).replace(/[<>{}]/g, "");
    const useOfFunds = c.outline.audience === "lender" ? head(heads.useOfFunds) : "";
    const repayment = c.outline.audience === "lender" ? head(heads.repayment) : "";
    words = { ...(names.size ? { numbers: namesToWords(names) } : {}), ...(useOfFunds ? { useOfFunds } : {}), ...(repayment ? { repayment } : {}) };
  }
  if (parsed.data.slides.length > c.outline.sections.length) warnings.push("The draft had more slides than the outline, so the extra ones were left out.");
  const slides: Slide[] = [];
  for (let i = 0; i < c.outline.sections.length; i += 1) slides.push(await slideFrom(parsed.data.slides[i], i, c, warnings));
  return { title: clip(parsed.data.title, L.title), slides, warnings: [...new Set(warnings)], ...(words ? { words } : {}) };
}

/** Draft a new deck and save it as version 1. The caller has checked the switch, the role, brandCanUse and the limits. */
export async function draftDeck(ctx: TenantContext, input: DraftInput, deps: DraftDeps = {}): Promise<RaiseResult<Drafted>> {
  const clock = deps.clock ?? Date.now;
  const started = clock();
  const stage = stageFor(input.audience, input.stage);
  const outline = outlineFor(input.audience, stage);
  const now = deps.now?.() ?? new Date();
  const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
  const reader = metricReader(ctx, { db: deps.db, ...deps.metrics, now: () => now });
  const pack = await raiseContext(ctx, { audience: input.audience, stage }, { db: deps.db, loadTenant: async () => tenant, ...deps.pack, reader });
  // RAISE_DECK_LANGUAGES_ENABLED: the language the caller checked; off, every deck is English.
  const lang = isRaiseDeckLanguagesEnabled() ? deckLanguage(input.language) : "en";
  const c: BuildCtx = { outline, pack, reader, now, ...(isEnglishDeck(lang) ? {} : { language: lang }) };
  // A tool's numbers are read once, all at once, before any slide is built.
  if (pack.menu) await Promise.all(pack.menu.lines.filter((l) => l.connectionId).map((l) => readMeasure(reader.measures, { key: l.key, connectionId: l.connectionId })));

  const generate = deps.generate ?? generateJsonWithSchema;
  const usage = aiUsage(ctx, "raise_write", { db: deps.db, tenant });
  const raw = await generate(draftPrompt(pack, outline, input, now, lang), {
    schema: responseSchema(lang, input.audience),
    timeoutMs: DRAFT_TIMEOUT_MS,
    temperature: 0.4,
    thinkingBudget: THINKING,
    usage,
  }).catch(() => null);
  const answer = raw ? await slidesFromAnswer(parseFirstJson(raw), c) : null;

  // The fix pass (RAISE_NUMBERS_ENABLED): slides whose words claim more than their numbers are
  // rewritten once, together, while the route has time; on any failure the draft stands. Its claims
  // read English words, so a deck in another language has none (checks.ts).
  if (answer && pack.menu && isRaiseNumbersEnabled() && isEnglishDeck(lang) && ROUTE_MS - (clock() - started) >= FIX_MIN_LEFT_MS) {
    const { fixClaims } = await import("./rewrite");
    const fixed = await fixClaims(answer.slides, { ...c, stage, audience: input.audience }, { generate, usage });
    answer.slides = fixed.slides;
    for (const n of fixed.fixed) answer.warnings.push(CHANGE_WARNINGS.claimsFixed(n));
  }

  const typedTitle = clip(input.title, L.title);
  // A deck in another language falls back to the brand's name, never the English kind of deck, when it has one.
  let title = typedTitle || answer?.title || pack.brandName || kindLabel(input.audience, stage);
  const warnings = answer?.warnings ?? [];
  let slides = answer?.slides ?? (await outlineDeck(c, title, warnings));
  // A draft the chat asked for is read as it would be saved: each part holding one of the brand's
  // own cap table figures is left out, whatever the brief or the model said, and the warnings say
  // which (capTableMatch.ts). When the check couldn't run, nothing is saved: try again in a minute.
  // When the tool itself couldn't be read, the draft is saved and its warnings say the numbers went unchecked.
  let capNotice: string | null = null;
  if (input.by === "vizzy") {
    const check = await capTableCheck(ctx, { places: deckPlaces(slides, title) }, { db: deps.db, ...deps.capTable });
    const cap = check.issues;
    capNotice = check.notice;
    if (capNotice) warnings.push(capNotice);
    // Nothing is saved, so there is no number to take out: the words keep only the step that is the person's.
    if (cap.some((i) => i.where === null)) return { ok: false, status: 422, error: "cap_unchecked", issues: capTableIssueLines(cap.filter((i) => i.where === null).map((i) => ({ ...i, words: capWordsWithoutTakeOut(i.words) }))).slice(0, 1) };
    if (cap.length) {
      // A part showing a matched block's figure through its token goes with the block.
      const wheres = capPartsWithBlocks(slides, new Set(cap.map((i) => i.where!)));
      if (wheres.has("title")) title = pack.brandName || kindLabel(input.audience, stage);
      slides = withoutCapParts(slides, wheres, title);
      const now = { title, slides };
      // For someone who can't read the cap table nothing was compared, and the words say so.
      const readersOnly = cap.every((i) => i.code === "cap_readers_only");
      warnings.push(...[...wheres].map((w) => capLeftOutWords(w, now, readersOnly)));
    }
  }
  // What made the words (LOOPS_ENABLED, learning loops step 5): raise_write, by Vizzy when the
  // chat asked for the deck. Nothing learns for decks yet, so reading after the call changes no
  // prompt. The deck keeps no stamp: its `made` names the prompt that wrote it.
  const made = answer ? (await learnedFor(ctx, "raise_write", { promptId: DRAFT_PROMPT.id, ...(input.by === "vizzy" ? { by: "vizzy" as const } : {}) }, { now })).stamp : null;
  const saved = await createRaiseDoc(
    ctx,
    {
      audience: input.audience,
      stage,
      title,
      slides,
      sources: pack.lines,
      outline: outlineIdFor(input.audience, stage),
      ...(answer ? { made: { promptId: DRAFT_PROMPT.id, version: DRAFT_PROMPT.version, model: TEXT_MODEL } } : {}),
      by: answer ? "vizzy" : input.by,
      note: answer ? NOTE_WORDS.firstDraft : NOTE_WORDS.outline,
      // RAISE_REASONS_ENABLED: a new deck starts in the brand's default look; off, none is stored (Clean).
      ...(isRaiseReasonsEnabled() ? { look: defaultLookOf(tenant) } : {}),
      ...(isEnglishDeck(lang) ? {} : { language: lang, ...(answer?.words ? { languageWords: answer.words } : {}) }),
    },
    deps,
  );
  if (!saved.ok) return saved;
  // Counted made once, as the deck is saved with the model's words; an outline alone made none.
  if (made) await countMade(ctx, "raise_write", made, { type: "raise_doc", db: deps.db, now });
  // AI credits: a deck saved with the model's words counts once; an outline alone costs nothing.
  if (answer) await countAction(ctx, "deck_draft", 1, { db: deps.db, now: () => now });
  return { ok: true, value: { doc: saved.value, drafted: Boolean(answer), warnings: [...new Set(warnings)], ...(pack.menu ? { menu: pack.menu } : {}), ...(capNotice ? { capNotice } : {}) } };
}
