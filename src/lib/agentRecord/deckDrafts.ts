import type { TenantContext } from "@/lib/tenant";
import { raiseDocHref } from "@/lib/raise/docs/paths";
import type { DeckVersion, RaiseDoc } from "@/lib/raise/docs/types";
import { isAgentRecordDecksEnabled } from "./flags";
import { deckPrint } from "./fingerprints";
import { closeAsSystem, closeDraft, memberOf, openRecordsFor, recordDraft, type DraftRef, type RecordDeps, type RecordOutcome } from "./record";

/**
 * Agent record (ADR-0026), deck versions (AGENT_RECORD_DECKS_ENABLED): each version of an investor
 * deck or lender pack Vizzy saves, from the chat (a draft, a revise or a copy for a fund) or a
 * three alike fix, is recorded beside the save. A deck has no approve step, so what a person does
 * next decides it:
 * - kept: they save a version over it (edited, by the fingerprint), mark that version or a later
 *   one sent, or copy the deck for a fund;
 * - dismissed: they put an older version back, or delete the deck.
 * New deck on the page is the person's own and isn't recorded, though it stores version 1 as
 * "vizzy", until Vizzy changes its words. A version of Vizzy's that leaves the words as they were
 * (a refresh, a look, a layout, a number) records nothing and leaves a waiting record as it is, so
 * a later send or put back still compares with the version whose words were Vizzy's. A refresh of
 * the numbers or a new look in the studio decides nothing either. Save as PDF and Present happen
 * only in the browser, so they can't count. One open record per deck: Vizzy's next version
 * replaces the one waiting. The record keeps the deck's id, its title, the version and a
 * fingerprint, never a slide's words. Closing runs whatever the switch says and never throws.
 */

type DeckWords = Pick<DeckVersion, "title" | "slides">;

/** The record's draft for a deck: its id. */
export const deckDraft = (docId: string): DraftRef => ({ kind: "raise_deck", ref: docId });

/**
 * A version Vizzy saved: recorded beside the save. Off, nothing new is recorded, but a record still
 * open for the deck is declined as superseded, as recordDraft does for every draft, so a person's
 * later save never keeps a version of Vizzy's that is no longer the one it saved.
 */
export async function recordDeckDraft(ctx: TenantContext, doc: Pick<RaiseDoc, "id" | "title" | "version" | "current">, deps: RecordDeps = {}): Promise<RecordOutcome> {
  if (!isAgentRecordDecksEnabled()) {
    try {
      for (const a of await openRecordsFor(ctx, deckDraft(doc.id), deps.db)) await closeAsSystem(ctx, a, "superseded", deps);
    } catch (err) {
      console.warn("[agent-record] write_failed record raise_deck:", err instanceof Error ? err.message.slice(0, 200) : "error");
    }
    return "off";
  }
  return recordDraft(
    ctx,
    {
      action: "raise_deck.draft",
      draft: deckDraft(doc.id),
      href: raiseDocHref(doc.id),
      label: doc.title,
      fingerprint: deckPrint(doc.current),
      version: doc.version,
    },
    deps,
  );
}

/**
 * A version Vizzy saved over `before` (a revise or a three alike fix): recorded only when its words
 * changed, by the fingerprint. Otherwise nothing is recorded and a waiting record is left as it is.
 */
export function recordDeckChange(ctx: TenantContext, before: DeckWords, doc: Pick<RaiseDoc, "id" | "title" | "version" | "current">, deps: RecordDeps = {}): Promise<RecordOutcome> {
  if (deckPrint(before) === deckPrint(doc.current)) return Promise.resolve("same");
  return recordDeckDraft(ctx, doc, deps);
}

/** What a person did to a deck whose version Vizzy saved. */
export type DeckDecision =
  /** Saved a version over it from the studio: the new version's words. */
  | { kind: "saved"; version: DeckWords }
  /** Marked version n sent (I sent it): that version's words. */
  | { kind: "sent"; n: number; version: DeckWords }
  /** Copied the deck for a fund: the deck's own words (the copy is retitled), read only when a record is open. */
  | { kind: "copied"; version: DeckWords | (() => Promise<DeckWords | null>) }
  /** Put version n back. */
  | { kind: "restored"; n: number }
  | { kind: "deleted" };

const printOf = (v: DeckWords | (() => Promise<DeckWords | null>)): string | (() => Promise<string | null>) =>
  typeof v === "function" ? () => v().then((w) => (w ? deckPrint(w) : null)) : deckPrint(v);

/**
 * Close the record open for a deck where a person decided: by the member. Marking a version sent
 * keeps Vizzy's only when it is that version or a later one, and putting a version back dismisses
 * it only when it is an older one. Returns how many records it closed (0 or 1); never throws.
 */
export async function closeDeckDraft(ctx: TenantContext, docId: string, d: DeckDecision, deps: RecordDeps = {}): Promise<number> {
  const draft = deckDraft(docId);
  const by = memberOf(ctx);
  if (d.kind === "deleted") return closeDraft(ctx, draft, { to: "declined", reason: "dismissed", by }, deps);
  if (d.kind === "saved" || d.kind === "copied") return closeDraft(ctx, draft, { to: "acted", by, fingerprint: printOf(d.version) }, deps);
  try {
    const [open] = await openRecordsFor(ctx, draft, deps.db);
    const was = typeof open?.proposal?.version === "number" ? open.proposal.version : null;
    if (was === null) return 0;
    if (d.kind === "sent") return d.n >= was ? closeDraft(ctx, draft, { to: "acted", by, fingerprint: deckPrint(d.version) }, deps) : 0;
    return d.n < was ? closeDraft(ctx, draft, { to: "declined", reason: "dismissed", by }, deps) : 0;
  } catch (err) {
    console.warn("[agent-record] write_failed close raise_deck:", err instanceof Error ? err.message.slice(0, 200) : "error");
    return 0;
  }
}
