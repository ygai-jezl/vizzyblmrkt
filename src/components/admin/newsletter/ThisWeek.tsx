"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { IssueBroadcastView, SendWarning, ThisWeekView } from "@/lib/newsletter/thisWeek";
import { CARD_WORDS, GENERATE_AGAIN_NOTE, SETTINGS_WORDS, THIS_WEEK_WORDS as W, issueSendError, newsletterError } from "@/lib/newsletter/words";
import { WhatsNewCard } from "@/components/admin/whatsNew/WhatsNewCard";

/**
 * The brand's newsletter's This week page (NEWSLETTER_ONE_PER_BRAND_ENABLED; Work task 57), in place
 * of the Weekly page: this week's issue and where it is, Send now or Schedule (admins), who gets it,
 * its sections, and the What's new cards for the products ticked in Settings.
 */

const primary = "rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900";
const secondary = "rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900";
const box = "space-y-3 rounded-md border border-neutral-200 p-4 dark:border-neutral-800";

/** A time in the reader's own zone. The server renders it in its own, so the lines that show one hush the hydration warning. */
function whenText(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function Said({ text, link }: SendWarning) {
  return (
    <>
      {text}
      {link ? (
        <>
          {" "}
          <Link href={link.href} className="underline">
            {link.label}
          </Link>
        </>
      ) : null}
    </>
  );
}

export function ThisWeek({ view }: { view: ThisWeekView }) {
  const router = useRouter();
  const [broadcast, setBroadcast] = useState<IssueBroadcastView | null>(view.broadcast);
  const written = view.issue.kind === "written" ? view.issue : null;
  const [subject, setSubject] = useState(broadcast?.subject ?? written?.subject ?? "");
  const [scheduledLocal, setScheduledLocal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const status = broadcast?.status ?? null;
  const live = status === "queued" || status === "sending" || status === "sent";
  // A refused send says a warning's own words in red: they keep their link there and aren't said twice.
  const refused = error ?? (status === "failed" ? issueSendError(broadcast?.lastError) : null);
  const inRed = view.warnings.find((w) => w.text === refused) ?? { text: refused ?? "", link: null };
  const warnings = view.warnings.filter((w) => w.text !== refused);

  async function writeIssue() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/newsletter/issue", { method: "POST" });
      const d = (await res.json().catch(() => ({}))) as { error?: string; href?: string };
      if (!res.ok || !d.href) {
        setError(newsletterError(d.error));
        setBusy(false);
        return;
      }
      router.push(d.href);
    } catch {
      setError(newsletterError(undefined));
      setBusy(false);
    }
  }

  async function send() {
    if (!subject.trim()) {
      setError(W.needSubject);
      return;
    }
    const scheduling = scheduledLocal.trim() !== "";
    let scheduledAt = "";
    if (scheduling) {
      const ms = new Date(scheduledLocal).getTime();
      if (Number.isNaN(ms) || ms <= Date.now()) {
        setError(W.pickFuture);
        return;
      }
      scheduledAt = new Date(ms).toISOString();
    }
    setBusy(true);
    setError(null);
    try {
      // Made or brought up to date first, with the issue's words as they are now: one per issue.
      const made = await fetch("/api/admin/newsletter/broadcasts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId: view.planId, subject: subject.trim() }),
      });
      const m = (await made.json().catch(() => ({}))) as { error?: string; broadcast?: IssueBroadcastView };
      if (!made.ok || !m.broadcast) {
        if (m.broadcast) setBroadcast(m.broadcast);
        setError(issueSendError(m.error));
        return;
      }
      const id = m.broadcast.id;
      const res = await fetch(`/api/admin/newsletter/broadcasts/${encodeURIComponent(id)}/${scheduling ? "schedule" : "send"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: scheduling ? JSON.stringify({ scheduledAt }) : "{}",
      });
      // A refused send still answers 200 with status "failed" and why: say why, never "Sent".
      const d = (await res.json().catch(() => ({}))) as { error?: string; status?: IssueBroadcastView["status"]; scheduledAt?: string; lastError?: string | null };
      const next: IssueBroadcastView = {
        ...m.broadcast,
        subject: subject.trim(),
        status: res.ok && d.status ? d.status : m.broadcast.status,
        scheduledAt: d.status === "scheduled" ? (d.scheduledAt ?? scheduledAt) : null,
        sentAt: d.status === "sent" ? new Date().toISOString() : null,
        lastError: d.lastError ?? null,
      };
      setBroadcast(next);
      if (!res.ok || d.status === "failed") {
        setError(issueSendError(d.error ?? d.lastError));
        return;
      }
      setScheduledLocal("");
      router.refresh();
    } catch {
      setError(issueSendError(undefined));
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (!broadcast) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/newsletter/broadcasts/${encodeURIComponent(broadcast.id)}/schedule`, { method: "DELETE" });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(issueSendError(d.error));
        return;
      }
      setBroadcast({ ...broadcast, status: "draft", scheduledAt: null });
      router.refresh();
    } catch {
      setError(issueSendError(undefined));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">{W.title}</h2>
        <p className="mt-1 text-sm text-neutral-500">
          {view.newsletter.name}, {view.weekLabel}
        </p>
      </div>

      <section aria-label={W.issueTitle} className={box}>
        <h3 className="text-sm font-semibold">{W.issueTitle}</h3>

        {view.issue.kind === "none" ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-neutral-600 dark:text-neutral-400">{W.none}</p>
            <button type="button" onClick={writeIssue} disabled={busy} className={primary}>
              {busy ? CARD_WORDS.writing : CARD_WORDS.write}
            </button>
          </div>
        ) : null}

        {view.issue.kind === "laid_out" ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-neutral-600 dark:text-neutral-400">{W.laidOut}</p>
            <Link href={view.href} className={primary}>
              {W.openIt}
            </Link>
          </div>
        ) : null}

        {view.clippings ? (
          <div className="space-y-1 text-xs text-neutral-500">
            <p>{W.clippings(view.clippings.count, view.clippings.firstIssue, view.clippings.hasBrief)}</p>
            {view.clippings.wordless ? <p>{W.wordless(view.clippings.wordless)}</p> : null}
            <Link href={`/admin/workspace/${view.newsletter.id}/curate/idea-board`} className="underline">
              {W.openScrapbook}
            </Link>
          </div>
        ) : null}

        {written ? (
          <>
            <div className="space-y-1">
              <p className="text-sm font-medium">{broadcast?.subject ?? written.subject}</p>
              <p className="line-clamp-3 text-xs text-neutral-500">{written.snippet}</p>
              <Link href={view.href} className="text-xs underline">
                {W.openIssue}
              </Link>
            </div>

            {status === "sent" && broadcast?.sentAt ? <p suppressHydrationWarning className="text-sm text-green-700 dark:text-green-400">{W.sent(whenText(broadcast.sentAt))}</p> : null}
            {status === "sent" && !broadcast?.sentAt ? <p className="text-sm text-green-700 dark:text-green-400">{W.onItsWay}</p> : null}
            {status === "queued" || status === "sending" ? <p className="text-sm text-neutral-600 dark:text-neutral-400">{W.onItsWay}</p> : null}
            {status === "scheduled" && broadcast?.scheduledAt ? (
              <div className="flex flex-wrap items-center gap-3">
                <p suppressHydrationWarning className="text-sm text-neutral-600 dark:text-neutral-400">{W.scheduledFor(whenText(broadcast.scheduledAt))}</p>
                {view.canSend ? (
                  <button type="button" onClick={cancel} disabled={busy} className={secondary}>
                    {W.cancel}
                  </button>
                ) : null}
              </div>
            ) : null}
            {status === "failed" && !error ? (
              <p role="alert" className="text-sm text-red-700 dark:text-red-400">
                <Said {...inRed} />
              </p>
            ) : null}

            {view.canSend && !live ? (
              <div className="space-y-3 border-t border-neutral-100 pt-3 dark:border-neutral-800">
                <label className="block max-w-lg space-y-1 text-sm">
                  <span className="block font-medium">{W.subject}</span>
                  <input
                    value={subject}
                    maxLength={300}
                    onChange={(e) => setSubject(e.target.value)}
                    disabled={busy}
                    className="w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900"
                  />
                </label>
                <label className="block max-w-lg space-y-1 text-sm">
                  <span className="block font-medium">{W.scheduleLabel}</span>
                  <input
                    type="datetime-local"
                    value={scheduledLocal}
                    onChange={(e) => setScheduledLocal(e.target.value)}
                    disabled={busy}
                    className="w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900"
                  />
                  <span className="block text-xs text-neutral-500">{W.scheduleHelp}</span>
                </label>
                {warnings.length ? (
                  <ul className="max-w-lg space-y-1 text-xs text-amber-800 dark:text-amber-300">
                    {warnings.map((w) => (
                      <li key={w.text}>
                        <Said {...w} />
                      </li>
                    ))}
                  </ul>
                ) : null}
                <button type="button" onClick={send} disabled={busy || !subject.trim()} className={primary}>
                  {busy ? W.working : scheduledLocal.trim() ? W.schedule : W.sendNow}
                </button>
              </div>
            ) : null}
            {!view.canSend ? <p className="text-xs text-neutral-500">{W.memberOnly}</p> : null}
          </>
        ) : null}

        {error ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            <Said {...inRed} />
          </p>
        ) : null}
      </section>

      <div className="grid gap-4 sm:grid-cols-2">
        <section aria-label={W.whoTitle} className={box}>
          <h3 className="text-sm font-semibold">{W.whoTitle}</h3>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">{CARD_WORDS.reach(view.reach.listCount, view.reach.people)}</p>
          <p className="text-xs text-neutral-500">{SETTINGS_WORDS.whoStop}</p>
          <Link href={`/admin/workspace/${view.newsletter.id}/settings`} className="text-xs underline">
            {CARD_WORDS.settings}
          </Link>
        </section>
        <section aria-label={W.sectionsTitle} className={box}>
          <h3 className="text-sm font-semibold">{written ? W.sectionsIn : W.sectionsTitle}</h3>
          <ul className="flex flex-wrap gap-2 text-xs">
            {view.chips.map((c) => (
              <li key={c} className="rounded-md bg-neutral-100 px-2 py-1 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">
                {c}
              </li>
            ))}
          </ul>
          {view.leftOut.length ? (
            <div className="space-y-1 text-xs text-amber-800 dark:text-amber-300">
              <p className="font-medium">{W.sectionsOut}</p>
              {view.leftOut.map((t) => (
                <p key={t}>{t}</p>
              ))}
              <p>{GENERATE_AGAIN_NOTE}</p>
            </div>
          ) : null}
          {!written ? <p className="text-xs text-neutral-500">{W.sectionsNote}</p> : null}
          <Link href={`/admin/workspace/${view.newsletter.id}/settings`} className="text-xs underline">
            {W.changeInSettings}
          </Link>
        </section>
      </div>

      {view.whatsNew.length ? (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold">{W.whatsNewTitle}</h3>
          {view.whatsNew.map((p) => (
            <WhatsNewCard key={p.id} connectionId={p.id} productName={p.name} workspaceId={view.newsletter.id} canEdit={view.canSend} hubs={[]} addNote={W.whatsNewNote} />
          ))}
        </div>
      ) : null}

      {view.lastSent ? (
        <p suppressHydrationWarning className="text-xs text-neutral-500">
          {W.lastSent(view.lastSent.subject, whenText(view.lastSent.sentAt))}
        </p>
      ) : null}
    </div>
  );
}
