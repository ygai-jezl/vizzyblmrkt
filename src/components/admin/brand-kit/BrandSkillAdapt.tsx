"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import type { AdaptedSkill } from "@/lib/brandSkills/adapt";
import type { SkillCheck } from "@/lib/brandSkills/check";
import { BRAND_KIT_SKILLS_ROUTE } from "@/lib/content/brandKit";
import { BRAND_SKILL_LIMITS, countWords, type BrandSkill, type BrandSkillWords } from "@/lib/types/brandSkill";
import { BrandSkillCheck } from "./BrandSkillCheck";
import { sendSkill } from "./brandSkillClient";

const FIELD = "w-full rounded-md border border-neutral-300 px-2.5 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900";
const PRIMARY = "rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900";
const SECONDARY = "rounded-md border border-neutral-300 px-2.5 py-1 text-xs hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";
const HINT = "text-xs text-neutral-500 dark:text-neutral-400";

/** Ask Vizzy to adapt a skill: its draft beside the original, to change, use or leave. */
export function BrandSkillAdapt({ skillId, version, words, check, writersOn = false }: { skillId: string; version: number; words: BrandSkillWords; check: SkillCheck; writersOn?: boolean }) {
  const router = useRouter();
  const id = useId();
  const page = `${BRAND_KIT_SKILLS_ROUTE}/${skillId}`;
  const [draft, setDraft] = useState<AdaptedSkill | null>(null);
  const [busy, setBusy] = useState<"" | "drafting" | "saving">("");
  const [problem, setProblem] = useState("");
  const count = draft ? countWords(draft.instructions) : 0;

  useEffect(() => {
    if (!draft || busy === "saving") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft, busy]);

  async function ask() {
    if (draft && !window.confirm("A new draft replaces this one. Ask again?")) return;
    setBusy("drafting");
    setProblem("");
    const r = await sendSkill<{ draft: AdaptedSkill }>(`/${skillId}/adapt`, "POST", { version });
    setBusy("");
    if (!r.ok) return setProblem(r.message);
    setDraft(r.data.draft);
  }

  async function use() {
    if (!draft) return;
    setBusy("saving");
    setProblem("");
    const r = await sendSkill<{ skill: BrandSkill }>(`/${skillId}`, "PUT", { name: words.name, jobs: words.jobs, description: draft.description, instructions: draft.instructions, base: version });
    if (r.ok) return router.push(page);
    setBusy("");
    setProblem(r.message);
  }

  return (
    <div className="space-y-5">
      <div className="max-w-3xl">
        <Link
          href={page}
          onClick={(e) => {
            if (draft && !window.confirm("Leave without using Vizzy's draft? It isn't kept.")) e.preventDefault();
          }}
          className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
        >
          <ChevronLeft size={14} /> {words.name}
        </Link>
        <h1 className="mt-1 text-lg font-semibold">Ask Vizzy to adapt it</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          Vizzy reads the instructions, never the scripts, and drafts a version it can follow. Your version {version} stays as it is.
        </p>
      </div>
      <div className="max-w-3xl">
        <BrandSkillCheck {...check} writersOn={writersOn} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {draft ? (
          <button type="button" className={PRIMARY} disabled={!!busy || !draft.instructions.trim() || !draft.description.trim()} onClick={use}>
            Use this draft
          </button>
        ) : null}
        <button type="button" className={draft ? SECONDARY : PRIMARY} disabled={!!busy} onClick={ask}>
          {draft ? "Ask again" : "Write the draft"}
        </button>
        <p role="status" className={problem ? "text-sm text-red-700 dark:text-red-300" : HINT}>
          {problem || (busy === "drafting" ? "Vizzy is writing. This can take a minute or two." : "")}
        </p>
      </div>
      {draft ? (
        <>
          <section className="max-w-3xl space-y-1 text-sm">
            <h2 className="font-medium">What Vizzy says it changed</h2>
            {draft.changes.length ? (
              <ul className="list-disc space-y-1 pl-5 break-words">
                {draft.changes.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            ) : (
              <p>Nothing listed. Compare the two before you use it.</p>
            )}
          </section>
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="min-w-0 space-y-2">
              <h2 className="text-sm font-medium">Version {version}</h2>
              <p className="text-sm break-words">{words.description}</p>
              <pre className="max-h-[40rem] overflow-auto rounded-md border border-neutral-200 px-2.5 py-1.5 font-sans text-sm break-words whitespace-pre-wrap dark:border-neutral-800">{words.instructions}</pre>
              <p className={HINT}>{countWords(words.instructions).toLocaleString("en")} words</p>
            </section>
            <section className="min-w-0 space-y-2">
              <h2 className="text-sm font-medium">Vizzy&rsquo;s draft. You can change it.</h2>
              <label htmlFor={`${id}-when`} className="sr-only">
                Use when
              </label>
              <textarea id={`${id}-when`} rows={3} className={FIELD} maxLength={BRAND_SKILL_LIMITS.MAX_DESCRIPTION} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
              <label htmlFor={`${id}-how`} className="sr-only">
                Instructions
              </label>
              <textarea id={`${id}-how`} rows={24} className={FIELD} maxLength={BRAND_SKILL_LIMITS.MAX_INSTRUCTIONS} value={draft.instructions} onChange={(e) => setDraft({ ...draft, instructions: e.target.value })} />
              <p className={HINT}>
                {count.toLocaleString("en")} words{count > BRAND_SKILL_LIMITS.MAX_WORDS_ON ? `, over the ${BRAND_SKILL_LIMITS.MAX_WORDS_ON.toLocaleString("en")} a skill can be turned on with` : ""}
              </p>
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}
