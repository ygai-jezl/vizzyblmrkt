import { randomUUID } from "node:crypto";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { BRAND_SKILL_USE_DAYS, type BrandSkillUsed } from "@/lib/types/brandSkill";
import { withoutHidden } from "./check";
import { inTime } from "./inTime";
import { getVersion, type SkillsDeps, type SkillsResult } from "./store";

/**
 * Which skills a Vizzy answer used: one row per skill per answer, with its version, the time and
 * tokens of the whole answer, and "Not for this" when someone says so. No words and no person. Kept
 * BRAND_SKILL_USE_DAYS days through the time to live on `ttlAt`, for the testing lab.
 */

/** The longest an answer waits for each of the two steps. */
const WAIT_MS = 1_000;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);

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
  const now = deps.now?.() ?? new Date();
  const used = await Promise.all(
    [...loaded].map(async ([skillId, version]): Promise<BrandSkillUsed | null> => {
      const row = await inTime(getVersion(ctx, skillId, version, deps), WAIT_MS).catch((err: unknown) => {
        console.warn("[brand-skills] a skill an answer used couldn't be read", err instanceof Error ? err.message.slice(0, 200) : "error");
        return null;
      });
      if (!row) return null;
      const name = withoutHidden(row.name);
      const id = `bsu_${randomUUID().replace(/-/g, "")}`;
      try {
        const keep = forTenant(ctx, deps.db).brandSkillUses.create(id, {
          skillId,
          version,
          by: "vizzy",
          ms: Math.max(0, Math.round(turn.ms)),
          tokens: Math.max(0, Math.round(turn.tokens)),
          notForThis: false,
          createdAt: now.toISOString(),
          ttlAt: new Date(now.getTime() + BRAND_SKILL_USE_DAYS * 86_400_000),
        });
        await inTime(keep, WAIT_MS);
        return { skillId, name, useId: id };
      } catch (err) {
        console.warn("[brand-skills] a use wasn't kept", err instanceof Error ? err.message.slice(0, 200) : "error");
        return { skillId, name, useId: null };
      }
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
