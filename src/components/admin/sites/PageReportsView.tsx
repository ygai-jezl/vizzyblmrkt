"use client";

import { useState } from "react";
import type { PageReportLists, PageReportRow } from "@/lib/sites/reporting/admin";
import { PAGE_REPORT_ERRORS, PAGE_REPORT_WORDS } from "@/lib/sites/words";
import { Banner, Button, Section } from "../connect/ui";

type Ask = { row: PageReportRow; action: "take_down" | "restore" } | null;

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC" : "");
const fill = (text: string, row: PageReportRow) => text.replace("{idea}", row.ideaName).replace("{brand}", row.brandName);

/** What a refused decision says, by the API's reason. */
export function reportError(code: unknown): string {
  return typeof code === "string" && code in PAGE_REPORT_ERRORS ? PAGE_REPORT_ERRORS[code as keyof typeof PAGE_REPORT_ERRORS] : PAGE_REPORT_ERRORS.failed;
}

function Row({ row, children }: { row: PageReportRow; children: React.ReactNode }) {
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium">
          {row.ideaName} <span className="font-normal text-neutral-500">· {row.brandName}</span>
        </p>
        <span className="flex flex-wrap gap-3 text-sm">
          {row.hosted ? (
            <a href={row.hosted} target="_blank" rel="noopener noreferrer" className="underline">
              {PAGE_REPORT_WORDS.viewHosted}
            </a>
          ) : null}
          <a href={row.address} target="_blank" rel="noopener noreferrer" className="underline">
            {PAGE_REPORT_WORDS.view}
          </a>
        </span>
      </div>
      <p className="text-sm">{PAGE_REPORT_WORDS.reasons[row.reason]}</p>
      <p className="whitespace-pre-line text-sm text-neutral-600 dark:text-neutral-300">{row.details || PAGE_REPORT_WORDS.noDetails}</p>
      <p className="text-xs text-neutral-500">
        {row.state === "taken_down" ? PAGE_REPORT_WORDS.takenDownOn.replace("{when}", day(row.decidedAt)) : PAGE_REPORT_WORDS.sent.replace("{when}", day(row.createdAt))}
      </p>
      {row.state === "taken_down" && row.ideaGone ? <p className="text-sm">{PAGE_REPORT_WORDS.ideaGone}</p> : null}
      {children}
    </li>
  );
}

/**
 * Page reports for the people who run this copy: Take down, Dismiss and Restore, each asked first
 * where it changes a page, and Try again for a page that may still show at its brand's own address.
 */
