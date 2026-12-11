import { recordConsent, type RecordConsentResult } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { CONSENT_BASES, isConsentScope, isConsentStopKind, type ConsentBasisKind, type ConsentChange, type ConsentRefs, type ConsentSource, type ConsentStopKind } from "@/lib/ontology/consent";
import { personIdForAddress, personIdForProductUser, personIdForSignup } from "@/lib/ontology/personRef";
import type { ContactPersonId } from "@/lib/ontology/person";
import type { ProductConnection } from "@/lib/types/productConnection";
import type { ProductUser } from "@/lib/types/productUser";
import type { Signup } from "@/lib/types/signup";
import type { Campaign } from "@/lib/types/campaign";
import { isConsentRecordEnabled, isConsentWordingEnabled } from "./flags";
import { isVersionId } from "./wording";
import { grantInMailchimp } from "./mailchimpStop";
import type { ProductConsentChange } from "./product";

/**
 * Where every source writes a person's consent (CONSENT_RECORD_ENABLED): sign-ups, confirms,
 * unsubscribes, spam reports, Mailchimp, products. Each does nothing while the switch is off,
 * and never throws: the user's own action (signing up, confirming, unsubscribing) never fails
 * because the record couldn't be written. A failure logs the brand, the source and the error,
 * never an address. Called after the person record is made or updated, so the change lands on it.
 */

interface Deps {
  db?: FirestoreLike;
  nowIso?: string;
}

/** One change, best effort. Exported for the admin actions and tests; sources use the helpers below. */
export async function recordConsentSafely(ctx: TenantContext, change: ConsentChange | null, deps: Deps = {}): Promise<RecordConsentResult | null> {
  if (!change || !isConsentRecordEnabled()) return null;
  try {
    return await recordConsent(ctx, change, { db: deps.db, nowIso: deps.nowIso });
  } catch (err) {
    console.warn(`[consent] ${change.source} not recorded tenant=${ctx.tenantId}: ${err instanceof Error ? err.message.slice(0, 160) : "error"}`);
    return null;
  }
}

/** How each sign-up step is said, as a short code the screens put into words. */
const SIGNUP_HOW = { sign_up_form: "signed_up", confirm_link: "confirmed_by_email", site_confirm: "confirmed_on_site" } as const;

/** What a sign-up agreed to, as version ids (F3): the words its form or the Confirm page showed, and the offers box's when ticked. */
export interface SignupWords {
  textVersion?: string | null;
  offersVersion?: string | null;
}

const version = (v: string | null | undefined): string | null => (isVersionId(v) ? v : null);

/**
 * A sign-up from the brand's own form (F3): the version that form named, or null for none sent. Added
 * to the grant only when the sign-up holds the field (written while the switch was on), so a sign-up
 * from before says nothing about its form.
 */
const formVersionOf = (signup: { consentFormVersion?: string | null }) =>
  signup.consentFormVersion !== undefined ? { formVersion: version(signup.consentFormVersion) } : {};

/** The offers box's own grant (decision 6): all of the brand's marketing, with the box's version. */
function offersGrant(personId: ContactPersonId, signupId: string, source: keyof typeof SIGNUP_HOW, at: string, textVersion: string, keyPart: string | null): ConsentChange {
  return {
    personId,
    purpose: "marketing_email",
    scope: "brand",
    state: "granted",
    basis: "consent",
    how: SIGNUP_HOW[source],
    source,
    at,
    refs: { signupId },
    ...(keyPart ? { keyPart } : {}),
    textVersion,
  };
}

/**
 * A sign-up agreed to its idea's emails: at once on an idea that needs no confirming
 * (sign_up_form), or when they confirm by the email's link (confirm_link) or on the Confirm
 * subscription page (site_confirm). A first grant is keyed by its source and the sign-up, so each
 * is recorded once; a site confirm, or confirming again on a sign-up confirmed before (`again`),
 * is keyed by its moment, so agreeing again after an unsubscribe is a new grant, newer than the
 * stop, for this idea only.
 *
 * With CONSENT_WORDING_ENABLED (F3) the grant keeps the version of the words they saw: `words`
 * (what the Confirm page showed) or what their sign-up kept from its form; a sign-up from the
 * brand's own form keeps the version that form named, or none (`formVersion`). A ticked offers box
 * is its own grant, for all of the brand's marketing, with the box's version: recorded with the
 * idea's, so at the confirm when the idea needs one.
 */
