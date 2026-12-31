"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { ApprovedRow, FigureOffer, FigureOffers, WithdrawnRow } from "@/lib/brandFigures/offers";
import type { FigureArticle } from "@/lib/types/brandFigure";
import { api, errorText } from "./api";
import { Badge, Banner, Button, Field, Section, inputClass } from "./ui";

/**
 * What we can say (BRAND_FIGURES_ENABLED): the totals YouGrow counted from this product, and which
 * of them the brand's articles may state. Everyone in the brand reads it; only an admin approves
 * or withdraws. The number and its month are fixed: the admin sets only the words after it.
 */

export type FiguresView = FigureOffers & { canApprove: boolean };

const MAX_WORDS = 160;
/** Figures that can't be offered yet, before Show all. */
const NOT_YET_SHOWN = 6;

const offerKey = (o: Pick<FigureOffer, "kind" | "event" | "step">) => `${o.kind}|${o.event ?? ""}|${o.step ?? ""}`;
const dayOf = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(iso));

function articleHref(ref: string): string | null {
  const [ws, plan] = ref.split("/");
  return ws && plan ? `/admin/workspace/${encodeURIComponent(ws)}/create/${encodeURIComponent(plan)}` : null;
}

const URL_OF = (connectionId: string) => `/api/admin/connections/${encodeURIComponent(connectionId)}/figures`;

export function FiguresPanel({ connectionId, onOpenCatalog }: { connectionId: string; onOpenCatalog: () => void }) {
  const [view, setView] = useState<FiguresView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await api<FiguresView>(URL_OF(connectionId));
    if (!r.ok) return setError(errorText(r.data));
    setError(null);
    setView(r.data);
  }, [connectionId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!view) {
    if (!error) return <p className="text-sm text-neutral-500">Counting what this product sent…</p>;
    return (
      <div className="space-y-2">
        <Banner tone="err">{error}</Banner>
        <Button onClick={() => void load()}>Try again</Button>
      </div>
    );
  }
  return (
    <>
      {error ? <Banner tone="err">{error}</Banner> : null}
      <FiguresLists view={view} connectionId={connectionId} onOpenCatalog={onOpenCatalog} onChanged={load} />
    </>
  );
}

