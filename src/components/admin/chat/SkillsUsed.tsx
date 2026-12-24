"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { sendSkill } from "@/components/admin/brand-kit/brandSkillClient";
import { BRAND_KIT_SKILLS_ROUTE } from "@/lib/content/brandKit";
import type { BrandSkillUsed } from "@/lib/types/brandSkill";

/** The brand's skills a Vizzy answer used, by our own record's name, each with an optional "Not for this". */

export const SKILLS_USED_COPY = { used: "Used:", notForThis: "Not for this", noted: "Noted. To change when Vizzy uses it, edit its “Use when”.", failed: "That wasn't kept. Try again." } as const;

function Used({ skill }: { skill: BrandSkillUsed }) {
  const [state, setState] = useState<"" | "busy" | "noted" | "failed">("");
  const status = useRef<HTMLSpanElement>(null);
  const pressed = useRef(false);
  // The button goes once it is noted: focus moves to what took its place, only for whoever pressed it.
  useEffect(() => {
    if (state === "noted" && pressed.current) status.current?.focus();
  }, [state]);
  async function say() {
    if (state === "busy") return;
    pressed.current = true;
    setState("busy");
    const r = await sendSkill(`/${skill.skillId}/not-for-this`, "POST", { use: skill.useId });
    setState(r.ok ? "noted" : "failed");
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <Link href={`${BRAND_KIT_SKILLS_ROUTE}/${skill.skillId}`} className="rounded font-medium break-words text-neutral-700 underline-offset-2 hover:underline dark:text-neutral-200">
        {skill.name}
      </Link>
      {skill.useId && state !== "noted" ? (
        <button type="button" onClick={say} aria-disabled={state === "busy"} aria-label={`${SKILLS_USED_COPY.notForThis}: ${skill.name}`} className="rounded underline underline-offset-2 hover:text-neutral-900 aria-disabled:opacity-50 dark:hover:text-neutral-100">
          {SKILLS_USED_COPY.notForThis}
        </button>
      ) : null}
      <span ref={status} role="status" tabIndex={-1}>{state === "noted" ? SKILLS_USED_COPY.noted : state === "failed" ? SKILLS_USED_COPY.failed : ""}</span>
    </span>
  );
}

export function SkillsUsed({ skills }: { skills: readonly BrandSkillUsed[] }) {
  if (!skills.length) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
      <span>{SKILLS_USED_COPY.used}</span>
      {skills.map((s) => (
        <Used key={s.useId ?? s.skillId} skill={s} />
      ))}
    </div>
  );
}
