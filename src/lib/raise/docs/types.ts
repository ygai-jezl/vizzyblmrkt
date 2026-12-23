import { z } from "zod";
import { MEASURE_KEYS, canType, isMeasureKey, measureOf, type MeasureKey } from "@/lib/metrics/measures";
import { RAISE_CURRENCIES } from "@/lib/raise/pipeline/presets";

/**
 * A deck for investors or a pack for lenders (`raise_docs`, regional): one document per deck,
 * holding its slides, every kept version with its change note and the context lines its first
 * draft read. Versions live inside the deck's own document, so a save is one transaction on one
 * document. Pure and client safe: zod and the measure registry only.
 */

export const RAISE_DOC_LIMITS = {
  /** Numbers a deck in another language keeps a name for (DeckWords.numbers): the menu's 16, with room. */
  namedNumbers: 24,
  decks: 20,
  versionsKept: 12,
  /** Versions kept in all: the newest 11 and version 1, plus every version someone was sent (decision 8), under `bytes`. */
  versionsMax: 40,
  /** Versions marked as sent: with version 1 and the newest 11, never more than versionsMax. */
  sent: 28,
  fundName: 80,
  changes: 200,
  slides: 16,
  minSlides: 3,
  title: 80,
  headline: 160,
  points: 4,
  point: 160,
  notes: 1200,
  blocks: 3,
  needs: 4,
  need: 120,
  compareRows: 4,
  compareCell: 80,
  compareTitle: 40,
  people: 4,
  personName: 60,
  personRole: 60,
  personLine: 120,
  typedName: 60,
  typedFrom: 60,
  wanted: 60,
  /** Room for 12 months said in one message. */
  quote: 400,
  note: 200,
  series: 12,
  sources: 30,
  sourceText: 220,
  /** Files saved from the deck (Save to Google Slides), newest first. */
  exports: 20,
  bytes: 700_000,
  maxValue: 1e12,
} as const;

const L = RAISE_DOC_LIMITS;

/**
 * A deck (this file), an investor update (src/lib/raise/updates/types.ts, RAISE_UPDATES_ENABLED), the
 * brand's FAQ of questions investors asked (src/lib/raise/said/faq.ts, RAISE_REASONS_ENABLED), its
 * data room checklist (src/lib/raise/room/types.ts, RAISE_ROOM_ENABLED), or an application's
 * questions and answers (src/lib/raise/applications/types.ts, RAISE_APPLICATIONS_ENABLED). Only decks
 * are listed and counted toward the deck limit.
 */
export const RAISE_DOC_KINDS = ["deck", "update", "faq", "room", "application"] as const;
export type RaiseDocKind = (typeof RAISE_DOC_KINDS)[number];

export const DECK_AUDIENCES = ["investor", "lender"] as const;
export type DeckAudience = (typeof DECK_AUDIENCES)[number];

/** loan only with a lender; pre_seed and seed only with an investor. */
export const DECK_STAGES = ["pre_seed", "seed", "loan"] as const;
export type DeckStage = (typeof DECK_STAGES)[number];
export const INVESTOR_STAGES = ["pre_seed", "seed"] as const;

export const SECTION_KEYS = [
  "cover",
  "problem",
  "solution",
  "product",
  "traction",
  "why_now",
  "market",
  "competition",
  "business_model",
  "go_to_market",
  "team",
  "ask",
  "sales",
  "use_of_funds",
  "repayment",
] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export const LAYOUT_KEYS = ["cover", "statement", "three_points", "big_number", "chart", "compare", "team", "ask"] as const;
export type LayoutKey = (typeof LAYOUT_KEYS)[number];

/** The numbers S1 filled itself, by meaning (src/lib/metrics/meanings.ts): all a deck fills while RAISE_NUMBERS_ENABLED is off. */
export const SERVER_MEANINGS = ["waitlistSignups", "launchSignups", "signupGrowth"] as const;
export type ServerMeaning = (typeof SERVER_MEANINGS)[number];
export const isServerMeaning = (m: unknown): m is ServerMeaning => typeof m === "string" && (SERVER_MEANINGS as readonly string[]).includes(m);
/** Every number in the measure registry (src/lib/metrics/measures.ts), and a number a person typed. */
export const BLOCK_MEANINGS = [...MEASURE_KEYS, "typed"] as const;
export type BlockMeaning = (typeof BLOCK_MEANINGS)[number];

