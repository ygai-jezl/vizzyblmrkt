import { randomUUID } from "node:crypto";
import { forTenant } from "@/lib/tenant";
import { setNotForPiece, verifyWorkspace } from "@/lib/tenant/workspaceContent";
import type { TenantContext } from "@/lib/tenant/types";
import type { BrandSkillJob, BrandSkillUse, BrandSkillUsed } from "@/lib/types/brandSkill";
import { withoutHidden } from "./check";
import { isBrandSkillsWritersEnabled } from "./flags";
import { inTime } from "./inTime";
import { getVersion, type SkillsDeps, type SkillsResult } from "./store";

/**
 * Which skills a Vizzy answer or a writer's draft used: one row per skill per answer or draft, with
 * its version, the time and tokens of the whole of it, and "Not for this" when someone says so. No
 * words and no person. Kept with no end date, for the testing lab, which decides how long they stay
 * (ADR-0050).
 */

/** The longest an answer waits for each of the two steps. */
const WAIT_MS = 1_000;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);

/** Keep one use and give its id, or null when it couldn't be kept: that never holds up an answer or a draft. */
async function keepUse(ctx: TenantContext, use: Pick<BrandSkillUse, "skillId" | "version" | "by" | "job" | "ms" | "tokens">, deps: SkillsDeps): Promise<string | null> {
  const id = `bsu_${randomUUID().replace(/-/g, "")}`;
  try {
    const keep = forTenant(ctx, deps.db).brandSkillUses.create(id, {
      ...use,
      ms: Math.max(0, Math.round(use.ms)),
      tokens: Math.max(0, Math.round(use.tokens)),
      notForThis: false,
      createdAt: (deps.now?.() ?? new Date()).toISOString(),
    });
    await inTime(keep, WAIT_MS);
    return id;
  } catch (err) {
    console.warn("[brand-skills] a use wasn't kept", err instanceof Error ? err.message.slice(0, 200) : "error");
    return null;
  }
}

/** The skills a writer's draft was written with, each with its kept use (BRAND_SKILLS_WRITERS_ENABLED). Never throws. */
export async function keepWriterUses<S extends { skillId: string; version: number }>(ctx: TenantContext, used: readonly S[], draft: { job: BrandSkillJob; ms: number; tokens: number }, deps: SkillsDeps = {}): Promise<Array<S & { useId: string | null }>> {
  return Promise.all(used.map(async (s) => ({ ...s, useId: await keepUse(ctx, { skillId: s.skillId, version: s.version, by: "writer", ...draft }, deps) })));
}

/** Note the skills an event of the agent's stream says were loaded, by id. Never throws. */
export function noteSkillsLoaded(evt: unknown, into: Map<string, number>): void {
  const parts = obj(obj(evt)?.content)?.parts;
  if (!Array.isArray(parts)) return;
  for (const part of parts) {
    const reply = obj(obj(part)?.function_response) ?? obj(obj(part)?.functionResponse);
    if (reply?.name !== "load_brand_skill") continue;
    const response = obj(reply.response);
    const skill = obj(response?.skill);
    if (response?.status === "success" && typeof skill?.id === "string" && typeof skill.version === "number") into.set(skill.id, skill.version);
  }
}

/**
 * Keep one row per skill and say which were used, for the line under the answer. The name comes from
 * our own record of the version, so one we don't hold for this brand is left out. A row that can't
 * be kept still shows the skill, without "Not for this". Never throws.
 */
export async function keepSkillUses(ctx: TenantContext, loaded: ReadonlyMap<string, number>, turn: { ms: number; tokens: number }, deps: SkillsDeps = {}): Promise<BrandSkillUsed[]> {
  const used = await Promise.all(
    [...loaded].map(async ([skillId, version]): Promise<BrandSkillUsed | null> => {
      const row = await inTime(getVersion(ctx, skillId, version, deps), WAIT_MS).catch((err: unknown) => {
        console.warn("[brand-skills] a skill an answer used couldn't be read", err instanceof Error ? err.message.slice(0, 200) : "error");
        return null;
      });
      return row && { skillId, name: withoutHidden(row.name), useId: await keepUse(ctx, { skillId, version, by: "vizzy", ...turn }, deps) };
    }),
  );
  return used.filter((u): u is BrandSkillUsed => !!u);
}

/** Someone says the skill wasn't right for that ask. */
export async function markNotForThis(ctx: TenantContext, skillId: string, useId: string, deps: SkillsDeps = {}): Promise<SkillsResult<null>> {
  const uses = forTenant(ctx, deps.db).brandSkillUses;
  const row = await uses.getById(useId);
  if (!row || row.skillId !== skillId) return { ok: false, status: 404, error: "not_found" };
  if (!row.notForThis) await uses.update(useId, { notForThis: true });
  return { ok: true, value: null };
}

/**
 * Someone says a skill isn't for a piece a writer made with it: the piece keeps it off from then on,
 * and the kept use says so too when there is one. The piece is what matters to them, so a use that
 * can't be marked doesn't fail it.
 */
export async function markNotForPiece(ctx: TenantContext, skillId: string, useId: string | null, piece: { workspaceId: string; planId: string; nodeId: string }, deps: SkillsDeps = {}): Promise<SkillsResult<null>> {
  if (!isBrandSkillsWritersEnabled()) return { ok: false, status: 503, error: "brand_skills_disabled" };
  if (!/^bs_[a-z0-9]{32}$/.test(skillId) || !(await verifyWorkspace(ctx, piece.workspaceId, deps.db)) || !(await setNotForPiece(ctx, piece, skillId, deps.db))) return { ok: false, status: 404, error: "not_found" };
  if (useId) await markNotForThis(ctx, skillId, useId, deps).catch((err: unknown) => console.warn("[brand-skills] a use wasn't marked", err instanceof Error ? err.message.slice(0, 200) : "error"));
  return { ok: true, value: null };
}
