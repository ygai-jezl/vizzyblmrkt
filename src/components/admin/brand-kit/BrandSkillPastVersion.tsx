"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { BRAND_KIT_SKILLS_ROUTE } from "@/lib/content/brandKit";
import { BRAND_SKILL_JOB_LABEL, type BrandSkillWords } from "@/lib/types/brandSkill";
import { SKILLS_API, sendSkill } from "./brandSkillClient";

/** An earlier version of a skill, to read, download or go back to. */
export function BrandSkillPastVersion({ skillId, version, newest, isOn, words }: { skillId: string; version: number; newest: number; isOn: boolean; words: BrandSkillWords }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const page = `${BRAND_KIT_SKILLS_ROUTE}/${skillId}`;

  async function back() {
    setBusy(true);
    setMessage("");
    const r = await sendSkill(`/${skillId}/back`, "POST", { to: version, base: newest });
    if (r.ok) return window.location.assign(page);
    setMessage(r.message);
    setBusy(false);
  }

  return (
    <div className="max-w-3xl space-y-4">
      <div>
        <Link href={page} className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100">
          <ChevronLeft size={14} /> Newest version
        </Link>
        <h1 className="mt-1 text-lg font-semibold break-words">{words.name}</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          Version {version}
          {isOn ? ", the one that is on" : ""}. Going back saves a copy of it as version {newest + 1}. It doesn&rsquo;t turn it on.
        </p>
      </div>
      <p className="text-sm break-words">
        <span className="font-medium">Use when</span> {words.description}
      </p>
      {words.jobs.length ? <p className="text-xs text-neutral-500 dark:text-neutral-400">{words.jobs.map((j) => BRAND_SKILL_JOB_LABEL[j]).join(" · ")}</p> : null}
      <pre className="rounded-lg border border-neutral-200 p-4 font-sans text-sm break-words whitespace-pre-wrap dark:border-neutral-800">{words.instructions}</pre>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={back} disabled={busy} className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900">
          Go back to this version
        </button>
        <a href={`${SKILLS_API}/${skillId}/export?version=${version}`} className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800">
          Export
        </a>
      </div>
      <p role="status" className="text-sm text-red-700 dark:text-red-300">
        {message}
      </p>
    </div>
  );
}
