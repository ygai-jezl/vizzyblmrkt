import { listDecksForSearch, listRaiseDocs, readRaiseDoc, type StoreDeps } from "@/lib/raise/docs/store";
import type { RaiseFields, StageOption } from "@/lib/raise/pipeline/fields";
import { forTenant, type TenantContext } from "@/lib/tenant";
import { RaiseIntroDraftSchema, type DeckNumber, type RaiseIntroDraft } from "@/lib/types/contact";
import { deckBeside, introDecks, type IntroDeck } from "./introDecks";
import { checkNumbers, numbersOn, type NumbersCheck } from "./oldNumbers";
import { fundNameOf } from "./theirFirm";

/**
 * Reading the decks behind kept intros (RAISE_STALE_INTROS_ENABLED), for the check in ./oldNumbers.ts:
 * one person's draft for the Intro panel and Vizzy, and everyone's on the investor board. All three
 * check a draft on the deck it goes with now (./introDecks.ts) and the one it was written from. Kept
 * intros are for admins, so the callers ask for an admin only, and what the board gets is who, never
 * the words or the figures. A deck still at the version a draft was written from isn't read.
 */

type From = NonNullable<RaiseIntroDraft["numbersFrom"]>;

/** The numbers now on the deck a draft was written from (`from`, null when it can't be read or is gone), and on the one it goes with when that is another. */
export interface NumbersBehind {
  from: DeckNumber[] | null;
  beside: { id: string; numbers: DeckNumber[] | null } | null;
}

const plain = (deck: Parameters<typeof numbersOn>[0]): DeckNumber[] => numbersOn(deck).map(({ id, name, display }) => ({ id, name, display }));

/** The numbers behind one draft. `decks` as introDecks orders them for the fund they are at. */
export async function numbersBehind(ctx: TenantContext, from: From, decks: readonly IntroDeck[], fund: string | null, deps: StoreDeps = {}): Promise<NumbersBehind> {
  const read = async (id: string) => {
    const deck = await readRaiseDoc(ctx, id, deps).catch(() => null);
    return deck && plain(deck);
  };
  const beside = deckBeside(decks, fund, from.docId);
  const other = beside && beside.id !== from.docId ? beside.id : null;
  const [numbers, theirs] = await Promise.all([decks.find((d) => d.id === from.docId)?.version === from.n ? from.numbers : read(from.docId), other ? read(other) : null]);
  return { from: numbers, beside: other ? { id: other, numbers: theirs } : null };
}

/** One person's draft checked, for Vizzy; null when it kept no numbers. */
export async function draftNumbers(ctx: TenantContext, p: { draft: RaiseIntroDraft | null; firm: string | null; companyId: string | null }, deps: StoreDeps = {}): Promise<NumbersCheck | null> {
  const from = p.draft?.numbersFrom;
  if (!p.draft || !from) return null;
  const [docs, linked] = await Promise.all([listRaiseDocs(ctx, deps).catch(() => null), p.companyId ? forTenant(ctx, deps.db).companies.getById(p.companyId).catch(() => null) : null]);
  // Which deck it goes with isn't known, so nothing says its numbers are right.
  if (!docs) return checkNumbers(p.draft, from.numbers, null);
  const fund = fundNameOf(p.firm, linked);
  const now = await numbersBehind(ctx, from, introDecks(docs, fund), fund, deps);
  return checkNumbers(p.draft, from.numbers, now.from, now.beside?.numbers);
}

/** Where a person's kept draft is, and the company they're linked to, for a board read that wants them too. */
export const DRAFT_PATHS = ["raiseIntro.draft", "companyId"] as const;

export interface PersonDraft {
  personId: string;
  draft: RaiseIntroDraft;
  firm: string | null;
  companyId: string | null;
}

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** The kept drafts written from a deck's numbers, in one stage's rows, also a stage no longer in use. Nobody writes to someone who passed or whose money is in. Pure. */
export function draftsFromRows(o: Pick<StageOption, "role">, rows: ReadonlyArray<Record<string, unknown>>, rf: Pick<RaiseFields, "byPreset">): PersonDraft[] {
  if (o.role === "passed" || o.role === "won") return [];
  const firm = rf.byPreset["raise.firm"];
  return rows.flatMap((r) => {
    const draft = RaiseIntroDraftSchema.safeParse((r.raiseIntro as { draft?: unknown } | undefined)?.draft);
    if (!draft.success || !draft.data.numbersFrom || typeof r.id !== "string") return [];
    return [{ personId: r.id, draft: draft.data, firm: firm ? text((r.fields as Record<string, unknown> | undefined)?.[firm.key]) : null, companyId: text(r.companyId) }];
  });
}

/**
 * `people`: who has a draft that says an old number, in the order given. `gone`: whose draft says
 * numbers from a deck that was deleted and that the deck it goes with now doesn't show, so nothing can
 * check them. `unchecked`: a deck that moved on couldn't be read, so there may be more.
 */
export interface OldNumberPeople {
  people: string[];
  gone: string[];
  unchecked: boolean;
}

/** Whose drafts say a number their deck has changed since. Never throws. */
export async function oldNumberPeople(ctx: TenantContext, drafts: readonly PersonDraft[], deps: StoreDeps = {}): Promise<OldNumberPeople> {
  const out: OldNumberPeople = { people: [], gone: [], unchecked: false };
  if (!drafts.length) return out;
  try {
    const docs = await listRaiseDocs(ctx, deps);
    const version = new Map(docs.map((d) => [d.id, d.version]));
    // A company's name only decides between funds' own decks, so it is read only when there are any.
    const ids = docs.some((d) => d.fund) ? [...new Set(drafts.flatMap((d) => d.companyId ?? []))] : [];
    const companies = new Map(await Promise.all(ids.map(async (id) => [id, await forTenant(ctx, deps.db).companies.getById(id).catch(() => null)] as const)));
    const checks = drafts.flatMap((d) => {
      const fund = fundNameOf(d.firm, (d.companyId && companies.get(d.companyId)) || null);
      const from = d.draft.numbersFrom!;
      const beside = deckBeside(introDecks(docs, fund), fund, from.docId);
      const other = beside && beside.id !== from.docId ? beside.id : null;
      const same = version.get(from.docId) === from.n;
      return same && !other ? [] : [{ ...d, from, other, same }];
    });
    if (!checks.length) return out;
    const decks = version.size ? new Map((await listDecksForSearch(ctx, deps)).map((d) => [d.id, plain(d)])) : new Map<string, DeckNumber[]>();
    for (const { personId, draft, from, other, same } of checks) {
      const check = checkNumbers(draft, from.numbers, same ? from.numbers : (decks.get(from.docId) ?? null), other ? (decks.get(other) ?? null) : undefined);
      if (check.old.length) out.people.push(personId);
      if (!check.unchecked) continue;
      if (version.has(from.docId) || (other && !decks.has(other))) out.unchecked = true;
      else out.gone.push(personId);
    }
    return out;
  } catch (err) {
    console.warn(`[raise] intro numbers for ${ctx.tenantId} not checked:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return { ...out, unchecked: true };
  }
}