/** What a typed number can say it is: the registry's numbers a person can type (MRR, sales by month, burn...). */
export const TYPED_ABOUT: readonly MeasureKey[] = MEASURE_KEYS.filter((k) => canType(measureOf(k)));
export const isTypedAbout = (k: unknown): k is MeasureKey => isMeasureKey(k) && TYPED_ABOUT.includes(k);
/** Amounts that are a month's, or 12 months' (profit): typed with no month, they are for the last full one. */
export const MONTH_AMOUNTS: ReadonlySet<MeasureKey> = new Set(["mrr", "monthlyRevenue", "netBurn", "debtRepayments", "netProfit12m"]);
/** A typed number's month: "2026-10". */
export const PERIOD_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const OUTLINE_IDS = ["investor_pre_seed", "investor_seed", "lender_loan"] as const;
export type OutlineId = (typeof OUTLINE_IDS)[number];

/** Where a context line came from; words.ts says each one in words. */
export const SOURCE_LABELS = ["website", "repo", "brand_map", "brand_strategy", "competitors", "team", "about"] as const;
export type SourceLabel = (typeof SOURCE_LABELS)[number];

/** percent is a change and shows its sign ("+18%"); share is a part of a whole and shows none ("41%"). */
export const BLOCK_UNITS = ["count", "money", "percent", "share"] as const;
/**
 * Every currency an amount on a deck or an update can be in: the ones Raise setup's Amounts in
 * offers. A stored amount in any of them always parses; RAISE_MORE_CURRENCIES_ENABLED only decides
 * which are offered (currencies.ts).
 */
export const CURRENCIES = RAISE_CURRENCIES;
export type Currency = (typeof CURRENCIES)[number];
/** Pounds, dollars and euros: all that is offered while RAISE_MORE_CURRENCIES_ENABLED is off, in this order. */
export const FIRST_CURRENCIES = ["GBP", "USD", "EUR"] as const satisfies readonly Currency[];
export const BLOCK_GRAINS = ["total", "week", "month"] as const;
export const WEEK_WINDOWS = [4, 8, 12] as const;
export const MONTH_WINDOWS = [3, 6, 12] as const;
export const DAY_WINDOWS = [28, 90] as const;

// ----- Ids -------------------------------------------------------------------------------------

export const RAISE_DOC_ID = /^rd_[a-z0-9]{12}$/;
/** A deck look's key (looks.ts): lowercase letters, digits and underscores. */
export const LOOK_KEY = /^[a-z][a-z0-9_]{0,23}$/;
export const SLIDE_ID = /^sl_[a-z0-9]{8}$/;
export const BLOCK_ID = /^mb_[a-z0-9]{8}$/;
export const NEED_ID = /^nd_[a-z0-9]{8}$/;

export const isRaiseDocId = (id: unknown): id is string => typeof id === "string" && RAISE_DOC_ID.test(id);

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
/** A fresh id: the prefix and `n` lowercase letters and digits (Web Crypto, so client safe). */
export function newId(prefix: "rd" | "sl" | "mb" | "nd", n = prefix === "rd" ? 12 : 8): string {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return `${prefix}_${out}`;
}

// ----- Schemas ---------------------------------------------------------------------------------

const Text = (max: number) => z.string().max(max);
const Stamp = z.string().max(40);

export const SeriesPointSchema = z.object({
  /** "17 Nov" or "Jan". */
  label: Text(24),
  /** ISO day the week or month starts, when known. */
  start: z.string().max(10).optional(),
  value: z.number().finite(),
});
export type SeriesPoint = z.infer<typeof SeriesPointSchema>;