export async function consentOnSignup(
  ctx: TenantContext,
  signup: Pick<Signup, "id" | "campaignId" | "email" | "phone"> & Partial<Pick<Signup, "consentTextVersion" | "consentOffersVersion" | "consentFormVersion">>,
  source: keyof typeof SIGNUP_HOW,
  deps: Deps & { again?: boolean; words?: SignupWords } = {},
): Promise<void> {
  if (!isConsentRecordEnabled() || !signup.email) return;
  const personId = personIdForSignup(ctx.tenantId, signup);
  const scope = `idea:${signup.campaignId}`;
  if (!personId || !isConsentScope(scope)) return;
  const at = deps.nowIso ?? new Date().toISOString();
  const wording = isConsentWordingEnabled();
  const textVersion = wording ? version(deps.words?.textVersion !== undefined ? deps.words.textVersion : signup.consentTextVersion) : null;
  const offersVersion = wording ? version(deps.words?.offersVersion !== undefined ? deps.words.offersVersion : signup.consentOffersVersion) : null;
  const firstKey = source === "site_confirm" || deps.again ? null : `${source}:${signup.id}`;
  await recordConsentSafely(
    ctx,
    {
      personId,
      purpose: "marketing_email",
      scope,
      state: "granted",
      basis: "consent",
      how: SIGNUP_HOW[source],
      source,
      at,
      refs: { signupId: signup.id },
      ...(firstKey ? { keyPart: firstKey } : {}),
      ...(wording ? { textVersion } : {}),
      // A sign-up from the brand's own form: the version it named, or null for none sent.
      ...(wording && source === "site_confirm" ? formVersionOf(signup) : {}),
    },
    deps,
  );
  // The offers box (decision 6): all of the brand's marketing, its own grant with its own words.
  if (offersVersion) await recordConsentSafely(ctx, offersGrant(personId, signup.id, source, at, offersVersion, firstKey ? `${firstKey}:offers` : null), deps);
  // With the consent check on: their Mailchimp tags follow the record (decision 7).
  await grantInMailchimp(ctx, signup.email, { db: deps.db });
}

/**
 * Someone already on the list, confirmed, ticked the offers box again (F3): its own grant now, for
 * all of the brand's marketing, keyed by the moment, so a tick after a Withdraw is newer than it. A
 * tick never lifts a stop the person made (it isn't a verified agreement). Never throws.
 */
export async function consentOnOffersTick(ctx: TenantContext, signup: Pick<Signup, "id" | "campaignId" | "email" | "phone">, offersVersion: string, deps: Deps = {}): Promise<void> {
  if (!isConsentWordingEnabled() || !signup.email || !isVersionId(offersVersion)) return;
  const personId = personIdForSignup(ctx.tenantId, signup);
  if (!personId) return;
  await recordConsentSafely(ctx, offersGrant(personId, signup.id, "sign_up_form", deps.nowIso ?? new Date().toISOString(), offersVersion, null), deps);
  await grantInMailchimp(ctx, signup.email, { db: deps.db });
}

/**
 * A confirmed sign-up whose idea has no agreement on the record (its write was lost, or came before
 * their person record, or the backfill hasn't run): the agreement written again from the sign-up, at
 * the time it was made and keyed as the first grant, so a retry writes it once (F2's
 * hold-and-retry). True when the record now holds it. Never throws.
 */
export async function regrantFromSignup(
  ctx: TenantContext,
  signup: Pick<Signup, "id" | "campaignId" | "email" | "phone" | "status" | "joinedVia" | "createdAt"> & Partial<Pick<Signup, "consentTextVersion" | "consentOffersVersion" | "consentFormVersion">>,
  campaign: Pick<Campaign, "usesSignupVerification" | "linkOnly"> | null,
  /** `operator`: an operator's script (the Mailchimp re-tag), run where the record is on, whatever its own environment says. */
  deps: Deps & { operator?: boolean } = {},
): Promise<boolean> {
  if ((!deps.operator && !isConsentRecordEnabled()) || signup.status !== "verified_active" || !signup.email || !campaign) return false;
  const personId = personIdForSignup(ctx.tenantId, signup);
  const scope = `idea:${signup.campaignId}`;
  if (!personId || !isConsentScope(scope)) return false;
  const confirmed = campaign.linkOnly === true || campaign.usesSignupVerification === true;
  const source: keyof typeof SIGNUP_HOW = !confirmed ? "sign_up_form" : signup.joinedVia === "site" ? "site_confirm" : "confirm_link";
  const madeMs = Date.parse(signup.createdAt);
  const at = new Date(Number.isFinite(madeMs) ? madeMs : Date.now()).toISOString();
  try {
    const r = await recordConsent(
      ctx,
      {
        personId,
        purpose: "marketing_email",
        scope,
        state: "granted",
        basis: "consent",
        how: SIGNUP_HOW[source],
        source,
        at,
        refs: { signupId: signup.id },
        keyPart: `${source}:${signup.id}`,
        // F3: the words their sign-up kept (the form's, or the Confirm page's, kept by the confirm),
        // as the lost write would have recorded them.
        ...(isConsentWordingEnabled() ? { textVersion: version(signup.consentTextVersion) } : {}),
        ...(isConsentWordingEnabled() && source === "site_confirm" ? formVersionOf(signup) : {}),
      },
      { db: deps.db, nowIso: deps.nowIso, recordOnDuplicate: true },
    );
    // F3: the offers box they ticked, written again with it (the newest change per place still wins).
    const offers = isConsentWordingEnabled() ? version(signup.consentOffersVersion) : null;
    if (offers) {
      await recordConsent(ctx, offersGrant(personId, signup.id, source, at, offers, `${source}:${signup.id}:offers`), { db: deps.db, nowIso: deps.nowIso, recordOnDuplicate: true }).catch(() => null);
    }
    return r.outcome === "recorded" ? r.onRecord : r.outcome === "duplicate" ? r.onRecord : false;
  } catch (err) {
    console.warn(`[consent] regrant not recorded tenant=${ctx.tenantId}: ${err instanceof Error ? err.name : "error"}`);
    return false;
  }
}

