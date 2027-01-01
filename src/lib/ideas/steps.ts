import { liveProductConnections } from "@/lib/insights/overview";
import { loadFunnel, type Funnel } from "@/lib/invites/funnel";
import { actionSince } from "@/lib/results/count";
import { countableEvents } from "@/lib/results/options";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Campaign, StepCounts } from "@/lib/types/campaign";
import type { Signup } from "@/lib/types/signup";
import { normalizeEmail } from "@/lib/waitlist/identifiers";
import { offerOf } from "./offer";
import { countedElsewhere } from "./stepChoices";
import { actionKey, countsOf, yesStepOf } from "./stepCounts";

/**
 * How far people have got with an idea (IDEA_SIGNALS_ENABLED, Work task 87): its waitlist, then each
 * of its own steps, as somebody could count them by hand.
 *
 * A step counts people, and one person is one email address, however many accounts they have. Somebody
 * counts when the shop or app says they did the thing as often as the step asks, the latest time since
 * the idea was made. Staff the product leaves out and anyone deleted are left out. The people on the
 * waitlist are told apart by their address, and everyone else came another way.
 *
 * A step that can't be counted says why, and is never a nought.
 */

/** Customers of one shop or app looked through for one idea. Past that we say we can't count them. */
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
  | "too_many"
  /** Our own records couldn't be read just now. */
  | "unread";

export interface IdeaStepCount {
  id: string;
  label: string;
  counts: StepCounts | null;
  /** The action by its own name, and the shop or app it comes from. Null for a step that counts anything else. */
  action: { name: string; source: string } | null;
  isYes: boolean;
  /** Everyone who did it. Null when it can't be counted, with `why`. */
  people: number | null;
  /** How many of them are on the idea's list. Null when that can't be told: more have joined than we look through. */
  fromList: number | null;
  /** Only people from the list can be in it: those it invited into the app. */
  listOnly: boolean;
  why: StepWhy | null;
  /** The brand's other open ideas that count the same thing. */
  alsoIn: string[];
}

export interface IdeaProgress {
  funnel: Funnel;
  steps: IdeaStepCount[];
  /** The idea's yes beside the step that is it. Null while nobody has said what a yes is. */
  yes: { wanted: number; words: string; step: IdeaStepCount } | null;
  /** The day counting starts: when the idea was made. */
  since: string;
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
  done: Record<string, { count: number; lastAt: string }>;
}

/** Everyone the shop or app has told us about since a moment, or null when there are too many to look through. */
async function customersSince(ctx: TenantContext, connectionId: string, since: string, db?: FirestoreLike): Promise<Customer[] | null> {
  const rows = await forTenant(ctx, db).productUsers.findFields(["emailNormalized", "status", "excluded", "milestones"], {
    where: [["connectionId", "==", connectionId], ["lastSeenAt", ">=", since]],
    orderBy: [["lastSeenAt", "desc"]],
    limit: CUSTOMERS_MAX + 1,
  });
  if (rows.length > CUSTOMERS_MAX) return null;
  const email = (r: (typeof rows)[number]) => (r.emailNormalized ? normalizeEmail(r.emailNormalized) : null);
  // Somebody left out on one of their accounts is left out on all of them.
  const out = new Set(rows.filter((r) => r.excluded).map((r) => email(r) ?? r.id));
  return rows.flatMap((r) => {
    const who = email(r) ?? r.id;
    return r.status === "deleted" || out.has(who) ? [] : [{ who, email: email(r), done: r.milestones ?? {} }];
  });
}