export function FiguresLists({ view, connectionId, onOpenCatalog, onChanged }: { view: FiguresView; connectionId: string; onOpenCatalog: () => void; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const notYet = all ? view.notYet : view.notYet.slice(0, NOT_YET_SHOWN);
  // The same number offered again shares the withdrawn row, so nothing is listed twice. A share's line
  // leaves out its months, so how each was counted has to match too.
  const again = new Map(view.withdrawn.map((w) => [w.id, view.waiting.find((o) => offerKey(o) === offerKey(w) && o.line === w.line && o.counted === w.counted)]));
  const waiting = view.waiting.filter((o) => ![...again.values()].includes(o));
  const done = async () => {
    setOpen(null);
    await onChanged();
  };

  return (
    <Section
      title="Your figures"
      description="Totals only, never a person. What people did leaves out anyone your product marks as excluded, such as staff. Articles use a figure only after an admin approves it. YouGrow puts in the number, so it is always the one you approved."
    >
      {view.failed ? <Banner tone="err">Some figures couldn&apos;t be counted this time, so this list may be short. Open the tab again in a minute.</Banner> : null}
      {view.notes.map((n) => (
        <Banner key={n} tone="info">
          {n}
        </Banner>
      ))}
      {view.live && !view.approved.length && !view.waiting.length && !view.failed ? (
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          Nothing to offer yet. YouGrow counts the things named in the{" "}
          <button type="button" onClick={onOpenCatalog} className="underline">
            Catalog
          </button>{" "}
          once {view.product} has sent a whole month of them.
        </p>
      ) : null}

      <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
        {view.approved.map((f) => (
          <li key={f.id} className="py-3">
            <Approved row={f} view={view} connectionId={connectionId} open={open === f.id} onOpen={(on) => setOpen(on ? f.id : null)} onDone={done} />
          </li>
        ))}
        {view.withdrawn.map((w) => (
          <li key={w.id} className="py-3">
            <Withdrawn row={w} again={again.get(w.id)} view={view} connectionId={connectionId} open={open === w.id} onOpen={(on) => setOpen(on ? w.id : null)} onDone={done} />
          </li>
        ))}
        {waiting.map((o) => (
          <li key={offerKey(o)} className="py-3">
            <Waiting offer={o} view={view} connectionId={connectionId} open={open === offerKey(o)} onOpen={(on) => setOpen(on ? offerKey(o) : null)} onDone={done} />
          </li>
        ))}
        {notYet.map((r) => (
          <li key={r.key} className="py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 text-sm text-neutral-500 dark:text-neutral-400">{r.name}</span>
              <Badge>{r.tooFew ? "Too few" : "Not yet"}</Badge>
            </div>
            <p className="mt-1 text-xs text-neutral-500">{r.why}</p>
          </li>
        ))}
      </ul>
      {view.notYet.length > notYet.length ? (
        <button type="button" onClick={() => setAll(true)} className="text-xs text-neutral-500 underline">
          Show all {view.notYet.length} that can&apos;t be offered yet
        </button>
      ) : null}
      {!view.canApprove && view.waiting.length ? <p className="text-xs text-neutral-500">Only an admin can approve or withdraw a figure.</p> : null}
    </Section>
  );
}

function Approved({ row, view, connectionId, open, onOpen, onDone }: { row: ApprovedRow; view: FiguresView; connectionId: string; open: boolean; onOpen: (on: boolean) => void; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [listed, setListed] = useState(false);
  const n = row.articles.length;

  const withdraw = async () => {
    setBusy(true);
    setError(null);
    const r = await api(URL_OF(connectionId), { method: "DELETE", body: JSON.stringify({ id: row.id }) });
    setBusy(false);
    if (!r.ok) return setError(errorText(r.data));
    setAsking(false);
    await onDone();
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-sm font-medium">{row.line}</span>
        {row.tooOld ? <Badge tone="amber">Too old for new articles</Badge> : <Badge tone="green">Approved</Badge>}
        {view.canApprove && !asking ? <Button onClick={() => setAsking(true)}>Withdraw</Button> : null}
      </div>
      <p className="text-xs text-neutral-500">
        {row.counted} Approved by {row.approvedBy} on {dayOf(row.approvedAt)}.{" "}
        {n ? (
          <button type="button" onClick={() => setListed((v) => !v)} aria-expanded={listed} className="underline">
            In {n} {n === 1 ? "article" : "articles"}
          </button>
        ) : (
          "In no article yet."
        )}
      </p>
      {listed ? <Articles articles={row.articles} /> : null}
      {asking ? (
        <div className="space-y-2 rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
          <p className="text-sm">
            New articles will stop using this figure.{" "}
            {n ? withdrawnFrom(n) : ""}
          </p>
          <div className="flex gap-2">
            <Button tone="danger" disabled={busy} onClick={() => void withdraw()}>
              {busy ? "Withdrawing…" : "Withdraw it"}
            </Button>
            <Button disabled={busy} onClick={() => setAsking(false)}>
              Keep it
            </Button>
          </div>
        </div>
      ) : null}
      {error ? <Banner tone="err">{error}</Banner> : null}
      {row.newer ? (
        <div className="rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
          <p className="mb-1 text-xs text-neutral-500">{row.tooOld ? "A newer one is ready." : "A newer one is ready. Articles keep using the approved one until you approve it."}</p>
          <Waiting offer={row.newer} view={view} connectionId={connectionId} open={open} onOpen={onOpen} onDone={onDone} />
        </div>
      ) : row.noNewer ? (
        <p className="text-xs text-neutral-500">No newer one yet. {row.noNewer}</p>
      ) : null}
    </div>
  );
}

/** What happens to the articles that state a figure once it is withdrawn. Should: a check keeps a number the brand's other material gives too. */
export const withdrawnFrom = (n: number): string =>
  n === 1
    ? "The article that states it stays as written for now. Its next fact check should take the number out, or list it under Figures to check. This tab names the article until the number is gone."
    : `The ${n} articles that state it stay as written for now. Each one's next fact check should take the number out, or list it under Figures to check. This tab names them until the number is gone.`;

function Articles({ articles }: { articles: readonly FigureArticle[] }) {
  return (
    <ul className="space-y-1 text-xs">
      {articles.map((a) => {
        const href = articleHref(a.ref);
        return <li key={a.ref}>{href ? <Link href={href} className="underline">{a.title || "Untitled article"}</Link> : a.title}</li>;
      })}
    </ul>
  );
}

/** One the brand took back that an article still states. `again` is the same number, on offer again. */
function Withdrawn({ row, again, view, connectionId, open, onOpen, onDone }: { row: WithdrawnRow; again?: FigureOffer; view: FiguresView; connectionId: string; open: boolean; onOpen: (on: boolean) => void; onDone: () => Promise<void> }) {
  const n = row.articles.length;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-sm font-medium">{row.line}</span>
        <Badge tone="amber">Withdrawn</Badge>
        {again && view.canApprove && !open ? <Button onClick={() => onOpen(true)}>Approve</Button> : null}
      </div>
      <p className="text-xs text-neutral-500">
        {row.counted} Withdrawn by {row.withdrawnBy} on {dayOf(row.withdrawnAt)}. Still in {n} {n === 1 ? "article" : "articles"}. To take the number out, edit {n === 1 ? "the article" : "each one"}, or press Check facts if it isn&apos;t approved yet.
      </p>
      <Articles articles={row.articles} />
      {again && open && view.canApprove ? <ApproveForm offer={again} connectionId={connectionId} onCancel={() => onOpen(false)} onDone={onDone} /> : null}
    </div>
  );
}

function Waiting({ offer, view, connectionId, open, onOpen, onDone }: { offer: FigureOffer; view: FiguresView; connectionId: string; open: boolean; onOpen: (on: boolean) => void; onDone: () => Promise<void> }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-sm">{offer.line}</span>
        {view.canApprove && !open ? <Button onClick={() => onOpen(true)}>Approve</Button> : null}
      </div>
      <p className="text-xs text-neutral-500">{offer.counted}</p>
      {open && view.canApprove ? <ApproveForm offer={offer} connectionId={connectionId} onCancel={() => onOpen(false)} onDone={onDone} /> : null}
    </div>
  );
}

