"use client";

import Link from "next/link";
import { Modal } from "@/components/admin/email/Modal";
import type { DeckView } from "@/lib/raise/docs/adminApi";
import { showsUkReminder } from "@/lib/raise/docs/edit";
import type { DeckAudience } from "@/lib/raise/docs/types";
import { SLIDES_WORDS, UK_PROMOTION_REMINDER } from "@/lib/raise/docs/words";

/** Where an admin connects Google Drive and Slides. */
export const DRIVE_CONNECT_HREF = "/admin/account/connections/google-drive";

export interface SlidesDialogState {
  /** The deck view's save state: ready, connect or not_signer. */
  state: NonNullable<DeckView["slidesSave"]>["state"];
  /** Changes here aren't saved yet: a copy is made of a saved version only. */
  dirty: boolean;
  audience: DeckAudience;
  title: string;
  version: number;
  /** The deck's language (RAISE_DECK_LANGUAGES_ENABLED), for the file's name; left out, English. */
  language?: string;
  /** Slides that still have Needs. */
  needs: number;
  /** The Google account a save goes to, when its address is known. */
  account?: string | null;
  /** The connection the save goes to, sent with it: the route refuses the save if it changed. */
  connectionId?: string | null;
}

/**
 * What the dialog says, and whether it offers Save: the UK reminder first (investor decks only),
 * then what each save makes, whose Drive it goes in (when the address is known) and where Needs go. With no connection, someone else's, or changes not
 * saved yet, it says that instead and offers no Save. Pure.
 */
export function slidesDialogLines(s: SlidesDialogState): { lines: string[]; canSave: boolean; connect: boolean } {
  if (s.state === "connect") return { lines: [SLIDES_WORDS.connectFirst], canSave: false, connect: true };
  if (s.state === "not_signer") return { lines: [SLIDES_WORDS.notSigner], canSave: false, connect: false };
  if (s.dirty) return { lines: [SLIDES_WORDS.saveFirst], canSave: false, connect: false };
  if (!s.connectionId) return { lines: [SLIDES_WORDS.accountsChanged], canSave: false, connect: false };
  return {
    lines: [
      ...(showsUkReminder(s.audience) ? [UK_PROMOTION_REMINDER] : []),
      SLIDES_WORDS.eachSave(s.title, s.version, s.language),
      ...(s.account ? [SLIDES_WORDS.goesIn(s.account)] : []),
      ...(s.needs > 0 ? [SLIDES_WORDS.needs(s.needs)] : []),
    ],
    canSave: true,
    connect: false,
  };
}

/** Before you save to Google Slides. Admins only: the studio shows the button only to them. */
export function SlidesDialog({ open, busy, onSave, onCancel, ...state }: SlidesDialogState & { open: boolean; busy: boolean; onSave: (connectionId: string) => void; onCancel: () => void }) {
  const { lines, canSave, connect } = slidesDialogLines(state);
  return (
    <Modal open={open} onClose={onCancel} title={SLIDES_WORDS.title}>
      <div className="space-y-3 text-sm">
        {lines.map((line) => (
          <p key={line} className={line === UK_PROMOTION_REMINDER ? "rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100" : undefined}>
            {line}
          </p>
        ))}
        {busy ? <p role="status">{SLIDES_WORDS.saving}</p> : null}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onCancel} className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-700">
            {SLIDES_WORDS.cancel}
          </button>
          {connect ? (
            <Link href={DRIVE_CONNECT_HREF} className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-sm text-white dark:border-white dark:bg-white dark:text-neutral-900">
              {SLIDES_WORDS.connect}
            </Link>
          ) : null}
          {canSave ? (
            <button type="button" disabled={busy} onClick={() => state.connectionId && onSave(state.connectionId)} className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:border-white dark:bg-white dark:text-neutral-900">
              {SLIDES_WORDS.save}
            </button>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
