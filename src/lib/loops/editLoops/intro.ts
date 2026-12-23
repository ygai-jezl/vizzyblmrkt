import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { PersonMessage } from "@/lib/types/personMessage";
import { isIntroLearningOn } from "@/lib/raise/said/flags";
import { changedEnough, draftWords, introNames, namedIn, namesSomeone, readChangedIntros, scrubIntroText, sentWords, type IntroPair } from "@/lib/raise/said/introPairs";
import { introChannelOf, isIntroScope } from "../introRules";
import { INTRO_FACTS } from "./facts";
import type { EditEvidence, EditLoop, PreparedPairs } from "./types";

/**
 * Intros as an edit loop (Work task 32, piece 2; Work task 55): the intros Vizzy drafted that the
 * team changed before I sent it, one scope per channel, read from the brand's own messages
 * (`person_messages`). Before the model sees a pair, code takes out each investor's name and
 * address, their firm, the person named in Route in, every link, handle, phone number and figure,
 * and any word the pairs write as a name (src/lib/raise/said/introPairs.ts). Server only.
 */

type IntroEvidenceRow = Pick<PersonMessage, "id" | "personId" | "channel" | "drafted" | "edited" | "offered" | "subject" | "body" | "at">;

async function prepare(ctx: TenantContext, pairs: readonly IntroPair[], db?: FirestoreLike): Promise<PreparedPairs<IntroPair>> {
  const names = await introNames(ctx, pairs.map((p) => p.personId), db);
  // Pairs of people erased since are left out.
  const kept = pairs.filter((p) => names.people.has(p.personId));
  // The words the kept pairs use as names, as the one writer will work them out from the same pairs.
  const named = namedIn(names, kept);
  const shown = kept.map((p) => {
    const scrub = names.people.get(p.personId)!;
    const own = names.own.get(p.personId);
    return { draft: scrubIntroText(draftWords(p), scrub, names, named, own), sent: scrubIntroText(sentWords(p), scrub, names, named, own) };
  });
  return { kept, shown, namesSomeone: (text) => namesSomeone(text, names, named) };
}

/** Each id must be this brand's intro on the scope's channel that Vizzy drafted and a person changed; then no learning may name one of their people, firms or introducers. */
async function readEvidence(ctx: TenantContext, scope: string, ids: readonly string[], db?: FirestoreLike): Promise<EditEvidence | { code: string }> {
  if (!isIntroScope(scope)) return { code: "evidence" };
  const channel = introChannelOf(scope);
  const repo = forTenant(ctx, db).personMessages;
  // getById checks each row is this brand's: another brand's id reads as missing.
  const rows = await Promise.all(ids.map((id) => repo.getById(id)));
  for (const row of rows) {
    if (!row || row.channel !== channel || row.drafted !== true || row.edited !== true || !row.offered) return { code: "evidence" };
  }
  const evidence = rows as IntroEvidenceRow[];
  const names = await introNames(ctx, evidence.map((e) => e.personId), db);
  const named = namedIn(names, evidence);
  const newestAt = evidence.reduce<string | null>((n, e) => (!n || e.at > n ? e.at : n), null);
  return { changed: evidence.length, newestAt, namesSomeone: (text) => namesSomeone(text, names, named) };
}

export const INTRO_EDIT_LOOP: EditLoop<IntroPair> = {
  ...INTRO_FACTS,
  isOn: isIntroLearningOn,
  readPairs: (ctx, scope, db) => (isIntroScope(scope) ? readChangedIntros(ctx, introChannelOf(scope), { db }) : Promise.resolve([])),
  changedEnough,
  prepare,
  readEvidence,
  words: (scope) => (scope === "intro.email" ? "emails (a subject and a body)" : "LinkedIn connection notes (300 characters at most)"),
  async readAt(ctx, ids, db) {
    const repo = forTenant(ctx, db).personMessages;
    // getById checks each row is this brand's: another brand's id reads as missing.
    const rows = await Promise.all(ids.map((id) => repo.getById(id)));
    return rows.flatMap((r) => (r ? [{ id: r.id, at: r.at }] : []));
  },
};