export const BlockSourceSchema = z.object({
  /** insights: sign-ups; audience: People; product: a connected product's people; connected: a tool's; typed: a person's. */
  kind: z.enum(["insights", "audience", "product", "connected", "typed"]),
  /** Connected only: the tool's name, for the label ("from Search Console"). */
  connector: Text(60).optional(),
  /** Typed only: where the person said it came from ("your till"). */
  from: Text(L.typedFrom).optional(),
  /** Typed only: the user id that typed it, or "vizzy" for a number the person said in chat. Server stamped. */
  typedBy: Text(128).optional(),
  /** Typed through Vizzy from the person's own words. */
  saidInChat: z.boolean().optional(),
  /** Those words. */
  quote: Text(L.quote).optional(),
});

export const MetricBlockSchema = z.object({
  id: z.string().regex(BLOCK_ID),
  meaning: z.enum(BLOCK_MEANINGS),
  /** week or month with a series: drawn as a chart. */
  grain: z.enum(BLOCK_GRAINS),
  weeks: z.union([z.literal(4), z.literal(8), z.literal(12)]).optional(),
  /** Whole calendar months in UTC, the latest before this one. */
  months: z.union([z.literal(3), z.literal(6), z.literal(12)]).optional(),
  /** Days a tool reads. */
  days: z.union([z.literal(28), z.literal(90)]).optional(),
  launchId: Text(64).optional(),
  /** A product's number: its product connection. */
  productId: Text(64).optional(),
  /** A tool's number: the connection it was filled from, which a refresh reads again and no other. */
  connectionId: Text(64).optional(),
  name: Text(80),
  /** The word that goes right after its figure ("people", "sign-ups"), from the registry. */
  noun: Text(40).optional(),
  /** Typed only: which registry number it is (MRR, sales by month), from a closed list. */
  about: z.enum(MEASURE_KEYS).optional(),
  /** Typed only: the month it is for ("2026-10"), or the last of 12 months for a yearly figure. */
  period: z.string().regex(PERIOD_MONTH).optional(),
  /** Typed only: "we have no loans", shown as None. Only for loan repayments. */
  none: z.literal(true).optional(),
  /** null: no data, shown as a Needs callout, never as 0. */
  value: z.number().finite().nullable(),
  unit: z.enum(BLOCK_UNITS),
  currency: z.enum(CURRENCIES).optional(),
  per: z.enum(["month", "year"]).nullable().optional(),
  /** Oldest first, at most 12. */
  series: z.array(SeriesPointSchema).max(L.series).optional(),
  /** Made by the server, never the model: "4,310", "£14,200 a month". */
  display: Text(80),
  periodWords: Text(80).optional(),
  source: BlockSourceSchema,
  /** When it was filled or typed; frozen in each version. */
  asOf: Stamp,
});
export type MetricBlock = z.infer<typeof MetricBlockSchema>;

export const CompareSchema = z.object({
  leftTitle: Text(L.compareTitle),
  rightTitle: Text(L.compareTitle),
  rows: z.array(z.object({ left: Text(L.compareCell), right: Text(L.compareCell) })).max(L.compareRows),
});
export type SlideCompare = z.infer<typeof CompareSchema>;

export const SlidePersonSchema = z.object({
  name: Text(L.personName),
  role: Text(L.personRole),
  line: Text(L.personLine),
  /** The brand author they were drawn from. */
  authorId: Text(64).optional(),
});
export type SlidePerson = z.infer<typeof SlidePersonSchema>;

export const SlideNeedSchema = z.object({
  id: z.string().regex(NEED_ID),
  text: Text(L.need),
  /** The evidence item the Need asks for ("recurring_revenue"). Server set: a save keeps it from the stored Need, never from the client. */
  evidence: z.string().regex(/^[a-z][a-z_]{0,39}$/).optional(),
  /** The tool the person said the number lives in, in their words. Kept by a save the same way. */
  wanted: Text(L.wanted).optional(),
});
export type SlideNeed = z.infer<typeof SlideNeedSchema>;

