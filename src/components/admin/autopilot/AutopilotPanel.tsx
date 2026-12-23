"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { refreshHref } from "@/lib/content/blog/freshnessHref";
import { WriteNext } from "@/components/admin/brand-kit/BrandMapCoverage";
import { addedNote, type AddTopicsResult } from "@/lib/competitors/addTopics";
import type { NextUpChip, NextUpDoc, NextUpDone, NextUpPick } from "@/lib/types/autopilot";
import { THEM_ON_QUESTION } from "@/lib/nextUp/chipText";
import { FoundTrays, type RunView } from "./FoundTrays";
import { PAGE_KIND_LABEL } from "@/lib/types/contentStrategy";
import { CombineSteps, StartRefreshButton, WriteItButton, type Act } from "@/components/admin/brand-kit/PlanEntryActions";
import {
  NEXT_UP_CHANGED_EVENT,
  NEXT_UP_FROM_PLAN,
  PICK_KIND_SAID,
  PLAN_APPROVED_EVENT,
  PLAN_ENTRY_CHANGED_EVENT,
  SEE_THE_PLAN,
  SHOW_TAB_EVENT,
  actFailedText,
} from "@/components/admin/brand-kit/contentPlanMessages";
import { AutopilotSettingsCard } from "./AutopilotSettingsCard";

/**
 * Brand › Brand map, above the tabs (BRAND_MAP_NEXT_UP_ENABLED and the brand's next_up feature):
 * Next up, the brand's three best next articles with why, and what the autopilot learned from the
 * brand's people. /help/brand-map#next-up explains it.
 */

const CARD = "rounded-lg border border-neutral-200 p-4 dark:border-neutral-800";
const HINT = "text-xs text-neutral-500 dark:text-neutral-400";
const BUTTON = "rounded-md border border-neutral-300 px-2.5 py-1 text-xs hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";
const PRIMARY = "rounded-md bg-neutral-900 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900";

const CHIP: Record<NextUpChip["kind"], string> = {
  map: "border-neutral-300 dark:border-neutral-700",
  you: "border-blue-400 bg-blue-50 dark:border-blue-500 dark:bg-blue-950/40",
  them: "border-dashed border-neutral-400 dark:border-neutral-500",
  num: "border-neutral-300 bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900",
};

/** "27 Nov": a day as the card says it, or "" when there is none. */
const shortDay = (iso: string | null | undefined) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "";
};
const clockTime = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** "checked 10:42" today, "checked 28 Nov 10:42" on another day. */
export function checkedLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  return d.toDateString() === now.toDateString() ? `checked ${clockTime(iso)}` : `checked ${shortDay(iso)} ${clockTime(iso)}`;
}

/** Chips said at pick time and never checked again: Yours (from brand search), and Them, their articles on the question (a meaning search). */
const asChosen = (c: NextUpChip) => (c.kind === "you" && c.label === "Yours") || (c.kind === "them" && c.label === THEM_ON_QUESTION);

/** `asOf` (Next up keeping up): the day the Yours and Them chips were true on, since they aren't checked again. */
function Chips({ chips, asOf }: { chips: NextUpChip[]; asOf?: string }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {chips.map((c, i) => (
        <span key={`${c.kind}-${i}`} className={`rounded-full border px-2 py-0.5 text-[11px] text-neutral-700 dark:text-neutral-300 ${CHIP[c.kind]}`}>
          <b className="font-medium">{c.label}:</b> {c.text}
          {asOf && asChosen(c) ? ` (${asOf})` : null}
        </span>
      ))}
    </div>
  );
}

/** Next up keeping up: what the card says while an emptied list waits for new picks. */
export const NEW_PICKS_SOON = "New picks soon. Next up chooses again within a day, or press Choose again now.";

/**
 * Next up keeping up: picks whose question got an article, writing and then live, newest first.
 * The article's own written day when it is known; otherwise the day the pick was found done.
 */
