import { RESERVED_EVENTS } from "@/lib/connect/protocol";
import { liveProductConnections } from "@/lib/insights/overview";
import { loadFunnel, type Funnel } from "@/lib/invites/funnel";
import { actionSince, countableEvents } from "@/lib/results/app";
import { forTenant } from "@/lib/tenant";
import { getTenantById } from "@/lib/tenant/registry";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Campaign, StepCounts } from "@/lib/types/campaign";
import type { Signup } from "@/lib/types/signup";
import { normalizeEmail } from "@/lib/waitlist/identifiers";
import { offerOf } from "./offer";
import { earlierTimesLine, ELSEWHERE_UNREAD, firstToldLine, STOPPED_LINE } from "./signalWords";
import { countedElsewhere } from "./stepChoices";
import { actionKey, countsOf, yesStepOf } from "./stepCounts";
import { ideaDay } from "./words";

/**
 * How far people have got with an idea (IDEA_SIGNALS_ENABLED, Work task 87): its waitlist, then each
 * of its own steps, as somebody could count them by hand.
 *
 * A step counts people, and one person is one email address, however many accounts they have. Somebody
 * counts when the shop or app says they did the thing as often as the step asks, the latest time since
 * the idea was made. Staff the product leaves out and anyone deleted are left out. The people on the
 * waitlist are told apart by their address, and everyone else came another way. Where an address is
 * missing, on the list or in the shop, nobody is said to have come either way.
 *
 * A step that can't be counted says why, and is never a nought.
 */

/** Customers of one shop or app, or people who signed up from an invite, looked through for one idea. Past that we say we can't count them. */
export const CUSTOMERS_MAX = 10_000;
/** Sign-ups read to tell who is on the list. */
const JOINED_MAX = 10_000;

export type StepWhy =
  /** Nobody has said what it counts. */
  | "not_picked"
  /** The shop or app is disconnected, or never came back. */
  | "gone"
  /** It is now marked as a test copy. */
  | "test_copy"
  /** It has never sent this, so a nought would say something nobody knows. */
  | "never_sent"
  /** An app that never told us about anybody. */
  | "no_signups"
  /** An app that never said what finishing onboarding is, so nobody can be told to have done it. */
  | "no_onboarding"
  | "too_many"
  /** Our own records couldn't be read just now. */
  | "unread";

/** Why nobody can say who is from the list: more have joined than we look through, or somebody gave no address. */
export type ListWhy = "too_many" | "no_email";

export interface IdeaStepCount {
  id: string;
  label: string;
  counts: StepCounts | null;
  /** The action by its own name, and the shop or app it comes from. Null for a step that counts anything else. */
  action: { name: string; source: string } | null;
  isYes: boolean;
  /** Everyone who did it. Null when it can't be counted, with `why`. */
  people: number | null;
  /** How many of them are on the idea's list. Null when that can't be told, with `listWhy` beside a step that is counted. */
  fromList: number | null;
  listWhy: ListWhy | null;
  /** Only people from the list can be in it: those it invited into the app. */
  listOnly: boolean;
  why: StepWhy | null;
  /** The brand's other open ideas that count the same thing. */
  alsoIn: string[];
}

export interface IdeaProgress {
  funnel: Funnel;
  steps: IdeaStepCount[];
  /** The idea's yes beside the step that is it. Null while nobody has said what a yes is. `picked`: somebody said which step, or there is only one. */
  yes: { wanted: number; words: string; step: IdeaStepCount; picked: boolean } | null;
  /** The day counting starts: when the idea was made. */
  since: string;
  /** The invited people who signed up, as an app's steps count them: what Activated is a share of. Null when nothing counts them. */
  signedUp: number | null;
  /**
   * What somebody reading the numbers needs to know, in sentences: an action first sent after that day, a time
   * the brand was stopped, or times from before that day in a step that asks for twice or more.
   */
  notes: string[];
}

export interface ProgressDeps {
  db?: FirestoreLike;
  /** The people on the list, when the caller has read them: everyone but the deleted. */
  joined?: { signups: ReadonlyArray<Pick<Signup, "email">>; truncated: boolean };
}

/** What one product user did, as far as a step needs it. */
interface Customer {
  who: string;
  email: string | null;
  done: Record<string, { count: number; firstAt: string; lastAt: string }>;
}

/** What tells one person from another: their address, or the account alone when it has none. */
const addressOf = (r: { emailNormalized?: string | null }) => (r.emailNormalized ? normalizeEmail(r.emailNormalized) : null);
const ACCOUNT = ["emailNormalized", "status", "excluded", "milestones"] as const;

/** Reads for many people, a part at a time. */
async function inParts<T, R>(items: readonly T[], size: number, read: (part: T[]) => Promise<R[]>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await read(items.slice(i, i + size))));
  return out;
}

