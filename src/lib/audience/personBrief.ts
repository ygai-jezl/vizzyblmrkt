import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { identityScrubber } from "./identityScrubber";
import { loadPersonRecord, type PersonRecord } from "./personRecord";
import { reachText, stageText } from "./personStage";
import { isOneViewEnabled } from "./flags";
import { loadWholePerson } from "./wholePerson";
import { forTenant } from "@/lib/tenant";
import { isConsentCheckEnabled, isConsentRecordEnabled, isConsentWordingEnabled } from "@/lib/consent/flags";
import { consentNames } from "@/lib/consent/load";
import { consentCard, proofSummary } from "@/lib/consent/view";
import { limitedSentence, WHY_SENTENCE } from "@/lib/consent/words";
import { decideWith, readConsentInputs } from "@/lib/email/consentCheck";
import { personIdForProductUser } from "@/lib/ontology/personRef";
import { readRecord } from "@/lib/ontology/consent";

/**
 * What Vizzy may know about ONE person: their situation, not who they are.
 *
 * It is the person's page with the identity taken out. There is no name, no email
 * address and none of the product's own ids, here or in anything derived from
 * them: a subject line is given as the email's name in its journey (the rendered
 * one can greet them by name), a clicked link as its path without anything that
 * looks like an id, and traits only when the product's catalog declares them.
 * Then EVERY string in the brief — a fact, a brand's name, a reason, a journey's
 * name, a plan — goes through `identityScrubber`, so nothing relies on a field
 * being "safe".
 *
 * What is here is still personal data, pseudonymised: behaviour tied to one
 * person under our id for them, and a brand's name can point at its owner. So it
 * is read only for the operator who is looking at that person, through the signed
 * chat token, and every read is logged by id. We keep no copy of a brief, but the
 * chat it is read into does: a tool's result is part of that conversation's
 * session, which is held by the agent's runtime (in its own region) for as long
 * as the session lasts, and erasing the person does not reach into it.
 */

export interface PersonBrief {
  /** Our id for their product user: what the person tools take. Not the product's own id for them. */
  productUserId: string;
  /** The same id under its old name, sent until every Vizzy reads `productUserId` (piece B). */
  personId: string;
  product: string;
  /** A Sandbox's test user: made-up data. */
  testUser: boolean;
  /** Every day in the brief is a day on the person's own calendar (`timezone`; UTC when the product sent none). */
  today: string;
  timezone: string | null;
  signedUp: string;
  /** When they last used the product; null = the product doesn't say. */
  lastActive: string | null;
  stage: { summary: string; kind: string; stepsDone: number; stepsTotal: number; nextStep: string | null; daysOnStep: number | null; quietDays: number | null };
  /**
   * Whether their product's emails can reach them. Without F2's check, what sends do today (reach,
   * consent basis and opt-outs). With it (CONSENT_CHECK_ENABLED) the consent record's answer, as
   * every send asks it: `why` is the record's reason, and `proof` sums up the change behind the
   * answer (purpose, place, how and the day; never the words they saw or an address).
   */
  canEmail: {
    can: "yes" | "limited" | "no";
    marketing: boolean;
    why: string | null;
    /** With F3's words on (CONSENT_WORDING_ENABLED), `version`: the version of the words they agreed to, never the words. */
    proof?: { purpose: string; place: string; how: string; on: string; version?: string } | null;
  };
  /**
   * The consent record (CONSENT_RECORD_ENABLED), as history: each place with something recorded,
   * its purpose, place, last change, how and the day, never the words they saw or an address.
   * Absent while it is off.
   */
  consent?: ConsentSummary[];
  onboarding: Array<{ step: string; done: boolean; doneOn: string | null }>;
  /** What they have several of (brands, workspaces…), as the product named them. */
  has: Array<{ kind: string; name: string | null; stepsDone: number; stepsTotal: number; facts: Array<{ label: string; value: string }> }>;
  facts: Array<{ label: string; value: string }>;
  traits: Array<{ label: string; value: string }>;
  /** `tracked`: how many of the sent emails could show an open; `trackedClicks`: a click. Only those can be said to be unopened or unclicked. */
  emails: { sent: number; opened: number; clicked: number; tracked: number; trackedClicks: number };
  journeys: Array<{
    journeyId: string;
    name: string;
    status: "active" | "completed" | "exited";
    mode: "test" | "shadow" | "live";
    entered: string;
    ended: string | null;
    /** Why it stopped, or what it's held by, in plain words. */
    stopped: string | null;
    held: string | null;
    sent: Array<{
      email: string;
      on: string;
      /** Null when that email couldn't tell us (tracking was off). */
      opened: boolean | null;
      clicked: boolean | null;
      clickedPath: string | null;
      /** `ai`: the reviewed AI line went out. `standard`: the standard wording did. Null: the email has no AI line. */
      wording: "ai" | "standard" | null;
      aiLine: string | null;
      note: string | null;
    }>;
    /**
     * What the sender does next, on the state the product last sent: it can change when they do
     * something. Empty while the entry is `held` by how things stand (nothing goes out until
     * that changes), and when it stops at its next run.
     */
    ahead: Array<{ email: string; on: string; willSend: boolean; why: string | null; hasAiLine: boolean }>;
    /** What comes after the emails ahead: "finishes", "stops: <why>", or "stops at its next run: <why>". Null when it's further off than we look. */
    then: string | null;
  }>;
  /** AI lines for this person waiting for staff in Approvals. */
  approvalsWaiting: number;
  /**
   * With the one view (AUDIENCE_ONE_VIEW_ENABLED), read from their whole person's page: the
   * launches they joined, and the other products they use (the brief is about the one they
   * used most recently).
   */
  launches?: Array<{
    launch: string;
    status: "confirmed" | "not_confirmed" | "offboarded";
    joined: string | null;
    via: "form" | "site";
    referrals: number;
    invite: string | null;
    waitlistJourney: string | null;
  }>;
  alsoUses?: string[];
  /**
   * Their plan, while plans are on: the one staff approved (it steers their AI line) and the
   * draft still waiting for a decision. Absent while plans are off.
   */
  plan?: { inForce: PlanView | null; draft: PlanView | null };
}

