"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  defaultCampaignSettings,
  slugifyCampaignId,
  type CampaignSettings,
} from "@/lib/admin/campaignSettings";
import { IDEA_LIMITS, type RequiredContactDetail } from "@/lib/types/campaign";
import { ideaMessages } from "@/lib/ideas/words";
import { EMPTY_FORM, saysSomething, type OfferForm } from "@/lib/ideas/offerForm";
import { ideaWord } from "@/lib/nav/terms";
import { WORK_COPY } from "@/lib/work/screenWords";
import { useWords } from "./nav/WordsProvider";
import { startsConfirming } from "@/lib/consent/confirmByRegion";
import { IdeaLines, readyToSave, useReading } from "./ideas/IdeaLines";
import { WhatAreYouMaking } from "./ideas/WhatAreYouMaking";

const CONTACT_OPTIONS: RequiredContactDetail[] = ["EMAIL", "PHONE", "BOTH", "EITHER"];

/**
 * Minimal "create a launch" form: capture the name (+ a few key knobs) and POST
 * to /api/admin/campaigns with defaults filled in. On success, jump straight to
 * the new launch workspace where the full Settings editor lives.
 *
 * With `hypothesis` (LAUNCH_IDEAS_ENABLED, admins only) it also asks for the idea's
 * hypothesis, saved by a second call once the launch exists. If that call fails the
 * launch is made all the same: the form stays, with the text kept, and says so.
 *
 * With `offer` (IDEA_OFFER_ENABLED, admins only) it asks What are you making? too, and the lines go in
 * the same second call. A sentence nobody pressed the button on is kept as What it is. Vizzy looks for
 * words that need proof before the launch is made, so leaving while it looks loses nothing.
 *
 * With the words on (useWords().ideas) it names an idea instead. "Launch name is required." and
 * its idea twin are written out, since the help page quotes them.
 *
 * From Work's Make it an idea (`workTask`, WORK_ENABLED, worked out on the server), the name starts
 * as the task's title and, once the launch exists, the task is linked to it (PATCH the task with
 * the idea). If that link fails the launch is made all the same: the form says so and offers Link
 * the task, which sends the same link again.
 */
