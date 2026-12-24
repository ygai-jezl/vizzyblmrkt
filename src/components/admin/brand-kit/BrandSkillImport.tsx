"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import type { LookAnswer, SkillPreview } from "@/lib/brandSkills/importApi";
import { BRAND_KIT_SKILLS_ROUTE } from "@/lib/content/brandKit";
import { BRAND_SKILL_JOBS, BRAND_SKILL_JOB_LABEL, BRAND_SKILL_LIMITS, type BrandSkill, type BrandSkillJob } from "@/lib/types/brandSkill";
import { BrandSkillCheck, BrandSkillFiles } from "./BrandSkillCheck";
import { sendSkillForm } from "./brandSkillClient";

const LABEL = "block text-xs font-medium text-neutral-600 dark:text-neutral-300";
const HINT = "text-xs text-neutral-500 dark:text-neutral-400";
const FIELD = "w-full rounded-md border border-neutral-300 px-2.5 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900";
const PRIMARY = "rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900";
const SECONDARY = "rounded-md border border-neutral-300 px-2.5 py-1 text-xs hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";

type Source = { file: File } | { text: string };
const MAX_FILE = 5 * 1024 * 1024;

function formFor(source: Source, pick: string | null): FormData {
  const form = new FormData();
  if ("file" in source) form.set("file", source.file);
  else form.set("text", source.text);
  if (pick !== null) form.set("pick", pick);
  return form;
}