export function PageReportsView({ initial }: { initial: PageReportLists }) {
  const [lists, setLists] = useState(initial);
  const [ask, setAsk] = useState<Ask>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const read = (upTo: number) => fetch(`/api/admin/page-reports?upTo=${upTo}`).then((r) => (r.ok ? (r.json() as Promise<PageReportLists>) : null)).catch(() => null);

  async function older(upTo: number) {
    setBusy(true);
    setProblem(null);
    const further = await read(upTo);
    setBusy(false);
    if (further) setLists(further);
    else setProblem(PAGE_REPORT_ERRORS.failed);
  }

  async function act(row: PageReportRow, action: "take_down" | "finish" | "dismiss" | "restore") {
    setBusy(true);
    setProblem(null);
    const res = await fetch(`/api/admin/page-reports/${encodeURIComponent(row.id)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string; report?: { behind?: boolean } } | null;
    setAsk(null);
    if (!res?.ok) {
      setBusy(false);
      setProblem(reportError(out?.error));
      return;
    }
    // As far down as they were being read, so the place in the list is kept. Busy until it is in: a read
    // that goes further down, asked for meanwhile, could come back first and be undone by this one.
    const fresh = await read(lists.upTo);
    setBusy(false);
    if (fresh) setLists(fresh);
    // A page put back leaves this list, so what is left to do is said here. One taken down keeps its line.
    if (action === "restore" && out?.report?.behind) setProblem(PAGE_REPORT_WORDS.restoreBehind);
    else if (!fresh && out?.report?.behind) setProblem(PAGE_REPORT_WORDS.behind);
  }

  /** Under a list that goes on: a way to its older reports, or how far down it goes. */
  const rest = (more: boolean) => {
    const { next, upTo } = lists;
    if (!more) return null;
    if (next === null) return <p className="text-sm text-neutral-500">{PAGE_REPORT_WORDS.newestOnly.replace("{n}", upTo.toLocaleString("en-GB"))}</p>;
    return (
      <Button disabled={busy} onClick={() => older(next)}>
        {PAGE_REPORT_WORDS.older}
      </Button>
    );
  };

  const confirm = (row: PageReportRow) =>
    ask?.row.id === row.id ? (
      <div role="dialog" aria-label={ask.action === "take_down" ? PAGE_REPORT_WORDS.takeDown : PAGE_REPORT_WORDS.restore} className="space-y-2 rounded-md border border-neutral-300 p-3 dark:border-neutral-700">
        <p className="text-sm">{fill(ask.action === "take_down" ? PAGE_REPORT_WORDS.takeDownConfirm : PAGE_REPORT_WORDS.restoreConfirm, row)}</p>
        <div className="flex gap-2">
          <Button tone={ask.action === "take_down" ? "danger" : "primary"} disabled={busy} onClick={() => act(row, ask.action)}>
            {ask.action === "take_down" ? PAGE_REPORT_WORDS.takeDown : PAGE_REPORT_WORDS.restore}
          </Button>
          <Button onClick={() => setAsk(null)}>{PAGE_REPORT_WORDS.cancel}</Button>
        </div>
      </div>
    ) : null;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="text-sm font-semibold">{PAGE_REPORT_WORDS.title}</h2>
        <p className="text-sm text-neutral-500">{PAGE_REPORT_WORDS.intro}</p>
      </div>
      {problem ? <Banner tone="err">{problem}</Banner> : null}
      <Section title={PAGE_REPORT_WORDS.open}>
        {lists.open.length === 0 ? (
          <p className="text-sm text-neutral-500">{PAGE_REPORT_WORDS.none}</p>
        ) : (
          <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {lists.open.map((row) => (
              <Row key={row.id} row={row}>
                {confirm(row) ?? (
                  <div className="flex gap-2">
                    <Button tone="danger" disabled={busy} onClick={() => setAsk({ row, action: "take_down" })}>
                      {PAGE_REPORT_WORDS.takeDown}
                    </Button>
                    <Button disabled={busy} onClick={() => act(row, "dismiss")}>
                      {PAGE_REPORT_WORDS.dismiss}
                    </Button>
                  </div>
                )}
              </Row>
            ))}
          </ul>
        )}
        {rest(lists.more.open)}
      </Section>
      <Section title={PAGE_REPORT_WORDS.down}>
        {lists.down.length === 0 ? (
          <p className="text-sm text-neutral-500">{PAGE_REPORT_WORDS.noneDown}</p>
        ) : (
          <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {lists.down.map((row) => (
              <Row key={row.id} row={row}>
                {row.behind ? <Banner tone="err">{PAGE_REPORT_WORDS.behind}</Banner> : null}
                {confirm(row) ?? (
                  <div className="flex gap-2">
                    {row.behind ? (
                      <Button tone="danger" disabled={busy} onClick={() => act(row, "finish")}>
                        {PAGE_REPORT_WORDS.tryAgain}
                      </Button>
                    ) : null}
                    <Button disabled={busy} onClick={() => setAsk({ row, action: "restore" })}>
                      {PAGE_REPORT_WORDS.restore}
                    </Button>
                  </div>
                )}
              </Row>
            ))}
          </ul>
        )}
        {rest(lists.more.down)}
      </Section>
    </div>
  );
}
