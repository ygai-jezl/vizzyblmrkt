"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { refreshHref } from "@/lib/content/blog/freshnessHref";
import type { CombinePage, EntryNow } from "@/lib/contentStrategy/entryActions";
import { WriteNext } from "./BrandMapCoverage";
import {
  COMBINE_WORDS,
  LOOK_AT_CHANGES,
  NO_PROGRAMME_SAID,
  OPEN_CONTENT,
  OPEN_ON_SITE,
  START_REFRESH,
  WRITE_IT,
  openKept,
  readOther,
} from "./contentPlanMessages";

/**
 * From plan to article (CONTENT_PLAN_ACTIONS_ENABLED): the one button an entry of the content plan
 * or a Next up pick shows, drawn the same in both places. Start refresh and Done post through the
 * caller (the plan's entry route, or Next up's), which says what went wrong, if anything.
 */

export const PRIMARY = "rounded-md bg-neutral-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200";
export const BUTTON = "rounded-md border border-neutral-300 px-2.5 py-1 text-xs hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";
const HINT = "text-xs text-neutral-500 dark:text-neutral-400";

type Programmes = Array<{ id: string; name: string }> | null;
/** Resolves to a line saying what went wrong, or null when it went through. */
export type Act = () => Promise<string | null>;

/** An article written in YouGrow, opened on its canvas. */
export const articleHref = (a: { planId: string; workspaceId: string }) => `/admin/workspace/${encodeURIComponent(a.workspaceId)}/create/${encodeURIComponent(a.planId)}`;

/** Where Write it would be when there is no programme to put the article in. */
export function NoProgrammeLine() {
  return (
    <span className={HINT}>
      {NO_PROGRAMME_SAID}{" "}
      <Link href="/admin/workspace" className="underline">
        {OPEN_CONTENT}
      </Link>
    </span>
  );
}

/** Write it, or why it isn't there. */
export function WriteItButton({ questionId, programmes }: { questionId: string; programmes: Programmes }) {
  return programmes?.length ? <WriteNext questionId={questionId} programmes={programmes} label={WRITE_IT} primary /> : <NoProgrammeLine />;
}

/** Start refresh: the review starts, then the article opens on its Freshness card. */
export function StartRefreshButton({ onStart }: { onStart: Act }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        className={PRIMARY}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setSaid(await onStart());
          setBusy(false);
        }}
      >
        {busy ? "Starting…" : START_REFRESH}
      </button>
      {said ? (
        <span role="alert" className="text-xs text-red-700 dark:text-red-400">
          {said}
        </span>
      ) : null}
    </span>
  );
}

const since = (iso: string | null | undefined) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? ` · live since ${d.toLocaleDateString("en-GB", { month: "short", year: "numeric" })}` : "";
};

/** Where one of a combine's articles opens: in YouGrow when written here, else on the brand's site. */
function pageLink(p: Pick<CombinePage, "planId" | "workspaceId" | "url">): { href: string; external: boolean } | null {
  if (p.planId && p.workspaceId) return { href: refreshHref({ planId: p.planId, workspaceId: p.workspaceId }), external: false };
  return p.url ? { href: p.url, external: true } : null;
}

/**
 * Combine, step by step: keep one, fold the other in, redirect its address, then Done takes it off
 * the plan's coming weeks and Next up for good. Nothing is changed for you.
 */
export function CombineSteps({ pages, onDone }: { pages: Array<Pick<CombinePage, "title" | "url" | "planId" | "workspaceId"> & { liveAt?: string | null }>; onDone: Act }) {
  const [open, setOpen] = useState(false);
  const [keep, setKeep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  // Its own radio group: the plan and Next up can both have one open.
  const group = useId();
  if (!open) {
    return (
      <button type="button" className={PRIMARY} onClick={() => setOpen(true)}>
        {COMBINE_WORDS.open}
      </button>
    );
  }
  const kept = pages[keep] ?? pages[0]!;
  const others = pages.filter((_, i) => i !== keep);
  const keptLink = pageLink(kept);
  return (
    <div className="w-full space-y-2 rounded-md border border-neutral-200 p-3 text-xs dark:border-neutral-800">
      <fieldset className="space-y-1">
        <legend className="font-medium">1. {COMBINE_WORDS.keep}</legend>
        {pages.map((p, i) => (
          <label key={`${p.title}-${i}`} className="flex items-baseline gap-2">
            <input type="radio" name={group} checked={keep === i} onChange={() => setKeep(i)} />
            <span>
              {p.title}
              {p.url ? (
                <>
                  {" "}
                  <a href={p.url} target="_blank" rel="noopener noreferrer" className="underline" aria-label={`Open ${p.title} on your site`}>
                    ↗
                  </a>
                </>
              ) : null}
              <span className={HINT}>{since(p.liveAt)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p>
        <span className="font-medium">2. {COMBINE_WORDS.fold}</span>{" "}
        {keptLink ? (
          <a href={keptLink.href} className={BUTTON} {...(keptLink.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
            {openKept(kept.title)}
          </a>
        ) : null}{" "}
        {others.map((o, i) => {
          const l = pageLink(o);
          return l ? (
            <a key={`${o.title}-${i}`} href={l.href} className="underline" {...(l.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
              {readOther(o.title)}
              {l.external ? " ↗" : ""}
            </a>
          ) : (
            <span key={`${o.title}-${i}`}>{o.title}</span>
          );
        })}
      </p>
      <p>
        <span className="font-medium">3.</span> {COMBINE_WORDS.redirect}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={PRIMARY}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setSaid(await onDone());
            setBusy(false);
          }}
        >
          {COMBINE_WORDS.done}
        </button>
        <button type="button" className={BUTTON} onClick={() => setOpen(false)}>
          {COMBINE_WORDS.cancel}
        </button>
        {said ? (
          <span role="alert" className="text-red-700 dark:text-red-400">
            {said}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** The plan entry's one button, by where it stands. Admins start things; anyone may open what exists. */
export function EntryAction({ now, programmes, canEdit, onRefresh, onCombined }: { now: EntryNow; programmes: Programmes; canEdit: boolean; onRefresh: Act; onCombined: Act }) {
  switch (now.status) {
    case "to_write":
      return <WriteItButton questionId={now.questionId} programmes={programmes} />;
    case "writing":
      return now.article ? (
        <a href={articleHref(now.article)} className={BUTTON}>
          Open
        </a>
      ) : null;
    case "live":
      return now.url ? (
        <a href={now.url} target="_blank" rel="noopener noreferrer" className={BUTTON} aria-label="Open the live article">
          ↗
        </a>
      ) : null;
    case "due_refresh":
      if (now.article) return canEdit ? <StartRefreshButton onStart={onRefresh} /> : null;
      return now.url ? (
        <a href={now.url} target="_blank" rel="noopener noreferrer" className={BUTTON}>
          {OPEN_ON_SITE} ↗
        </a>
      ) : null;
    case "refresh_running":
    case "refresh_ready":
      return (
        <a href={refreshHref(now.article)} className={now.status === "refresh_ready" ? PRIMARY : BUTTON}>
          {now.status === "refresh_ready" ? LOOK_AT_CHANGES : "Open"}
        </a>
      );
    case "combine":
      return canEdit ? <CombineSteps pages={now.pages} onDone={onCombined} /> : null;
    default:
      return null;
  }
}
