import { z } from "zod";
import { REFRESH_DUE_REASONS } from "./articleRefresh";
import { DATA_SIGNAL_RULES } from "./dataSignal";

/** The days without a touch a brand may pick before someone on its investor board is quiet. */
export const QUIET_AFTER_CHOICES = [7, 14, 21, 30] as const;
export const QuietAfterSchema = z.literal(QUIET_AFTER_CHOICES);
export type QuietAfter = z.infer<typeof QuietAfterSchema>;

/**
 * The numbers a brand's admin accepted in place of YouGrow's own (Work task 53, ADR-0060), on the
 * brand's record as `ruleNumbers`. Only an admin writes them, with Use, Put back or a setting
 * (changeTenantRuleNumbers in src/lib/tenant/control.ts), and one left out is YouGrow's own. They are
 * the brand's own settings, so they stay when the numbers they were worked out from are erased.
 *
 * Each part reads as left out by itself when damaged. Read only while the rule's own learning switch
 * is on. Pure: plain data and patterns only, so client components can import it.
 */
export const RuleNumbersSchema = z.object({
  /** The least a suggestion from Search Console's numbers needs, by its rule (SIGNAL_CUTOFF_LEARNING_ENABLED). */
  signals: z.partialRecord(z.enum(DATA_SIGNAL_RULES), z.number().int().min(1).max(1_000_000)).optional().catch(undefined),
  /** The reasons that ask for a look soon at a live article, where YouGrow's own makes it due now (REFRESH_REASON_LEARNING_ENABLED). */
  refreshSoon: z.array(z.enum(REFRESH_DUE_REASONS)).max(REFRESH_DUE_REASONS.length).optional().catch(undefined),
  /** The days without a touch before someone on the investor or funding board is quiet (INVESTOR_QUIET_LEARNING_ENABLED). */
  quietAfterDays: QuietAfterSchema.optional().catch(undefined),
});
export type RuleNumbers = z.infer<typeof RuleNumbersSchema>;
