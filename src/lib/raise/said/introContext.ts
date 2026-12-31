import { getDomainWithoutSuffix } from "tldts";
import { readFieldList } from "@/lib/audience/fieldList";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { canUseRaiseKit } from "@/lib/raise/docs/adminApi";
import { listRaiseDocs } from "@/lib/raise/docs/store";
import { RAISE_DOC_LIMITS } from "@/lib/raise/docs/types";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import type { Contact, RaiseIntroDraft } from "@/lib/types/contact";
import { isBrandSkillsWritersEnabled } from "@/lib/brandSkills/flags";
import { isFollowUpDraftsEnabled, isRaiseIntroKeepEnabled, isRaiseMessageHistoryEnabled, isStaleIntrosEnabled } from "./flags";
import { canBeTheirFirm, fundNameOf } from "./theirFirm";
import { keptOf } from "./kept";
import { readMessages } from "./messages";
import { sentViews, type SentMessageView } from "./messageView";
import { introDecks, type IntroDeck } from "./introDecks";
import { numbersBehind, type NumbersBehind } from "./oldNumbersRead";
import { linkedInProfileUrl } from "./links";
import { typedAtFirm } from "./words";

/**
 * What the Intro panel on a person needs (RAISE_REASONS_ENABLED), read on the server for an admin:
 * how they can be reached (an email, a LinkedIn profile, or both), whether they came from a pasted
 * list or were added at a firm a tool found (the privacy line starts on: they never gave the brand
 * their details), their firm and Route in, the brand's investor decks with fund
 * copies first, and their Deck sent. With RAISE_INTRO_KEEP_ENABLED, also the intro being drafted to
 * them and the intros sent, newest first, and with RAISE_STALE_INTROS_ENABLED the numbers now on the
 * deck that draft was written from; with RAISE_MESSAGE_HISTORY_ENABLED, every message recorded
 * with I sent it, the oldest marked as their first. With RAISE_FOLLOWUP_DRAFTS_ENABLED, whether the
 * panel offers a follow-up once one is kept. Null for someone who isn't this brand's.
 */

export interface IntroContext {
  personId: string;
  firstName: string | null;
  email: string | null;
  profile: string | null;
  fromPaste: boolean;
  firm: string | null;
  routeIn: string | null;
  company: { id: string; name: string } | null;
  /** The company they're linked to when their Firm names another (then `company` is null), as Companies shows it and as a message names it: nothing it holds goes in an intro. */
  otherCompany: { shown: string; named: string } | null;
  decks: IntroDeck[];
  deckSent: string | null;
  /** Deck sent is on the list: I sent it can save. */
  setUp: boolean;
  /** They have a Stage: they are on the investor or funding board. */
  onBoard: boolean;
  /** An admin with the Raise kit and room for another deck. */
  canMakeDeck: boolean;
  /** Keeping intros is on: the panel saves the draft as the admin types. */
  keep: boolean;
  /** Messages to a person is on: every I sent it is kept, words or not. */
  history: boolean;
  /** Their history is whole: the oldest is their first message and the rest follow-ups. */
  complete: boolean;
  /** The draft kept for them (null when none, or keeping is off). */
  draft: Omit<RaiseIntroDraft, "made"> | null;
  /**
   * The numbers now on the deck the draft was written from (`from`, null when it can't be read), and on
   * the one the panel opens it beside when that is another (`beside`), such as their fund's own copy
   * (RAISE_STALE_INTROS_ENABLED). Null when the draft kept no numbers.
   */
  deckNow: NumbersBehind | null;
  /** The messages sent to them, newest first (none while keeping is off). */
  sent: SentMessageView[];
  /** Once a message to them is kept, the panel drafts a follow-up (RAISE_FOLLOWUP_DRAFTS_ENABLED): never for someone who passed or whose money is in. */
  followUps: boolean;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export async function introContext(ctx: TenantContext, personId: string, deps: { db?: FirestoreLike; granted?: (ctx: TenantContext) => Promise<boolean> } = {}): Promise<IntroContext | null> {
  const repo = forTenant(ctx, deps.db);
  const person = (await repo.contacts.getById(personId).catch(() => null)) as unknown as Record<string, unknown> | null;
  if (!person) return null;
  const [list, docs, granted] = await Promise.all([readFieldList(ctx, "person", deps.db), listRaiseDocs(ctx, deps), canUseRaiseKit(ctx, deps).catch(() => false)]);
  const rf = raiseFieldsOf(list.items);
  const values = (person.fields ?? {}) as Record<string, unknown>;
  const val = (preset: "raise.firm" | "raise.route_in" | "raise.deck_sent") => {
    const f = rf.byPreset[preset];
    return f ? str(values[f.key]) : null;
  };
  const firm = val("raise.firm");
  const companyId = str(person.companyId);
  const linked = companyId ? await repo.companies.getById(companyId).catch(() => null) : null;
  const company = linked && canBeTheirFirm(firm, linked) ? linked : null;
  const fundName = fundNameOf(firm, linked);
  const decks = introDecks(docs, fundName);
  const addedBy = person.addedBy as { via?: unknown; source?: unknown } | undefined;
  const keep = isRaiseIntroKeepEnabled();
  const history = isRaiseMessageHistoryEnabled();
  const kept = keep ? keptOf(person as Pick<Contact, "raiseIntro">) : { draft: null, sent: [] };
  const read = history ? await readMessages(ctx, personId, { db: deps.db, contact: person as Pick<Contact, "raiseIntro" | "raiseMessages"> }).catch(() => null) : null;
  const sent = read ? sentViews(read.messages, read.complete) : sentViews([...kept.sent].reverse(), false);
  // The draft's loop stamp stays on the server, and so do the numbers it was written from while the check is off,
  // and the skills it followed while writers follow none.
  const stale = isStaleIntrosEnabled();
  const draft = kept.draft ? (({ made: _made, numbersFrom, skills, ...d }) => ({ ...d, ...(stale && numbersFrom ? { numbersFrom } : {}), ...(isBrandSkillsWritersEnabled() && skills ? { skills } : {}) }))(kept.draft) : null;
  const role = rf.stage?.options.find((o) => o.optionId === values[rf.stage!.field.key])?.role;
  const from = draft?.numbersFrom;
  const deckNow = from ? await numbersBehind(ctx, from, decks, fundName, deps) : null;
  return {
    personId,
    firstName: str(person.firstName),
    email: str(person.email)?.includes("@") ? str(person.email) : null,
    profile: linkedInProfileUrl(person.linkedin),
    fromPaste: addedBy?.via === "paste" || typedAtFirm(addedBy),
    firm,
    routeIn: val("raise.route_in"),
    company: company && companyId ? { id: companyId, name: str(company.name) ?? firm ?? "" } : null,
    otherCompany: linked && !company ? { shown: str(linked.name) ?? linked.domain, named: str(linked.name) ?? getDomainWithoutSuffix(linked.domain) ?? "" } : null,
    decks,
    deckSent: val("raise.deck_sent"),
    setUp: !!rf.byPreset["raise.deck_sent"] && !!rf.stage,
    onBoard: !!rf.stage && !!str(values[rf.stage.field.key]),
    canMakeDeck: ctx.role === "admin" && granted && docs.length < RAISE_DOC_LIMITS.decks,
    keep,
    history,
    complete: read?.complete ?? false,
    draft,
    deckNow,
    sent,
    followUps: isFollowUpDraftsEnabled() && role !== "passed" && role !== "won",
  };
}
