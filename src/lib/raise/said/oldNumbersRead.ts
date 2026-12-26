import { listDeckLinks, listDecksForSearch, readRaiseDoc, type StoreDeps } from "@/lib/raise/docs/store";
import type { StageOption } from "@/lib/raise/pipeline/fields";
import type { TenantContext } from "@/lib/tenant";
import { RaiseIntroDraftSchema, type DeckNumber, type RaiseIntroDraft } from "@/lib/types/contact";
import { checkNumbers, numbersOn } from "./oldNumbers";

/**
 * Reading the decks behind kept intros (RAISE_STALE_INTROS_ENABLED), for the check in ./oldNumbers.ts:
 * one person's draft for the Intro panel and Vizzy, and everyone's on the investor board. Kept intros
 * are for admins, so the callers ask for an admin only, and what the board gets is who, never the words
 * or the figures. A deck still at the version a draft was written from has nothing new, so it isn't read.
 */

type From = NonNullable<RaiseIntroDraft["numbersFrom"]>;

/** A deck's numbers as they are now, or null when it can't be read or is gone. */
export async function deckNumbers(ctx: TenantContext, docId: string, deps: StoreDeps = {}): Promise<DeckNumber[] | null> {
  const deck = await readRaiseDoc(ctx, docId, deps).catch(() => null);
  return deck && numbersOn(deck).map(({ id, name, display }) => ({ id, name, display }));
}

/** The numbers now on the deck a draft was written from, or null when it can't be read or is gone. `version`: the deck's, when known. */
export async function deckNumbersNow(ctx: TenantContext, from: From, deps: StoreDeps = {}, version?: number): Promise<DeckNumber[] | null> {
  return version === from.n ? from.numbers : deckNumbers(ctx, from.docId, deps);
}

/** Where a person's kept draft is, for a board read that wants it too. */
export const DRAFT_PATHS = ["raiseIntro.draft"] as const;

export interface PersonDraft {
  personId: string;
  draft: RaiseIntroDraft;
}

/** The kept drafts written from a deck's numbers, in one stage's rows, also a stage no longer in use. Nobody writes to someone who passed or whose money is in. Pure. */
export function draftsFromRows(o: Pick<StageOption, "role">, rows: ReadonlyArray<Record<string, unknown>>): PersonDraft[] {
  if (o.role === "passed" || o.role === "won") return [];
  return rows.flatMap((r) => {
    const draft = RaiseIntroDraftSchema.safeParse((r.raiseIntro as { draft?: unknown } | undefined)?.draft);
    return draft.success && draft.data.numbersFrom && typeof r.id === "string" ? [{ personId: r.id, draft: draft.data }] : [];
  });
}

/**
 * `people`: who has a draft that says an old number, in the order given. `gone`: whose draft says
 * numbers from a deck that was deleted, so nothing can check them. `unchecked`: a deck that moved on
 * couldn't be read, so there may be more.
 */
export interface OldNumberPeople {
  people: string[];
  gone: string[];
  unchecked: boolean;
}

/** Whose drafts say a number their deck has changed since, by the deck each was written from. Never throws. */
export async function oldNumberPeople(ctx: TenantContext, drafts: readonly PersonDraft[], deps: StoreDeps = {}): Promise<OldNumberPeople> {
  const out: OldNumberPeople = { people: [], gone: [], unchecked: false };
  if (!drafts.length) return out;
  try {
    const links = await listDeckLinks(ctx, deps);
    const moved = drafts.filter(({ draft: { numbersFrom: f } }) => links.get(f!.docId)?.version !== f!.n);
    if (!moved.length) return out;
    // Only decks that are still there and moved on are worth reading.
    const decks = moved.some(({ draft }) => links.has(draft.numbersFrom!.docId)) ? new Map((await listDecksForSearch(ctx, deps)).map((d) => [d.id, numbersOn(d)])) : new Map<string, DeckNumber[]>();
    for (const { personId, draft } of moved) {
      const { docId, numbers } = draft.numbersFrom!;
      const check = checkNumbers(draft, numbers, decks.get(docId) ?? null);
      if (check.old.length) out.people.push(personId);
      if (check.unchecked && links.has(docId)) out.unchecked = true;
      else if (check.unchecked) out.gone.push(personId);
    }
    return out;
  } catch (err) {
    console.warn(`[raise] intro numbers for ${ctx.tenantId} not checked:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return { ...out, unchecked: true };
  }
}