export function NewLaunchForm({
  hypothesis: withHypothesis = false,
  offer: withOffer = false,
  counts = false,
  initialName = "",
  workTask = null,
  confirmWhy = null,
}: {
  hypothesis?: boolean;
  offer?: boolean;
  /** An idea's steps can count something once it is made (IDEA_SIGNALS_ENABLED). */
  counts?: boolean;
  initialName?: string;
  workTask?: { ref: number; brandId: string } | null;
  /**
   * Confirming starts on, and why (CONSENT_WORDING_ENABLED, decision 9: the brand's data is in the
   * EU), worked out on the server. Null: it starts off, as before.
   */
  confirmWhy?: string | null;
}) {
  const router = useRouter();
  const { ideas } = useWords();
  const w = ideaWord(ideas);
  const [name, setName] = useState(initialName);
  const [hypothesis, setHypothesis] = useState("");
  const [madeId, setMadeId] = useState<string | null>(null);
  const [linkFailed, setLinkFailed] = useState(false);
  // What didn't save once the idea was made: its hypothesis and its lines.
  const [rest, setRest] = useState<Record<string, unknown> | null>(null);
  const [savingRest, setSavingRest] = useState(false);
  const [sentence, setSentence] = useState("");
  // The idea's five lines, once they show.
  const [lines, setLines] = useState<OfferForm | null>(null);
  const reading = useReading(lines ?? EMPTY_FORM, name, setLines);
  const [linking, setLinking] = useState(false);
  const [slug, setSlug] = useState("");
  const [contact, setContact] = useState<RequiredContactDetail>("EMAIL");
  const [verify, setVerify] = useState(startsConfirming(confirmWhy !== null, "EMAIL"));
  // The region's default follows the contact detail until the admin ticks or unticks it themselves:
  // a phone only list can never confirm by email, so it isn't ticked for one.
  const [verifyTouched, setVerifyTouched] = useState(false);
  const chooseContact = (next: RequiredContactDetail) => {
    setContact(next);
    if (!verifyTouched) setVerify(startsConfirming(confirmWhy !== null, next));
  };
  const [leaderboard, setLeaderboard] = useState(true);
  const [spots, setSpots] = useState(10);
  const [status, setStatus] = useState<"idle" | "creating" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  const finalSlug = slugifyCampaignId(slug || name);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError(ideas ? "Idea name is required." : "Launch name is required.");
      setStatus("error");
      return;
    }
    setStatus("creating");
    setError(null);

    const typed = withOffer ? (lines ?? (sentence.trim() ? { ...EMPTY_FORM, what: sentence.trim() } : null)) : null;
    const ready = typed ? await readyToSave(typed, name.trim()) : null;
    const offer = ready && saysSomething(ready.change) ? ready.change : null;
    // Kept as they were looked at, so pressing Create again doesn't use another reading.
    const keepLines = () => (ready && !ready.error && offer ? setLines(ready.form) : undefined);

    const settings: CampaignSettings = {
      ...defaultCampaignSettings(),
      waitlistName: name.trim(),
      requiredContactDetail: contact,
      usesSignupVerification: verify,
      usesLeaderboard: leaderboard,
      spotsToMoveUponReferral: Number.isFinite(spots) ? Math.max(0, Math.min(1000, spots)) : 10,
    };

    const res = await fetch("/api/admin/campaigns", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: slug.trim() || undefined, settings }),
    }).catch(() => null);

    if (!res?.ok) {
      keepLines();
      const data = ((await res?.json().catch(() => null)) ?? {}) as { message?: string; error?: string };
      // The server's id_taken message names a launch.
      setError(
        ideas && data.error === "id_taken"
          ? "An idea already uses that URL slug. Pick another one."
          : (data.message ?? data.error ?? `Could not create the ${w.one}. Please try again.`),
      );
      setStatus("error");
      return;
    }

    const { id } = (await res.json()) as { id: string };
    // Work's task is linked to the launch it became; the launch stands either way.
    const linked = await linkTask(id);
    if (!linked) setLinkFailed(true);
    if ((withHypothesis && hypothesis.trim()) || offer) {
      const body = { ...(withHypothesis && hypothesis.trim() ? { hypothesis } : {}), ...(offer ? { offer } : {}) };
      if (!(await saveRest(id, body))) {
        setRest(body);
        setMadeId(id);
        setStatus("idle");
        return;
      }
    }
    if (!linked) {
      setMadeId(id);
      setStatus("idle");
      return;
    }
    router.push(`/admin/launches/${id}`);
    router.refresh();
  }

  /** The idea's hypothesis and lines: the same PATCH as it is made and on Try again. */
  async function saveRest(id: string, body: Record<string, unknown>): Promise<boolean> {
    return fetch(`/api/admin/campaigns/${encodeURIComponent(id)}/idea`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) => r.ok, () => false);
  }

  async function saveRestAgain() {
    if (!madeId || !rest) return;
    setSavingRest(true);
    const saved = await saveRest(madeId, rest);
    setSavingRest(false);
    if (!saved) return;
    // Its task is still to be linked, so the page stays.
    if (linkFailed) return setRest(null);
    router.push(`/admin/launches/${madeId}`);
    router.refresh();
  }

  /** Link Work's task to the launch: the same PATCH on the first try and on Link the task. */
  async function linkTask(id: string): Promise<boolean> {
    if (!workTask) return true;
    return fetch(`/api/admin/work/tasks/${workTask.ref}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idea: { brandId: workTask.brandId, ideaId: id }, via: "work_page" }),
    }).then((r) => r.ok, () => false);
  }

  async function linkAgain() {
    if (!madeId) return;
    setLinking(true);
    const linked = await linkTask(madeId);
    setLinking(false);
    if (!linked) return;
    setLinkFailed(false);
    if (rest) return;
    router.push(`/admin/launches/${madeId}`);
    router.refresh();
  }

  const busy = status === "creating";
  // Vizzy may read the lines before anything is made, and what is typed meanwhile would be lost.
  const locked = madeId !== null || (withOffer && busy);

  return (
    <form onSubmit={submit} className="space-y-5">
      <Field label={`${w.One} name`} hint="Shown on the hosted waitlist page.">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Plant care box"
          required
          disabled={locked}
          className={inputClass}
        />
      </Field>

      {withOffer ? (
        <div className="space-y-3">
          {lines ? (
            <IdeaLines form={lines} name={name} disabled={locked || reading.reading} reading={reading} counting={counts ? "later" : null} onChange={setLines} />
          ) : (
            <WhatAreYouMaking sentence={sentence} onSentence={setSentence} disabled={locked} reading={reading} onByHand={setLines} />
          )}
        </div>
      ) : null}

      {withHypothesis ? (
        <label className="block space-y-1">
          <span className="text-sm font-medium">
            Hypothesis <span className="font-normal text-neutral-500">(optional)</span>
          </span>
          <textarea
            rows={3}
            maxLength={IDEA_LIMITS.hypothesis}
            value={hypothesis}
            onChange={(e) => setHypothesis(e.target.value)}
            placeholder="Plant owners will pay each month for a box of care supplies."
            disabled={locked}
            className={inputClass}
          />
          <span className="flex justify-between gap-3 text-xs text-neutral-400">
            <span>What you expect to happen, and for whom. You can change it on the Overview later.</span>
            <span className="shrink-0 tabular-nums">
              {hypothesis.length.toLocaleString("en-GB")} of {IDEA_LIMITS.hypothesis.toLocaleString("en-GB")}
            </span>
          </span>
        </label>
      ) : null}

      <Field
        label="URL slug"
        hint={
          finalSlug
            ? `Public page: /waitlist/${finalSlug}`
            : "Leave blank to auto-generate from the name."
        }
      >
        <input
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
          placeholder={slugifyCampaignId(name) || "plant-care-box"}
          disabled={locked}
          className={inputClass}
        />
      </Field>

      <Field label="Required contact detail">
        <select
          value={contact}
          onChange={(e) => chooseContact(e.target.value as RequiredContactDetail)}
          disabled={locked}
          className={inputClass}
        >
          {CONTACT_OPTIONS.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      </Field>

      <Field label="Spots skipped per referral">
        <input
          type="number"
          min={0}
          max={1000}
          value={spots}
          onChange={(e) => setSpots(e.target.valueAsNumber)}
          disabled={locked}
          className={inputClass}
        />
      </Field>

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={leaderboard} disabled={locked} onChange={(e) => setLeaderboard(e.target.checked)} />
        Show a public leaderboard
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={verify}
          disabled={locked}
          onChange={(e) => {
            setVerify(e.target.checked);
            setVerifyTouched(true);
          }}
        />
        Require email verification (double opt-in)
      </label>
      {confirmWhy && verify && contact !== "PHONE" ? <p className="-mt-2 pl-6 text-xs text-neutral-500">{confirmWhy}</p> : null}

      {error ? (
        <p className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-400">
          {error}
        </p>
      ) : null}

      {madeId ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          <div className="space-y-1">
            {linkFailed ? <p>{ideas ? WORK_COPY.ideaLinkFailed : WORK_COPY.launchLinkFailed}</p> : null}
            {withOffer && rest ? <p>{ideaMessages(ideas).restNotSaved}</p> : linkFailed ? null : <p>{ideaMessages(ideas).hypothesisNotSaved}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {linkFailed ? (
              <button
                type="button"
                onClick={() => void linkAgain()}
                disabled={linking}
                className="rounded-md border border-amber-400 px-3 py-1.5 text-sm font-medium hover:bg-amber-100 disabled:opacity-60 dark:border-amber-800 dark:hover:bg-amber-900/40"
              >
                {WORK_COPY.linkTaskAgain}
              </button>
            ) : null}
            {withOffer && rest ? (
              <button
                type="button"
                onClick={() => void saveRestAgain()}
                disabled={savingRest}
                className="rounded-md border border-amber-400 px-3 py-1.5 text-sm font-medium hover:bg-amber-100 disabled:opacity-60 dark:border-amber-800 dark:hover:bg-amber-900/40"
              >
                {savingRest ? "Saving…" : "Try again"}
              </button>
            ) : null}
            <Link
              href={`/admin/launches/${madeId}`}
              className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
            >
              Open its Overview
            </Link>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={busy || reading.reading}
            className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-60 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
          >
            {busy ? "Creating…" : `Create ${w.one}`}
          </button>
          <span className="text-xs text-neutral-400">You can fine-tune everything else in the {w.own} Settings tab.</span>
        </div>
      )}
    </form>
  );
}

const inputClass =
  "w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900";

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint ? <span className="block text-xs text-neutral-400">{hint}</span> : null}
    </label>
  );
}
