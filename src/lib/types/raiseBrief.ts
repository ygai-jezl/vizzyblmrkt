import { z } from "zod";

/**
 * What a brand is raising (RAISE_BRIEF_ENABLED, src/lib/raise/brief): the round, how much, what they
 * do, their country and whether the business is still an idea. An admin answers once on Find
 * investors, and the brand's own lists of investors are filtered by it. One small record on the
 * brand (control plane), like the business profile: fixed choices and an amount, never a person's
 * words. Who saved it is a user id, never an address.
 *
 * Pure: zod and plain data only, so client components can import it.
 */

/** The rounds an investor board can be for. A loan or a grant is a funding board's, not this one's. */
export const BRIEF_ROUNDS = ["pre_seed", "seed", "series_a", "later"] as const;
export type BriefRound = (typeof BRIEF_ROUNDS)[number];

/** Where the business is: nothing to buy or use yet, or people buy or use it. */
export const BRIEF_STAGES = ["idea", "running"] as const;
export type BriefStage = (typeof BRIEF_STAGES)[number];

/**
 * What a business does, in 24 plain sectors for any business. The keys never change; their words,
 * and the other words lists use for them, are in src/lib/raise/brief/sectors.ts.
 */
export const SECTOR_KEYS = [
  "software",
  "ai",
  "money",
  "health",
  "food_drink",
  "home",
  "clothes",
  "beauty",
  "shops",
  "travel",
  "property",
  "education",
  "work",
  "climate",
  "transport",
  "farming",
  "making",
  "games_media",
  "sport",
  "family",
  "pets",
  "science",
  "security",
  "good_causes",
] as const;
export type SectorKey = (typeof SECTOR_KEYS)[number];

export const BRIEF_LIMITS = {
  /** Sectors one brand can be in. */
  sectors: 3,
  /** The amount, in whole pounds, dollars and so on. */
  amountMin: 1_000,
  amountMax: 1_000_000_000,
} as const;

/** The answers alone. What a screen may send is narrower: a currency on offer and a real country (brief/admin.ts). */
export const RaiseBriefAnswersSchema = z.object({
  round: z.enum(BRIEF_ROUNDS),
  amount: z.number().int().min(BRIEF_LIMITS.amountMin).max(BRIEF_LIMITS.amountMax),
  /** ISO 4217. */
  currency: z.string().regex(/^[A-Z]{3}$/),
  sectors: z
    .array(z.enum(SECTOR_KEYS))
    .min(1)
    .max(BRIEF_LIMITS.sectors)
    .refine((s) => new Set(s).size === s.length),
  /** ISO 3166, two letters. */
  country: z.string().regex(/^[A-Z]{2}$/),
  stage: z.enum(BRIEF_STAGES),
});
export type RaiseBriefAnswers = z.infer<typeof RaiseBriefAnswersSchema>;

/** `tenant.raiseBrief`: the answers, who saved them (a user id) and when. A damaged one reads as none. */
export const RaiseBriefSchema = RaiseBriefAnswersSchema.extend({
  by: z
    .string()
    .min(1)
    .max(128)
    .refine((v) => !v.includes("@")),
  at: z.string().max(40),
});
export type RaiseBrief = z.infer<typeof RaiseBriefSchema>;

/** The answers alone, as a screen sees them: who saved them and when stays on the record. */
export const briefAnswers = ({ by: _by, at: _at, ...answers }: RaiseBrief): RaiseBriefAnswers => answers;
