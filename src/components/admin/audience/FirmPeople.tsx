"use client";

import Link from "next/link";
import type { WholePersonFirm } from "@/lib/audience/wholePerson";
import { FIRM_WORDS } from "@/lib/audience/firmWords";
import { companyHref, personHref } from "@/lib/audience/paths";

/** Under the firm's fields (PERSON_FIRM_PANEL_ENABLED): who else is there, by name, and Open the firm. */
export function FirmPeople({ firm }: { firm: WholePersonFirm }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-neutral-100 pt-3 text-sm dark:border-neutral-900">
      {firm.others.length ? (
        <p className="min-w-0 text-neutral-600 dark:text-neutral-400">
          {FIRM_WORDS.also}{" "}
          {firm.others.map((o, i) => (
            <span key={o.id}>
              {i ? ", " : null}
              <Link href={personHref(o.id)} className="underline underline-offset-2">
                {o.name}
              </Link>
            </span>
          ))}
          {firm.more ? ` ${FIRM_WORDS.andMore(firm.more)}` : null}
        </p>
      ) : firm.more ? (
        <p className="text-neutral-600 dark:text-neutral-400">{FIRM_WORDS.onlyCount(firm.more)}</p>
      ) : (
        <span />
      )}
      <Link href={companyHref(firm.id)} className="text-xs underline underline-offset-2">
        {FIRM_WORDS.open}
      </Link>
    </div>
  );
}
