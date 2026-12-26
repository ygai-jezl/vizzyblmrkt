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

/** The numbers now on the deck a draft was written from, or null when it can't be read or is gone. `version`: the deck's, when known. */
export async function deckNumbersNow(ctx: TenantContext, from: From, deps: StoreDeps = {}, version?: number): Promise<DeckNumber[] | null> {
  if (version === from.n) return from.numbers;
  const deck = await readRaiseDoc(ctx, from.docId, deps).catch(() => null);
  return deck && numbersOn(deck).map(({ id, name, display }) => ({ id, name, display }));
}

/** Where a person's kept draft is, for a board read that wants it too. */
export const DRAFT_PATHS = ["raiseIntro.draft"] as const;

export interface PersonDraft {
  personId: string;
  draft: RaiseIntroDraft;
}

/** The kept drafts written from a deck's numbers, in one stage's rows. Nobody writes to someone who passed or whose money is in. Pure. */
export function draftsFromRows(o: Pick<StageOption, "role" | "archived">, rows: ReadonlyArray<Record<string, unknown>>): PersonDraft[] {
  if (o.archived || o.role === "passed" || o.role === "won") return [];
  return rows.flatMap((r) => {
    const draft = RaiseIntroDraftSchema.safeParse((r.raiseIntro as { draft?: unknown } | undefined)?.draft);
    return draft.success && draft.data.numbersFrom && typeof r.id === "string" ? [{ personId: r.id, draft: draft.data }] : [];
  });
}

/** `people`: who has a draft that says an old number, in the order given. `unchecked`: a deck that moved on couldn't be read, so there may be more. */
export interface OldNumberPeople {
  people: string[];
  unchecked: boolean;
}

/** Whose drafts say a number their deck has changed since. A deck that is gone is for the person's own page to say. Never throws. */
export async function oldNumberPeople(ctx: TenantContext, drafts: readonly PersonDraft[], deps: StoreDeps = {}): Promise<OldNumberPeople> {
  const out: OldNumberPeople = { people: [], unchecked: false };
  if (!drafts.length) return out;
  try {
    const links = await listDeckLinks(ctx, deps);
    const moved = drafts.filter(({ draft: { numbersFrom: f } }) => links.has(f!.docId) && links.get(f!.docId)!.version !== f!.n);
    if (!moved.length) return out;
    const decks = new Map((await listDecksForSearch(ctx, deps)).map((d) => [d.id, numbersOn(d)]));
    for (const { personId, draft } of moved) {
      const check = checkNumbers(draft, draft.numbersFrom!.numbers, decks.get(draft.numbersFrom!.docId) ?? null);
      if (check.old.length) out.people.push(personId);
      if (check.unchecked) out.unchecked = true;
    }
    return out;
  } catch (err) {
    console.warn(`[raise] intro numbers for ${ctx.tenantId} not checked:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return { ...out, unchecked: true };
  }
}