/** Vizzy's last draft of a slide (the AI original): never changed by a person's edit. */
export const SlideAiSchema = z.object({
  headline: Text(L.headline),
  points: z.array(Text(L.point)).max(L.points),
  notes: Text(L.notes),
  at: Stamp,
  /** "raise.deck_draft@1" or "raise.deck_revise@1". */
  prompt: Text(60),
});
export type SlideAi = z.infer<typeof SlideAiSchema>;

export const SlideSchema = z.object({
  id: z.string().regex(SLIDE_ID),
  section: z.enum(SECTION_KEYS),
  layout: z.enum(LAYOUT_KEYS),
  /** May hold tokens {{mb_xxxxxxxx}} and {{mb_xxxxxxxx:period}} (text.ts). */
  headline: Text(L.headline),
  points: z.array(Text(L.point)).max(L.points),
  compare: CompareSchema.optional(),
  people: z.array(SlidePersonSchema).max(L.people).optional(),
  blocks: z.array(MetricBlockSchema).max(L.blocks),
  /** Speaker notes: the talk track. */
  notes: Text(L.notes),
  /** Needs callouts: shown in the editor, never printed or presented. */
  needs: z.array(SlideNeedSchema).max(L.needs),
  /** Pack line ids this slide drew on. */
  sources: z.array(Text(8)).max(L.sources),
  ai: SlideAiSchema.optional(),
});
export type Slide = z.infer<typeof SlideSchema>;

export const PackLineSchema = z.object({
  /** "P1" to "P30", as the prompt names it. */
  id: Text(8),
  text: Text(L.sourceText),
  label: z.enum(SOURCE_LABELS),
  url: Text(600).optional(),
  at: Stamp.optional(),
});
export type PackLine = z.infer<typeof PackLineSchema>;

export const DeckVersionSchema = z.object({
  /** 1, 2, 3... never reused. */
  n: z.number().int().min(1),
  /** The change note, never empty. */
  note: Text(L.note).min(1),
  /** "vizzy" or the person's user id. */
  by: Text(128),
  at: Stamp,
  title: Text(L.title),
  /** Whole, with block values frozen as shown. */
  slides: z.array(SlideSchema).max(L.slides),
  /** The look it is drawn in (looks.ts); none: Clean, as every version before looks. */
  look: z.string().regex(LOOK_KEY).optional(),
});
export type DeckVersion = z.infer<typeof DeckVersionSchema>;

export const DeckChangeSchema = z.object({ n: z.number().int().min(1), note: Text(L.note), by: Text(128), at: Stamp });
export type DeckChange = z.infer<typeof DeckChangeSchema>;

/** Google's id for a Drive file: letters, digits, hyphen and underscore. */
export const DRIVE_FILE_ID = /^[A-Za-z0-9_-]{10,128}$/;
/** The link to open a Slides file, made from its id and nothing else. */
export const slidesFileUrl = (fileId: string) => `https://docs.google.com/presentation/d/${fileId}/edit`;

/**
 * A copy of one version saved as a new file in the saver's own Drive (Save to Google Slides,
 * RAISE_SLIDES_EXPORT_ENABLED). Only its id and link: YouGrow never changes or deletes the file, and
 * it stays in their Drive when the deck is deleted.
 */
export const DeckFileExportSchema = z
  .object({
    kind: z.literal("google_slides"),
    fileId: z.string().regex(DRIVE_FILE_ID),
    url: z.string().max(200),
    /** The version it was saved from: kept here even after that version is trimmed. */
    version: z.number().int().min(1),
    at: Stamp,
    /** The person's user id. */
    by: Text(128),
  })
  .refine((e) => e.url === slidesFileUrl(e.fileId), { message: "the link is made from the file id" });
export type DeckFileExport = z.infer<typeof DeckFileExportSchema>;

/** A deck language's code: a supported base code ("fr"), never English (English is no language stored). */
export const DECK_LANGUAGE = /^(?!en$)[a-z]{2}$/;

/**
 * Words a deck in another language shows outside its slides' own text, written by the draft in that
 * language (draft.ts): a lender pack's two headings on its ask slide. Each left out is not shown;
 * never an English word.
 */
