import { Route } from "lucide-react";
import { Chip, type ChipTone } from "@/components/admin/people/Chip";
import type { RepoShips, ShipCard } from "@/lib/work/shipPath/read";
import type { ShipPathStep } from "@/lib/work/shipPath/types";
import { SHIP_COPY, shipEndWords, shipFromWords, shipMoreShown, shipSeenWords, shipSourceLine, shipStepWords, shipTimeWords, shipWhoWords } from "@/lib/work/shipPath/words";
import { dayOf } from "@/lib/work/words";

const toneOf = (s: Pick<ShipPathStep, "who" | "here">): ChipTone => (s.who === "agent" ? "blue" : s.who === "person" ? "amber" : s.here ? "green" : "muted");
const capital = (s: string): string => `${s[0]!.toUpperCase()}${s.slice(1)}`;

/** One repo's path: each step, who usually takes it, how many tasks did, the wait before it, and the checks seen on its branch's merges alone. */
function RepoPath({ ships, open, timeZone }: { ships: RepoShips; open: boolean; timeZone: string }) {
  const end = shipEndWords(ships.path);
  return (
    <details open={open}>
      <summary className="cursor-pointer text-sm">
        <span className="break-words font-medium">{ships.repo}</span>
        <span className="text-neutral-500 dark:text-neutral-400">
          {" "}
          · {shipFromWords(ships.path)}
          {end ? ` · ${end}` : ""}
        </span>
      </summary>
      <ol className="mt-1.5 divide-y divide-neutral-100 dark:divide-neutral-900">
        {ships.path.steps.map((s, i) => (
          <li key={i} className="flex items-baseline gap-x-2 py-1.5 text-sm">
            <span aria-hidden className="w-4 shrink-0 text-right text-xs tabular-nums text-neutral-400">
              {i + 1}
            </span>
            <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="min-w-0 break-words">{capital(shipStepWords(s))}</span>
              <Chip tone={toneOf(s)}>{shipWhoWords(s)}</Chip>
              <span className="ml-auto text-xs text-neutral-500 dark:text-neutral-400">
                {shipSeenWords(s)}
                {s.waitHours === null ? "" : ` · usually ${shipTimeWords(s.waitHours)} later`}
              </span>
              {s.checks.length ? (
                <span className="w-full break-words text-xs text-neutral-500 dark:text-neutral-400">
                  {SHIP_COPY.checks}: {s.checks.join(", ")}
                </span>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400">{shipSourceLine(ships, (iso) => dayOf(iso, timeZone))}</p>
    </details>
  );
}

/**
 * How you ship (Work task 63, WORK_SHIP_PATH_ENABLED), above Today on Work's Log, for everyone who
 * sees Work: each repo's path from a merge to the people who use it, as Work learned it from the
 * team's last tasks. The first repo is open and the rest are folded. It informs: nothing on it does
 * or approves a step.
 */
export function ShipPathCard({ card, timeZone }: { card: ShipCard; timeZone: string }) {
  return (
    <section aria-labelledby="wk-ship-h" className="space-y-3 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="flex items-start gap-2.5">
        <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
          <Route size={14} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="wk-ship-h" className="text-sm font-semibold">
            {SHIP_COPY.title}
          </h2>
          <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">{card.agents ? SHIP_COPY.aboutAgents : SHIP_COPY.about}</p>
        </div>
      </div>
      {card.repos.map((s, i) => (
        <RepoPath key={`${s.provider}:${s.repo}`} ships={s} open={i === 0} timeZone={timeZone} />
      ))}
      {card.more ? <p className="text-xs text-neutral-500 dark:text-neutral-400">{shipMoreShown(card.more)}</p> : null}
    </section>
  );
}