/** Every account one shop or app has for these addresses, however long it has been quiet. */
function accountsOf(ctx: TenantContext, connectionId: string, addresses: readonly string[], db?: FirestoreLike) {
  const { productUsers } = forTenant(ctx, db);
  return inParts([...new Set(addresses)], 300, async (some) => {
    const parts = Array.from({ length: Math.ceil(some.length / 30) }, (_, i) => some.slice(i * 30, i * 30 + 30));
    return (await Promise.all(parts.map((part) => productUsers.findFields(ACCOUNT, { where: [["connectionId", "==", connectionId], ["emailNormalized", "in", part]] })))).flat();
  });
}

/**
 * Everyone the shop or app has told us about since a moment, or null when there are too many to look
 * through. Somebody who did one of these actions has all their accounts read, as one that has been quiet
 * since before then is still theirs: what they did there counts too, and so does being left out there.
 */
async function customersSince(ctx: TenantContext, connectionId: string, events: readonly string[], since: string, db?: FirestoreLike): Promise<Customer[] | null> {
  const seen = await forTenant(ctx, db).productUsers.findFields(ACCOUNT, {
    where: [["connectionId", "==", connectionId], ["lastSeenAt", ">=", since]],
    orderBy: [["lastSeenAt", "desc"]],
    limit: CUSTOMERS_MAX + 1,
  });
  if (seen.length > CUSTOMERS_MAX) return null;
  const theirs = await accountsOf(ctx, connectionId, seen.flatMap((r) => (r.emailNormalized && events.some((e) => Object.hasOwn(r.milestones ?? {}, e)) ? [r.emailNormalized] : [])), db);
  const rows = [...new Map([...seen, ...theirs].map((r) => [r.id, r])).values()];
  // Somebody left out on one of their accounts is left out on all of them.
  const out = new Set(rows.filter((r) => r.excluded).map((r) => addressOf(r) ?? r.id));
  return rows.flatMap((r) => {
    const who = addressOf(r) ?? r.id;
    return r.status === "deleted" || out.has(who) ? [] : [{ who, email: addressOf(r), done: r.milestones ?? {} }];
  });
}

/** The people who did an action as often as a step asks, the latest time since the idea was made. `before`: the first was before it. */
export function peopleWho(customers: readonly Customer[], event: string, times: number, since: string): Array<{ who: string; email: string | null; before: boolean }> {
  const people = new Map<string, { email: string | null; count: number; before: boolean; lastAt: string }>();
  for (const c of customers) {
    const done = Object.hasOwn(c.done, event) ? c.done[event]! : null;
    if (!done) continue;
    const p = people.get(c.who) ?? { email: c.email, count: 0, before: false, lastAt: "" };
    people.set(c.who, { email: p.email, count: p.count + done.count, before: p.before || done.firstAt < since, lastAt: done.lastAt > p.lastAt ? done.lastAt : p.lastAt });
  }
  return [...people].flatMap(([who, p]) => (p.count >= times && p.lastAt >= since ? [{ who, email: p.email, before: p.before }] : []));
}

/**
 * The invited people who got as far as signing up, each once, and whether they became active, or null when
 * there are too many to look through. Without staff the app leaves out on any account they have, and anyone
 * deleted, whose invite no longer says who they were.
 */
async function invitedSignedUp(ctx: TenantContext, campaignId: string, db?: FirestoreLike): Promise<Array<{ activated: boolean }> | null> {
  const { invites, productUsers } = forTenant(ctx, db);
  const rows = await invites.findFields(["productUserId", "activated"], { where: [["campaignId", "==", campaignId], ["signedUp", "==", true]], limit: CUSTOMERS_MAX + 1 });
  if (rows.length > CUSTOMERS_MAX) return null;
  const joined = await inParts(rows.filter((r) => r.productUserId), 50, async (part) => {
    const users = await Promise.all(part.map((r) => productUsers.getById(r.productUserId!)));
    return part.flatMap((r, i) => (users[i] && users[i]!.status !== "deleted" ? [{ user: users[i]!, activated: r.activated }] : []));
  });
  const who = (connectionId: string, r: { id: string; emailNormalized?: string | null }) => `${connectionId}|${addressOf(r) ?? r.id}`;
  const out = new Set<string>();
  for (const app of new Set(joined.map((j) => j.user.connectionId))) {
    const theirs = joined.flatMap(({ user }) => (user.connectionId === app ? [user] : []));
    const all = [...theirs, ...(await accountsOf(ctx, app, theirs.flatMap((u) => u.emailNormalized ?? []), db))];
    for (const u of all) if (u.excluded) out.add(who(app, u));
  }
  const people = new Map<string, { activated: boolean }>();
  for (const { user, activated } of joined) {
    const person = who(user.connectionId, user);
    if (!out.has(person)) people.set(person, { activated: activated || !!people.get(person)?.activated });
  }
  return [...people.values()];
}