export const DeckWordsSchema = z.object({
  useOfFunds: Text(60).optional(),
  repayment: Text(60).optional(),
  /** Each number's name in the deck's language, by its meaning and launch or product ("launchSignups:lc_x"), so a number added later or filled again keeps it. */
  numbers: z.array(z.object({ key: Text(100), name: Text(80) })).max(L.namedNumbers).optional(),
});
export type DeckWords = z.infer<typeof DeckWordsSchema>;

/**
 * Pitch scripts (RAISE_SCRIPTS_ENABLED, scripts.ts): a 1 minute and a 3 minute pitch, each written by
 * one model call from one version of the deck and kept inside the deck's own document, so a deck's
 * delete or erase takes them with it. A part names the slides it came from; its text may hold the
 * deck's number tokens, whose blocks are copied onto the script as they were in that version, so a
 * later change to the deck never changes a script. Write again replaces the script of that length.
 */
export const SCRIPT_MINUTES = [1, 3] as const;
export type ScriptMinutes = (typeof SCRIPT_MINUTES)[number];
export const isScriptMinutes = (m: unknown): m is ScriptMinutes => m === 1 || m === 3;

/** What each part of a script does, in the order a pitch usually says them. */
export const SCRIPT_PART_KEYS = ["hook", "problem", "solution", "proof", "market", "why_now", "competition", "team", "use_of_funds", "repayment", "ask", "close"] as const;
export type ScriptPartKey = (typeof SCRIPT_PART_KEYS)[number];

export const SCRIPT_LIMITS = {
  /** One script of each length. */
  scripts: 2,
  parts: 10,
  part: 700,
  /** Slides one part names. */
  slidesPerPart: 4,
  blocks: 8,
  /** What the person asked for, from the chat or Write again. */
  ask: 300,
} as const;

const SL = SCRIPT_LIMITS;

export const ScriptPartSchema = z.object({
  key: z.enum(SCRIPT_PART_KEYS),
  /** May hold tokens {{mb_xxxxxxxx}} for the script's own blocks (text.ts). */
  text: Text(SL.part).min(1),
  /** The slides of that version it drew on. */
  slideIds: z.array(z.string().regex(SLIDE_ID)).max(SL.slidesPerPart),
});
export type ScriptPart = z.infer<typeof ScriptPartSchema>;

export const PitchScriptSchema = z.object({
  minutes: z.union([z.literal(1), z.literal(3)]),
  /** The deck version it was written from. */
  fromVersion: z.number().int().min(1),
  parts: z.array(ScriptPartSchema).min(1).max(SL.parts),
  /** The deck's blocks its parts name, frozen as they were in that version. */
  blocks: z.array(MetricBlockSchema).max(SL.blocks),
  /** Words said, counted in the deck's language with numbers filled in. */
  words: z.number().int().min(0),
  made: z.object({ promptId: Text(60), version: z.number().int(), model: Text(80) }).optional(),
  /** Sentences code took out before it was saved: a figure the deck doesn't state, or a number it doesn't have. */
  leftOut: z.number().int().min(0).optional(),
  at: Stamp,
  /** "vizzy" when the chat asked, else the user id who pressed Write it. */
  by: Text(128),
});
export type PitchScript = z.infer<typeof PitchScriptSchema>;

