import Link from "next/link";
import type { SendCheck } from "@/lib/raise/ready/check";
import { SEND_CHECK_WORDS as W, sendCheckRows } from "@/lib/raise/ready/checkWords";

/**
 * Before you send (RAISE_SEND_CHECK_ENABLED), at the top of Raise kit's Decks tab once the brand has a
 * private room link: what to look at on the deck, in the room and in the FAQ, and where each opens.
 * Everything here only opens a page the whole team may read, so a member sees the same. No hooks, so it
 * renders on the server and in tests.
 */
export function SendCheckCard({ check }: { check: SendCheck }) {
  const link = "shrink-0 text-xs text-blue-700 underline dark:text-blue-300";
  return (
    <section aria-labelledby="send-check-h" className="rounded-lg border border-neutral-300 p-4 dark:border-neutral-700">
      <h2 id="send-check-h" className="text-sm font-semibold">
        {W.title}
      </h2>
      <p className="text-xs text-neutral-500">{W.line}</p>
      <ul className="mt-2 divide-y divide-neutral-100 dark:divide-neutral-900">
        {sendCheckRows(check).map((r) => (
          <li key={r.key} data-part={r.key} data-look={r.look} className="space-y-1 py-2">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="text-sm font-medium">{r.label}</h3>
              {r.detail ? <span className="min-w-0 text-xs text-neutral-500">{r.detail}</span> : null}
              <span className={`min-w-0 flex-1 text-xs ${r.look ? "font-medium" : "text-neutral-500"}`}>{r.count}</span>
              {r.href ? (
                <Link href={r.href} className={link}>
                  {r.action}
                </Link>
              ) : null}
            </div>
            {r.lines.length ? (
              <ul className="space-y-1 text-sm">
                {r.lines.map((l, i) => (
                  <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="min-w-0 flex-1 basis-60 break-words">{l.text}</span>
                    {l.href ? (
                      <Link href={l.href} className={link}>
                        {l.action}
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {r.note ? <p className="text-xs text-neutral-500">{r.note}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
