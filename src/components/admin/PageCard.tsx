import Link from "next/link";
import { Globe } from "lucide-react";
import type { PageDays, PageResults } from "@/lib/sites/pageResults";
import { PAGE_CARD_WORDS, SOURCE_WORDS, panelWords } from "@/lib/sites/words";

/**
 * The Page card on an idea's Overview (Work task 20, SITES_PAGES_ENABLED): visits, sign-ups, the
 * sign-up rate and the share from AI answers over 7 or 30 days; each page that carries the idea's
 * waitlist on its own row; and where people came from. A server part: the numbers come from
 * src/lib/sites/pageResults.ts and the days from the address (`?pageDays=30`).
 */

export const PAGE_HELP_HREF = "/help/page-visits";

/** A rate as the card shows it: a percent to one place, or the no visits words. */
export function rateText(rate: number | null): string {
  if (rate === null) return PAGE_CARD_WORDS.noRate;
  const pct = Math.round(rate * 1000) / 10;
  return `${pct.toLocaleString("en", { maximumFractionDigits: 1 })}%`;
}

/** A page's name on the card: the waitlist page (or its live version), the page's address without https, or other. */
export function pageName(row: PageResults["pages"][number]): string {
  if (row.kind === "hosted") return row.name ?? PAGE_CARD_WORDS.hosted;
  if (row.kind === "other" || !row.url) return PAGE_CARD_WORDS.other;
  return row.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

/** The headline figures: visits, sign-ups, the rate and the share from AI answers. */
export function headline(r: PageResults): Array<{ label: string; value: string }> {
  const ai = r.sources.find((s) => s.source === "ai")?.pageSourceShare ?? null;
  return [
    { label: PAGE_CARD_WORDS.visits, value: r.totals.pageVisits.toLocaleString("en") },
    { label: PAGE_CARD_WORDS.signups, value: r.totals.pageSignups.toLocaleString("en") },
    { label: PAGE_CARD_WORDS.rate, value: rateText(r.totals.pageSignupRate) },
    { label: PAGE_CARD_WORDS.ai, value: ai === null ? PAGE_CARD_WORDS.noRate : rateText(ai) },
  ];
}

function Row({ name, visits, signups, rate, title }: { name: string; visits: number; signups: number; rate: number | null; title?: string }) {
  return (
    <tr className="border-t border-neutral-200 dark:border-neutral-800">
      <td className="max-w-0 truncate py-1.5 pr-2" title={title}>
        {name}
      </td>
      <td className="py-1.5 pr-2 text-right tabular-nums">{visits.toLocaleString("en")}</td>
      <td className="py-1.5 pr-2 text-right tabular-nums">{signups.toLocaleString("en")}</td>
      <td className="py-1.5 text-right tabular-nums text-neutral-600 dark:text-neutral-300">{rateText(rate)}</td>
    </tr>
  );
}

function Table({ caption, children }: { caption: string; children: React.ReactNode }) {
  return (
    <table className="w-full table-fixed text-sm">
      <caption className="pb-1 text-left text-xs font-semibold uppercase tracking-wide text-neutral-500">{caption}</caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">{caption}</th>
          <th scope="col">{PAGE_CARD_WORDS.visits}</th>
          <th scope="col">{PAGE_CARD_WORDS.signups}</th>
          <th scope="col">{PAGE_CARD_WORDS.rate}</th>
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

export function PageCard({ base, days, results, ideaWord = "launch" }: { base: string; days: PageDays; results: PageResults | null; ideaWord?: string }) {
  const w = (text: string) => panelWords(text, { one: ideaWord });
  const tab = (d: PageDays, label: string) => (
    <Link
      href={`${base}?pageDays=${d}`}
      scroll={false}
      aria-current={days === d ? "true" : undefined}
      className={days === d ? "rounded px-2 py-0.5 text-xs font-medium bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900" : "rounded px-2 py-0.5 text-xs text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"}
    >
      {label}
    </Link>
  );
  return (
    <section aria-labelledby="page-card-title" className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="page-card-title" className="flex items-center gap-2 text-sm font-semibold">
          <Globe aria-hidden className="h-4 w-4 text-neutral-500" />
          {PAGE_CARD_WORDS.title}
        </h2>
        <nav aria-label={PAGE_CARD_WORDS.title} className="flex gap-1">
          {tab(7, PAGE_CARD_WORDS.days7)}
          {tab(30, PAGE_CARD_WORDS.days30)}
        </nav>
      </div>
      <p className="mt-1 text-xs text-neutral-500">{w(PAGE_CARD_WORDS.intro)}</p>
      {!results ? (
        <p className="mt-3 text-sm text-neutral-600 dark:text-neutral-300">{PAGE_CARD_WORDS.failed}</p>
      ) : (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {headline(results).map((h) => (
              <div key={h.label}>
                <dt className="text-xs text-neutral-500">{h.label}</dt>
                <dd className="mt-0.5 text-xl font-semibold tabular-nums">{h.value}</dd>
              </div>
            ))}
          </dl>
          {results.totals.pageVisits === 0 && results.totals.pageSignups === 0 ? (
            <p className="mt-3 text-sm text-neutral-600 dark:text-neutral-300">{w(PAGE_CARD_WORDS.empty)}</p>
          ) : (
            <div className="mt-4 grid items-start gap-4 md:grid-cols-2">
              <Table caption={PAGE_CARD_WORDS.pages}>
                {results.pages.map((p, i) => (
                  <Row key={`${p.kind}:${p.url ?? i}`} name={pageName(p)} title={p.url ?? undefined} visits={p.pageVisits} signups={p.pageSignups} rate={p.pageSignupRate} />
                ))}
              </Table>
              <Table caption={PAGE_CARD_WORDS.sources}>
                {results.sources.map((s) => (
                  <Row key={s.source} name={SOURCE_WORDS[s.source]} visits={s.pageVisits} signups={s.pageSignups} rate={s.pageSignupRate} />
                ))}
              </Table>
            </div>
          )}
          <p className="mt-3 text-xs">
            <a href={PAGE_HELP_HREF} className="text-sky-700 hover:underline dark:text-sky-400">
              {PAGE_CARD_WORDS.help}
            </a>
          </p>
        </>
      )}
    </section>
  );
}