export const RaiseDocSchema = z.object({
  id: z.string().regex(RAISE_DOC_ID),
  tenantId: z.string().min(1),
  /** Always "deck" here: an update is its own record in the same store (src/lib/raise/updates/types.ts). */
  kind: z.literal("deck"),
  audience: z.enum(DECK_AUDIENCES),
  stage: z.enum(DECK_STAGES),
  title: Text(L.title),
  /** S1 has no other state: nothing is sent or shared. */
  status: z.literal("draft"),
  /** The newest version's n. */
  version: z.number().int().min(1),
  /** Equal to the newest version, kept apart so a list or the search sweep can project it. */
  current: z.object({ title: Text(L.title), slides: z.array(SlideSchema).max(L.slides) }),
  /** Version 1 always, plus the newest 11 and every version someone was sent, oldest first. */
  versions: z.array(DeckVersionSchema).max(L.versionsMax),
  /** The look the deck is drawn in now (RAISE_REASONS_ENABLED); none: Clean. */
  look: z.string().regex(LOOK_KEY).optional(),
  /** Versions someone was sent (I sent it): never trimmed, so Deck sent always opens what they saw. */
  sent: z.array(z.number().int().min(1)).max(L.sent).optional(),
  /** A fund's deck: the deck and version it was made from. */
  copyOf: z.object({ docId: z.string().regex(RAISE_DOC_ID), n: z.number().int().min(1) }).optional(),
  /** A fund's deck: the fund it is for, and its company record when it has one. */
  fund: z.object({ name: Text(L.fundName).min(1), companyId: Text(128).optional() }).optional(),
  /** The last 20 copies saved as Google Slides, newest first; never carried to a fund's deck. */
  exports: z.array(DeckFileExportSchema).max(L.exports).optional(),
  /**
   * The language the deck is written in (RAISE_DECK_LANGUAGES_ENABLED, language.ts): one of the
   * brand's languages, picked when it was made and never changed; a fund's deck keeps its source's.
   * None: English, as every deck made before.
   */
  language: z.string().regex(DECK_LANGUAGE).optional(),
  /** A deck in another language: the words its slides show that no slide holds, written in that language by the draft. */
  languageWords: DeckWordsSchema.optional(),
  /**
   * Its pitch scripts (RAISE_SCRIPTS_ENABLED), one of each length at most; never carried to a fund's
   * deck. One that can't be read is left out rather than making the deck unreadable.
   */
  scripts: z
    .array(PitchScriptSchema.nullable().catch(null))
    .max(SL.scripts)
    .transform((list) => list.filter((sc): sc is PitchScript => sc !== null))
    .optional()
    .catch(undefined),
  /** Every version ever, newest first, at most 200. */
  changes: z.array(DeckChangeSchema).max(L.changes),
  /** The context lines the first draft read, at most 30. */
  sources: z.array(PackLineSchema).max(L.sources),
  outline: z.object({ id: z.enum(OUTLINE_IDS), version: z.literal(1) }),
  made: z.object({ promptId: Text(60), version: z.number().int(), model: Text(80) }).optional(),
  slideCount: z.number().int().min(0),
  words: z.number().int().min(0),
  talkSeconds: z.number().int().min(0),
  createdAt: Stamp,
  createdBy: Text(128),
  updatedAt: Stamp,
  updatedBy: Text(128),
});
export type RaiseDoc = z.infer<typeof RaiseDocSchema>;

/** A stored deck, or null when the record can't be read (fail soft: the list leaves it out). */
export function parseRaiseDoc(raw: unknown): RaiseDoc | null {
  const r = RaiseDocSchema.safeParse(raw);
  return r.success ? r.data : null;
}

/** The fields a list reads (a projection: never `versions`). */
export const SUMMARY_FIELDS = ["title", "audience", "stage", "kind", "status", "version", "slideCount", "talkSeconds", "updatedAt", "createdAt", "outline", "fund", "language"] as const;

/** A deck in a list. */
export interface RaiseDocSummary {
  id: string;
  title: string;
  audience: DeckAudience;
  stage: DeckStage;
  kindLabel: string;
  status: "draft";
  version: number;
  slideCount: number;
  talkSeconds: number;
  updatedAt: string;
  /** A fund's deck (RAISE_REASONS_ENABLED): the fund it is for. */
  fund?: string;
  /** A deck in another language (RAISE_DECK_LANGUAGES_ENABLED): its code. None: English. */
  language?: string;
}

/** The stage a deck is for: a lender pack is always a loan, an investor deck pre-seed unless seed. */
export function stageFor(audience: DeckAudience, stage?: DeckStage | null): DeckStage {
  if (audience === "lender") return "loan";
  return stage === "seed" ? "seed" : "pre_seed";
}