type PlanView = { goal: string; angle: string; next: string[]; reviewOn: string | null; writtenBy: "agent" | "human" };

/** Days as the person's own calendar has them (the timezone their product sent; UTC without one). */
function daysIn(timeZone: string | null): (iso: string | number | null | undefined) => string | null {
  let local: Intl.DateTimeFormat | null = null;
  try {
    local = timeZone ? new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }) : null;
  } catch {
    local = null;
  }
  return (iso) => {
    const ms = typeof iso === "number" ? iso : iso ? Date.parse(iso) : NaN;
    if (!Number.isFinite(ms)) return null;
    return local ? local.format(new Date(ms)) : new Date(ms).toISOString().slice(0, 10);
  };
}

/**
 * A clicked link as a path Vizzy can read: no query or fragment (they can carry ids and
 * addresses), and any part of the path that looks like an id rather than a page is left out.
 */
function pathOf(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const path = u.pathname
      .split("/")
      .map((part) => (/\d/.test(part) || part.length > 24 ? ":id" : part))
      .join("/");
    return `${u.host}${path}`.slice(0, 120);
  } catch {
    return null;
  }
}

/** Fields that are ours alone: ids we made, dates, and fixed words the agent's prompt names. */
const OURS = new Set(["productUserId", "personId", "journeyId", "today", "signedUp", "lastActive", "timezone", "kind", "status", "mode", "wording", "on", "entered", "ended", "doneOn", "reviewOn", "can", "writtenBy", "joined", "via", "invite"]);

/** Every other string in the brief goes through the scrubber, whoever wrote it: nothing relies on a field being "safe". */
function scrubAll<T>(value: T, scrub: (s: string) => string, key = ""): T {
  if (typeof value === "string") return (OURS.has(key) ? value : scrub(value)) as T;
  if (Array.isArray(value)) return value.map((v) => scrubAll(v, scrub, key)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubAll(v, scrub, k)])) as T;
  return value;
}

