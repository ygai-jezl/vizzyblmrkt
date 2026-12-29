import type { TotalAsk } from "@/lib/metrics/productTotals";

/** How one figure is known from another. Pure. */

/** What a figure asks of one product, whether it came out as people or as clinics. */
export const askKey = (f: TotalAsk & { connectionId: string }): string => [f.connectionId, f.kind, f.event ?? "", f.step ?? ""].join("|");

/**
 * The same figure across months: what it counts, in one product. A month counted in people is not a
 * newer month of one counted in clinics, so the brand's words never end up after the wrong number.
 * Clinics the Catalog now calls practices are the same things.
 */
export const figureKey = (f: TotalAsk & { connectionId: string; thingKind: string | null }): string => `${askKey(f)}|${f.thingKind ?? ""}`;