/** A page read again within the minute shows the same count: a busy shop has thousands of customers to look through. */
const KEEP_MS = 60_000;
const KEEP_MAX = 100;
const kept = new Map<string, { at: number; progress: Promise<IdeaProgress | null> }>();

/** The same, kept for a minute in this process. New steps, or somebody new on the list, count afresh. */
export function ideaProgress(ctx: TenantContext, campaign: Campaign, deps: ProgressDeps = {}, nowMs = Date.now()): Promise<IdeaProgress | null> {
  const offer = offerOf(campaign);
  const key = JSON.stringify([ctx.tenantId, campaign.id, campaign.createdAt, offer?.run, offer?.yes, offer?.then, deps.joined?.signups.length]);
  const had = kept.get(key);
  if (had && nowMs - had.at < KEEP_MS) return had.progress;
  const progress = loadIdeaProgress(ctx, campaign, deps);
  kept.delete(key);
  kept.set(key, { at: nowMs, progress });
  if (kept.size > KEEP_MAX) kept.delete(kept.keys().next().value!);
  // What couldn't be read is tried again the next time.
  const forget = () => void (kept.get(key)?.progress === progress && kept.delete(key));
  progress.then((p) => p && (p.steps.some((s) => s.why === "unread") || p.notes.includes(ELSEWHERE_UNREAD)) && forget(), forget);
  return progress;
}

