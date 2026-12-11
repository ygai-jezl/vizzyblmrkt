import { forTenant, getTenantById, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { listPersonEvents, TIMELINE_PAGE } from "@/lib/ontology/timeline";
import { itemFromEvent, readRecord, type ConsentItem } from "@/lib/ontology/consent";
import { isContactPersonId } from "@/lib/ontology/person";
import { ENVIRONMENT_LABEL, environmentOf, productNameOf } from "@/lib/connect/environments";
import { teamMemberNames, type UserLookup } from "@/lib/team/names";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { ideaWord } from "@/lib/nav/terms";
import type { Contact } from "@/lib/types/contact";
import { consentProof, placeName, type ConsentNames, type ConsentProof } from "./view";
import { isConsentCheckEnabled, isConsentWordingEnabled } from "./flags";
import { fillWords, ideaMatch, isVersionId, OFFERS_MATCH } from "./wording";
import { wordingNames, wordsOfVersion } from "./wordingStore";

/**
 * Reads for the consent record's screens (CONSENT_RECORD_ENABLED): the names its places need, and
 * one row's Proof with its history. The history reads the person's events through the timeline's
 * own query (personId, newest first) and keeps the consent rows in code: no new index.
 */

/** At most this many of a person's events are read for one Proof's history. */
export const PROOF_EVENTS_MAX = 1000;

const ideaOf = (scope: string) => (scope.startsWith("idea:") ? scope.slice(5) : null);
const productOf = (scope: string) => (scope.startsWith("product:") ? scope.slice(8) : null);

/**
 * The brand's name and the names of the ideas and products a record (and the extra ids given)
 * mentions, read once each. A place that's gone keeps a plain name.
 */
export async function consentNames(
  ctx: TenantContext,
  record: unknown,
  known: { ideas?: ReadonlyMap<string, string>; products?: ReadonlyMap<string, string>; extraIdeas?: readonly string[]; extraProducts?: readonly string[] } = {},
  db?: FirestoreLike,
): Promise<ConsentNames> {
  const repo = forTenant(ctx, db);
  const { entries, stops } = readRecord(record);
  const ideas = new Map(known.ideas ?? []);
  const products = new Map(known.products ?? []);
  const wantIdeas = new Set([...entries.map((e) => ideaOf(e.scope)), ...(known.extraIdeas ?? [])].filter((id): id is string => !!id && !ideas.has(id)));
  const wantProducts = new Set(
    [...entries.map((e) => productOf(e.scope)), ...stops.map((s) => s.refs?.connectionId ?? null), ...(known.extraProducts ?? [])].filter((id): id is string => !!id && !products.has(id)),
  );
  const word = ideaWord(isIdeaWordsEnabled());
  const [tenant, campaigns, connections] = await Promise.all([
    getTenantById(ctx.tenantId, ...(db ? [db] : [])).catch(() => null),
    Promise.all([...wantIdeas].slice(0, 100).map(async (id) => [id, await repo.campaigns.getById(id).catch(() => null)] as const)),
    Promise.all([...wantProducts].slice(0, 50).map(async (id) => [id, await repo.productConnections.getById(id).catch(() => null)] as const)),
  ]);
  for (const [id, c] of campaigns) ideas.set(id, c?.waitlistName || word.A);
  for (const [id, c] of connections) {
    if (!c) continue;
    const env = environmentOf(c);
    products.set(id, `${productNameOf(c)}${env ? ` · ${ENVIRONMENT_LABEL[env]}` : ""}`);
  }
  return { brand: tenant?.tenantName || "your brand", ideas, products, unnamedIdea: word.A };
}

/** A person's consent changes from their event history, newest first. */
export async function consentHistory(ctx: TenantContext, personId: string, db?: FirestoreLike): Promise<ConsentItem[]> {
  if (!isContactPersonId(personId)) return [];
  const out: ConsentItem[] = [];
  let cursor: string | null = null;
  for (let read = 0; read < PROOF_EVENTS_MAX; read += TIMELINE_PAGE.max) {
    const page = await listPersonEvents(ctx, personId, { cursor, limit: TIMELINE_PAGE.max, kinds: ["consent.recorded"], db });
    for (const e of page.events) {
      const item = itemFromEvent(e.id, e.at, e.properties, e.refs);
      if (item) out.push(item);
    }
    if (!page.next) break;
    cursor = page.next;
  }
  return out;
}

/** One row's Proof: null when there's no such person in this brand, or the key isn't a place. */
export async function loadConsentProof(
  ctx: TenantContext,
  personId: string,
  key: string,
  deps: { db?: FirestoreLike; lookup?: UserLookup } = {},
): Promise<ConsentProof | null> {
  if (!isContactPersonId(personId)) return null;
  const contact: Contact | null = await forTenant(ctx, deps.db).contacts.getById(personId);
  if (!contact) return null;
  const history = await consentHistory(ctx, personId, deps.db);
  const scope = key.split("|")[1] ?? "";
  const [names, people] = await Promise.all([
    consentNames(ctx, contact.consents, { extraIdeas: [ideaOf(scope)].filter((v): v is string => !!v), extraProducts: [productOf(scope)].filter((v): v is string => !!v) }, deps.db),
    teamMemberNames(ctx, history.map((i) => i.recordedBy), { db: deps.db, lookup: deps.lookup }),
  ]);
  const idea = ideaOf(scope);
  const live = (contact.campaigns ?? []).filter((l) => l.status !== "deleted");
  // F3: the words of the versions this row kept, looked up by version (never copied into the event),
  // with the names filled in as the forms fill them, as they are now.
  const wording = isConsentWordingEnabled();
  const kept = wording ? await keptWords(ctx, contact.consents, key, names, deps.db) : null;
  const words = kept?.words ?? null;
  return consentProof({
    key,
    record: contact.consents,
    history,
    names,
    who: contact.email ?? contact.phone ?? null,
    people,
    awaitingConfirm: !!idea && live.some((l) => l.campaignId === idea && l.status === "unverified"),
    // Withdraw where piece B offers it: someone added by hand whose recorded agreement stands.
    handAgreed: !!contact.addedBy && contact.consent?.marketing_email?.state === "granted",
    elsewhere: live.length > 0 || (contact.products ?? []).length > 0,
    // With the consent check on (decision 5): Withdraw for anyone, stopping all marketing email.
    live: isConsentCheckEnabled(),
    ...(words
      ? {
          wording: true,
          wordsFor: (v: string) => words.get(v)?.text ?? null,
          sinceFor: (v: string) => words.get(v)?.since ?? null,
          ...(kept?.offersIdea ? { offersIdea: kept.offersIdea } : {}),
        }
      : {}),
  });
}

/**
 * The words of the versions a row kept (what they saw, and what their own form named), by version id,
 * each only for the statements its place could show (`ideaMatch`, `OFFERS_MATCH`), with `{brand}` and
 * `{idea}` filled in by `wordingNames`, as the forms fill them. All of the brand's marketing from a
 * sign-up (the offers box) is filled with that sign-up's idea, named in `offersIdea` for its Where.
 */
async function keptWords(
  ctx: TenantContext,
  record: unknown,
  key: string,
  names: ConsentNames,
  db?: FirestoreLike,
): Promise<{ words: Map<string, { text: string; since: string | null }>; offersIdea: string | null }> {
  const entry = readRecord(record).entries.find((e) => `${e.purpose}|${e.scope}` === key);
  const words = new Map<string, { text: string; since: string | null }>();
  if (!entry) return { words, offersIdea: null };
  const repo = forTenant(ctx, db);
  const signupId = entry.scope === "brand" ? (entry.refs?.signupId ?? null) : null;
  const campaignId = ideaOf(entry.scope) ?? (signupId ? ((await repo.signups.getById(signupId).catch(() => null))?.campaignId ?? null) : null);
  const [tenant, campaign] = await Promise.all([
    getTenantById(ctx.tenantId, ...(db ? [db] : [])).catch(() => null),
    campaignId ? repo.campaigns.getById(campaignId).catch(() => null) : Promise.resolve(null),
  ]);
  const fill = campaign ? wordingNames(tenant, campaign) : { brand: names.brand, idea: placeName(entry.scope, names) };
  const match = entry.scope === "brand" ? OFFERS_MATCH : campaignId ? ideaMatch(campaignId) : null;
  if (match) {
    for (const v of new Set([entry.textVersion, entry.formVersion].filter(isVersionId))) {
      const w = await wordsOfVersion(ctx, v, match, db).catch(() => null);
      if (w) words.set(v, { text: fillWords(w.text, fill), since: w.since });
    }
  }
  return { words, offersIdea: signupId && campaign ? fill.idea : null };
}