export function personBrief(p: PersonRecord, nowMs: number): PersonBrief {
  const scrub = identityScrubber({ name: p.name, email: p.email, userId: p.externalUserId, otherIds: p.entities.map((e) => e.id) });
  const reach = reachText(p.reach, p.categoryLabels);
  const date = daysIn(p.timezone);
  const brief: PersonBrief = {
    productUserId: p.id,
    personId: p.id,
    product: p.product,
    testUser: p.sandbox,
    today: date(nowMs) ?? "",
    timezone: p.timezone,
    signedUp: date(p.signedUpAt) ?? "",
    lastActive: date(p.lastActiveAt),
    stage: {
      summary: stageText(p.stage),
      kind: p.stage.kind,
      stepsDone: p.stage.done,
      stepsTotal: p.stage.total,
      nextStep: p.stage.nextStep,
      daysOnStep: p.stage.daysOnStep,
      quietDays: p.stage.quietDays,
    },
    canEmail: { can: p.reach.can, marketing: p.reach.marketing, why: reach.why },
    onboarding: p.steps.map((s) => ({ step: s.label, done: s.done, doneOn: date(s.doneAt) })),
    has: p.entities.map((e) => ({
      kind: e.kind,
      name: e.name,
      stepsDone: e.done,
      stepsTotal: e.total,
      facts: e.facts.map(factView),
    })),
    facts: p.facts.map(factView),
    // Scrubbed before it's cut short: half a name is still a name.
    traits: p.traits.filter((t) => t.declared).map((t) => ({ label: t.label, value: scrub(t.value).slice(0, 80) })),
    emails: p.emailCounts,
    journeys: p.journeys.map((j) => {
      const mine = p.emails.filter((e) => e.enrolmentId === j.enrolmentId);
      const ahead = j.steps.filter((s) => s.kind === "next" || s.kind === "later" || s.kind === "would_skip");
      return {
        journeyId: j.journeyId,
        name: j.name,
        status: j.status,
        mode: j.mode,
        entered: date(j.enteredAt) ?? "",
        ended: date(j.endedAt),
        stopped: j.stopped,
        held: j.waiting?.why ?? null,
        // Oldest first, as they got them. The name of the email in its journey, never the rendered subject.
        sent: [...mine].reverse().map((e) => ({
          email: e.label,
          on: date(e.at) ?? "",
          opened: e.status === "skipped" ? null : e.tracked.opens || e.clickedAt ? Boolean(e.openedAt || e.clickedAt) : null,
          clicked: e.status === "skipped" ? null : e.tracked.clicks ? Boolean(e.clickedAt) : null,
          clickedPath: pathOf(e.clickUrl),
          wording: e.version === "ai" ? "ai" : e.version === "fallback" ? "standard" : null,
          aiLine: e.line,
          note: e.note,
        })),
        ahead: ahead.map((s) => ({ email: s.label, on: date(s.at) ?? "", willSend: s.kind !== "would_skip", why: s.reason, hasAiLine: s.personalised })),
        then: j.then ? `${j.then.kind}${j.then.atNextRun ? " at its next run" : ""}${j.then.why ? `: ${j.then.why}` : ""}` : null,
      };
    }),
    approvalsWaiting: p.approvals,
    ...(p.plan ? { plan: { inForce: planView(p.plan.approved), draft: planView(p.plan.draft) } } : {}),
  };
  return scrubAll(brief, scrub);
}

/** A date as a plain day, not in words: a person called May or August would lose the month to the scrubber. */
const factView = (f: PersonRecord["facts"][number] | PersonRecord["entities"][number]["facts"][number]) => ({ label: f.label, value: f.day ?? f.value });

function planView(plan: NonNullable<PersonRecord["plan"]>["draft" | "approved"]): PlanView | null {
  return plan ? { goal: plan.goal, angle: plan.angle, next: plan.next, reviewOn: plan.reviewOn, writtenBy: plan.by } : null;
}

export async function loadPersonBrief(
  ctx: TenantContext,
  personId: string,
  deps: { db?: FirestoreLike; nowMs?: number } = {},
): Promise<{ found: true; brief: PersonBrief } | { found: false; erased: boolean; onlyLaunches?: boolean }> {
  const nowMs = deps.nowMs ?? Date.now();
  const read = personId.startsWith("ct_") ? await loadWholeBrief(ctx, personId, { db: deps.db, nowMs }) : await loadProductBrief(ctx, personId, { db: deps.db, nowMs });
  if (!read.found || !isConsentRecordEnabled()) return read.found ? { found: true, brief: read.brief } : read;
  const brief = await withConsentRecord(ctx, read.brief, read.whole ?? null, read.scrub, deps.db).catch(() => read.brief);
  return { found: true, brief };
}

type BriefRead =
  | { found: true; brief: PersonBrief; whole?: string | null; scrub: (s: string) => string }
  | { found: false; erased: boolean; onlyLaunches?: boolean };

async function loadProductBrief(ctx: TenantContext, personId: string, deps: { db?: FirestoreLike; nowMs: number }): Promise<BriefRead> {
  const r = await loadPersonRecord(ctx, personId, deps);
  if (!r.found) return { found: false, erased: Boolean(r.erasedAt) };
  return { found: true, brief: personBrief(r.person, deps.nowMs), scrub: identityScrubber({ name: r.person.name, email: r.person.email, userId: r.person.externalUserId }) };
}

/** One place on the consent record, as Vizzy reads it. */
export interface ConsentSummary {
  purpose: string;
  place: string;
  state: string;
  how: string;
  /** The day it last changed, as a plain date. */
  on: string | null;
  /** With F3's words on (CONSENT_WORDING_ENABLED): the version of the words an agreement kept, never the words. */
  version?: string;
}

/**
 * The consent record in the brief (CONSENT_RECORD_ENABLED), as its own field: each recorded place
 * summed up, as the person page's card says it. canEmail stays what sends do today until F2's check
 * is on (CONSENT_CHECK_ENABLED); then it is the record's answer for this product, as its journeys
 * ask it: marketing class emails, then service emails, with why and the proof behind the answer.
 * Their person record is the whole person's, or the product user's person. Scrubbed like the rest;
 * never the words they saw or an address.
 */
