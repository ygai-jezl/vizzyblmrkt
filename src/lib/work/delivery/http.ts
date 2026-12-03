import { NextResponse } from "next/server";
import { z } from "zod";
import { isWorkDeliveryEnabled } from "../flags";

/**
 * Check now's route (POST /api/admin/work/delivery, ADR-0038): its body, and its answer while the
 * switch is off. The route checks the switch before Work's gate, as the keys routes do, so it reads
 * as not there (404) even to someone signed out.
 */

const NO_STORE = { "cache-control": "no-store" };

/** The most Check now's body may be: one ref. */
export const CHECK_NOW_BODY_MAX = 1_000;

/** Which task to read now: its ref, never an organisation, a brand or a region. */
export const CheckNowBodySchema = z.object({ ref: z.number().int().min(1).max(999_999) }).strict();

/** While WORK_DELIVERY_ENABLED is off Check now isn't there: 404, before the session is read. */
export function deliveryOff(): NextResponse | null {
  return isWorkDeliveryEnabled() ? null : NextResponse.json({ error: "not_found" }, { status: 404, headers: NO_STORE });
}
