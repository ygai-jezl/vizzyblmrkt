"use client";

import { useState } from "react";
import type { IdeaOffer as Offer } from "@/lib/types/campaign";
import type { OfferChange } from "@/lib/ideas/offer";
import { EMPTY_FORM, formOf, saysAnything, type OfferForm } from "@/lib/ideas/offerForm";
import { OFFER_COPY } from "@/lib/ideas/offerWords";
import { Banner, Button } from "../connect/ui";
import { IdeaLines, LinesRead, readyToSave } from "./IdeaLines";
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
  const none = !offer || !(offer.what || offer.audience || offer.price || offer.yes || offer.then?.length || offer.claims?.length);
  const [form, setForm] = useState<OfferForm | null>(null);
  const [sentence, setSentence] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asks, setAsks] = useState<string[]>([]);

  async function save() {
    if (!form) return;
    setBusy(true);
    setError(null);
    setAsks([]);
    const ready = await readyToSave(form, name);
    const saved = await onSave(ready.change);
    setBusy(false);
    // Not saved: the card says so, and what they typed stays here.
    if (!saved) return setForm(ready.form);
    setAsks(ready.found);
    setForm(ready.found.length ? formOf(saved, name) : null);
  }

  async function checkNow() {
    const now = formOf(offer, name);
    setBusy(true);
    setError(null);
    const ready = await readyToSave(now, name);
    if (ready.error) setError(ready.error);
    else await onSave({ claims: ready.change.claims });
    setBusy(false);
  }

  if (canEdit && form === null && none) {
    return (
      <WhatAreYouMaking sentence={sentence} onSentence={setSentence} form={EMPTY_FORM} name={name} onForm={(lines, why) => (setForm(lines), setError(why))} />
    );
  }
  if (canEdit && form !== null) {
    return (
      <div className="space-y-3 rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
        {asks.length ? <Banner tone="info">{`Saved. ${asks.map((w) => `“${w}”`).join(" and ")} needs proof before we write it.`}</Banner> : null}
        {error ? <Banner tone="err">{error}</Banner> : null}
        <IdeaLines form={form} name={name} disabled={busy} onChange={setForm} />
        <div className="flex gap-2">
          <Button tone="primary" onClick={() => void save()} disabled={busy}>
            {busy ? "Saving…" : "Save the lines"}
          </Button>
          <Button onClick={() => (setForm(null), setAsks([]), setError(null))} disabled={busy}>
            {asks.length ? "Done" : "Cancel"}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <LinesRead offer={offer} name={name} standIn={standIn} />
      {offer?.unchecked && saysAnything(formOf(offer, name)) ? (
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
      {canEdit ? <Button onClick={() => setForm(formOf(offer, name))}>Change the lines</Button> : null}
    </div>
  );
}
