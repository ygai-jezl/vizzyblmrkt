import { z } from "zod";
import type { AdminGate } from "@/lib/connect/admin";
import { isRateLimited, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { RaiseBriefAnswersSchema } from "@/lib/types/raiseBrief";
import { raiseAdmin } from "../pipeline/admin";
import { RAISE_CURRENCIES } from "../pipeline/presets";
import { countryCodes } from "./countries";
import { isRaiseBriefEnabled } from "./flags";

/**
 * The gate for What you're raising and the investors that fit it (RAISE_BRIEF_ENABLED), in
 * raiseAdmin's order: the switch (off = the routes don't exist, 404), same origin, a session (401),
 * then the admin role (403), as Find investors is for admins. The brand is always the session's.
 */
export async function briefAdmin(req: Request): Promise<AdminGate> {
  if (isRaiseBriefEnabled()) return raiseAdmin(req, { mutate: true });
  return { ok: false, response: Response.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } }) };
}

/** An admin trying a few answers, never a script. */
const SAVE_LIMIT = { prefix: "raise_brief", burstLimit: 20, hourlyLimit: 120 };
export const savedTooMuch = (ctx: TenantContext, db?: FirestoreLike): Promise<boolean> => isRateLimited(`user:${ctx.tenantId}:${ctx.userId}`, SAVE_LIMIT, { db });

/** What a screen may save: every answer, in a currency on offer, for a country there is. */
export const BriefBody = RaiseBriefAnswersSchema.extend({
  currency: z.enum(RAISE_CURRENCIES),
  country: z.string().refine((c) => countryCodes().has(c)),
}).strict();
