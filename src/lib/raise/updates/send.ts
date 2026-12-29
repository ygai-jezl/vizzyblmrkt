import { createHash } from "node:crypto";
import { sendEmail } from "@/lib/email";
import { escapeHtml } from "@/lib/email/emailRender";
import { recordEmailEvent } from "@/lib/email/events";
import { journeyFooterValues, resolvePrivacyUrl, unsubscribeLinks } from "@/lib/email/footer";
import { enqueueEmailJob } from "@/lib/email/jobs";
import { resolveEmailStyle } from "@/lib/email/resolveEmailStyle";
import { inboxName, resolveFooterBrand, resolveSender } from "@/lib/email/sender";
import { sendMetadata } from "@/lib/email/sends";
import { isSuppressed } from "@/lib/email/suppression";
import { signupGate, type ShadowTally } from "@/lib/email/consentGate";
import { personIdForSignup } from "@/lib/ontology/personRef";
import { forTenant, getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { EmailJob } from "@/lib/types/emailJob";
import type { Tenant } from "@/lib/types/tenant";
import { updateChecks, type UpdateChecks } from "./checks";
import { isRaiseUpdatesEnabled } from "./flags";
import { findList, listPeople } from "./list";
import { comparisonsCurrent } from "./numbers";
import { renderUpdateEmail } from "./render";
import { lastSentOf, listAllUpdates, markSent, readUpdate, setQueued, type UpdateResult } from "./store";
import { RAISE_UPDATE_LIMITS as L, UNSUBSCRIBE_PLACEHOLDER, type RaiseUpdate, type Sent } from "./types";

/**
 * Sending an update (RAISE_UPDATES_ENABLED), admins only. Send checks it, and that each number's
 * comparison is still with the last update sent; then, in one transaction, freezes it: the email as
 * it goes (its numbers, words, style, footer and privacy policy), the From line, and the sign-up ids
 * of the people who have confirmed. Then one email job per frozen id (`raise_update:<update>:<id>`,
 * so a job is never queued twice). Each job checks the person again (still confirmed, never
 * unsubscribed, not suppressed; if not, it is done without sending) and sends the frozen email with
 * only their own unsubscribe link put in. A send stopped part way is finished by Finish sending,
 * which queues the frozen ids again: never anyone who confirmed after Send.
 */

export interface SendDeps {
  db?: FirestoreLike;
  now?: () => Date;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  send?: typeof sendEmail;
}

/** The brand's name as its emails give it. */
export const brandOf = (tenant: Tenant | null | undefined, list?: Campaign | null) => resolveFooterBrand(tenant, list ?? null);

export interface FromLine {
  /** As the page shows it and the update keeps it: "Acme <hello@acme.example>". */
  line: string;
  /** The name every email goes with (inboxName): the sender name, else the brand's, never the deployment's alone. */
  name: string;
  /** The brand's own address when its domain is verified; none for the deployment's own. */
  email?: string;
  replyTo?: string;
  verified: boolean;
}

/** The From line an update goes with: the brand's verified address, else the deployment's own, always with the brand's name. */
export function fromLine(tenant: Tenant | null | undefined, list: Campaign | null): FromLine {
  const s = resolveSender(tenant, list);
  const brand = s.fromName || brandOf(tenant, list);
  const name = inboxName(tenant, { fromEmail: s.fromEmail, fromName: brand }) ?? brand;
  const env = (process.env.EMAIL_FROM ?? "").match(/<([^>]+)>/)?.[1] ?? process.env.EMAIL_FROM ?? "";
  const address = s.fromEmail || env.trim();
  return { line: address ? `${name} <${address}>` : name, name, ...(s.fromEmail ? { email: s.fromEmail } : {}), ...(s.replyTo ? { replyTo: s.replyTo } : {}), verified: Boolean(s.fromEmail) };
}

/** What stops Send now, with who it would go to. */
export async function sendState(ctx: TenantContext, u: RaiseUpdate, deps: SendDeps = {}): Promise<{ checks: UpdateChecks; list: Campaign | null; tenant: Tenant | null; recipients: number; waiting: number; to: string[] }> {
  const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
  const list = await findList(ctx, deps.db);
  const people = list ? await listPeople(ctx, list.id, deps.db) : { confirmed: [], waiting: 0, unsubscribed: 0, optedOut: 0 };
  const checks = updateChecks(u, { listSetUp: Boolean(list), privacyUrl: Boolean(resolvePrivacyUrl(tenant)), recipients: people.confirmed.length, max: L.recipients }, deps.now?.() ?? new Date());
  return { checks, list, tenant, recipients: people.confirmed.length, waiting: people.waiting, to: people.confirmed.map((p) => p.id) };
}

const jobKey = (updateId: string, signupId: string) => `raise_update:${updateId}:${signupId}`;

/**
 * Queue a job for each frozen recipient. Idempotent: a second run finds the jobs there. Once it has
 * run through every id still frozen (an erased person's id is gone), the send is finished.
 */
async function queueAll(ctx: TenantContext, u: RaiseUpdate, list: Campaign, deps: SendDeps): Promise<number> {
  const to = u.sent?.to ?? [];
  for (const id of to) {
    await enqueueEmailJob(ctx, { type: "raise_update", campaignId: list.id, dedupeKey: jobKey(u.id, id), payload: { updateId: u.id, signupId: id } }, deps.db);
  }
  await setQueued(ctx, u.id, u.sent?.recipients ?? to.length, deps);
  return to.length;
}

/**
 * The email as Send would freeze it now, with its From line and privacy policy, and a hash of all of
 * it. The page shows the hash's update; Send renders again and refuses when the hash differs, so a
 * From line, look, privacy link or comparison that changed in between is never sent unseen.
 */
export function sendCopy(u: RaiseUpdate, tenant: Tenant | null, list: Campaign, now: Date) {
  const from = fromLine(tenant, list);
  const privacyUrl = resolvePrivacyUrl(tenant);
  const kept = renderUpdateEmail({
    update: u,
    brand: brandOf(tenant, list),
    campaign: list,
    footer: journeyFooterValues({ tenant, campaign: list, unsubscribeUrl: UNSUBSCRIBE_PLACEHOLDER }),
    style: resolveEmailStyle(tenant),
    now,
  });
  const hash = createHash("sha256").update(JSON.stringify([kept.subject, kept.html, kept.text, from.line, from.name, from.email ?? "", from.replyTo ?? "", privacyUrl])).digest("hex");
  return { kept, from, privacyUrl, hash };
}

/** The hash of the email Send would freeze now, for the page to send back with Send. Null without a list. */
export async function previewHash(ctx: TenantContext, u: RaiseUpdate, deps: SendDeps = {}): Promise<string | null> {
  const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
  const list = await findList(ctx, deps.db);
  return list ? sendCopy(u, tenant, list, deps.now?.() ?? new Date()).hash : null;
}

export type SendOutcome = { update: RaiseUpdate; queued: number };

/** Check, freeze and queue. A sent update that wasn't all queued is finished instead. */
export async function sendUpdate(ctx: TenantContext, id: string, input: { baseVersion: number; by: string; hash?: string }, deps: SendDeps = {}): Promise<UpdateResult<SendOutcome> & { blocks?: string[] }> {
  const u = await readUpdate(ctx, id, deps);
  if (!u) return { ok: false, status: 404, error: "not_found" };
  if (u.status === "sent") {
    if (!u.sent || u.sent.queued >= u.sent.recipients) return { ok: false, status: 409, error: "already_sent" };
    const list = await findList(ctx, deps.db);
    if (!list) return { ok: false, status: 409, error: "no_list" };
    const queued = await queueAll(ctx, u, list, deps);
    return { ok: true, value: { update: (await readUpdate(ctx, id, deps)) ?? u, queued } };
  }
  if (!input.hash) return { ok: false, status: 400, error: "invalid_input" };
  if (u.version !== input.baseVersion) return { ok: false, status: 409, error: "stale_version", version: u.version };
  // Never send something other than what the admin saw: a newer update sent since changes what
  // each number compares with, and the page shows the new comparison once it is opened again.
  if (!comparisonsCurrent(u.numbers, lastSentOf(await listAllUpdates(ctx, deps), u.id))) return { ok: false, status: 409, error: "comparisons_changed" };
  const state = await sendState(ctx, u, deps);
  if (state.checks.blocks.length || !state.list) return { ok: false, status: 422, error: "cant_send", blocks: state.checks.blocks };
  const now = deps.now?.() ?? new Date();
  const { kept, from, privacyUrl, hash } = sendCopy(u, state.tenant, state.list, now);
  if (hash !== input.hash) return { ok: false, status: 409, error: "changed_since_viewed" };
  const to = state.to.slice(0, L.recipients);
  const sent: Sent = {
    at: now.toISOString(),
    by: input.by.slice(0, 128),
    recipients: to.length,
    queued: 0,
    to,
    subject: kept.subject.slice(0, L.subject + 20),
    html: kept.html.slice(0, L.html),
    text: kept.text.slice(0, L.text),
    from: from.line.slice(0, L.from),
    fromName: from.name.slice(0, 200),
    ...(from.email ? { fromEmail: from.email.slice(0, L.from) } : {}),
    ...(from.replyTo ? { replyTo: from.replyTo.slice(0, L.from) } : {}),
    privacyUrl: privacyUrl.slice(0, 600),
  };
  const frozen = await markSent(ctx, id, input.baseVersion, sent, deps);
  if (!frozen.ok) return frozen;
  const queued = await queueAll(ctx, frozen.value, state.list, deps);
  return { ok: true, value: { update: { ...frozen.value, sent: { ...sent, queued } }, queued } };
}

/** "[Test] ..." to the signed-in admin only, from the draft as it is, with the From line the page shows. */
export async function sendTestUpdate(ctx: TenantContext, u: RaiseUpdate, deps: SendDeps = {}): Promise<UpdateResult<{ to: string }>> {
  if (!ctx.email) return { ok: false, status: 400, error: "no_email_on_account" };
  const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
  const list = await findList(ctx, deps.db);
  if (!list) return { ok: false, status: 409, error: "no_list" };
  const rendered = renderUpdateEmail({
    update: u,
    brand: brandOf(tenant, list),
    campaign: list,
    footer: journeyFooterValues({ tenant, campaign: list, unsubscribeUrl: "#" }),
    style: resolveEmailStyle(tenant),
    now: deps.now?.() ?? new Date(),
  });
  const from = fromLine(tenant, list);
  const res = await (deps.send ?? sendEmail)({
    to: ctx.email,
    subject: `[Test] ${rendered.subject}`,
    html: rendered.html,
    text: rendered.text,
    fromEmail: from.email,
    fromName: from.name,
    replyTo: from.replyTo,
    track: { opens: false, clicks: false },
    tags: ["raise-update-test"],
  });
  if (!res.sent && res.provider !== "log") return { ok: false, status: 502, error: "send_failed" };
  return { ok: true, value: { to: ctx.email } };
}

/** The journey id an update's emails are grouped under in email analytics. */
export const updateJourneyId = (listId: string) => `raise_update_${listId}`;

/** The kept email for one person: only their own unsubscribe link put in (the privacy policy's when there is none). Pure. */
export function personalCopy(sent: Pick<Sent, "html" | "text" | "privacyUrl">, unsubscribeUrl: string): { html: string; text: string } {
  const link = unsubscribeUrl || sent.privacyUrl || "";
  return { html: (sent.html ?? "").split(UNSUBSCRIBE_PLACEHOLDER).join(escapeHtml(link)), text: (sent.text ?? "").split(UNSUBSCRIBE_PLACEHOLDER).join(link) };
}

/**
 * Send one update to one person (email job type "raise_update"). "hold" while updates are off, so
 * queued emails wait. Anyone no longer confirmed, unsubscribed or suppressed is done without an
 * email. The email is the kept one, with the kept From line; only the unsubscribe link is theirs.
 * It goes once: `emailSentAt` on the job guards a retry after a later failure.
 */
export async function processRaiseUpdateJob(
  ctx: TenantContext,
  job: EmailJob,
  db?: FirestoreLike,
  deps: Omit<SendDeps, "db" | "loadTenant"> & { consentTally?: ShadowTally } = {},
): Promise<"done" | "hold"> {
  if (!isRaiseUpdatesEnabled()) return "hold";
  if (job.emailSentAt) return "done";
  const repos = forTenant(ctx, db);
  const u = await readUpdate(ctx, String(job.payload.updateId ?? ""), { db });
  if (!u?.sent?.html) return "done";
  const signupId = String(job.payload.signupId ?? "");
  if (!(u.sent.to ?? []).includes(signupId)) return "done";
  const signup = await repos.signups.getById(signupId);
  if (!signup?.email || signup.status !== "verified_active") return "done";
  const to = signup.email;
  const consent = await signupGate(
    ctx,
    "investor_update",
    { ...signup, email: to },
    () => repos.campaigns.getById(job.campaignId),
    async () => !signup.unsubscribedAt && !(await isSuppressed(ctx, to, db)),
    { db, tally: deps.consentTally, heldSince: job.consentHeldSince ?? null, ...(deps.now ? { nowMs: deps.now().getTime() } : {}) },
  );
  // A confirmed sign-up the record says nothing about waits and is tried again, for up to 7 days from
  // the first hold (kept on the job, set once); then the job keeps the record's reason below.
  if (!consent.ok && consent.hold) {
    if (consent.heldSince !== (job.consentHeldSince ?? null)) await repos.emailJobs.update(job.id, { consentHeldSince: consent.heldSince });
    return "hold";
  }
  // Unsubscribed from the updates themselves (confirming the list again clears it), whatever the record says.
  if (consent.ok && consent.by === "record" && signup.unsubscribedAt) {
    await repos.emailJobs.update(job.id, { consentSkip: "unsubscribed" });
    return "done";
  }
  if (!consent.ok) {
    // With the check on (CONSENT_CHECK_ENABLED) the record decides, and the job keeps why.
    if (consent.by === "record") await repos.emailJobs.update(job.id, { consentSkip: consent.why ?? "never_agreed" });
    return "done";
  }
  const campaign = await repos.campaigns.getById(job.campaignId);
  if (!campaign || signup.campaignId !== campaign.id) return "done";

  const unsub = unsubscribeLinks({ tenantId: ctx.tenantId, campaignId: campaign.id, signupId: signup.id, email: signup.email });
  const copy = personalCopy(u.sent, unsub.pageUrl);
  const journeyId = updateJourneyId(campaign.id);
  const personId = personIdForSignup(ctx.tenantId, signup);
  const { metadata } = await sendMetadata(
    ctx,
    { tenantId: ctx.tenantId, campaignId: campaign.id, journeyId, nodeId: u.id, signupId: signup.id, variantId: "control" },
    "raise_update",
    { db, personId, made: { unstamped: "person_wrote" } },
  );
  const res = await (deps.send ?? sendEmail)({
    to: signup.email,
    subject: u.sent.subject,
    html: copy.html,
    text: copy.text,
    fromEmail: u.sent.fromEmail,
    fromName: u.sent.fromName,
    replyTo: u.sent.replyTo,
    ...(unsub.apiUrl ? { listUnsubscribe: { url: unsub.apiUrl, oneClick: true } } : {}),
    track: { opens: true, clicks: true },
    metadata,
    tags: ["raise-update", `update-${u.id}`],
  });
  // An ambiguous result may have gone out, so it counts as sent and is never retried.
  if (!res.sent && res.provider !== "log" && !res.ambiguous) throw new Error(`send:${res.reason ?? "failed"}`);
  const at = (deps.now?.() ?? new Date()).toISOString();
  await repos.emailJobs.update(job.id, { emailSentAt: at, mandrillMessageId: res.id ?? null, ...(res.ambiguous ? { sendAmbiguous: res.reason ?? "unknown" } : {}) });
  await recordEmailEvent(ctx, { campaignId: campaign.id, journeyId, nodeId: u.id, signupId: signup.id, variantId: "control", type: "send", ts: at, mandrillMessageId: res.id ?? null, personId }, db).catch(() => {});
  return "done";
}
