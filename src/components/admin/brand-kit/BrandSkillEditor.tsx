"use client";

import { useEffect, useId, useState, type MouseEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { BRAND_KIT_SKILLS_ROUTE, BRAND_KIT_VOICE_ROUTE } from "@/lib/content/brandKit";
import {
  BRAND_SKILL_JOBS,
  BRAND_SKILL_JOB_LABEL,
  BRAND_SKILL_LIMITS,
  countWords,
  readsAsAlwaysTrue,
  type BrandSkill,
  type BrandSkillFile,
  type BrandSkillVersionLine,
  type BrandSkillWords,
} from "@/lib/types/brandSkill";
import type { SkillCheck } from "@/lib/brandSkills/check";
import { BrandSkillCheck, BrandSkillFiles } from "./BrandSkillCheck";
import { skillState } from "./BrandSkillsList";
import { SKILLS_API, sendSkill } from "./brandSkillClient";

const LABEL = "block text-xs font-medium text-neutral-600 dark:text-neutral-300";
const HINT = "text-xs text-neutral-500 dark:text-neutral-400";
const FIELD = "w-full rounded-md border border-neutral-300 px-2.5 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900";
const PRIMARY = "rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900";
const SECONDARY = "rounded-md border border-neutral-300 px-2.5 py-1 text-xs hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";

const EMPTY: BrandSkillWords = { name: "", description: "", jobs: [], instructions: "" };
const same = (a: BrandSkillWords, b: BrandSkillWords) =>
  a.name.trim() === b.name.trim() && a.description.trim() === b.description.trim() && a.instructions.trim() === b.instructions.trim() && [...a.jobs].sort().join() === [...b.jobs].sort().join();

/**
 * Write or change a skill, and (admins) turn its newest version on or off. Saving never turns
 * anything on, and nothing here can be turned on while there are unsaved words, so an admin always
 * turns on what they read.
 */
export function BrandSkillEditor({
  skill: initial,
  words,
  versions,
  check = null,
  files = [],
  canTurnOn,
  canRemove,
}: {
  /** null = a new skill. */
  skill: BrandSkill | null;
  words: BrandSkillWords | null;
  versions: BrandSkillVersionLine[];
  /** What the check marked in the newest saved version. */
  check?: SkillCheck | null;
  files?: Array<Pick<BrandSkillFile, "path" | "size" | "kind">>;
  canTurnOn: boolean;
  canRemove: boolean;
}) {
  const router = useRouter();
  const id = useId();
  const [skill, setSkill] = useState(initial);
  const [saved, setSaved] = useState(words ?? EMPTY);
  const [draft, setDraft] = useState(words ?? EMPTY);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean }>({ text: "" });
  const dirty = !same(draft, saved);
  const count = countWords(draft.instructions);
  const tooLong = count > BRAND_SKILL_LIMITS.MAX_WORDS_ON;
  const complete = !!draft.name.trim() && !!draft.description.trim() && !!draft.instructions.trim();
  const newestIsOn = !!skill?.on && skill.on.version === skill.newest.version;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  /** For this page's own links, which `beforeunload` doesn't cover. */
  const askFirst = (e: MouseEvent) => {
    if (dirty && !window.confirm("This skill has words you haven't saved. Leave without saving them?")) e.preventDefault();
  };
  const set = (patch: Partial<BrandSkillWords>) => setDraft((d) => ({ ...d, ...patch }));

  async function run(call: () => Promise<{ ok: true; data: { skill: BrandSkill } } | { ok: false; message: string }>, done: (skill: BrandSkill) => string) {
    setBusy(true);
    setMessage({ text: "" });
    const r = await call();
    setBusy(false);
    if (!r.ok) return setMessage({ text: r.message, bad: true });
    setSkill(r.data.skill);
    setMessage({ text: done(r.data.skill) });
    router.refresh();
  }

  async function save() {
    const sent = draft;
    if (!skill) {
      setBusy(true);
      setMessage({ text: "" });
      const r = await sendSkill<{ skill: BrandSkill }>("", "POST", sent);
      if (r.ok) {
        // Saved, so leaving doesn't warn; stays busy until the skill's own page opens.
        setSaved(sent);
        return router.push(`${BRAND_KIT_SKILLS_ROUTE}/${r.data.skill.id}`);
      }
      setBusy(false);
      return setMessage({ text: r.message, bad: true });
    }
    await run(
      () => sendSkill(`/${skill.id}`, "PUT", { ...sent, base: skill.newest.version }),
      (s) => {
        setSaved(sent);
        return canTurnOn ? `Saved as version ${s.newest.version}.` : `Saved as version ${s.newest.version}. An admin can turn it on.`;
      },
    );
  }

  async function remove() {
    if (!skill) return;
    setBusy(true);
    const r = await sendSkill(`/${skill.id}`, "DELETE");
    if (r.ok) {
      setSaved(draft);
      router.push(BRAND_KIT_SKILLS_ROUTE);
      return router.refresh();
    }
    setBusy(false);
    // It is off by now, whatever became of its files.
    if (r.error === "not_removed") setSkill({ ...skill, on: null, waiting: false, removing: true });
    setMessage({ text: r.message, bad: true });
  }

  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <Link href={BRAND_KIT_SKILLS_ROUTE} onClick={askFirst} className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
          <ChevronLeft size={14} /> Skills
        </Link>
        <h1 className="mt-1 text-lg font-semibold break-words">{skill ? skill.newest.name : "Write a skill"}</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">{skill ? `${skillState(skill)}.` : "It starts off. An admin turns it on."}</p>
      </div>

      <div className="space-y-1">
        <label htmlFor={`${id}-name`} className={LABEL}>
          Name
        </label>
        <input id={`${id}-name`} className={FIELD} value={draft.name} maxLength={BRAND_SKILL_LIMITS.MAX_NAME} onChange={(e) => set({ name: e.target.value })} />
      </div>

      <div className="space-y-1">
        <label htmlFor={`${id}-when`} className={LABEL}>
          Use when
        </label>
        <textarea id={`${id}-when`} rows={2} className={FIELD} value={draft.description} maxLength={BRAND_SKILL_LIMITS.MAX_DESCRIPTION} aria-describedby={`${id}-when-hint`} onChange={(e) => set({ description: e.target.value })} />
        <p id={`${id}-when-hint`} className={HINT}>
          Say what the skill does and when someone would want it, in the words they would use.
        </p>
      </div>

      <fieldset className="space-y-1.5">
        <legend className={LABEL}>Jobs it is for (optional)</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {BRAND_SKILL_JOBS.map((job) => (
            <label key={job} className="inline-flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={draft.jobs.includes(job)} onChange={(e) => set({ jobs: e.target.checked ? [...draft.jobs, job] : draft.jobs.filter((j) => j !== job) })} />
              {BRAND_SKILL_JOB_LABEL[job]}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="space-y-1">
        <label htmlFor={`${id}-how`} className={LABEL}>
          Instructions
        </label>
        <textarea id={`${id}-how`} rows={16} className={FIELD} value={draft.instructions} maxLength={BRAND_SKILL_LIMITS.MAX_INSTRUCTIONS} aria-describedby={`${id}-how-hint`} onChange={(e) => set({ instructions: e.target.value })} />
        <p id={`${id}-how-hint`} className={HINT}>
          {count.toLocaleString("en")} {count === 1 ? "word" : "words"}.
          {tooLong ? ` You can save and export it, but it can only be turned on with up to ${BRAND_SKILL_LIMITS.MAX_WORDS_ON.toLocaleString("en")}.` : ""}
        </p>
        {readsAsAlwaysTrue(draft.instructions) ? (
          <p className={HINT}>
            Most of this reads as always true. If it applies to everything you write, it may fit better in{" "}
            <Link href={BRAND_KIT_VOICE_ROUTE} onClick={askFirst} className="underline underline-offset-2">
              Brand voice
            </Link>
            .
          </p>
        ) : null}
      </div>

      {skill && check && (check.findings.length > 0 || skill.source === "imported") ? <BrandSkillCheck {...check} /> : null}
      <BrandSkillFiles files={files} />

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={PRIMARY} disabled={busy || !dirty || !complete} onClick={save}>
          Save
        </button>
        {skill && canTurnOn && !newestIsOn ? (
          <button
            type="button"
            className={SECONDARY}
            disabled={busy || dirty || tooLong || !skill.newest.checked}
            onClick={() => run(() => sendSkill(`/${skill.id}/on`, "PUT", { version: skill.newest.version }), (s) => `Version ${s.on?.version} is on.`)}
          >
            Turn on version {skill.newest.version}
          </button>
        ) : null}
        {skill && canTurnOn && skill.waiting ? (
          <button
            type="button"
            className={SECONDARY}
            disabled={busy}
            onClick={() => run(() => sendSkill(`/${skill.id}/decline`, "POST", { version: skill.newest.version }), (s) => (s.on ? `Version ${s.on.version} stays on.` : "It stays off."))}
          >
            {skill.on ? `Keep version ${skill.on.version}` : "Leave it off"}
          </button>
        ) : null}
        {skill?.on && canTurnOn ? (
          <button type="button" className={SECONDARY} disabled={busy} onClick={() => run(() => sendSkill(`/${skill.id}/on`, "DELETE"), () => "It is off. A chat that already used it may still follow it, so start a new one.")}>
            Turn off
          </button>
        ) : null}
        {skill && check && (check.look !== "ready" || tooLong) ? (
          <Link href={`${BRAND_KIT_SKILLS_ROUTE}/${skill.id}/adapt`} onClick={askFirst} className={SECONDARY}>
            Ask Vizzy to adapt it
          </Link>
        ) : null}
        {skill ? (
          <a href={`${SKILLS_API}/${skill.id}/export`} className={SECONDARY}>
            Export
          </a>
        ) : null}
        {skill && canRemove && !removing ? (
          <button type="button" className={SECONDARY} disabled={busy} onClick={() => setRemoving(true)}>
            Remove
          </button>
        ) : null}
      </div>
      {skill && canTurnOn && dirty && !newestIsOn ? <p className={HINT}>Save your changes before you turn it on.</p> : null}
      {removing ? (
        <div role="group" aria-label="Remove this skill" className="flex flex-wrap items-center gap-2 rounded-lg border border-red-200 p-3 text-sm dark:border-red-900">
          <span>This removes the skill and every version. It can&rsquo;t be undone.</span>
          <button type="button" className={SECONDARY} disabled={busy} onClick={remove}>
            Remove for good
          </button>
          <button type="button" className={SECONDARY} disabled={busy} onClick={() => setRemoving(false)}>
            Keep it
          </button>
        </div>
      ) : null}
      <p role="status" className={message.bad ? "text-sm text-red-700 dark:text-red-300" : "text-sm text-neutral-600 dark:text-neutral-300"}>
        {message.text}
      </p>

      {skill && versions.length > 1 ? (
        <section className="space-y-2">
          <h2 className="text-sm font-medium">Versions</h2>
          <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 text-sm dark:divide-neutral-800 dark:border-neutral-800">
            {versions.map((v) => (
              <li key={v.version} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="min-w-0 break-words">
                  Version {v.version}
                  <span className="text-neutral-500 dark:text-neutral-400">
                    {` · ${v.createdAt.slice(0, 10)}`}
                    {v.copyOf ? ` · copy of version ${v.copyOf}` : ""}
                    {skill.on?.version === v.version ? " · on" : ""}
                  </span>
                </span>
                {v.version === skill.newest.version ? (
                  <span className={HINT}>Newest</span>
                ) : (
                  <Link href={`${BRAND_KIT_SKILLS_ROUTE}/${skill.id}?version=${v.version}`} onClick={askFirst} className="shrink-0 text-xs underline underline-offset-2">
                    Read
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
