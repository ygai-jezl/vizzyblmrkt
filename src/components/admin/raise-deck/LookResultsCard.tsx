import { callWords, type LookResults, type LookRow } from "@/lib/raise/said/lookResults";
import { LOOK_RESULTS_WORDS as W } from "@/lib/raise/said/words";

/**
 * Which looks land (RAISE_LOOK_RESULTS_ENABLED): a card on the Raise kit page, one row per look with
 * how many were sent it and where they are now, and the claim rule's call. Counted when the page
 * opens; no names. Shown only with the switch on and the brand's Raise kit.
 */
export function LookResultsCard({ results }: { results: LookResults }) {
  const cols = W.columns[results.kind];
  const anySent = results.rows.some((r) => r.sent > 0);
  const notCounted = results.handTyped + results.gone;
  return (
    <section aria-labelledby="look-results-title" className="space-y-3 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="space-y-1">
        <h2 id="look-results-title" className="text-base font-semibold">
          {W.title}
        </h2>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">{W.intro}</p>
      </div>
      {!results.setUp ? (
        <p className="text-sm text-neutral-600 dark:text-neutral-400">{W.setUp}</p>
      ) : anySent ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-neutral-200 text-left text-xs uppercase tracking-wide text-neutral-500 dark:border-neutral-800">
                <th className="py-2 pr-3 font-medium">{cols.look}</th>
                <th className="py-2 pr-3 font-medium">{cols.sent}</th>
                <th className="py-2 pr-3 font-medium">{cols.replied}</th>
                <th className="py-2 pr-3 font-medium">{cols.meetings}</th>
                <th className="py-2 pr-3 font-medium">{cols.passed}</th>
                <th className="py-2 font-medium">{cols.rate}</th>
              </tr>
            </thead>
            <tbody>
              {results.rows.map((row) => (
                <tr key={row.key} className="border-b border-neutral-100 align-top last:border-0 dark:border-neutral-900">
                  <td className="py-2 pr-3 font-medium">{row.label}</td>
                  <td className="py-2 pr-3 tabular-nums">{row.sent}</td>
                  <td className="py-2 pr-3 tabular-nums">{row.replied}</td>
                  <td className="py-2 pr-3 tabular-nums">{row.meetings}</td>
                  <td className="py-2 pr-3 tabular-nums">{passedLine(row)}</td>
                  <td className="py-2">
                    <RateCell row={row} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-neutral-600 dark:text-neutral-400">{W.none}</p>
      )}
      {results.setUp ? (
        <>
          <p className="text-xs text-neutral-500">
            {W.firstSend} {W.rule}
          </p>
          {results.beforeFirstSent ? <p className="text-xs text-neutral-500">{W.beforeFirstSent(results.beforeFirstSent)}</p> : null}
          {notCounted ? <p className="text-xs text-neutral-500">{W.notCounted(notCounted)}</p> : null}
          {results.unreadable ? <p className="text-xs text-neutral-500">{W.unreadable(results.unreadable)}</p> : null}
          {results.capped ? <p className="text-xs text-neutral-500">{W.capped}</p> : null}
        </>
      ) : null}
    </section>
  );
}

/** Passed, with the reason given most. */
function passedLine(row: LookRow): string {
  const top = row.reasons[0];
  return top ? `${row.passed} · ${W.topReason(top.label, top.passes)}` : String(row.passed);
}

/** The rate's range as a bar with the rate marked, once it can be compared; else the call in words. */
function RateCell({ row }: { row: LookRow }) {
  if (!row.range || row.rate === null) return <span className="rounded-full border border-dashed border-neutral-400 px-2 py-0.5 text-xs text-neutral-600 dark:text-neutral-300">{callWords(row.call)}</span>;
  const [low, high] = row.range;
  const pct = (x: number) => Math.round(x * 100);
  return (
    <div className="space-y-1">
      <span
        role="img"
        aria-label={`${pct(row.rate)}%, ${W.range(pct(low), pct(high))}`}
        className="relative block h-2 w-full max-w-[220px] rounded-full bg-neutral-200 dark:bg-neutral-800"
      >
        <span className="absolute inset-y-0 rounded-full bg-blue-600/60 dark:bg-blue-400/60" style={{ left: `${pct(low)}%`, width: `${Math.max(1, pct(high) - pct(low))}%` }} />
        <span className="absolute -top-0.5 h-3 w-0.5 bg-neutral-900 dark:bg-neutral-100" style={{ left: `${pct(row.rate)}%` }} />
      </span>
      <span className="block text-xs text-neutral-600 dark:text-neutral-300">
        {pct(row.rate)}%, {W.range(pct(low), pct(high))} · {callWords(row.call)}
      </span>
    </div>
  );
}
