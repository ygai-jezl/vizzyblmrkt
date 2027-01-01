"use client";

import { Check, CircleDashed, Eye, type LucideIcon } from "lucide-react";
import { Section } from "@/components/admin/connect/ui";
import type { ReleaseCheck } from "@/lib/pressReleases/checks";
import type { Missing } from "@/lib/pressReleases/missing";
import { RELEASE_PAGE_WORDS as W } from "@/lib/pressReleases/words";
import { AT, goTo, once, useGoOn } from "./keyboard";
import { fieldId } from "./ReleaseFields";

const LINK = "text-left underline decoration-neutral-400 underline-offset-2 hover:decoration-current";

/** What a release still needs, which keeps Approve off, then what is worth a look, then what is fine. */
export function BeforeItGoesOut({ missing, checks, disabled, onRight }: { missing: readonly Missing[]; checks: readonly ReleaseCheck[]; disabled: boolean; /** Somebody looked at this number, and it is right. */ onRight: (number: string) => void }) {
  const goOn = useGoOn();
  const look = checks.filter((c) => !c.ok);
  const rightId = (number: string) => `release-right-${number}`;
  /** Its line goes, so the keyboard goes to the next one to settle. */
  function right(number: string): void {
    const at = look.flatMap((c) => c.number ?? []);
    const next = at[at.indexOf(number) + 1] ?? at.find((n) => n !== number);
    goOn(...(next ? [rightId(next)] : []), AT.checks);
    onRight(number);
  }
  return (
    <Section title={W.checks}>
      <ul id={AT.checks} tabIndex={-1} aria-label={W.checks} className="space-y-2.5 text-sm outline-none">
        {missing.map((m, i) => (
          <Line key={`${fieldId(m)}.${i}`} of={CircleDashed} state={W.toDo} tone="text-amber-600 dark:text-amber-400">
            <button type="button" className={LINK} onClick={() => goTo(fieldId(m))}>
              {m.say}
            </button>
          </Line>
        ))}
        {/* By its place: two of them can say the same. */}
        {look.map((c, i) => (
          <Line key={i} of={Eye} state={W.look} tone="text-amber-600 dark:text-amber-400">
            {c.say}{" "}
            {c.number ? (
              <button id={rightId(c.number)} type="button" disabled={disabled} className={`${LINK} font-medium disabled:opacity-50`} onClick={once(() => right(c.number!))}>
                {W.right}
              </button>
            ) : null}
          </Line>
        ))}
        {checks
          .filter((c) => c.ok)
          .map((c, i) => (
            <Line key={i} of={Check} state={W.fine} tone="text-green-600 dark:text-green-400">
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