/** Every step of an idea counted, with its waitlist and its yes. Null when it has no steps, so nothing changes for it. */
export async function loadIdeaProgress(ctx: TenantContext, campaign: Campaign, deps: ProgressDeps = {}): Promise<IdeaProgress | null> {
  const offer = offerOf(campaign);
  const steps = offer?.then ?? [];
  if (!offer || !steps.length) return null;
  const { db } = deps;
  const repos = forTenant(ctx, db);
  const made = new Date(campaign.createdAt);
  const since = Number.isNaN(made.getTime()) ? "" : made.toISOString();
  const yes = yesStepOf(offer);
  const picked = steps.map((s) => countsOf(s, offer.run));
  const events = picked.flatMap((c) => (c?.kind === "event" ? [c] : []));

  const unread = (what: string) => (err: unknown) => {
    console.warn(`[ideas] an idea's ${what} couldn't be read:`, err instanceof Error ? err.message : err);
    return "unread" as const;
  };
  const invites = picked.some((c) => c?.kind === "app");
  const [funnel, invited, waves, brand, products, list, elsewhere] = await Promise.all([
    loadFunnel(ctx, { campaignId: campaign.id }, db),
    invites ? invitedSignedUp(ctx, campaign.id, db).catch(unread("invites")) : null,
    invites ? repos.inviteWaves.findFields(["connectionId", "status"], { where: [["campaignId", "==", campaign.id]], limit: 500 }).catch(unread("invites")) : [],
    events.length ? getTenantById(ctx.tenantId, db).catch(unread("brand")) : null,
    events.length || invites ? repos.productConnections.find({ limit: 100 }).catch(unread("shops and apps")) : [],
    events.length ? emailsOnList(ctx, campaign.id, deps).catch(unread("list")) : null,
    events.length ? countedElsewhere(ctx, campaign.id, db).catch(unread("neighbours")) : new Map<string, string[]>(),
  ]);

  // Two steps on one shop, as Ordered and Ordered again are, read its customers once.
  const read = new Map<string, Promise<Customer[] | null | "unread">>();
  const customersOf = (connectionId: string) => {
    const known = read.get(connectionId);
    if (known) return known;
    const actions = events.flatMap((c) => (c.connectionId === connectionId ? [c.event] : []));
    const fresh = customersSince(ctx, connectionId, actions, since, db).catch(unread("customers"));
    read.set(connectionId, fresh);
    return fresh;
  };

  /** Why the app people were invited into can't say who got this far. Null when it can, and when nobody was invited: of nobody, none is a real nought. */
  async function appCant(stage: "signedUp" | "activated", people: number): Promise<StepWhy | null> {
    if (!funnel.invited) return null;
    if (products === "unread" || waves === "unread") return "unread";
    const into = new Set(waves.flatMap((w) => (w.status === "draft" ? [] : [w.connectionId])));
    if (!into.size) return null;
    const apps = products.filter((p) => into.has(p.id) && p.status !== "revoked");
    if (!apps.length) return "gone";
    if (people) return null;
    const told = await Promise.all(apps.map((p) => repos.productUsers.findFields(["status"], { where: [["connectionId", "==", p.id]], limit: 1 }))).catch(unread("customers"));
    if (told === "unread") return told;
    if (!told.some((t) => t.length)) return "no_signups";
    if (stage === "signedUp") return null;
    // Nobody can finish onboarding in an app that never said what its steps are, or that somebody had.
    const says = await Promise.all(apps.map(async (p) => !!p.catalog?.onboardingSteps?.length || !!(await actionSince(ctx, p, RESERVED_EVENTS.onboardingCompleted, db)))).catch(unread("onboarding"));
    return says === "unread" ? says : says.some(Boolean) ? null : "no_onboarding";
  }

  const notes = new Set<string>(elsewhere === "unread" ? [ELSEWHERE_UNREAD] : []);
  async function count(label: string, counts: StepCounts | null): Promise<Pick<IdeaStepCount, "action" | "people" | "fromList" | "listWhy" | "listOnly" | "why">> {
    const none = (why: StepWhy, action: IdeaStepCount["action"] = null) => ({ action, people: null, fromList: null, listWhy: null, listOnly: false, why });
    if (!counts) return none("not_picked");
    if (counts.kind === "app") {
      if (invited === "unread") return none("unread");
      if (!invited) return none("too_many");
      const people = counts.stage === "signedUp" ? invited.length : invited.filter((i) => i.activated).length;
      const cant = await appCant(counts.stage, people);
      if (cant) return none(cant);
      return { action: null, people, fromList: people, listWhy: null, listOnly: true, why: null };
    }
    if (products === "unread" || list === "unread" || brand === "unread") return none("unread");
    const product = products.find((p) => p.id === counts.connectionId);
    if (!product) return none("gone");
    const action = { name: countableEvents(product).get(counts.event) ?? counts.event, source: product.name };
    if (product.status === "revoked") return none("gone", action);
    if (!liveProductConnections([product]).length) return none("test_copy", action);
    const customers = await customersOf(product.id);
    if (customers === "unread") return none("unread", action);
    if (!customers) return none("too_many", action);
    const did = peopleWho(customers, counts.event, counts.times, since);
    // None is a real nought only once the shop has sent this for somebody, whoever they are and whenever it was.
    const began = await actionSince(ctx, product, counts.event, db).catch(unread("events"));
    if (began === "unread") return none("unread", action);
    const first = customers.flatMap((c) => (Object.hasOwn(c.done, counts.event) ? [c.done[counts.event]!.firstAt] : [])).sort()[0];
    if (!began && first === undefined) return none("never_sent", action);
    // We can't tell its first ever from the first we were told of, so the card says when that was.
    if (began && began.slice(0, 10) > since.slice(0, 10) && !(first !== undefined && first < since)) notes.add(firstToldLine(action, ideaDay(began)));
    if (counts.times > 1 && did.some((p) => p.before)) notes.add(earlierTimesLine(label));
    if (brand?.stops?.some((s) => s.to > since)) notes.add(STOPPED_LINE);
    // Of nobody, or with nobody on the list, nobody is from it. Of anyone else it takes an address on both sides.
    const listWhy = !did.length ? null : typeof list === "string" ? list : list?.size && did.some((p) => !p.email) ? "no_email" : null;
    const fromList = listWhy ? null : did.filter((p) => p.email && list instanceof Set && list.has(p.email)).length;
    return { action, people: did.length, fromList, listWhy, listOnly: false, why: null };
  }

  const counted = await Promise.all(
    steps.map(async (s, i): Promise<IdeaStepCount> => ({
      id: s.id,
      label: s.label,
      counts: picked[i]!,
      ...(await count(s.label, picked[i]!)),
      isYes: s.id === yes?.id,
      alsoIn: elsewhere === "unread" ? [] : (elsewhere.get(actionKey(picked[i]!) ?? "") ?? []),
    })),
  );
  const yesStep = counted.find((s) => s.isYes);
  return { funnel, steps: counted, yes: offer.yes && yesStep ? { wanted: offer.yes.count, words: offer.yes.words, step: yesStep, picked: steps.length === 1 || offer.yes.step === yesStep.id } : null, since, signedUp: Array.isArray(invited) ? invited.length : null, notes: [...notes] };
}

/** The addresses on an idea's list, or why they can't tell who is on it. */
async function emailsOnList(ctx: TenantContext, campaignId: string, deps: ProgressDeps): Promise<Set<string> | ListWhy> {
  const joined = deps.joined ?? (await readJoined(ctx, campaignId, deps.db));
  if (joined.truncated) return "too_many";
  // Somebody who joined by phone may well be among the customers, and nothing would say so.
  return joined.signups.some((s) => !s.email) ? "no_email" : new Set(joined.signups.map((s) => normalizeEmail(s.email!)));
}

async function readJoined(ctx: TenantContext, campaignId: string, db?: FirestoreLike) {
  const rows = await forTenant(ctx, db).signups.findFields(["email", "status"], { where: [["campaignId", "==", campaignId]], limit: JOINED_MAX + 1 });
  return { signups: rows.filter((s) => s.status !== "deleted"), truncated: rows.length > JOINED_MAX };
}
