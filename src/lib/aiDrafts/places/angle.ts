import { randomBytes } from "node:crypto";
import type { TenantContext } from "@/lib/tenant/types";
import type { Made } from "@/lib/types/loopStamp";
import type { DraftPart } from "@/lib/types/aiDraft";
import { isAiDraftsKeptEnabled } from "../flags";
import { keepDraft, pairDraft, type DraftDeps } from "../keep";

/** An angle's record id, as the wizard sends it back. Anything else is ignored. */
export const ANGLE_DRAFT_ID = /^ad_an_[a-f0-9]{20}$/;
const newAngleDraftId = (): string => `ad_an_${randomBytes(10).toString("hex")}`;
/** The id the wizard sent, when it is one an angle could have; null otherwise. */
export const angleDraftIdOf = (v: unknown): string | null => (typeof v === "string" && ANGLE_DRAFT_ID.test(v) ? v : null);

/** An angle as one part: the sentence or two it says. Pure. */
export const angleParts = (spark: string): DraftPart[] => (spark.trim() ? [{ key: "angle", kind: "angle", text: spark.trim() }] : []);

/**
 * Keep an angle as it is suggested (Work task 56), before any plan exists, and return the id the
 * wizard sends back with Suggest another or Create; null with the switch off or when nothing was
 * kept. It goes with the brand. Never throws.
 */
export async function keepAngle(ctx: TenantContext, args: { workspaceId: string; spark: string; made: Made }, deps: DraftDeps = {}): Promise<string | null> {
  if (!isAiDraftsKeptEnabled()) return null;
  const id = newAngleDraftId();
  const kept = await keepDraft(ctx, { id, kind: "content_angle", parts: angleParts(args.spark), made: args.made, workspaceId: args.workspaceId }, deps);
  return kept ? id : null;
}

/** Suggest another: the angle showing is turned down, kept as a no and counted declined. Never throws. */
export async function declineAngle(ctx: TenantContext, id: string | null, deps: DraftDeps = {}): Promise<boolean> {
  if (!id) return false;
  return Boolean(await pairDraft(ctx, { id, parts: [], trigger: "suggest_another", declined: true }, deps));
}

/**
 * Create: the angle is used as written or as edited, counted kept or edited. A Spark emptied
 * before Create used none of it, so it counts as turned down. Never throws.
 */
export async function pairUsedAngle(ctx: TenantContext, args: { id: string | null; spark: string }, deps: DraftDeps = {}): Promise<boolean> {
  if (!args.id) return false;
  const parts = angleParts(args.spark);
  return Boolean(await pairDraft(ctx, { id: args.id, parts, trigger: "create", ...(parts.length ? {} : { declined: true }) }, deps));
}
