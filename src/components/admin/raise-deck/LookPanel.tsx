"use client";

import { useState } from "react";
import Link from "next/link";
import type { LookView } from "@/lib/raise/docs/adminApi";
import type { LookPreview } from "@/lib/raise/docs/looks";
import { STUDIO_WORDS } from "@/lib/raise/docs/words";

/**
 * The deck's Look panel (RAISE_REASONS_ENABLED, decision 9): the looks a deck can use, each from the
 * brand's own colours, fonts and logo. Picking one saves a new version; the box also makes it the
 * default for new decks and fund copies. With one look it shows Clean as the default. Members read it.
 * With RAISE_DECK_LOOKS_ENABLED each look shows a small cover in the brand's colours and fonts, and
 * with RAISE_LOOK_RESULTS_ENABLED a line on where the people sent it are now.
 */
export function LookPanel({
  look,
  brandHref,
  canEdit,
  dirty,
  busy,
  onApply,
}: {
  look: LookView;
  brandHref: string;
  canEdit: boolean;
  dirty: boolean;
  busy: boolean;
  onApply: (key: string, makeDefault: boolean) => void;
}) {
  const [picked, setPicked] = useState(look.key);
  const [makeDefault, setMakeDefault] = useState(false);
  // A look the switch hides shows when it is the deck's own, but can't be picked, used or made the default.
  const offered = (key: string) => look.choices.find((c) => c.key === key)?.offered ?? false;
  const changed = offered(picked) && (picked !== look.key || (makeDefault && picked !== look.defaultKey));
  return (
    <div className="space-y-2">
      <fieldset className="space-y-2" disabled={!canEdit || busy}>
        <legend className="text-xs font-medium uppercase tracking-wide text-neutral-500">{STUDIO_WORDS.lookChoice}</legend>
        {look.choices.map((c) => (
          <label key={c.key} className="flex items-start gap-2">
            <input type="radio" name="deck-look" value={c.key} checked={picked === c.key} disabled={!c.offered} onChange={() => setPicked(c.key)} className="mt-1" />
            {c.preview ? <LookSwatch preview={c.preview} /> : null}
            <span>
              <span className="font-medium">{c.label}</span>
              <span className="block text-xs text-neutral-500">
                {c.line}
                {c.key === look.defaultKey ? ` ${STUDIO_WORDS.lookDefault}.` : ""}
                {c.offered ? "" : ` ${STUDIO_WORDS.lookHidden}`}
              </span>
              {c.result ? <span className="block text-xs text-neutral-600 dark:text-neutral-300">{c.result}</span> : null}
            </span>
          </label>
        ))}
        {canEdit ? (
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={makeDefault || picked === look.defaultKey} disabled={picked === look.defaultKey || !offered(picked)} onChange={(e) => setMakeDefault(e.target.checked)} className="mt-1" />
            <span>{STUDIO_WORDS.lookMakeDefault}</span>
          </label>
        ) : null}
      </fieldset>
      {canEdit && dirty && picked !== look.key ? <p className="text-xs text-amber-800 dark:text-amber-300">{STUDIO_WORDS.lookSaveFirst}</p> : null}
      {canEdit ? (
        <button
          type="button"
          className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-neutral-700"
          disabled={!changed || busy || (dirty && picked !== look.key)}
          onClick={() => onApply(picked, makeDefault && picked !== look.defaultKey)}
        >
          {STUDIO_WORDS.lookApply}
        </button>
      ) : null}
      <p className="text-xs text-neutral-500">{STUDIO_WORDS.lookBrandLine}</p>
      <Link href={brandHref} className="font-medium text-blue-700 hover:underline dark:text-blue-300">
        {STUDIO_WORDS.openBrand}
      </Link>
    </div>
  );
}

/** A look's small cover: its ground, its rule and a heading sample in its weight and case. */
function LookSwatch({ preview: p }: { preview: LookPreview }) {
  return (
    <span
      aria-hidden="true"
      className="mt-0.5 flex h-9 w-16 shrink-0 flex-col justify-center gap-1 overflow-hidden rounded border border-neutral-200 px-1.5 dark:border-neutral-700"
      style={{ background: p.ground }}
    >
      <span style={{ display: "block", width: Math.max(10, Math.round(p.rule.width / 4)), height: Math.max(1, Math.round(p.rule.height / 2)), borderRadius: p.rule.radius / 2, background: p.mark }} />
      <span style={{ fontFamily: p.headingFont, fontWeight: p.headingWeight, color: p.ink, fontSize: 11, lineHeight: 1.1, textTransform: p.upper ? "uppercase" : "none" }}>Aa</span>
    </span>
  );
}