function ApproveForm({ offer: first, connectionId, onCancel, onDone }: { offer: FigureOffer; connectionId: string; onCancel: () => void; onDone: () => Promise<void> }) {
  // A number that moved since the list was drawn takes this one's place, to be looked at first.
  const [offer, setOffer] = useState(first);
  const [words, setWords] = useState(first.words);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const said = words.replace(/\s+/g, " ").trim().replace(/[.。\s]+$/u, "");

  const approve = async () => {
    setBusy(true);
    setError(null);
    const { kind, event, step, value, part, base, thing, from, to, last } = offer;
    const r = await api<{ error?: string; offer?: FigureOffer; why?: string | null }>(URL_OF(connectionId), {
      method: "POST",
      body: JSON.stringify({ kind, event, step, value, part, base, thing, from, to, words: said, last }),
    });
    setBusy(false);
    if (r.ok) return onDone();
    if (r.data.error === "figure_changed" && r.data.offer) {
      setOffer(r.data.offer);
      // The same words, unless they were for clinics and it counts people now.
      setWords(r.data.offer.words);
    }
    setError([errorText(r.data), r.data.error === "figure_gone" ? r.data.why : null].filter(Boolean).join(" "));
  };

  return (
    <div className="space-y-3 rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
      <Field label={`The words after ${offer.number}`} hint="Say it the way your articles would. The number and its month come from YouGrow.">
        <input value={words} maxLength={MAX_WORDS} onChange={(e) => setWords(e.target.value)} className={inputClass} />
      </Field>
      <p className="text-sm">
        <span className="text-neutral-500">In an article: </span>
        {exampleOf(offer, said)}
      </p>
      {offer === first ? null : <p className="text-xs text-neutral-500">{offer.counted}</p>}
      {error ? <Banner tone="err">{error}</Banner> : null}
      <div className="flex gap-2">
        <Button tone="primary" disabled={busy || said.length < 3} onClick={() => void approve()}>
          {busy ? "Approving…" : "Approve for articles"}
        </Button>
        <Button disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** How an article could say it, as the admin types. */
export const exampleOf = (o: Pick<FigureOffer, "number" | "note">, words: string): string => `${o.number} ${words} (${o.note}).`;