/** The people who did an action as often as a step asks, the latest time since the idea was made. */
export function peopleWho(customers: readonly Customer[], event: string, times: number, since: string): Array<{ who: string; email: string | null }> {
  const people = new Map<string, { email: string | null; count: number; lastAt: string }>();
  for (const c of customers) {
    const done = Object.hasOwn(c.done, event) ? c.done[event]! : null;
    if (!done) continue;
    const p = people.get(c.who) ?? { email: c.email, count: 0, lastAt: "" };
    people.set(c.who, { email: p.email, count: p.count + done.count, lastAt: done.lastAt > p.lastAt ? done.lastAt : p.lastAt });
  }
  return [...people].flatMap(([who, p]) => (p.count >= times && p.lastAt >= since ? [{ who, email: p.email }] : []));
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
  progress.then((p) => p?.steps.some((s) => s.why === "unread") && forget(), forget);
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
  const events = picked.filter((c) => c?.kind === "event");

  const unread = (what: string) => (err: unknown) => {
    console.warn(`[ideas] an idea's ${what} couldn't be read:`, err instanceof Error ? err.message : err);
    return "unread" as const;
  };
  const [funnel, products, list, elsewhere] = await Promise.all([
    loadFunnel(ctx, { campaignId: campaign.id }, db),
    events.length ? repos.productConnections.find({ limit: 100 }).catch(unread("shops and apps")) : [],
    events.length ? emailsOnList(ctx, campaign.id, deps).catch(unread("list")) : null,
    events.length ? countedElsewhere(ctx, campaign.id, db).catch(() => new Map<string, string[]>()) : new Map<string, string[]>(),
  ]);

  // Two steps on one shop, as Ordered and Ordered again are, read its customers once.
  const read = new Map<string, Promise<Customer[] | null | "unread">>();
  const customersOf = (connectionId: string) => {
    const known = read.get(connectionId);
    if (known) return known;
    const fresh = customersSince(ctx, connectionId, since, db).catch(unread("customers"));
    read.set(connectionId, fresh);
    return fresh;
  };

  async function count(counts: StepCounts | null): Promise<Pick<IdeaStepCount, "action" | "people" | "fromList" | "listOnly" | "why">> {
    const none = (why: StepWhy, action: IdeaStepCount["action"] = null) => ({ action, people: null, fromList: null, listOnly: false, why });
    if (!counts) return none("not_picked");
    if (counts.kind === "app") return { action: null, people: funnel[counts.stage], fromList: funnel[counts.stage], listOnly: true, why: null };
    if (products === "unread" || list === "unread") return none("unread");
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
    const sent = did.length > 0 || customers.some((c) => Object.hasOwn(c.done, counts.event)) || (await actionSince(ctx, product, counts.event, db).catch(() => "unknown"));
    if (!sent) return none("never_sent", action);
    return { action, people: did.length, fromList: list ? did.filter((p) => p.email && list.has(p.email)).length : null, listOnly: false, why: null };
  }

  const counted = await Promise.all(
    steps.map(async (s, i): Promise<IdeaStepCount> => ({
      id: s.id,
      label: s.label,
      counts: picked[i]!,
      ...(await count(picked[i]!)),
      isYes: s.id === yes?.id,
      alsoIn: elsewhere.get(actionKey(picked[i]!) ?? "") ?? [],
    })),
  );
  const yesStep = counted.find((s) => s.isYes);
  return { funnel, steps: counted, yes: offer.yes && yesStep ? { wanted: offer.yes.count, words: offer.yes.words, step: yesStep } : null, since };
}

/** The addresses on an idea's list, or null when more have joined than we look through. */
async function emailsOnList(ctx: TenantContext, campaignId: string, deps: ProgressDeps): Promise<Set<string> | null> {
  const joined = deps.joined ?? (await readJoined(ctx, campaignId, deps.db));
  return joined.truncated ? null : new Set(joined.signups.flatMap((s) => (s.email ? [normalizeEmail(s.email)] : [])));
}

async function readJoined(ctx: TenantContext, campaignId: string, db?: FirestoreLike) {
  const rows = await forTenant(ctx, db).signups.findFields(["email", "status"], { where: [["campaignId", "==", campaignId]], limit: JOINED_MAX + 1 });
  return { signups: rows.filter((s) => s.status !== "deleted"), truncated: rows.length > JOINED_MAX };
}