/**
 * A stop for an address: an unsubscribe from everything or a spam report (`brand`), or a
 * product's one-click for one category (`topic:<category>`). The person is the address's, as the
 * brand-wide opt-out is. A webhook passes the event's own time and a key from the event (`keyPart`:
 * its message and type), so a retried batch records it once and never as newer than it was.
 */
export async function consentOnStop(
  ctx: TenantContext,
  email: string | null | undefined,
  stop: Extract<ConsentStopKind, "brand" | `topic:${string}`>,
  how: "unsubscribed" | "unsubscribed_topic" | "reported_spam",
  source: Extract<ConsentSource, "unsubscribe_link" | "one_click" | "spam_report" | "mailchimp">,
  refs: ConsentRefs | null = null,
  deps: Deps & { keyPart?: string; productUserId?: string | null } = {},
): Promise<void> {
  // A category no key can hold (not a short plain id) is left to the opt-out row alone.
  if (!isConsentRecordEnabled() || !isConsentStopKind(stop)) return;
  const personId = personIdForAddress(ctx.tenantId, email);
  if (!personId) return;
  const clean = refs ? (Object.fromEntries(Object.entries(refs).filter(([, v]) => !!v)) as ConsentRefs) : null;
  const keyPart = deps.keyPart ? deps.keyPart.replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 120) : undefined;
  await recordConsentSafely(
    ctx,
    { personId, stop, how, source, at: deps.nowIso ?? new Date().toISOString(), refs: clean, ...(keyPart ? { keyPart } : {}), ...(deps.productUserId ? { productUserId: deps.productUserId } : {}) },
    deps,
  );
}

/**
 * A product's live basis let a marketing class email go while the record had no agreement for the
 * product and no stop named it (F2's productLive): the agreement is kept on the record, best effort,
 * as the product's word. Never for a sandbox or a basis of none. Never throws.
 */
export async function recordLiveProductGrant(
  ctx: TenantContext,
  connection: Pick<ProductConnection, "id" | "kind" | "status">,
  user: ProductUser,
  basis: string,
  deps: Deps = {},
): Promise<void> {
  if (!isConsentRecordEnabled() || basis === "none" || !(CONSENT_BASES as readonly string[]).includes(basis)) return;
  await consentAfterProductWrites(ctx, connection, [{ user, consentChange: { state: "granted", basis: basis as ConsentBasisKind, how: "your_app" } }], deps);
}

/** Each product user write that changed their basis or `subscribed`: a grant or withdrawal for that product. */
export async function consentAfterProductWrites(
  ctx: TenantContext,
  connection: Pick<ProductConnection, "id" | "kind" | "status">,
  writes: ReadonlyArray<{ user: ProductUser; consentChange?: ProductConsentChange | null }>,
  deps: Deps = {},
): Promise<void> {
  if (!isConsentRecordEnabled()) return;
  const scope = `product:${connection.id}`;
  if (!isConsentScope(scope)) return;
  const at = deps.nowIso ?? new Date().toISOString();
  for (const w of writes) {
    const c = w.consentChange;
    if (!c) continue;
    const personId = personIdForProductUser(ctx.tenantId, w.user, connection);
    if (!personId) continue;
    await recordConsentSafely(
      ctx,
      {
        personId,
        purpose: "product_email",
        scope,
        state: c.state,
        basis: c.state === "granted" ? c.basis : null,
        how: c.how,
        source: "your_app",
        at,
        refs: { connectionId: connection.id },
        productUserId: w.user.id,
      },
      deps,
    );
  }
}
