import Link from "next/link";
import { Check } from "lucide-react";
import type { RoomPathRead } from "@/lib/raise/ready/read";
import { ROOM_PATH_WORDS as W, roomPathLines } from "@/lib/raise/ready/words";

/**
 * Get your room ready (RAISE_ROOM_PATH_ENABLED), at the top of Raise kit's Decks tab until the brand's
 * first private room link exists: each step ticked from what is there, the next one marked, and where
 * each opens. Everything here only opens a page, so it reads the same for a member, who has no buttons.
 * No hooks, so it renders on the server and in tests.
 */
export function RoomReadyCard({ read, isAdmin }: { read: Exclude<RoomPathRead, { state: "check" }>; isAdmin: boolean }) {
  const lines = read.state === "path" ? roomPathLines(read.path) : [];
  const next = read.state === "path" ? read.path.next : null;
  const open = "shrink-0 rounded-md px-3 py-1.5 text-sm font-medium";
  return (
    <section aria-labelledby="room-ready-h" className="rounded-lg border border-neutral-300 p-4 dark:border-neutral-700">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="room-ready-h" className="text-sm font-semibold">
          {W.title}
        </h2>
        {lines.length ? <span className="shrink-0 text-xs text-neutral-500">{W.done(lines.filter((l) => l.state === "done").length, lines.length)}</span> : null}
      </div>
      <p className="text-xs text-neutral-500">{read.state === "path" ? W.line : W.unread}</p>
      {lines.length ? (
        <ol className="mt-2 divide-y divide-neutral-100 dark:divide-neutral-900">
          {lines.map((l, i) => {
            const done = l.state === "done";
            const isNext = l.key === next;
            return (
              <li key={l.key} data-step={l.key} data-state={l.state} className="flex items-center gap-3 py-2">
                <span
                  aria-hidden
                  className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[11px] tabular-nums ${
                    done
                      ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
                      : isNext
                        ? "border-blue-500 ring-2 ring-blue-100 dark:ring-blue-950"
                        : "border-neutral-300 text-neutral-500 dark:border-neutral-700"
                  }`}
                >
                  {done ? <Check className="h-3 w-3" strokeWidth={3} /> : i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={`text-sm ${done || l.state === "later" ? "text-neutral-500" : "font-medium"}`}>
                    {l.label}
                    <span className="sr-only">{done ? ` ${W.doneMark}` : isNext ? ` ${W.nextMark}` : ""}</span>
                  </p>
                  <p className="text-xs text-neutral-500">{l.detail}</p>
                </div>
                {isAdmin && l.href && l.action ? (
                  <Link
                    href={l.href}
                    className={
                      isNext
                        ? `${open} bg-neutral-900 text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200`
                        : `${open} border border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900`
                    }
                  >
                    {l.action}
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}
    </section>
  );
}