export function DoneLately({ done }: { done: NextUpDone[] }) {
  if (!done.length) return null;
  return (
    <div>
      <h3 className="text-xs font-semibold">Done lately</h3>
      <ul className="mt-1 space-y-1">
        {done.map((d) => (
          <li key={d.questionId} className="text-xs text-neutral-700 dark:text-neutral-300">
            {d.state === "live" ? (
              <>
                <span aria-hidden="true">✓</span> &ldquo;{d.question}&rdquo; · {d.writtenAt ? `written ${shortDay(d.writtenAt)}` : `done ${shortDay(d.at)}`} · live
                {d.liveAt ? ` ${shortDay(d.liveAt)}` : ""}
                {d.url ? (
                  <>
                    {" "}
                    <a href={d.url} target="_blank" rel="noopener noreferrer" className="underline" aria-label="Open the live article">
                      ↗
                    </a>
                  </>
                ) : null}
              </>
            ) : (
              <>
                <span aria-hidden="true">…</span> &ldquo;{d.question}&rdquo; · {d.writtenAt ? `writing since ${shortDay(d.writtenAt)}` : `done ${shortDay(d.at)}`}
                {d.planId && d.workspaceId ? (
                  <>
                    {" · "}
                    <a href={`/admin/workspace/${encodeURIComponent(d.workspaceId)}/create/${encodeURIComponent(d.planId)}`} className="underline">
                      Open
                    </a>
                  </>
                ) : null}
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export const CLOSE_FAILED: Record<string, string> = {
  not_included: "Refresh reviews aren't included in this brand's plan.",
  monthly_limit: "This brand has used its refresh reviews for this month.",
};
export const CLOSE_DIDNT_START = "That didn't start. Try again in a moment.";
export const REPEATS_LIVE_SAID = "Two live articles answer one question. Keep one, fold the other in, and redirect its address.";

type RepeatPage = NonNullable<NextUpDoc["repeatsLive"]>[number]["pages"][number];
const samePage = (a: RepeatPage, b: RepeatPage) => Boolean((a.planId && a.planId === b.planId) || (a.url && a.url === b.url));

/**
 * The live articles that repeat each other and aren't already a combine pick: a pair Next up picked
 * shows once, on its pick with its buttons, never again in the notice below. Pure.
 */
export function repeatsNotPicked(repeats: NonNullable<NextUpDoc["repeatsLive"]>, picks: readonly { combine?: NextUpPick["combine"] }[]): NonNullable<NextUpDoc["repeatsLive"]> {
  const combines = picks.flatMap((p) => (p.combine ? [p.combine.pages] : []));
  return repeats.filter((r) => !combines.some((pages) => r.pages.every((x) => pages.some((y) => samePage(x, y)))));
}

const liveSince = (iso: string | null) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? ` · live since ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : "";
};

/** Where a close pick's article opens: the article in YouGrow, else the page on the brand's site. */
function closeLink(to: NonNullable<NextUpPick["closeTo"]>): { href: string; external: boolean } | null {
  if (to.planId && to.workspaceId) return { href: refreshHref({ planId: to.planId, workspaceId: to.workspaceId }), external: false };
  return to.url ? { href: to.url, external: true } : null;
}

function Pick({
  pick,
  top,
  programmes,
  reviewsOpen = false,
  asOf,
  onSkip,
  onClose,
  planActions = false,
  onRefresh,
  onCombined,
  children,
}: {
  pick: NextUpPick;
  top: boolean;
  programmes: Array<{ id: string; name: string }> | null;
  /** The day it was chosen, shown on its Yours chip (Next up keeping up). */
  asOf?: string;
  /** A close pick can start a refresh review now (Add to that article). */
  reviewsOpen?: boolean;
  onSkip: (reason: string) => Promise<void>;
  /** A close pick: add it to the live article, or write it anyway. Resolves to a line saying what went wrong, or null. */
  onClose?: (action: "add" | "write_anyway") => Promise<string | null>;
  /** From plan to article (CONTENT_PLAN_ACTIONS_ENABLED): each pick says its kind and leads with its one button. */
  planActions?: boolean;
  onRefresh?: Act;
  onCombined?: Act;
  children?: ReactNode;
}) {
  const [skipping, setSkipping] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [closeSaid, setCloseSaid] = useState<string | null>(null);
  const close = pick.closeTo ?? null;
  const link = close ? closeLink(close) : null;
  const act = async (action: "add" | "write_anyway") => {
    if (!onClose) return;
    setBusy(true);
    setCloseSaid(await onClose(action));
    setBusy(false);
  };
  return (
    <li className={`space-y-2 rounded-md border p-3 ${top ? "border-blue-400 dark:border-blue-500" : "border-neutral-200 dark:border-neutral-800"}`}>
      <div>
        {planActions ? (
          <p className="text-[11px] font-medium uppercase tracking-wide text-blue-700 dark:text-blue-300">
            {PICK_KIND_SAID[pick.kind === "refresh" ? "refresh" : pick.kind === "combine" ? "combine" : close ? "close" : "write"]}
          </p>
        ) : null}
        {!planActions && pick.kind === "refresh" ? <p className="text-[11px] font-medium uppercase tracking-wide text-blue-700 dark:text-blue-300">Refresh a live article</p> : null}
        {!planActions && pick.kind === "combine" ? <p className="text-[11px] font-medium uppercase tracking-wide text-blue-700 dark:text-blue-300">Combine two live articles</p> : null}
        <p className="text-sm font-medium">&ldquo;{pick.question}&rdquo;</p>
        {pick.kind === "refresh" || pick.kind === "combine" ? null : <p className={HINT}>Subject: {pick.subjectName}</p>}
        {pick.slot ? (
          <p className={HINT}>
            {planActions
              ? `From your content plan · Wk ${pick.slot.week.slice(-2)} · ${pick.slot.pillar ?? "no pillar"} · ${PAGE_KIND_LABEL[pick.slot.kind] ?? pick.slot.kind} · ${pick.slot.stage}`
              : `From your content plan: ${pick.slot.pillar ?? "no pillar"} · ${pick.slot.kind} · ${pick.slot.stage}`}
          </p>
        ) : null}
      </div>
      <p className="rounded bg-neutral-50 px-2 py-1.5 text-xs text-neutral-800 dark:bg-neutral-900 dark:text-neutral-200">
        <b className="font-medium">Why now:</b> {pick.because}
      </p>
      <Chips chips={pick.chips} asOf={asOf} />
      {close ? (
        <p className="rounded border border-blue-300 px-2 py-1.5 text-xs text-neutral-800 dark:border-blue-700 dark:text-neutral-200">
          <b className="font-medium">Close to your live article:</b> &ldquo;{close.title}&rdquo;{liveSince(close.liveAt)}. Adding to it may serve buyers better than a new article.
        </p>
      ) : null}
      {pick.kind === "combine" && pick.combine ? (
        <p className="rounded border border-blue-300 px-2 py-1.5 text-xs text-neutral-800 dark:border-blue-700 dark:text-neutral-200">
          <b className="font-medium">These answer the same question:</b>{" "}
          {pick.combine.pages.map((p, i) => (
            <span key={`${p.title}-${i}`}>
              {i ? " and " : ""}
              {p.planId && p.workspaceId ? (
                <a href={refreshHref({ planId: p.planId, workspaceId: p.workspaceId })} className="underline">
                  &ldquo;{p.title}&rdquo;
                </a>
              ) : (
                <>&ldquo;{p.title}&rdquo;</>
              )}
            </span>
          ))}
          . Keep one and fold the other in; the autopilot never drafts this.
        </p>
      ) : null}
      {closeSaid ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-400">
          {closeSaid}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {planActions && !close && pick.kind === "combine" && pick.combine && onCombined ? <CombineSteps pages={pick.combine.pages} onDone={onCombined} /> : null}
        {planActions && !close && pick.kind === "refresh" && pick.planId && pick.workspaceId && onRefresh ? <StartRefreshButton onStart={onRefresh} /> : null}
        {planActions && !close && pick.kind !== "refresh" && pick.kind !== "combine" ? <WriteItButton questionId={pick.questionId} programmes={programmes} /> : null}
        {/* Find what they ask: first while off; after the one button while on (after the close buttons on a close pick). */}
        {planActions && close ? null : children}
        {close ? (
          <>
            {reviewsOpen && close.planId && onClose ? (
              <button type="button" className={PRIMARY} disabled={busy} onClick={() => void act("add")}>
                {busy ? "Starting…" : "Add to that article"}
              </button>
            ) : link ? (
              <a href={link.href} className={BUTTON} {...(link.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
                Open that article
              </a>
            ) : null}
            {onClose ? (
              <button type="button" className={BUTTON} disabled={busy} onClick={() => void act("write_anyway")}>
                Write it anyway
              </button>
            ) : null}
          </>
        ) : pick.kind === "combine" ? null : pick.kind === "refresh" && pick.planId && pick.workspaceId ? (
          <a href={refreshHref({ planId: pick.planId, workspaceId: pick.workspaceId })} className={BUTTON}>
            Open article
          </a>
        ) : planActions ? null : programmes?.length ? (
          <WriteNext questionId={pick.questionId} programmes={programmes} label="Write it" />
        ) : null}
        {planActions && close ? children : null}
        {skipping ? (
          <span className="flex flex-wrap items-center gap-1.5">
            <input
              aria-label="Why not now (optional)"
              placeholder="Why not now (optional)"
              value={reason}
              maxLength={200}
              onChange={(e) => setReason(e.target.value)}
              className="w-56 rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-900"
            />
            <button
              type="button"
              disabled={busy}
              className={BUTTON}
              onClick={async () => {
                setBusy(true);
                await onSkip(reason);
                setBusy(false);
              }}
            >
              Skip it
            </button>
          </span>
        ) : (
          <button type="button" className={BUTTON} onClick={() => setSkipping(true)}>
            Not now
          </button>
        )}
      </div>
    </li>
  );
}

function NotOnMap({ topics, isAdmin }: { topics: NextUpDoc["notOnMap"]; isAdmin: boolean }) {
  const [done, setDone] = useState<Record<string, string>>({});
  if (!topics.length) return null;
  return (
    <ul className="space-y-1.5">
      {topics.map((t) => (
        <li key={t.topic} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed border-neutral-300 px-3 py-2 text-xs dark:border-neutral-700">
          <span>
            Competitors write about it, your brand map doesn&apos;t: <b className="font-medium">{t.topic}</b>
            <span className={`block ${HINT}`}>
              {t.competitors.join(" and ")}, {t.count} article{t.count === 1 ? "" : "s"} in 90 days
            </span>
          </span>
          {done[t.topic] ? (
            <span className={HINT}>{done[t.topic]}</span>
          ) : isAdmin ? (
            <button
              type="button"
              className={BUTTON}
              onClick={async () => {
                const res = await fetch("/api/admin/brand-kit/competitors/coverage", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ topics: [t.topic] }),
                }).catch(() => null);
                const data = res?.ok ? ((await res.json().catch(() => null)) as AddTopicsResult | null) : null;
                setDone((d) => ({ ...d, [t.topic]: data ? addedNote(data) : "That didn't go through. Try again." }));
              }}
            >
              Add to my map
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Next up's See the plan: the Content plan tab, opened in place when the tabs are on the page. */
function seeThePlan(e: { preventDefault: () => void }) {
  const tabs = document.querySelector<HTMLElement>("[data-brand-map-tabs]");
  if (!tabs?.dataset.brandMapTabs?.split(" ").includes("plan")) return;
  e.preventDefault();
  window.dispatchEvent(new CustomEvent(SHOW_TAB_EVENT, { detail: "plan" }));
}

function NextUpCard({
  isAdmin,
  programmes,
  planActions = false,
}: {
  isAdmin: boolean;
  programmes: Array<{ id: string; name: string }> | null;
  /** From plan to article (CONTENT_PLAN_ACTIONS_ENABLED). */
  planActions?: boolean;
}) {
  const [current, setCurrent] = useState<NextUpDoc | null | undefined>(undefined);
  const [ready, setReady] = useState<Array<RunView & { question: { questionId: string; text: string; subjectId: string; subjectName: string } }>>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    void fetch("/api/admin/brand-kit/autopilot/next-up")
      .then((r) => (r.ok ? (r.json() as Promise<{ nextUp: NextUpDoc | null; ready?: (typeof ready)[number] | null; readyAll?: typeof ready }>) : null))
      .then((d) => {
        if (gone) return;
        setCurrent(d ? d.nextUp : null);
        setReady(d?.readyAll ?? (d?.ready ? [d.ready] : []));
      })
      .catch(() => !gone && setCurrent(null));
    return () => {
      gone = true;
    };
  }, []);

  /** Show Next up's new picks. From plan to article: the plan reads itself again, so its In Next up marks match. */
  const picked = (next: NextUpDoc | null) => {
    setCurrent(next);
    if (planActions) window.dispatchEvent(new Event(NEXT_UP_CHANGED_EVENT));
  };

  // From plan to article: an entry combined on the plan leaves Next up's picks too, so read them again.
  useEffect(() => {
    if (!planActions) return;
    const reread = () => {
      void fetch("/api/admin/brand-kit/autopilot/next-up")
        .then((r) => (r.ok ? (r.json() as Promise<{ nextUp: NextUpDoc | null }>) : null))
        .then((d) => {
          if (d) setCurrent(d.nextUp);
        })
        .catch(() => undefined);
    };
    window.addEventListener(PLAN_ENTRY_CHANGED_EVENT, reread);
    return () => window.removeEventListener(PLAN_ENTRY_CHANGED_EVENT, reread);
  }, [planActions]);

  const choose = async () => {
    setBusy(true);
    setMessage("Choosing. It reads your brand map, what you made, competitors and Google: about half a minute.");
    const res = await fetch("/api/admin/brand-kit/autopilot/next-up", { method: "POST" }).catch(() => null);
    const body = res ? ((await res.json().catch(() => ({}))) as { nextUp?: NextUpDoc; error?: string }) : {};
    setBusy(false);
    if (res?.ok && body.nextUp) {
      picked(body.nextUp);
      setMessage(null);
      return;
    }
    setMessage(
      body.error === "rate_limited"
        ? "Next up was chosen a moment ago. Try again in a few minutes."
        : body.error === "no_questions"
          ? "Every question on your brand map is answered or planned. Add questions to choose from."
          : body.error === "no_map"
            ? "Save your brand map first: Next up chooses from its questions."
            : "Next up couldn't choose just now. Try again in a minute.",
    );
  };

  // From plan to article: a plan approved on the Content plan tab is chosen from at once.
  const chooseRef = useRef(choose);
  useEffect(() => {
    chooseRef.current = choose;
  });
  useEffect(() => {
    if (!planActions) return;
    const chosen = () => {
      document.getElementById("next-up")?.scrollIntoView({ behavior: "smooth", block: "start" });
      void chooseRef.current();
    };
    window.addEventListener(PLAN_APPROVED_EVENT, chosen);
    return () => window.removeEventListener(PLAN_APPROVED_EVENT, chosen);
  }, [planActions]);

  /** A refresh pick's review starts (then its article opens), or a combine pick is marked done. */
  const pickAct = async (pick: NextUpPick, action: "refresh" | "combined"): Promise<string | null> => {
    const res = await fetch("/api/admin/brand-kit/autopilot/next-up/close", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ questionId: pick.questionId, action }),
    }).catch(() => null);
    const body = res ? ((await res.json().catch(() => ({}))) as { nextUp?: NextUpDoc | null; link?: string; error?: string }) : {};
    if (!res?.ok) return actFailedText(body);
    if (body.nextUp !== undefined) picked(body.nextUp);
    if (action === "refresh" && body.link) window.location.href = body.link;
    return null;
  };

  const skip = async (pick: NextUpPick, reason: string) => {
    const res = await fetch("/api/admin/brand-kit/autopilot/next-up/skip", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ questionId: pick.questionId, ...(reason.trim() ? { reason: reason.trim() } : {}) }),
    }).catch(() => null);
    if (res?.ok) picked(((await res.json()) as { nextUp: NextUpDoc | null }).nextUp);
  };

  /** A close pick: add it to the live article (then open it), or write it anyway (it stays, without the mark). */
  const closeAct = async (pick: NextUpPick, action: "add" | "write_anyway"): Promise<string | null> => {
    const res = await fetch("/api/admin/brand-kit/autopilot/next-up/close", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ questionId: pick.questionId, action }),
    }).catch(() => null);
    const body = res ? ((await res.json().catch(() => ({}))) as { nextUp?: NextUpDoc | null; link?: string; error?: string }) : {};
    if (res?.ok) {
      if (body.nextUp !== undefined) picked(body.nextUp);
      if (action === "add" && body.link) window.location.href = body.link;
      return null;
    }
    return (body.error && CLOSE_FAILED[body.error]) || CLOSE_DIDNT_START;
  };

  if (current === undefined) return null;
  const repeats = current ? repeatsNotPicked(current.repeatsLive ?? [], current.picks) : [];
  return (
    <section className={CARD} aria-labelledby="next-up">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="next-up" className="text-sm font-semibold">
          Next up
        </h2>
        <span className="flex items-center gap-2">
          {current ? (
            <span className={HINT}>
              {current.checkedAt ? `Chosen ${shortDay(current.at)} · ${checkedLabel(current.checkedAt)}` : `Chosen ${new Date(current.at).toLocaleDateString()}`}
            </span>
          ) : null}
          <button type="button" className={current ? BUTTON : PRIMARY} disabled={busy} onClick={() => void choose()}>
            {busy ? "Choosing…" : current ? "Choose again" : "Choose now"}
          </button>
        </span>
      </div>
      {planActions && current?.picks.some((p) => p.slot) ? (
        <p className={`mb-2 ${HINT}`}>
          {NEXT_UP_FROM_PLAN}{" "}
          <a href="/admin/brand-kit/map?tab=plan" className="underline" onClick={seeThePlan}>
            {SEE_THE_PLAN}
          </a>
        </p>
      ) : null}
      {message ? (
        <p className={`mb-2 ${HINT}`} aria-live="polite">
          {message}
        </p>
      ) : null}
      {ready.length ? (
        <div className="mb-3 space-y-2">
          {ready.map((r, i) => (
            <details key={r.id} open={i === 0} className="rounded-md border border-blue-400 p-3 dark:border-blue-500">
              <summary className="cursor-pointer text-sm">
                <b className="font-medium">Ready to write:</b> &ldquo;{r.question.text}&rdquo;
              </summary>
              <div className="mt-2 space-y-2">
                <p className={HINT}>Autopilot found and sorted what buyers ask. Check the trays, then write it.</p>
                <FoundTrays
                  pick={{ questionId: r.question.questionId, question: r.question.text, subjectId: r.question.subjectId, subjectName: r.question.subjectName, because: "", chips: [], from: "code" }}
                  isAdmin={isAdmin}
                  programmes={programmes}
                  initialRun={r}
                />
              </div>
            </details>
          ))}
        </div>
      ) : null}
      {!current ? (
        <p className={HINT}>Next up picks the three articles worth writing next from your brand map, with why.</p>
      ) : (
        <div className="space-y-3">
          {current.picks.length ? (
            <ol className="space-y-2">
              {current.picks.map((p, i) => (
                <Pick
                  key={p.questionId}
                  pick={p}
                  top={i === 0}
                  programmes={programmes}
                  reviewsOpen={current.reviewsOpen === true}
                  asOf={current.checkedAt ? shortDay(current.at) : undefined}
                  onSkip={(r) => skip(p, r)}
                  onClose={(a) => closeAct(p, a)}
                  planActions={planActions}
                  onRefresh={() => pickAct(p, "refresh")}
                  onCombined={() => pickAct(p, "combined")}
                >
                  {/* Find what they ask works on a question; a refresh or combine pick has none to look up. */}
                  {planActions && !p.questionId.startsWith("q_") ? null : <FoundTrays pick={p} isAdmin={isAdmin} programmes={programmes} />}
                </Pick>
              ))}
            </ol>
          ) : current.refillAt ? (
            <p className={HINT}>{NEW_PICKS_SOON}</p>
          ) : (
            <p className={HINT}>Nothing left to suggest. Choose again for a fresh look.</p>
          )}
          <DoneLately done={current.done ?? []} />
          {repeats.length ? (
            <ul className="space-y-1.5">
              {repeats.map((r) => (
                <li key={r.pages.map((x) => x.url ?? x.title).join("|")} className="rounded-md border border-dashed border-amber-400 px-3 py-2 text-xs dark:border-amber-600">
                  {REPEATS_LIVE_SAID}
                  <span className={`block ${HINT}`}>
                    {r.pages.map((x, k) => (
                      <span key={k}>
                        {k ? " and " : ""}
                        {x.url ? (
                          <a href={x.url} target="_blank" rel="noopener noreferrer" className="underline">
                            {x.title}
                          </a>
                        ) : (
                          x.title
                        )}
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {current.leftOut ? (
            <p className={HINT}>
              {current.leftOut} {current.leftOut === 1 ? "question" : "questions"} left out: already in articles you&apos;re writing.
            </p>
          ) : null}
          <NotOnMap topics={current.notOnMap} isAdmin={isAdmin} />
          {current.missing.length ? <p className={HINT}>Not weighed: {current.missing.join(" ")}</p> : null}
        </div>
      )}
    </section>
  );
}

interface LearnedRow {
  id: string;
  line: string;
  at: string;
}

function LearnedList({ isAdmin }: { isAdmin: boolean }) {
  const [rows, setRows] = useState<LearnedRow[] | null>(null);
  const load = useCallback(async () => {
    const res = await fetch("/api/admin/brand-kit/autopilot/learned").catch(() => null);
    setRows(res?.ok ? ((await res.json()) as { learned: LearnedRow[] }).learned : []);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  if (!rows?.length) return null;
  const forget = async (body: object) => {
    await fetch("/api/admin/brand-kit/autopilot/learned", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    await load();
  };
  return (
    <details className={CARD}>
      <summary className="cursor-pointer text-sm font-semibold">What autopilot learned ({rows.length})</summary>
      <p className={`mt-1 ${HINT}`}>From what your team skipped, moved and added back. Next up and the sort read it, so the same things aren&apos;t suggested again.</p>
      <ul className="mt-2 space-y-1">
        {rows.map((r) => (
          <li key={r.id} className="flex items-start justify-between gap-2 text-xs">
            <span>{r.line}</span>
            {isAdmin ? (
              <button type="button" className={BUTTON} onClick={() => void forget({ id: r.id })}>
                Remove
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {isAdmin ? (
        <button type="button" className={`mt-2 ${BUTTON}`} onClick={() => void forget({ all: true })}>
          Clear all
        </button>
      ) : null}
    </details>
  );
}

export function AutopilotPanel({
  isAdmin,
  programmes,
  children,
  autopilot = false,
  planActions = false,
}: {
  isAdmin: boolean;
  programmes: Array<{ id: string; name: string }> | null;
  /** More cards under Next up. */
  children?: ReactNode;
  /** Show the Autopilot settings (CREATE_ARTICLE_AUTOPILOT_ENABLED). */
  autopilot?: boolean;
  /** From plan to article (CONTENT_PLAN_ACTIONS_ENABLED): kinds, one button each, and choosing on approve. */
  planActions?: boolean;
}) {
  return (
    <div className="space-y-3">
      <NextUpCard isAdmin={isAdmin} programmes={programmes} planActions={planActions} />
      {autopilot ? <AutopilotSettingsCard isAdmin={isAdmin} /> : null}
      {children}
      <LearnedList isAdmin={isAdmin} />
    </div>
  );
}
