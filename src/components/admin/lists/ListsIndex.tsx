"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { HOLDS, LIST_MESSAGES, LIST_REVIEW, LIST_WORDS } from "@/lib/lists/words";
import { HowToLink } from "@/components/help/HowToLink";
import { Banner, Button } from "../connect/ui";
import { errorWords, listHref, loadDraft, loadIndex, saveList, type IndexAnswer, type IndexList, type ListDraft } from "./listsApi";
import { NewListDialog } from "./NewListDialog";

/**
 * People › Lists (piece E, LISTS_ENABLED): a card per list in use with its count, a stage bar and how
 * many have sat 14 days or more in a stage, and the investor board as a link to its tab. New list
 * starts from a starting point; archived lists are kept and can be brought back. The team reads;
 * admins make, archive and bring back lists.
 */

const BAR = ["bg-neutral-300", "bg-sky-400", "bg-indigo-400", "bg-emerald-500", "bg-amber-400", "bg-rose-400"];

/** A card's second line: what it holds and its stalest stage. Pure. */
/** The Lists tab with no list in use: says where archived ones are when there are some. */
export function emptyLine(archived: number): string {
  return archived ? LIST_WORDS.emptyAllArchived : LIST_WORDS.empty;
}

export function cardLine(l: Pick<IndexList, "object" | "stages" | "stale">): string {
  const worst = [...l.stages].filter((s) => (s.stale ?? 0) > 0).sort((a, b) => (b.stale ?? 0) - (a.stale ?? 0))[0];
  return worst ? `${HOLDS[l.object]} · ${LIST_WORDS.staleLine(worst.stale!, worst.label)}` : HOLDS[l.object];
}

function ListCard({ list }: { list: IndexList }) {
  const total = Math.max(1, list.stages.reduce((n, s) => n + s.count, 0));
  return (
    <Link href={listHref(list.id)} className="block space-y-2 rounded-lg border border-neutral-200 p-4 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-900">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="truncate text-sm font-semibold">{list.name}</h3>
        <span className="text-sm tabular-nums text-neutral-500">{list.total.toLocaleString("en-GB")}</span>
      </div>
      <p className={`text-xs ${list.stale ? "text-amber-700 dark:text-amber-400" : "text-neutral-500"}`}>{cardLine(list)}</p>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800" aria-hidden>
        {list.stages.map((s, i) => (s.count ? <span key={s.id} className={BAR[i % BAR.length]} style={{ width: `${(s.count / total) * 100}%` }} /> : null))}
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-neutral-600 dark:text-neutral-400">
        {list.stages.map((s) => (
          <li key={s.id}>
            {s.label} <span className="tabular-nums">{s.count.toLocaleString("en-GB")}</span>
          </li>
        ))}
      </ul>
    </Link>
  );
}

/** Where Investors on New list goes: the board's tab once set up, else Set up for raising on Settings › Data model. */
export const INVESTORS_TAB_HREF = "/admin/crm?tab=investors";
export const RAISE_SETUP_HREF = "/admin/account/data-model";

export function ListsIndex({
  investors = null,
  raiseOn = false,
  openNew = false,
  draftId = null,
}: {
  /** The investor or funding board, once set up: its tab's name. */
  investors?: { tab: string } | null;
  /** The investor board is switched on here (RAISE_PIPELINE_ENABLED): New list offers Investors. */
  raiseOn?: boolean;
  openNew?: boolean;
  /** A New list form Vizzy filled in (?draft=, LISTS_VIZZY_ENABLED): it opens filled in. */
  draftId?: string | null;
}) {
  const [data, setData] = useState<IndexAnswer | null>(null);
  const [failed, setFailed] = useState(false);
  const [creating, setCreating] = useState(openNew);
  const [showArchived, setShowArchived] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [draft, setDraft] = useState<ListDraft | null>(null);

  useEffect(() => {
    if (!draftId) return;
    void loadDraft(draftId).then((r) => {
      if (r.ok) {
        setDraft(r.data.draft);
        setCreating(true);
      } else setMsg({ tone: "err", text: LIST_REVIEW.gone });
    });
  }, [draftId]);

  const reload = useCallback(() => {
    void loadIndex().then((r) => (r.ok ? setData(r.data) : setFailed(true)));
  }, []);
  useEffect(() => reload(), [reload]);

  if (failed) return <Banner tone="err">{LIST_MESSAGES.failed}</Banner>;
  if (!data) return <p className="text-sm text-neutral-500">{LIST_WORDS.loading}</p>;

  async function bringBack(id: string, version: number) {
    const r = await saveList(id, { version, archived: false });
    setMsg(r.ok ? { tone: "ok", text: r.data.message } : { tone: "err", text: errorWords(r.data) });
    if (r.ok) reload();
  }

  const investorsHref = investors ? INVESTORS_TAB_HREF : raiseOn ? RAISE_SETUP_HREF : null;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-neutral-500 dark:text-neutral-400">{LIST_MESSAGES.consent}</p>
        <div className="flex items-center gap-3">
          <HowToLink path="/help/lists-and-boards" className="text-sm underline underline-offset-2">
            {LIST_WORDS.howListsWork}
          </HowToLink>
          {data.canChange ? (
            <Button tone="primary" onClick={() => setCreating(true)}>
              {LIST_WORDS.newList}
            </Button>
          ) : null}
        </div>
      </div>
      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      {!data.lists.length && !investors ? <p className="rounded-md border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-500 dark:border-neutral-700">{emptyLine(data.archived.length)}</p> : null}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {data.lists.map((l) => (
          <ListCard key={l.id} list={l} />
        ))}
        {investors ? (
          <div className="space-y-2 rounded-lg border border-dashed border-neutral-300 p-4 dark:border-neutral-700">
            <h3 className="text-sm font-semibold">{investors.tab}</h3>
            <p className="text-xs text-neutral-500">{LIST_WORDS.investorsCard}</p>
            <Link href={INVESTORS_TAB_HREF} className="text-sm underline underline-offset-2">
              {LIST_WORDS.openBoard}
            </Link>
          </div>
        ) : null}
      </div>
      {(data.room && data.room.limit !== null) || data.archived.length ? (
        <p className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
          {data.room && data.room.limit !== null ? <span>{`${data.room.used ?? 0} of ${data.room.limit} lists in use.`}</span> : null}
          {data.archived.length ? (
            <button type="button" className="underline underline-offset-2" onClick={() => setShowArchived((s) => !s)}>
              {LIST_WORDS.archived(data.archived.length)}: {showArchived ? LIST_WORDS.hide : LIST_WORDS.show}
            </button>
          ) : null}
        </p>
      ) : null}
      {showArchived ? (
        <ul className="divide-y divide-neutral-100 rounded-md border border-neutral-200 text-sm dark:divide-neutral-900 dark:border-neutral-800">
          {data.archived.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 px-3 py-2">
              <span>
                {l.name} <span className="text-xs text-neutral-500">· {HOLDS[l.object]}</span>
              </span>
              {data.canChange ? <Button onClick={() => void bringBack(l.id, l.version)}>{LIST_WORDS.bringBack}</Button> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {creating ? (
        <NewListDialog
          key={draft?.id ?? "new"}
          room={data.room}
          investors={investorsHref ? { href: investorsHref } : null}
          draft={draft}
          onClose={() => {
            setCreating(false);
            setDraft(null);
          }}
        />
      ) : null}
    </div>
  );
}
