import { z } from "zod";
import type { MeaningKey } from "@/lib/metrics/meanings";
import { KIND_RULES, MEASURE_KINDS } from "@/lib/work/types";
import { REFRESH_DUE_REASONS } from "./articleRefresh";
import { DATA_SIGNAL_RULES } from "./dataSignal";
import { IMAGE_STYLE_CHANNELS, ImageStyleIdSchema } from "./imageStyle";

/**
 * What people pick where a fixed rule, or Vizzy, suggests from a short list (PICKS_KEPT_ENABLED,
 * Work task 54): what was offered beside what they chose, kept in `loop_days` as
 * `lp:<tenant>:<place>:<situation>`, one document per situation with its newest choices, and beside
 * them the day a person said no to what those choices suggest.
 *
 * Each place has one strict shape of ids from fixed lists, numbers, days and a short hash of what was
 * chosen for. There is no field a word, a search, a person or a member's id could go in, and a value
 * that doesn't fit is not kept (src/lib/loops/picks/keep.ts). Where an id could lead to a person,
 * such as a journey line's draft or an investor's follow-up, no id is kept at all.
 *
 * Pure: shapes only.
 */

/** The day of a choice (UTC), never its time: enough to count days, and too little to match it to one decision elsewhere. */
export const PickDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** The thing chosen for, as the first 12 hex of a hash of its id: only so its newest choice replaces its last one. */
const Piece = z.string().regex(/^[0-9a-f]{12}$/);
/**
 * The numbers kept with a suggestion from collected numbers: Search Console's, which its rules read.
 * Never another connection's, such as the Google Analytics sessions shown beside a page losing
 * clicks: erasing the Search Console connection's data has to take all there is.
 */
export const SIGNAL_NUMBERS = ["searchClicks", "searchImpressions", "searchPosition"] as const satisfies readonly MeaningKey[];
const Numbers = z.partialRecord(z.enum(SIGNAL_NUMBERS), z.number().finite().min(0).max(1e12));

/** What a person did with an AI line in a journey email. */
export const LINE_PICKS = ["kept", "edited", "swapped", "skipped"] as const;
export type LinePick = (typeof LINE_PICKS)[number];

const StyleSet = z.object({ default: ImageStyleIdSchema.nullable(), channels: z.partialRecord(z.enum(IMAGE_STYLE_CHANNELS), ImageStyleIdSchema) }).strict();

/** What came of an article that was due: a person changed something, or found nothing to change. */
export const REFRESH_DUE_PICKS = ["changed", "nothing"] as const;
export type RefreshDuePick = (typeof REFRESH_DUE_PICKS)[number];

/** Each place: the situations it is kept by, and the one shape a choice there takes. */
export const PICK_PLACES = {
  /** The kind of win a person set, beside the one Work's rule suggested, by the rule that suggested it. */
  work_measure_kind: {
    situation: z.enum(KIND_RULES),
    entry: z.object({ offered: z.enum(MEASURE_KINDS), picked: z.enum(MEASURE_KINDS), piece: Piece, on: PickDay }).strict(),
  },
  /** The style a person picked for an image, beside the one YouGrow would have used, by where the image goes. */
  image_style_pick: {
    situation: z.enum(IMAGE_STYLE_CHANNELS),
    entry: z.object({ offered: ImageStyleIdSchema.nullable(), picked: ImageStyleIdSchema, piece: Piece, on: PickDay }).strict(),
  },
  /** The styles Vizzy suggested for the brand, and whether a person saved them, changed one first or dismissed them. */
  image_style_suggestion: {
    situation: z.literal("brand"),
    entry: z.object({ offered: StyleSet, picked: z.enum(["taken", "changed", "dismissed"]), on: PickDay }).strict(),
  },
  /** What a person did with an AI line, by the journey email it is for (a hash of the journey, the email's pool and the email). Never whose. */
  lifecycle_lines: {
    situation: Piece,
    entry: z.object({ picked: z.enum(LINE_PICKS), on: PickDay }).strict(),
  },
  /**
   * What a person did with a suggestion from collected numbers, with the numbers, by the rule: planned
   * an article from it, kept its question on the brand map, or dismissed it. Never the search or the page.
   */
  data_signals: {
    situation: z.enum(DATA_SIGNAL_RULES),
    entry: z.object({ picked: z.enum(["planned", "kept", "dismissed"]), numbers: Numbers, before: Numbers.nullable(), on: PickDay }).strict(),
  },
  /** What a person did about a live article that was due a refresh, by each reason it was due for: one answer an article. */
  refresh_due: {
    situation: z.enum(REFRESH_DUE_REASONS),
    entry: z.object({ picked: z.enum(REFRESH_DUE_PICKS), piece: Piece, on: PickDay }).strict(),
  },
} as const;

/** The follow-ups an investor board raised: counted by stage and by how many days it had been. */
export const FOLLOWUP_PICKS = ["followed_up", "dismissed"] as const;
export type FollowUpPick = (typeof FOLLOWUP_PICKS)[number];
/** The most days a follow-up is kept at: anything longer counts there, so one odd date never makes a count of its own. */
export const FOLLOWUP_DAYS_MAX = 90;
/**
 * What a person did with a follow-up raised because it went quiet, and for how many days it had been
 * (RULE_RESULTS_KEPT_ENABLED). The newest are listed in order, so a team that changes its mind shows;
 * so each is only those two things, with no stage, no day it was decided and nothing that says whose.
 */
export const QuietAnswerSchema = z.object({ days: z.number().int().min(0).max(FOLLOWUP_DAYS_MAX), picked: z.enum(FOLLOWUP_PICKS) }).strict();
export type QuietAnswer = z.infer<typeof QuietAnswerSchema>;

export type PickPlace = keyof typeof PICK_PLACES;
export type PickSituation<P extends PickPlace> = z.infer<(typeof PICK_PLACES)[P]["situation"]>;
export type PickEntry<P extends PickPlace> = z.infer<(typeof PICK_PLACES)[P]["entry"]>;