/** Bring a skill in: choose or paste it, read what the check marked, then save it, always off. */
export function BrandSkillImport() {
  const router = useRouter();
  const id = useId();
  const [source, setSource] = useState<Source | null>(null);
  const [pasted, setPasted] = useState("");
  const [choices, setChoices] = useState<string[] | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [preview, setPreview] = useState<SkillPreview | null>(null);
  const [said, setSaid] = useState<{ name: string; description: string; jobs: BrandSkillJob[] }>({ name: "", description: "", jobs: [] });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  function startAgain() {
    setSource(null);
    setChoices(null);
    setPick(null);
    setPreview(null);
    setProblem("");
  }

  async function look(from: Source, chosen: string | null) {
    setBusy(true);
    setProblem("");
    const r = await sendSkillForm<LookAnswer>("/import/look", formFor(from, chosen));
    setBusy(false);
    if (!r.ok) return setProblem(r.message);
    setSource(from);
    setPick(chosen);
    if ("choices" in r.data) return setChoices(r.data.choices);
    setPreview(r.data.preview);
    setSaid({ name: r.data.preview.name, description: r.data.preview.description, jobs: r.data.preview.jobs });
  }

  async function save(adapt: boolean) {
    if (!source) return;
    setBusy(true);
    setProblem("");
    const form = formFor(source, pick);
    form.set("name", said.name);
    form.set("description", said.description);
    form.set("jobs", said.jobs.join(","));
    const r = await sendSkillForm<{ skill: BrandSkill }>("/import", form);
    // Stays busy until the next page opens, so it can't be saved twice.
    if (r.ok) return router.push(`${BRAND_KIT_SKILLS_ROUTE}/${r.data.skill.id}${adapt ? "/adapt" : ""}`);
    setBusy(false);
    setProblem(r.message);
  }

  const tooLongName = said.name.trim().length > BRAND_SKILL_LIMITS.MAX_NAME;
  const tooLongWhen = said.description.trim().length > BRAND_SKILL_LIMITS.MAX_DESCRIPTION;
  const complete = !!said.name.trim() && !!said.description.trim() && !tooLongName && !tooLongWhen;

  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <Link href={BRAND_KIT_SKILLS_ROUTE} className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
          <ChevronLeft size={14} /> Skills
        </Link>
        <h1 className="mt-1 text-lg font-semibold">Import a skill</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">Bring one you already use, from Claude or any tool that uses SKILL.md. It comes in switched off.</p>
      </div>

      {!preview && !choices ? (
        <>
          <div className="space-y-1">
            <label htmlFor={`${id}-file`} className={LABEL}>
              Choose a file
            </label>
            <input
              id={`${id}-file`}
              type="file"
              accept=".md,.markdown,.txt,.zip,.skill"
              disabled={busy}
              aria-describedby={`${id}-file-hint`}
              className="block text-sm"
              onChange={(e) => {
                const file = e.target.files?.[0];
                // Cleared, so choosing the same file again after a problem looks again.
                e.target.value = "";
                if (!file) return;
                if (file.size > MAX_FILE) return setProblem("That file is over 5 MB, the most a skill can be.");
                void look({ file }, null);
              }}
            />
            <p id={`${id}-file-hint`} className={HINT}>
              A SKILL.md, or the whole skill as a .zip or .skill, up to 5 MB.
            </p>
          </div>
          <div className="space-y-2">
            <label htmlFor={`${id}-paste`} className={LABEL}>
              Or paste it
            </label>
            <textarea id={`${id}-paste`} rows={10} className={FIELD} value={pasted} maxLength={BRAND_SKILL_LIMITS.MAX_INSTRUCTIONS} onChange={(e) => setPasted(e.target.value)} />
            <button type="button" className={PRIMARY} disabled={busy || !pasted.trim()} onClick={() => look({ text: pasted }, null)}>
              Look at it
            </button>
          </div>
        </>
      ) : null}

      {choices && !preview && source ? (
        <fieldset className="space-y-2" disabled={busy}>
          <legend className="text-sm font-medium">This file has {choices.length} skills. Which one?</legend>
          <ul className="space-y-1.5">
            {choices.map((dir) => (
              <li key={dir}>
                <button type="button" className={SECONDARY} onClick={() => look(source, dir)}>
                  {dir || "The one at the top"}
                </button>
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}

      {preview ? (
        <>
          <BrandSkillCheck {...preview.check} />
          <BrandSkillFiles files={preview.files} outside={choices ? 0 : preview.outside} />
          {preview.words > BRAND_SKILL_LIMITS.MAX_WORDS_ON ? (
            <p className="text-sm">
              It has {preview.words.toLocaleString("en")} words. You can save and export it, but it can only be turned on with up to {BRAND_SKILL_LIMITS.MAX_WORDS_ON.toLocaleString("en")}. Vizzy can draft a shorter one.
            </p>
          ) : null}
          <div className="space-y-1">
            <label htmlFor={`${id}-name`} className={LABEL}>
              Name
            </label>
            <input id={`${id}-name`} className={FIELD} value={said.name} onChange={(e) => setSaid({ ...said, name: e.target.value })} aria-invalid={tooLongName} />
            {tooLongName ? <p className={HINT}>Keep it to {BRAND_SKILL_LIMITS.MAX_NAME} characters.</p> : null}
          </div>
          <div className="space-y-1">
            <label htmlFor={`${id}-when`} className={LABEL}>
              Use when
            </label>
            <textarea id={`${id}-when`} rows={3} className={FIELD} value={said.description} onChange={(e) => setSaid({ ...said, description: e.target.value })} aria-invalid={tooLongWhen} />
            {tooLongWhen ? <p className={HINT}>Keep it to {BRAND_SKILL_LIMITS.MAX_DESCRIPTION.toLocaleString("en")} characters.</p> : !said.description.trim() ? <p className={HINT}>The file doesn&rsquo;t say. Write what the skill does and when to use it.</p> : null}
          </div>
          <fieldset className="space-y-1.5">
            <legend className={LABEL}>Jobs it is for (optional). Change these if they&rsquo;re wrong.</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {BRAND_SKILL_JOBS.map((job) => (
                <label key={job} className="inline-flex items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={said.jobs.includes(job)} onChange={(e) => setSaid({ ...said, jobs: e.target.checked ? [...said.jobs, job] : said.jobs.filter((j) => j !== job) })} />
                  {BRAND_SKILL_JOB_LABEL[job]}
                </label>
              ))}
            </div>
          </fieldset>
          <details>
            <summary className="cursor-pointer text-sm">Read the instructions ({preview.words.toLocaleString("en")} words)</summary>
            <pre className="mt-2 max-h-96 overflow-auto rounded-lg border border-neutral-200 p-4 font-sans text-sm break-words whitespace-pre-wrap dark:border-neutral-800">{preview.instructions}</pre>
          </details>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={PRIMARY} disabled={busy || !complete} onClick={() => save(false)}>
              Save as it is
            </button>
            <button type="button" className={SECONDARY} disabled={busy || !complete} onClick={() => save(true)}>
              Save and ask Vizzy to adapt it
            </button>
          </div>
          <p className={HINT}>Saving never turns a skill on. What you brought stays as version 1.</p>
        </>
      ) : null}

      {preview || choices ? (
        <button type="button" className={SECONDARY} disabled={busy} onClick={startAgain}>
          Choose something else
        </button>
      ) : null}
      <p role="status" className="text-sm text-red-700 dark:text-red-300">
        {problem}
      </p>
    </div>
  );
}
