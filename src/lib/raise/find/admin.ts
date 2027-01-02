import { z } from "zod";
import type { AdminGate } from "@/lib/connect/admin";
import { isRateLimited, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { DATA_CONNECTION_ID_RE } from "@/lib/types/dataConnection";
import { raiseAdmin } from "../pipeline/admin";
import { isRaiseBriefEnabled } from "../brief/flags";
import { FindAskSchema, PICK_MAX } from "./find";
import { isFindInvestorsEnabled, isFoundFirmsEnabled } from "./flags";

/**
 * The gate for the board's Find investors routes, in raiseAdmin's order: the switch (off = the
 * routes don't exist, 404), same origin, a session (401), then the admin role (403): searching uses
 * the brand's own plan with a tool, so members never do. The brand is always the session's.
 */
export async function findAdmin(req: Request): Promise<AdminGate> {
  return isFindInvestorsEnabled() ? raiseAdmin(req, { mutate: true }) : notThere();
}

/** The same gate for A person at each firm, with its own switch: it adds people, so members never do. */
export async function foundFirmsAdmin(req: Request): Promise<AdminGate> {
  return isFoundFirmsEnabled() ? raiseAdmin(req, { mutate: true }) : notThere();
}

/** And for adding a person at one: there on the board, or in Find investors at a firm on the brand's own lists. */
export async function atFirmAdmin(req: Request): Promise<AdminGate> {
  return isFoundFirmsEnabled() || isRaiseBriefEnabled() ? raiseAdmin(req, { mutate: true }) : notThere();
}

const notThere = (): AdminGate => ({ ok: false, response: Response.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } }) });

/** A person looking through a few searches, never a script. A review is a search too, so both count. */
const SEARCH_LIMIT = { prefix: "raise_find", burstLimit: 10, hourlyLimit: 60 };
export const searchedTooMuch = (ctx: TenantContext, db?: FirestoreLike): Promise<boolean> => isRateLimited(`user:${ctx.tenantId}:${ctx.userId}`, SEARCH_LIMIT, { db });

/** A person naming a partner at each firm of a few searches, never a script. */
const PERSON_LIMIT = { prefix: "raise_firm_person", burstLimit: 20, hourlyLimit: 200 };
export const addedTooMany = (ctx: TenantContext, db?: FirestoreLike): Promise<boolean> => isRateLimited(`user:${ctx.tenantId}:${ctx.userId}`, PERSON_LIMIT, { db });

const ConnectionId = z.string().regex(DATA_CONNECTION_ID_RE);
export const SearchBody = z.object({ connectionId: ConnectionId, filters: FindAskSchema }).strict();
/** `picked`: the firms ticked, by their own domains, never their details: the server reads those from the tool again. */
export const ReviewBody = z.object({ connectionId: ConnectionId, filters: FindAskSchema, picked: z.array(z.string().min(3).max(253)).max(PICK_MAX) }).strict();