async function withConsentRecord(ctx: TenantContext, brief: PersonBrief, whole: string | null, scrub: (s: string) => string, db?: FirestoreLike): Promise<PersonBrief> {
  const repo = forTenant(ctx, db);
  const user = await repo.productUsers.getById(brief.productUserId);
  const connection = user ? await repo.productConnections.getById(user.connectionId) : null;
  const personId = whole ?? (user ? personIdForProductUser(ctx.tenantId, user, connection) : null);
  const contact = personId ? await repo.contacts.getById(personId) : null;
  if (!contact) return brief;
  const names = await consentNames(ctx, contact.consents, {}, db);
  const card = consentCard({
    record: contact.consents,
    names,
    launches: (contact.campaigns ?? []).filter((l) => l.status !== "deleted").map((l) => ({ campaignId: l.campaignId, status: l.status })),
    products: (contact.products ?? []).map((p) => p.connectionId),
  });
  // F3: an agreement names the version of the words it kept (looked up by version, never the words).
  const wording = isConsentWordingEnabled();
  const versions = wording ? new Map(readRecord(contact.consents).entries.map((e) => [`${e.purpose}|${e.scope}`, e.textVersion])) : null;
  const record: ConsentSummary[] = card.rows
    .filter((r) => r.proof)
    .map((r) => {
      const version = r.tone === "green" ? versions?.get(r.key) : null;
      return { purpose: r.purpose, place: r.place, state: r.state, how: r.how, on: r.at ? r.at.slice(0, 10) : null, ...(version ? { version } : {}) };
    });
  const withRecord = { ...brief, consent: scrubAll(record, scrub) };
  const address = contact.email ?? user?.email ?? null;
  if (!isConsentCheckEnabled() || !user || !address) return withRecord;
  // The record's answer for this product, from the same read a send makes.
  const [inputs] = await readConsentInputs(ctx, [{ email: address }], { db });
  if (!inputs) return withRecord;
  const scope = `product:${user.connectionId}` as const;
  const marketing = decideWith(inputs, { purpose: "product_email", scope, marketingClass: true, productAllows: brief.canEmail.marketing });
  const service = decideWith(inputs, { purpose: "product_email", scope, service: true, productAllows: user.subscribed !== false });
  const answer = marketing.ok ? marketing : service.ok ? marketing : service;
  const can = marketing.ok ? "yes" : service.ok ? "limited" : "no";
  const proof = proofSummary(inputs, answer.proof, names, { version: wording });
  return {
    ...withRecord,
    canEmail: {
      can,
      marketing: marketing.ok,
      why: answer.ok || !answer.why ? null : scrub(can === "limited" ? limitedSentence(answer.why) : WHY_SENTENCE[answer.why]),
      proof: proof ? scrubAll(proof, scrub) : null,
    },
  };
}

const LAUNCH_STATUS = { verified_active: "confirmed", unverified: "not_confirmed", offboarded: "offboarded" } as const;

/**
 * A whole person's brief: the brief of the product they used most recently, with the
 * launches they joined and the other products they use, all scrubbed the same way.
 * Someone who only joined launches has no product situation to read.
 */
async function loadWholeBrief(ctx: TenantContext, personId: string, deps: { db?: FirestoreLike; nowMs: number }): Promise<BriefRead> {
  if (!isOneViewEnabled()) return { found: false, erased: false };
  const whole = await loadWholePerson(ctx, personId, deps.db);
  if (!whole) return { found: false, erased: false };
  const at = (p: { lastActiveAt?: string | null; signedUpAt?: string | null }) => p.lastActiveAt ?? p.signedUpAt ?? "";
  const product = [...whole.products].sort((a, b) => at(b).localeCompare(at(a)))[0];
  if (!product) return { found: false, erased: false, onlyLaunches: true };
  const r = await loadPersonRecord(ctx, product.productUserId, deps);
  if (!r.found) return { found: false, erased: Boolean(r.erasedAt) };
  const brief = personBrief(r.person, deps.nowMs);
  const scrub = identityScrubber({ name: whole.name ?? r.person.name, email: whole.email ?? r.person.email, userId: r.person.externalUserId });
  const date = daysIn(r.person.timezone);
  const extra = {
    launches: whole.launches.map((l) => ({
      launch: l.name,
      status: LAUNCH_STATUS[l.status as keyof typeof LAUNCH_STATUS] ?? "not_confirmed",
      joined: date(l.joinedAt),
      via: l.via,
      referrals: l.referrals,
      invite: l.invite,
      waitlistJourney: l.journey ? `${l.journey.status}, ${l.journey.sent} sent` : null,
    })),
    alsoUses: whole.products.filter((p) => p.productUserId !== product.productUserId).map((p) => p.name),
  };
  return { found: true, brief: { ...brief, ...scrubAll(extra, (s: string) => scrub(s)) }, whole: personId, scrub };
}
