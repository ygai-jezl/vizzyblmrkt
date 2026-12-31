"use client";

import { useState } from "react";
import { OFFER_LIMITS } from "@/lib/types/campaign";
import { withDraft, type OfferForm } from "@/lib/ideas/offerForm";
import { OFFER_COPY } from "@/lib/ideas/offerWords";
import { Button, inputClass } from "../connect/ui";
import { askToRead } from "./IdeaLines";

/**
 * What are you making? (IDEA_OFFER_ENABLED, Work task 87): one sentence that Vizzy sorts into the idea's
 * five lines, or the way to fill them in by hand. Nothing is saved here.
 */
export function WhatAreYouMaking({
  sentence,
  onSentence,
  form,
  name,
  disabled = false,
  open = false,
  onForm,
}: {
  sentence: string;
  onSentence: (sentence: string) => void;
  form: OfferForm;
  /** The idea's name, when it has one: a claim can sit in it. */
  name: string;
  disabled?: boolean;
  /** The lines are showing already, so there is nothing to open. */
  open?: boolean;
  /** The lines to show: drafted, or the ones to fill in by hand, and why when Vizzy couldn't read. */
  onForm: (form: OfferForm, error: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);

  async function read() {
    setBusy(true);
    const r = await askToRead({ sentence, ...(name.trim() ? { name: name.trim() } : {}) });
    setBusy(false);
    if ("error" in r) byHand(r.error);
    else onForm(withDraft(form, r.draft, name), null);
  }

  /** Nobody types their own words twice: the sentence is What it is until they change it. */
  const byHand = (error: string | null) => onForm({ ...form, what: form.what || sentence.trim() }, error);

  return (
    <div className="space-y-2">
      <label className="block space-y-1">
        <span className="text-sm font-medium">{OFFER_COPY.ask}</span>
        <textarea rows={2} maxLength={OFFER_LIMITS.what} value={sentence} placeholder={OFFER_COPY.askEg} disabled={disabled || busy} onChange={(e) => onSentence(e.target.value)} className={inputClass} />
        <span className="flex justify-between gap-3 text-xs text-neutral-500">
          <span>{OFFER_COPY.askHint}</span>
          <span className="shrink-0 tabular-nums">
            {sentence.length} of {OFFER_LIMITS.what}
          </span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void read()} disabled={disabled || busy || !sentence.trim()}>
          {busy ? OFFER_COPY.reading : OFFER_COPY.read}
        </Button>
        {open ? null : (
          <Button onClick={() => byHand(null)} disabled={disabled || busy}>
            {OFFER_COPY.byHand}
          </Button>
        )}
      </div>
      <p className="text-xs text-neutral-500">{OFFER_COPY.readHint}</p>
    </div>
  );
}
