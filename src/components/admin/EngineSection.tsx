"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { EngineStatus } from "@/lib/lifecycle/waitlist/engineSwitch";
import { ideaWord, type IdeaWord } from "@/lib/nav/terms";
import { bringsWords, stillThereWords, switchAsk, switchBackAsk, switchedBackWords, switchedWords } from "./engineWords";
import { useWords } from "./nav/WordsProvider";

/**
 * A launch's "Email engine" panel (engine move D5): where its welcome emails run
 * — the original engine or the lifecycle engine — and the steps to move them:
 * a dry run, an optional shadow rehearsal, the switch, and a way back. Admins
 * only; counts only.
 */

type Engine = EngineStatus["engine"];
type Action = "rehearse" | "end_rehearsal" | "switch" | "rollback";
type Done = (now: EngineStatus) => string;

const ENGINE_LABEL: Record<Engine, string> = {
  legacy: "The original engine",
  rehearsal: "The original engine, with a rehearsal on the new one",
  lifecycle: "The new (lifecycle) engine",
};

/** The route's error codes in words, naming a launch or an idea (useWords().ideas). */
const errorsFor = (w: IdeaWord): Record<string, string> => ({
  engine_off: "The new engine is switched off in this environment.",
  not_in_pilot: `Moving ${w.many} isn't open to this account yet.`,
  launch_archived: `Restore the ${w.one} first.`,
  journey_paused: "Turn the welcome emails back on first, so nobody is left waiting.",
  cannot_convert: "This journey can't be moved as it is. See what's blocking it below.",
  nothing_to_rehearse: "There's nothing to rehearse: the welcome journey hasn't been published.",
  no_shadow_inbox: "Your account has no email address to send the rehearsal to.",
  people_still_there: "People are still finishing on the new engine, and a rehearsal would send their emails to you. Rehearse once nobody is left there.",
  already_moved: `This ${w.one} has already moved.`,
});

const BUTTON =
  "rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900";
const PRIMARY =
  "rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-50 dark:bg-white dark:text-neutral-900";

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

