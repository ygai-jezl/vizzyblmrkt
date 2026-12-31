"use client";

import { useState } from "react";
import type { IdeaOffer as Offer } from "@/lib/types/campaign";
import type { OfferChange } from "@/lib/ideas/offer";
import { changeOf, EMPTY_FORM, formOf, saysSomething, type OfferForm } from "@/lib/ideas/offerForm";
import { foundText, OFFER_COPY } from "@/lib/ideas/offerWords";
import { isUnchecked } from "@/lib/ideas/wordsKey";
import { Banner, Button } from "../connect/ui";
import { IdeaLines, LinesRead, readyToSave, useReading } from "./IdeaLines";
import { WhatAreYouMaking } from "./WhatAreYouMaking";

/**
 * What the idea is, on its card (IDEA_OFFER_ENABLED, Work task 87). Everyone on the team reads the lines;
 * an admin changes them, and starts from What are you making? while there are none.
 */
export function IdeaOffer({
  offer,
  name,
  standIn,
  canEdit,
  onSave,
}: {
  offer: Offer | undefined;
  /** The idea's name in what we write: a claim can sit in it. */
  name: string;
  /** What we use for Who it's for until someone says, as a sentence. */
  standIn: string | null;
  canEdit: boolean;
  /** Saves the change and gives back the lines as they are now, or null when it didn't save. */
  onSave: (change: OfferChange) => Promise<Offer | null>;
}) {
  const none = !offer || !(offer.run !== undefined || offer.what || offer.audience || offer.price || offer.yes || offer.then?.length || offer.claims?.length);
  /** The lines being changed, and as they were when that began: only what differs is saved. */
  const [open, setOpen] = useState<{ form: OfferForm; was: Offer | null } | null>(null);
  const [sentence, setSentence] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asks, setAsks] = useState<string[]>([]);
  // Held from the moment they opened, though nothing was there: a colleague's save since is not theirs to undo.
  const was = open ? open.was : (offer ?? null);
  const setForm = (form: OfferForm) => setOpen({ form, was });
  const reading = useReading(open?.form ?? EMPTY_FORM, name, setForm);

  function close() {
    setOpen(null);
    setAsks([]);
    setError(null);
    reading.clear();
  }

  /** Saved. A word just found is asked about there and then, and with none the lines close. */
  function ask(found: string[], saved: Offer) {
    reading.clear();
    setAsks(found);
    setOpen(found.length ? { form: formOf(saved), was: saved } : null);
  }

  async function save() {
    if (!open) return;
    setBusy(true);
    setError(null);
    setAsks([]);
    const ready = await readyToSave(open.form, name, open.was);
    const moved = saysSomething(ready.change);
    const saved = moved ? await onSave(ready.change) : null;
    setBusy(false);
    if (!moved) return close();
    // Not saved: the card says so, and what they typed stays here.
    if (!saved) return setForm(ready.form);
    ask(ready.found, saved);
  }

  async function checkNow() {
    setBusy(true);
    setError(null);
    const { change, found, error: why } = await readyToSave(formOf(offer), name, offer);
    if (why) setError(why);
    const saved = !why && saysSomething(change) ? await onSave(change) : null;
    setBusy(false);
    if (saved) ask(found, saved);
  }

  if (canEdit && open === null && none) {
    return <WhatAreYouMaking sentence={sentence} onSentence={setSentence} reading={reading} onByHand={setForm} />;
  }
  if (canEdit && open !== null) {
    const working = busy || reading.reading;
    const allSaved = asks.length > 0 && !saysSomething(changeOf(open.form, name, open.was));
    return (
      <div className="space-y-3 rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
        {asks.length ? <Banner tone="info">{foundText(asks)}</Banner> : null}
        {error ? <Banner tone="err">{error}</Banner> : null}
        <IdeaLines form={open.form} name={name} disabled={working} reading={reading} onChange={setForm} />
        <div className="flex gap-2">
          <Button tone="primary" onClick={() => void save()} disabled={working}>
            {busy ? "Saving…" : "Save the lines"}
          </Button>
          <Button onClick={close} disabled={working}>
            {allSaved ? "Done" : "Cancel"}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <LinesRead offer={offer} name={name} standIn={standIn} />
      {isUnchecked(offer, name) ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-amber-700 dark:text-amber-400">
          <span>{OFFER_COPY.unchecked}</span>
          {canEdit ? (
            <button type="button" disabled={busy} onClick={() => void checkNow()} className="underline underline-offset-2 disabled:opacity-50">
              {busy ? OFFER_COPY.reading : OFFER_COPY.checkNow}
            </button>
          ) : null}
        </div>
      ) : null}
      {error ? <Banner tone="err">{error}</Banner> : null}
      {canEdit ? <Button onClick={() => setOpen({ form: formOf(offer), was: offer ?? null })}>Change the lines</Button> : null}
    </div>
  );
}
