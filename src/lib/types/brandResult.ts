import { z } from "zod";
import { EVENT_NAME_RE } from "./productConnection";

/** Something people do on a site, by the name the site gives it (booking_completed). Google Analytics takes nearly any name, so only control characters, and one that is all spaces, are refused. */
export const SITE_ACTION_RE = /^(?=.*\S)[^\p{Cc}]{1,100}$/u;

/**
 * The one number a brand wants more of (BRAND_RESULT_ENABLED, src/lib/results). Every kind here is
 * something YouGrow can count for the brand: nobody types a number.
 *
 * - signups: sign-ups to the brand's waitlists, from our own records.
 * - payments: payments taken, from the connection (a `dcn_` id) that reads them.
 * - event: something people do in the brand's own app, by the event's name, from the product (a
 *   `pcn_` id) that sends it.
 * - action: something people do on the brand's own site, by the name the site gives it, from the
 *   connection that sees it (CONNECTOR_GA4_ACTIONS_ENABLED, ADR-0064).
 */
export const ResultNumberSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("signups") }).strict(),
  z.object({ kind: z.literal("payments"), connectionId: z.string().min(1).max(64) }).strict(),
  z.object({ kind: z.literal("event"), connectionId: z.string().min(1).max(64), event: z.string().max(80).regex(EVENT_NAME_RE) }).strict(),
  z.object({ kind: z.literal("action"), connectionId: z.string().min(1).max(64), action: z.string().regex(SITE_ACTION_RE) }).strict(),
]);
export type ResultNumber = z.infer<typeof ResultNumberSchema>;

/** One number as a string: two picks are the same number when these match. */
export function numberKey(n: ResultNumber): string {
  if (n.kind === "signups") return "signups";
  if (n.kind === "payments") return `payments|${n.connectionId}`;
  return `${n.kind}|${n.connectionId}|${n.kind === "event" ? n.event : n.action}`;
}

export const sameNumber = (a: ResultNumber, b: ResultNumber): boolean => numberKey(a) === numberKey(b);

/** The tool's connection a number is counted from. Null when YouGrow counts it from what has reached it. */
export const toolConnection = (n: ResultNumber): string | null => (n.kind === "payments" || n.kind === "action" ? n.connectionId : null);

/** The longest a number's name, or what it comes from, can be. */
export const RESULT_NAME_MAX = 120;

/**
 * The brand's pick, on its own record (`tenants/{id}.resultPick`): the number, what screens call it
 * and where it comes from, both as they were when it was picked, so a week still reads right after
 * the product or the connection goes; who picked it (a user id) and when.
 */
export const ResultPickSchema = z.object({
  number: ResultNumberSchema,
  name: z.string().min(1).max(RESULT_NAME_MAX),
  source: z.string().min(1).max(RESULT_NAME_MAX),
  by: z.string().max(128).optional(),
  at: z.string().max(40),
});
export type ResultPick = z.infer<typeof ResultPickSchema>;
