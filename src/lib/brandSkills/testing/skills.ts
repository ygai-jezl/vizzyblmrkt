import type { SkillFileStore } from "@/lib/tenant/brandSkillStore";
import type { TenantContext } from "@/lib/tenant/types";
import type { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { BrandSkillJob } from "@/lib/types/brandSkill";
import { readPackage } from "../import";
import { createSkill, importSkill, turnOn } from "../store";

/** Made-up skills for tests, kept in a FakeFirestore and a file store in memory. */

export interface SkillTestDeps {
  db: FakeFirestore;
  files: SkillFileStore;
}

export function memoryFiles(): SkillFileStore {
  const kept = new Map<string, Buffer>();
  return {
    ready: () => true,
    put: async (t, s, h, b) => void kept.set(`${t}/${s}/${h}`, b),
    read: async (t, s, h) => {
      const b = kept.get(`${t}/${s}/${h}`);
      if (!b) throw new Error("gone");
      return b;
    },
    removeAll: async () => undefined,
  };
}

/** Write a skill, turn it on unless `on` is false, and give its id. */
export async function writeSkill(ctx: TenantContext, skill: { name: string; when?: string; jobs: BrandSkillJob[]; instructions?: string; on?: boolean }, deps: SkillTestDeps): Promise<string> {
  const { name, when = `Use when ${name}`, jobs, instructions = `How we do ${name}.`, on = true } = skill;
  const r = await createSkill(ctx, { name, description: when, jobs, instructions }, { admin: true }, deps);
  if (!r.ok) throw new Error(r.error);
  if (on) await turnOn(ctx, r.value.id, 1, deps);
  return r.value.id;
}

/** The same for one that came with files. */
export async function bringSkill(ctx: TenantContext, skill: { name: string; jobs: BrandSkillJob[]; instructions: string; files: Record<string, string> }, deps: SkillTestDeps): Promise<string> {
  const { name, jobs, instructions } = skill;
  const pkg = {
    dir: "skill",
    skillMd: { path: "SKILL.md", bytes: Buffer.from(`---\nname: x\ndescription: Use when ${name}\n---\n${instructions}`) },
    files: Object.entries(skill.files).map(([path, text]) => ({ path, bytes: Buffer.from(text) })),
  };
  const read = readPackage(pkg);
  if (!read.ok) throw new Error(read.error);
  const r = await importSkill(ctx, read.skill, pkg, { name, description: `Use when ${name}`, jobs }, { admin: true }, deps);
  if (!r.ok) throw new Error(r.error);
  await turnOn(ctx, r.value.id, 1, deps);
  return r.value.id;
}
