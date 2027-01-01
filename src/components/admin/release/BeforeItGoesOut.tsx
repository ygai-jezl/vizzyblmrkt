"use client";

import { Check, CircleDashed, Eye, type LucideIcon } from "lucide-react";
import { Section } from "@/components/admin/connect/ui";
import type { ReleaseCheck } from "@/lib/pressReleases/checks";
import type { Missing } from "@/lib/pressReleases/missing";
import { RELEASE_PAGE_WORDS as W } from "@/lib/pressReleases/words";
import { fieldId } from "./ReleaseFields";

const LINK = "text-left underline decoration-neutral-400 underline-offset-2 hover:decoration-current";

/** What a release still needs, which keeps Approve off, then what is worth a look, then what is fine. */
export function BeforeItGoesOut({ missing, checks, disabled, onRight }: { missing: readonly Missing[]; checks: readonly ReleaseCheck[]; disabled: boolean; /** Somebody looked at this number, and it is right. */ onRight: (number: string) => void }) {
  const look = checks.filter((c) => !c.ok);
  return (
    <Section title={W.checks}>
      <ul className="space-y-2.5 text-sm">
        {missing.map((m, i) => (
          <Line key={`${fieldId(m)}.${i}`} of={CircleDashed} state={W.toDo} tone="text-amber-600 dark:text-amber-400">
            <button type="button" className={LINK} onClick={() => document.getElementById(fieldId(m))?.focus()}>
              {m.say}
            </button>
          </Line>
        ))}
        {look.map((c) => (
          <Line key={c.say} of={Eye} state={W.look} tone="text-amber-600 dark:text-amber-400">
            {c.say}
            {c.number ? (
              <button type="button" disabled={disabled} className={`${LINK} ml-1.5 font-medium disabled:opacity-50`} onClick={() => onRight(c.number!)}>
                {W.right}
              </button>
            ) : null}
          </Line>
        ))}
        {checks
          .filter((c) => c.ok)
          .map((c) => (
            <Line key={c.say} of={Check} state={W.fine} tone="text-green-600 dark:text-green-400">
              {c.say}
            </Line>
          ))}
      </ul>
    </Section>
  );
}

const Line = ({ of: Drawn, state, tone, children }: { of: LucideIcon; /** Read out in place of the icon. */ state: string; tone: string; children: React.ReactNode }) => (
  <li className="flex gap-2">
    <Drawn size={16} aria-hidden className={`mt-0.5 shrink-0 ${tone}`} />
    <span className="min-w-0">
      <span className="sr-only">{state}: </span>
      {children}
    </span>
  </li>
);