export function EngineSection({ campaignId }: { campaignId: string }) {
  const router = useRouter();
  const w = ideaWord(useWords().ideas);
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  /** How many joined while nobody emailed them, once a switch has asked what to do about them. */
  const [leftOut, setLeftOut] = useState<number | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/admin/campaigns/${campaignId}/engine`);
    if (res.ok) setStatus((await res.json()) as EngineStatus);
  }, [campaignId]);
  useEffect(() => {
    void load();
  }, [load]);

  const send = async (action: Action, done: Done, existingSignups?: "include" | "skip") => {
    setBusy(action);
    setMsg(null);
    const res = await fetch(`/api/admin/campaigns/${campaignId}/engine`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, existingSignups }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; detail?: { existing?: number }; status?: EngineStatus };
    setBusy(null);
    if (data.error === "confirm_existing_signups") return setLeftOut(data.detail?.existing ?? 0);
    setLeftOut(null);
    if (!res.ok) return setMsg({ ok: false, text: errorsFor(w)[data.error ?? ""] ?? "That didn't work. Please try again." });
    if (data.status) setStatus(data.status);
    setMsg({ ok: true, text: done(data.status ?? status!) });
    router.refresh();
  };
  const act = (action: Action, ask: string, done: Done) => {
    if (window.confirm(ask)) void send(action, done);
  };

  if (!status) return null;
  const p = status.preview;
  const canMove = status.enabled && status.pilot;
  // Its journey there goes on as it is, there is none to move, or the one here can.
  const isReady = status.brings === "its_own" || !p.original.exists || p.conversion?.ok;
  const brings = bringsWords(status);
  const still = status.stillThere ? stillThereWords(status.stillThere) : null;

  return (
    <section className="mt-8 space-y-3 rounded-md border border-neutral-200 p-5 dark:border-neutral-800">
      <div>
        <h2 className="text-sm font-semibold">Email engine</h2>
        <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
          Welcome emails run on: <span className="font-medium text-neutral-800 dark:text-neutral-200">{ENGINE_LABEL[status.engine]}</span>
          {status.engine === "lifecycle" && status.since ? ` since ${day(status.since)}` : ""}.
        </p>
      </div>

      {status.engine === "lifecycle" ? (
        <ul className="space-y-1 text-sm text-neutral-600 dark:text-neutral-400">
          <li>
            {status.originalRetired || p.original.peopleInJourney === 0
              ? "Nobody is left on the original engine."
              : `${p.original.peopleInJourney.toLocaleString("en-GB")} ${p.original.peopleInJourney === 1 ? "person is" : "people are"} finishing on the original engine.`}
          </li>
          <li>
            {status.doubleSends === 0
              ? "No one has had emails from both engines."
              : `${status.doubleSends} ${status.doubleSends === 1 ? "person has" : "people have"} had emails from both engines — check before going further.`}
          </li>
        </ul>
      ) : (
        <div className="space-y-2 text-sm">
          {still ? (
            <p className="text-neutral-600 dark:text-neutral-400">
              {still.line}{" "}
              <a href={`/admin/lifecycle/${p.lifecycle.journeyId}`} className="font-medium underline underline-offset-4">
                {still.link}
              </a>
            </p>
          ) : null}
          {brings ? (
            <p className="text-neutral-600 dark:text-neutral-400">{brings}</p>
          ) : (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
              <p className="font-medium">It can&rsquo;t move yet:</p>
              <ul className="mt-1 list-disc pl-5">
                {p.conversion?.blocking.map((b, i) => (
                  <li key={i}>{b.message}</li>
                ))}
              </ul>
            </div>
          )}
          {status.brings !== "its_own" && p.conversion?.notes.length ? (
            <details className="text-xs text-neutral-500">
              <summary className="cursor-pointer">Notes</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {p.conversion.notes.map((n, i) => (
                  <li key={i}>{n.message}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      )}

      {leftOut !== null ? (
        <div
          role="alertdialog"
          aria-label="Send to people who joined meanwhile?"
          className="rounded-md border border-amber-300 bg-amber-50 px-3 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <p className="font-medium">
            {leftOut.toLocaleString("en-GB")} {leftOut === 1 ? "person" : "people"} joined this {w.one} and got no welcome emails.
          </p>
          <p className="mt-0.5">Should they get the new engine&rsquo;s emails too? Everyone who joins from now gets them either way.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={PRIMARY} disabled={busy !== null} onClick={() => void send("switch", switchedWords, "include")}>
              Send to them too
            </button>
            <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void send("switch", switchedWords, "skip")}>
              Only people who join from now
            </button>
            <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => setLeftOut(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {msg ? <p className={`text-sm ${msg.ok ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>{msg.text}</p> : null}

      <div className="flex flex-wrap gap-2">
        {status.engine === "legacy" && p.original.status === "active" && isReady ? (
          <button
            type="button"
            className={BUTTON}
            disabled={!canMove || busy !== null}
            onClick={() =>
              act(
                "rehearse",
                "Rehearse on the new engine? New signups also go through the new journey in shadow: every email goes to your own inbox, never to them. The original engine keeps emailing them as normal.",
                () => "Rehearsing. New signups' emails from the new engine come to your inbox.",
              )
            }
          >
            {busy === "rehearse" ? "Starting…" : "Rehearse first"}
          </button>
        ) : null}
        {status.engine === "rehearsal" ? (
          <button
            type="button"
            className={BUTTON}
            disabled={busy !== null}
            onClick={() => act("end_rehearsal", "End the rehearsal? Its shadow emails stop.", () => "Rehearsal ended.")}
          >
            End rehearsal
          </button>
        ) : null}
        {status.engine !== "lifecycle" && isReady && leftOut === null ? (
          <button type="button" className={PRIMARY} disabled={!canMove || busy !== null} onClick={() => act("switch", switchAsk(status), switchedWords)}>
            {busy === "switch" ? "Switching…" : "Switch to the new engine"}
          </button>
        ) : null}
        {status.engine === "lifecycle" ? (
          <>
            <a href={`/admin/lifecycle/${p.lifecycle.journeyId}`} className={BUTTON}>
              Open the welcome journey
            </a>
            <button
              type="button"
              className={BUTTON}
              disabled={busy !== null}
              onClick={() => act("rollback", switchBackAsk(status, w), (now) => switchedBackWords(now, w))}
            >
              Switch back
            </button>
          </>
        ) : null}
      </div>
      {!canMove && status.engine !== "lifecycle" ? (
        <p className="text-xs text-neutral-500">
          {status.enabled ? `Moving ${w.many} isn't open to this account yet.` : "The new engine is switched off in this environment."}
        </p>
      ) : null}

      {status.history.length ? (
        <details className="text-xs text-neutral-500">
          <summary className="cursor-pointer">History</summary>
          <ul className="mt-1 space-y-0.5">
            {[...status.history].reverse().map((h, i) => (
              <li key={i}>
                {day(h.at)} · {ENGINE_LABEL[h.engine]}
                {h.by ? ` · ${h.by}` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
