import Link from "next/link";
import { LOOK_LABEL } from "./BrandSkillCheck";
import { BRAND_KIT_SKILLS_ROUTE } from "@/lib/content/brandKit";
import { BRAND_SKILL_JOB_LABEL, BRAND_SKILL_LIMITS, type BrandSkill } from "@/lib/types/brandSkill";

const CHIP = "shrink-0 rounded-full border px-2 py-0.5 text-xs";
const ON = `${CHIP} border-green-200 bg-green-50 text-green-800 dark:border-green-900 dark:bg-green-950 dark:text-green-200`;
const WAITING = `${CHIP} border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200`;
const OFF = `${CHIP} border-neutral-200 text-neutral-600 dark:border-neutral-700 dark:text-neutral-300`;

/** What a skill's version line says, in words. */
export function skillState(skill: Pick<BrandSkill, "on" | "waiting" | "newest"> & Partial<Pick<BrandSkill, "removing">>): string {
  if (skill.removing) return "Not fully removed yet. Remove it again";
  const { on, newest } = skill;
  if (on && on.version === newest.version) return `Version ${on.version} is on`;
  if (on) return skill.waiting ? `Version ${on.version} is on. Version ${newest.version} is waiting for an admin` : `Version ${on.version} is on. Version ${newest.version} is a draft`;
  return skill.waiting ? `Version ${newest.version} is waiting for an admin to turn it on` : `Version ${newest.version} is a draft`;
}

/** Brand › Skills: the brand's skills, waiting first. */
export function BrandSkillsList({ skills }: { skills: BrandSkill[] }) {
  const full = skills.length >= BRAND_SKILL_LIMITS.MAX_SKILLS;
  return (
    <div className="max-w-3xl space-y-4">
      {full ? (
        <p className="text-sm text-neutral-500 dark:text-neutral-400">You have {BRAND_SKILL_LIMITS.MAX_SKILLS} skills, the most a brand can keep. Remove one to add another.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`${BRAND_KIT_SKILLS_ROUTE}/new`} className="inline-block rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white dark:bg-white dark:text-neutral-900">
            Write a skill
          </Link>
          <Link href={`${BRAND_KIT_SKILLS_ROUTE}/import`} className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800">
            Import a skill
          </Link>
        </div>
      )}
      {skills.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 p-6 text-sm text-neutral-500 dark:border-neutral-700 dark:text-neutral-400">
          No skills yet. Pick a job your team does the same way each time and write down the steps, or import a skill you already use.
        </p>
      ) : (
        <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
          {skills.map((s) => (
            <li key={s.id}>
              <Link href={`${BRAND_KIT_SKILLS_ROUTE}/${s.id}`} className="flex items-start justify-between gap-3 p-4 hover:bg-neutral-50 dark:hover:bg-neutral-900">
                <span className="min-w-0 space-y-1">
                  <span className="block text-sm font-medium break-words">{s.newest.name}</span>
                  <span className="line-clamp-2 block text-sm break-words text-neutral-600 dark:text-neutral-300">{s.newest.description}</span>
                  <span className="block text-xs text-neutral-500 dark:text-neutral-400">
                    {[skillState(s), ...(s.source === "imported" ? ["Imported"] : []), ...s.newest.jobs.map((j) => BRAND_SKILL_JOB_LABEL[j])].join(" · ")}
                  </span>
                </span>
                <span className="flex shrink-0 gap-1.5">
                  {s.newest.look !== "ready" && s.on?.version !== s.newest.version ? <span className={OFF}>{LOOK_LABEL[s.newest.look]}</span> : null}
                  {s.waiting ? <span className={WAITING}>Waiting</span> : null}
                  {s.on ? <span className={ON}>On</span> : s.waiting ? null : <span className={OFF}>Off</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
