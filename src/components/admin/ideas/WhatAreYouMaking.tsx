"use client";

import { OFFER_LIMITS } from "@/lib/types/campaign";
import { EMPTY_FORM, type OfferForm } from "@/lib/ideas/offerForm";
import { OFFER_COPY } from "@/lib/ideas/offerWords";
import { Banner, Button, inputClass } from "../connect/ui";
import type { useReading } from "./IdeaLines";

/**
 * What are you making? (IDEA_OFFER_ENABLED, Work task 87): one sentence that Vizzy sorts into the idea's
 * five lines, or the way to fill them in by hand. It shows until the lines do, and nothing is saved here.
 */
export function WhatAreYouMaking({
  sentence,
  onSentence,
  disabled = false,
  reading,
  onByHand,
}: {
  sentence: string;
  onSentence: (sentence: string) => void;
  disabled?: boolean;
  /** Reads the sentence and opens the lines. One it couldn't read stays here, to try again. */
  reading: ReturnType<typeof useReading>;
  /** The lines to fill in: nobody types their own words twice, so the sentence is What it is. */
  onByHand: (form: OfferForm) => void;
}) {
  const busy = disabled || reading.reading;
  return (
    <div className="space-y-2">
      <label className="block space-y-1">
        <span className="text-sm font-medium">{OFFER_COPY.ask}</span>
        <textarea rows={2} maxLength={OFFER_LIMITS.what} value={sentence} placeholder={OFFER_COPY.askEg} disabled={busy} onChange={(e) => onSentence(e.target.value)} className={inputClass} />
        <span className="flex justify-between gap-3 text-xs text-neutral-500">
          <span>{OFFER_COPY.askHint}</span>
          <span className="shrink-0 tabular-nums">
            {sentence.length} of {OFFER_LIMITS.what}
          </span>
        </span>
      </label>
      {reading.error ? <Banner tone="err">{reading.error}</Banner> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void reading.read(sentence)} disabled={busy || !sentence.trim()}>
          {reading.reading ? OFFER_COPY.reading : OFFER_COPY.read}
        </Button>
        <Button onClick={() => onByHand({ ...EMPTY_FORM, what: sentence.trim() })} disabled={busy}>
          {OFFER_COPY.byHand}
        </Button>
      </div>
      <p className="text-xs text-neutral-500">{OFFER_COPY.readHint}</p>
    </div>
  );
}
