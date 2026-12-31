"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { sendSkill } from "@/components/admin/brand-kit/brandSkillClient";
import { BRAND_KIT_SKILLS_ROUTE } from "@/lib/content/brandKit";
import type { BrandSkillUsed } from "@/lib/types/brandSkill";

/** The brand's skills a Vizzy answer or a writer's draft used, by our own record's name, each with an optional "Not for this". */

export const SKILLS_USED_COPY = { used: "Used:", notForThis: "Not for this", noted: "Noted. To change when Vizzy uses it, edit its “Use when”.", failed: "That wasn't kept. Try again." } as const;

export const SKILLS_USED_LINE = "flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400";

/**
 * One skill: its name, linked, then "Not for this" when there is something to tell (`tell`), and what
 * is said once it is noted. `after` follows the name. A `tell` of "here" keeps it on the screen: a
 * draft no record holds, whose use wasn't kept.
 */
export function UsedSkill({ skill, tell, noted, already = false, after = "", onNoted }: { skill: BrandSkillUsed; tell: object | "here" | null; noted: string; already?: boolean; after?: string; onNoted?: () => void }) {
  const [state, setState] = useState<"" | "busy" | "noted" | "failed">("");
  const isNoted = already || state === "noted";
  const status = useRef<HTMLSpanElement>(null);
  const pressed = useRef(false);
  // The button goes once it is noted: focus moves to what took its place, only for whoever pressed it.
  useEffect(() => {
    if (isNoted && pressed.current) status.current?.focus();
  }, [isNoted]);
  async function say() {
    if (state === "busy") return;
    pressed.current = true;
    setState("busy");
    const ok = tell === "here" || (await sendSkill(`/${skill.skillId}/not-for-this`, "POST", tell)).ok;
    setState(ok ? "noted" : "failed");
    if (ok) onNoted?.();
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <span className="break-words">
        <Link href={`${BRAND_KIT_SKILLS_ROUTE}/${skill.skillId}`} className="rounded font-medium break-words text-neutral-700 underline-offset-2 hover:underline dark:text-neutral-200">
          {skill.name}
        </Link>
        {after}
      </span>
      {tell && !isNoted ? (
        <button type="button" onClick={say} aria-disabled={state === "busy"} aria-label={`${SKILLS_USED_COPY.notForThis}: ${skill.name}`} className="rounded underline underline-offset-2 hover:text-neutral-900 aria-disabled:opacity-50 dark:hover:text-neutral-100">
          {SKILLS_USED_COPY.notForThis}
        </button>
      ) : null}
      <span ref={status} role="status" tabIndex={-1}>{isNoted ? noted : state === "failed" ? SKILLS_USED_COPY.failed : ""}</span>
    </span>
  );
}

export function SkillsUsed({ skills }: { skills: readonly BrandSkillUsed[] }) {
  if (!skills.length) return null;
  return (
    <div className={`mt-3 ${SKILLS_USED_LINE}`}>
      <span>{SKILLS_USED_COPY.used}</span>
      {skills.map((s) => (
        <UsedSkill key={s.useId ?? s.skillId} skill={s} tell={s.useId ? { use: s.useId } : null} noted={SKILLS_USED_COPY.noted} />
      ))}
    </div>
  );
}
