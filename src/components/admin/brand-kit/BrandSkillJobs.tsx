import { useId } from "react";
import { BRAND_SKILL_JOBS, BRAND_SKILL_JOB_LABEL, BRAND_SKILL_WRITERS, type BrandSkillJob } from "@/lib/types/brandSkill";

/** Who follows a skill with these jobs ticked, in words (BRAND_SKILLS_WRITERS_ENABLED). */
export function whoFollows(jobs: readonly BrandSkillJob[]): string {
  const writers = BRAND_SKILL_JOBS.flatMap((j) => (jobs.includes(j) && BRAND_SKILL_WRITERS[j] ? [BRAND_SKILL_WRITERS[j]] : []));
  if (writers.length) return `Vizzy can use it for anything. Writers follow it only for the jobs ticked here: your ${writers.length > 1 ? `${writers.slice(0, -1).join(", ")} and ${writers.at(-1)} writers` : `${writers[0]} writer`} will.`;
  return jobs.length ? "Only Vizzy uses it for now: no writer follows skills for what is ticked here yet." : "Only Vizzy uses it until a job is ticked. Tick one, and the writer for that job follows it too.";
}

/** The jobs a skill is for, on its page and when it is brought in. With `writersOn`, who follows it for them. */
export function BrandSkillJobs({ legend, jobs, writersOn, onChange }: { legend: string; jobs: BrandSkillJob[]; writersOn: boolean; onChange: (jobs: BrandSkillJob[]) => void }) {
  const hint = useId();
  return (
    <fieldset className="space-y-1.5" aria-describedby={writersOn ? hint : undefined}>
      <legend className="block text-xs font-medium text-neutral-600 dark:text-neutral-300">{legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {BRAND_SKILL_JOBS.map((job) => (
          <label key={job} className="inline-flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={jobs.includes(job)} onChange={(e) => onChange(e.target.checked ? [...jobs, job] : jobs.filter((j) => j !== job))} />
            {BRAND_SKILL_JOB_LABEL[job]}
          </label>
        ))}
      </div>
      {writersOn ? (
        <p id={hint} className="text-xs text-neutral-500 dark:text-neutral-400">
          {whoFollows(jobs)}
        </p>
      ) : null}
    </fieldset>
  );
}
