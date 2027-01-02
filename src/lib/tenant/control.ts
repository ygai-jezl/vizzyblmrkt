import type { z } from "zod";
import { FieldValue } from "firebase-admin/firestore";
import { getDb, isAlreadyExists } from "./firestore";
import type { FirestoreLike } from "./types";
import { TenantIsolationError } from "./errors";
import { isAiCreditsEnabled } from "@/lib/plans/flags";
import { deriveFaviconUrl } from "./favicon";
import { brandDeletedRowId, logChange, ORGANISATION_CHANGES, organisationIdFor, organisationIdOf } from "./organisations";
import { isStoppedBrand } from "./registry";
import {
  TenantSchema,
  BrandVoiceSchema,
  EmailSenderConfigSchema,
  EmailStyleInputSchema,
  StoredEmailStyleSchema,
  EmailStyleSuggestionSchema,
  MailchimpTenantConfigSchema,
  type MailchimpTenantConfig,
  type Tenant,
  type BrandKit,
  type BrandVoice,
  type EmailSenderConfig,
  type EmailStyleInput,
  type EmailStyleSuggestion,
  type StoredEmailStyle,
  type GitConnection,
  type GitReconnectReason,
  type GitSelectedRepo,
  GitSeenReposSchema,
  type GitSeenRepos,
  type SocialConnection,
  type Region,
  type LearnedChannelPatterns,
} from "@/lib/types/tenant";
import type { TenantRole } from "@/lib/types/tenantUser";
import { compactTheme } from "@/lib/email/emailThemes";
import {
  ImageStyleChannelSchema,
  ImageStyleIdSchema,
  ImageStyleInputSchema,
  ImageStyleSuggestionSchema,
  SiteFontsSchema,
  StoredImageStyleSchema,
  type ImageStyleChannel,
  type ImageStyleId,
  type ImageStyleInput,
  type ImageStyleSuggestion,
  type SiteFonts,
  type StoredImageStyle,
} from "@/lib/types/imageStyle";
import { NotesRestSchema, type NotesRest } from "@/lib/types/brandNote";
import { RaiseBriefSchema, type RaiseBrief, type RaiseBriefAnswers } from "@/lib/types/raiseBrief";
import { RuleNumbersSchema, type RuleNumbers } from "@/lib/types/ruleNumbers";
import { RESULT_NAME_MAX, ResultPickSchema, sameNumber, type ResultNumber, type ResultPick } from "@/lib/types/brandResult";
import { isDeckLookKey, isPageLookKey, type PageLookKey } from "@/lib/looks/keys";
import {
  BusinessProfileSchema,
  OnboardingVoiceDaySchema,
  PROFILE_KEYS,
  ProfileAnswersInputSchema,
  ProfileStatus,
  ProfileVia,
  SIDEBAR_REVEAL_MAX,
  SidebarRevealSchema,
  type BusinessProfile,
  type ProfileAnswers,
  type ProfileAnswersInput,
  VOICE_DAY,
  type OnboardingVoiceDay,
} from "@/lib/types/businessProfile";

/**
 * Control-plane writes — the `tenants` registry lives in the (default) database,
 * NOT in a regional data-plane database. Creating a tenant is the one moment
 * `region` is chosen; it is immutable thereafter (Firestore DB locations can't
 * move), so there is deliberately no updateTenantRegion.
 *
 * The brand favicon is pulled in here at creation: when the caller doesn't
 * supply one, it is derived from `rootDomain`. Callers therefore never need to
 * know about favicons — every tenant gets one. (Accepts the schema INPUT type so
 * `faviconUrl` may be omitted; the default + derivation fill it in.)
 *
 * The id of a deleted brand is taken for good: old links, emails and logs still name it, so
 * whoever had it next would stand in for a brand that is gone.
 */
export async function createTenant(
  tenant: z.input<typeof TenantSchema>,
): Promise<Tenant> {
  const parsed = TenantSchema.parse(tenant);
  const created: Tenant = {
    ...parsed,
    faviconUrl: parsed.faviconUrl || deriveFaviconUrl(parsed.rootDomain),
  };
  const { id, ...rest } = created;
  const db = getDb() as unknown as FirestoreLike;
  try {
    await db.runTransaction(async (tx) => {
      const deleted = await tx.get(db.collection(ORGANISATION_CHANGES).doc(brandDeletedRowId(id)));
      if (deleted.exists) throw new TenantIsolationError(`tenant ${id} was deleted, and its id is never used again`);
      tx.create(db.collection("tenants").doc(id), rest);
    });
  } catch (err) {
    if (isAlreadyExists(err)) {
      throw new TenantIsolationError(`tenant ${id} already exists`);
    }
    throw err;
  }
  return created;
}

/**
 * Patch mutable fields on an existing tenant document (control-plane). The
 * identity/immutable fields (`id`, `region`, `createdAt`) are stripped from any
 * patch — a tenant can never be re-homed to another region. So are the
 * organisation link and the plan copy (`organisationId`, `orgPlan`): only
 * src/lib/tenant/organisations.ts writes them, in the organisation's
 * transaction. And whether the brand is or was stopped, or is being deleted
 * (`status`, `stoppedAt`, `stops`, `deletingAt`): only setBrandStopped below and
 * ./brandDeletion.ts write those. And how a founder's brand came to be
 * (`signupLink`), which ./signupBrand.ts writes once. Stamps `updatedAt`. Used by
 * admin settings, e.g. the per-tenant MailChimp / email-provider config.
 */
export async function updateTenantConfig(
  id: string,
  patch: Partial<Omit<Tenant, "id" | "region" | "createdAt" | "organisationId" | "orgPlan" | "status" | "stoppedAt" | "stops" | "deletingAt" | "signupLink">>,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<void> {
  const {
    id: _i,
    region: _r,
    createdAt: _c,
    organisationId: _o,
    orgPlan: _p,
    status: _s,
    stoppedAt: _a,
    stops: _t,
    deletingAt: _d,
    signupLink: _l,
    ...rest
  } = patch as Record<string, unknown>;
  await db
    .collection("tenants")
    .doc(id)
    .update({ ...rest, updatedAt: new Date().toISOString() });
}

/** A figure looks back about 100 days (src/lib/metrics/productTotals.ts), so an older stop is dropped. */
const STOPS_KEPT_DAYS = 180;

/**
 * Stop a brand or start it again on its record, with one row on its organisation's change log in the
 * same transaction: asked twice, it changes nothing and logs nothing. A brand with no organisation
 * logs under the id it would start in. Its `stops` keep each stop that has ended, and a change made by
 * hand counts for as long as it can have lasted: one marked `suspended` with no `stoppedAt` was stopped
 * since its first day, and one marked `active` with its `stoppedAt` left there was until it is stopped
 * here. One whose deletion has begun is never started again ("deleting"): part of it may be gone. This is
 * only the record. src/lib/brands/stop.ts is what people use: it refuses the main brand and signs people out.
 */
export async function setBrandStopped(
  id: string,
  change: { stopped: boolean; actor: string },
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<"changed" | "already" | "missing" | "deleting"> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return "missing";
    const brand = snap.data() ?? {};
    if (!change.stopped && brand.deletingAt) return "deleting";
    const isStopped = isStoppedBrand(brand);
    if (change.stopped ? isStopped && typeof brand.stoppedAt === "string" : !isStopped) return "already";
    const at = new Date().toISOString();
    const oldest = new Date(Date.parse(at) - STOPS_KEPT_DAYS * DAY_MS).toISOString();
    const stops = [...(TenantSchema.shape.stops.parse(brand.stops) ?? []).filter((s) => s.to > oldest), { from: brand.stoppedAt ?? brand.createdAt, to: at }];
    if (change.stopped) tx.update(ref, { status: "suspended", stoppedAt: at, ...(isStopped || brand.stoppedAt ? { stops } : {}), updatedAt: at });
    else tx.update(ref, { status: "active", stoppedAt: FieldValue.delete(), stops, updatedAt: at });
    logChange(tx, db, { organisationId: organisationIdOf(snap) ?? organisationIdFor(id), kind: change.stopped ? "brand.stopped" : "brand.started", tenantId: id, actor: change.actor, at });
    return "changed";
  });
}

/** A brand counts as active, for scheduled trending topics, when a person opened it in this many days (decision 37). */
export const ACTIVE_BRAND_DAYS = 14;
const DAY_MS = 86_400_000;

/** Whether a person opened the brand's admin in the last ACTIVE_BRAND_DAYS days. Pure. */
export function isActiveBrand(tenant: Pick<Tenant, "lastAdminVisitAt"> | null | undefined, nowMs: number): boolean {
  const at = Date.parse(tenant?.lastAdminVisitAt ?? "");
  return Number.isFinite(at) && nowMs - at <= ACTIVE_BRAND_DAYS * DAY_MS;
}

/**
 * Note that a person opened the brand's admin (AI_CREDITS_ENABLED, decision 37): `lastAdminVisitAt`
 * on its registry record, written at most once a day, with no member id and no change to
 * `updatedAt`. Returns whether it wrote. Never throws: a page view never fails over it.
 */
export async function noteAdminVisit(
  tenant: Pick<Tenant, "id" | "lastAdminVisitAt"> | null,
  nowMs: number = Date.now(),
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  if (!tenant || !isAiCreditsEnabled()) return false;
  const last = Date.parse(tenant.lastAdminVisitAt ?? "");
  if (Number.isFinite(last) && nowMs - last < DAY_MS) return false;
  try {
    await db.collection("tenants").doc(tenant.id).update({ lastAdminVisitAt: new Date(nowMs).toISOString() });
    return true;
  } catch (err) {
    console.warn(`[tenant] ${tenant.id} visit not noted:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return false;
  }
}

/**
 * Change a brand's own Mailchimp settings (Settings › Connections, and the catch-up that follows a
 * change of account), in a transaction so two people, or a person and a send, never undo each other.
 * `change` gets what is saved now and gives the whole new map, or null to leave it. Returns whether
 * it wrote. Throws on saved settings it can't read, rather than write over them.
 */
export async function changeMailchimpConfig(
  id: string,
  change: (now: MailchimpTenantConfig | undefined) => MailchimpTenantConfig | null,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const saved = snap.data()?.mailchimpConfig;
    const next = change(saved == null ? undefined : MailchimpTenantConfigSchema.parse(saved));
    if (!next) return false;
    const kept = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined));
    tx.update(ref, { mailchimpConfig: kept, updatedAt: new Date().toISOString() });
    return true;
  });
}

/**
 * Swap a tenant's plain text own Mailchimp key for its sealed form
 * (scripts/seal-mailchimp-keys.ts). In a transaction, so it can't undo a save that
 * races it: the key is re-read, and nothing is written if it was sealed or cleared
 * since. `seal` turns the plain key into the sealed blob (and may throw to abort).
 * Returns whether it sealed one.
 */
export async function sealTenantMailchimpKey(
  id: string,
  seal: (plainKey: string) => NonNullable<MailchimpTenantConfig["apiKeyEnc"]>,
  db: FirestoreLike = getDb(),
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const cfg = MailchimpTenantConfigSchema.safeParse((await tx.get(ref)).data()?.mailchimpConfig);
    const plain = cfg.success && !cfg.data.apiKeyEnc ? cfg.data.apiKey?.trim() : undefined;
    if (!plain) return false;
    tx.update(ref, {
      "mailchimpConfig.apiKeyEnc": seal(plain),
      "mailchimpConfig.apiKey": FieldValue.delete(),
      updatedAt: new Date().toISOString(),
    });
    return true;
  });
}

/**
 * Write ONLY the learned-image-style fields (brand-style feedback loop) via DOTTED field
 * paths, so it never replaces the whole `brandKit` map — a concurrent PDF extract / manual
 * brand save can't clobber palette/tone, and this write can't clobber them. `directive:null`
 * clears the learned style. Firestore creates the `brandKit` map if the tenant has none yet.
 */
export async function setTenantLearnedImageStyle(
  id: string,
  input: { directive: string | null; sampleCount: number },
): Promise<void> {
  const now = new Date().toISOString();
  await getDb()
    .collection("tenants")
    .doc(id)
    .update({
      "brandKit.learnedImageStyle": input.directive,
      "brandKit.learnedImageStyleUpdatedAt": now,
      "brandKit.learnedImageStyleSampleCount": input.sampleCount,
      updatedAt: now,
    });
}

/**
 * Carry the learned-image-style fields forward onto a fresh whole-`brandKit` payload, so a
 * PDF re-extraction or a manual brand save (both of which REPLACE the whole map) preserves
 * what the feedback loop synthesized. Reads the fields off the tenant's current kit.
 */
export function withPreservedLearnedStyle(
  next: BrandKit,
  existing: BrandKit | null | undefined,
): BrandKit {
  return {
    ...next,
    learnedImageStyle: existing?.learnedImageStyle ?? null,
    learnedImageStyleUpdatedAt: existing?.learnedImageStyleUpdatedAt ?? null,
    learnedImageStyleSampleCount: existing?.learnedImageStyleSampleCount ?? null,
  };
}

/**
 * Write the authored tenant-global brand voice (top-level `brandVoice` field). Because it is
 * NOT nested inside `brandKit`, this `.update()` merge can't clobber the extracted kit and a
 * PDF re-extract can't clobber the voice. Stamps `updatedAt` on both the voice and the tenant.
 * Firestore removes the field when passed `null` via FieldValue.delete (the Delete affordance).
 */
export async function setTenantBrandVoice(
  id: string,
  brandVoice: BrandVoice | null,
): Promise<void> {
  const now = new Date().toISOString();
  await getDb()
    .collection("tenants")
    .doc(id)
    .update({
      brandVoice: brandVoice === null ? FieldValue.delete() : { ...brandVoice, updatedAt: now },
      updatedAt: now,
    });
}

/**
 * Add one rule to the brand voice's "Do" list, reading and writing in one transaction so a
 * teammate's change made at the same moment isn't lost. "exists": it's already there; "full":
 * the list holds 12 already; "missing": no such brand, or a voice that can't be read.
 */
export async function appendBrandVoiceRule(
  id: string,
  rule: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<"added" | "exists" | "full" | "missing"> {
  const text = rule.trim().slice(0, 300);
  if (!text) return "missing";
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return "missing";
    const voice = BrandVoiceSchema.safeParse(snap.data()?.brandVoice ?? {});
    if (!voice.success) return "missing";
    const dos = voice.data.dos ?? [];
    if (dos.some((d) => d.trim().toLowerCase() === text.toLowerCase())) return "exists";
    if (dos.length >= 12) return "full";
    const now = new Date().toISOString();
    tx.update(ref, { brandVoice: { ...voice.data, dos: [...dos, text], updatedAt: now }, updatedAt: now });
    return "added";
  });
}

/**
 * Give a brand a feature kept for granted brands (GRANTED_ONLY_FEATURES, see
 * src/lib/plans/brandAccess.ts), or take it away. Returns the brand's granted features after the
 * change, or null when there's no such brand. Used by scripts/grant-feature.ts until billing
 * sets them.
 */
export async function setTenantFeatureGrant(
  id: string,
  feature: string,
  granted: boolean,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<string[] | null> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const raw = snap.data()?.grantedFeatures;
    const current = Array.isArray(raw) ? raw.filter((f): f is string => typeof f === "string") : [];
    const next = granted ? [...new Set([...current, feature])] : current.filter((f) => f !== feature);
    tx.update(ref, { grantedFeatures: next, updatedAt: new Date().toISOString() });
    return next;
  });
}

/**
 * Set a brand's own monthly cap for a feature (src/lib/plans/limits.ts), or with `null` go back
 * to the copy's cap. Returns the brand's own caps after the change, or null when there's no such
 * brand. Used by scripts/grant-feature.ts until billing sets them.
 */
export async function setTenantFeatureLimit(
  id: string,
  feature: string,
  limit: number | null,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<Record<string, number> | null> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const raw = snap.data()?.featureLimits;
    const current: Record<string, number> = {};
    if (raw && typeof raw === "object") {
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === "number") current[k] = v;
    }
    if (limit === null) delete current[feature];
    else current[feature] = limit;
    tx.update(ref, { featureLimits: current, updatedAt: new Date().toISOString() });
    return current;
  });
}

/** Save the brand's article autopilot settings (CREATE_ARTICLE_AUTOPILOT_ENABLED). The caller parses them. */
export async function setTenantAutopilot(
  id: string,
  settings: Record<string, unknown>,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    tx.update(ref, { autopilot: settings, updatedAt: new Date().toISOString() });
    return true;
  });
}

/**
 * Set the brand's refresh clock and Next up's refresh share (BLOG_FRESHNESS_ENABLED). The caller
 * checks the values.
 */
export async function setTenantRefresh(
  id: string,
  settings: { refreshClock: "test" | 20 | 30 | 45; refreshShare: number; refreshKeepTesting?: boolean },
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    tx.update(ref, {
      refreshClock: settings.refreshClock,
      refreshShare: settings.refreshShare,
      // Keeping a tenth testing only means something beside a fixed clock.
      ...(settings.refreshKeepTesting !== undefined ? { refreshKeepTesting: settings.refreshClock !== "test" && settings.refreshKeepTesting } : {}),
      updatedAt: new Date().toISOString(),
    });
    return true;
  });
}

/**
 * Change the numbers the brand's admin accepted in place of YouGrow's own (src/lib/types/ruleNumbers.ts),
 * the only writer of them. `change` gets what they are now and answers what they become, or null to
 * leave them, so an offer worked out from a number that has since moved changes nothing. Returns the
 * numbers saved, or null when nothing was. A part left out is YouGrow's own.
 */
export async function changeTenantRuleNumbers(
  id: string,
  change: (now: RuleNumbers) => RuleNumbers | null,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<RuleNumbers | null> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const next = change(RuleNumbersSchema.safeParse(snap.data()?.ruleNumbers).data ?? {});
    if (!next) return null;
    const saved = RuleNumbersSchema.parse(next);
    tx.update(ref, { ruleNumbers: saved, updatedAt: new Date().toISOString() });
    return saved;
  });
}

/**
 * Set the brand's time zone (BLOG_DATES_ENABLED), or with `null` go back to UTC. The caller checks
 * the zone is a real one.
 */
export async function setTenantTimeZone(
  id: string,
  timeZone: string | null,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    // null reads as "not set" (TenantSchema's timeZone falls back to undefined).
    tx.update(ref, { timeZone, updatedAt: new Date().toISOString() });
    return true;
  });
}

/**
 * Tag the links in what I send (LINK_TAGS_ENABLED, src/lib/linkTags): the brand's own tick, with who
 * set it (a user id) and when. False when the brand is gone.
 */
export async function setTenantLinkTags(
  id: string,
  input: { on: boolean; by?: string | null },
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
  now: Date = new Date(),
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  const at = now.toISOString();
  const by = input.by?.trim().slice(0, 128) || undefined;
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    tx.update(ref, { linkTags: { on: input.on, ...(by ? { by } : {}), at }, updatedAt: at });
    return true;
  });
}

/**
 * The one number a brand wants more of (BRAND_RESULT_ENABLED, src/lib/results), with who picked it
 * and when. Picking the number it already has keeps who and when, so its weeks go on as they were.
 * The caller checks YouGrow can count it. False when the brand is gone.
 */
export async function setTenantResultPick(
  id: string,
  input: { number: ResultNumber; name: string; source: string; by?: string | null },
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
  now: Date = new Date(),
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  const at = now.toISOString();
  const by = input.by?.trim().slice(0, 128) || undefined;
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const before = ResultPickSchema.safeParse((snap.data() ?? {}).resultPick);
    const kept = before.success && sameNumber(before.data.number, input.number) ? before.data : null;
    const who = kept ? kept.by : by;
    const pick: ResultPick = {
      number: input.number,
      name: input.name.trim().slice(0, RESULT_NAME_MAX),
      source: input.source.trim().slice(0, RESULT_NAME_MAX),
      ...(who ? { by: who } : {}),
      at: kept?.at ?? at,
    };
    tx.update(ref, { resultPick: pick, updatedAt: at });
    return true;
  });
}

/**
 * Set where a brand's questions are looked up on Google (BRAND_SIGNALS_ENABLED), or with `null`
 * go back to the default (United States, English). The caller checks the market is one we list.
 */
export async function setTenantSearchMarket(
  id: string,
  market: { country: string; language: string } | null,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    tx.update(ref, {
      // null reads as "not chosen" (TenantSchema's searchMarket falls back to undefined).
      searchMarket: market ? { country: market.country.toUpperCase(), language: market.language } : null,
      updatedAt: new Date().toISOString(),
    });
    return true;
  });
}

/**
 * Write the tenant's Email style (top-level `emailStyle`, like brandVoice), or remove it with
 * `null` ("Reset to default"). The input is parsed strictly here too, so nothing is stored that
 * the lenient read would drop; the header options' defaults (null = solid, "auto", a null header
 * image = the colour header) are stored as no key, and so is a colour 2 equal to the header
 * colour (it draws solid, as the resolver has it). Stamps `updatedAt` (and `updatedBy` when
 * given). Returns what was stored.
 *
 * A header option the input leaves out (gradient, text colour, header image) is KEPT from
 * what's stored, so a page without those controls (the flag is off) can't wipe them. That Save
 * re-reads the doc in a transaction; a damaged stored option is dropped there, never thrown,
 * so it can't block a Save. The theme works the same way: stored without the preset's own
 * fonts, as no key for Classic with the system font (or null), and kept when left out.
 * With `clearSuggestionAt` (an admin applied Vizzy's suggestion), the same transaction clears
 * the pending suggestion too, but only if it's still that one, so a newer suggestion survives.
 */
export async function setTenantEmailStyle(
  id: string,
  style: EmailStyleInput | null,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
  opts: { updatedBy?: string; clearSuggestionAt?: string } = {},
): Promise<StoredEmailStyle | null> {
  const now = new Date().toISOString();
  const ref = db.collection("tenants").doc(id);
  if (style === null) {
    await ref.update({ emailStyle: FieldValue.delete(), updatedAt: now });
    return null;
  }
  const { headerGradientColor, headerText, headerImage, theme, ...rest } = EmailStyleInputSchema.parse(style);
  const storedTheme = compactTheme(theme);
  // Only real options become keys (both colours are lowercased by now). The stored shape still checks the stamp.
  const given = StoredEmailStyleSchema.parse({
    ...rest,
    ...(headerGradientColor && headerGradientColor !== rest.headerColor ? { headerGradientColor } : {}),
    ...(headerText && headerText !== "auto" ? { headerText } : {}),
    ...(headerImage ? { headerImage } : {}),
    ...(storedTheme ? { theme: storedTheme } : {}),
    updatedAt: now,
    ...(opts.updatedBy ? { updatedBy: opts.updatedBy } : {}),
  });
  const keep = {
    headerGradientColor: headerGradientColor === undefined,
    headerText: headerText === undefined,
    headerImage: headerImage === undefined,
    theme: theme === undefined,
  };
  const clearAt = opts.clearSuggestionAt;
  if (!keep.headerGradientColor && !keep.headerText && !keep.headerImage && !keep.theme && !clearAt) {
    await ref.update({ emailStyle: given, updatedAt: now });
    return given;
  }
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data();
    const next: StoredEmailStyle = {
      ...given,
      ...keptHeaderOptions(data?.emailStyle, keep),
      ...keptTheme(data?.emailStyle, keep.theme),
    };
    const write = { emailStyle: next, updatedAt: now };
    const matches = !!clearAt && pendingSuggestedAt(data) === clearAt;
    tx.update(ref, matches ? { ...write, emailStyleSuggestion: FieldValue.delete() } : write);
    return next;
  });
}

/** The stored header options a Save leaves out, read per field and leniently: a damaged one is dropped. */
function keptHeaderOptions(
  raw: unknown,
  keep: { headerGradientColor: boolean; headerText: boolean; headerImage: boolean },
): Pick<StoredEmailStyle, "headerGradientColor" | "headerText" | "headerImage"> {
  const stored = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const { shape } = StoredEmailStyleSchema;
  const headerGradientColor = keep.headerGradientColor
    ? shape.headerGradientColor.parse(stored.headerGradientColor)
    : undefined;
  const headerText = keep.headerText ? shape.headerText.parse(stored.headerText) : undefined;
  const headerImage = keep.headerImage ? shape.headerImage.parse(stored.headerImage) : undefined;
  return {
    ...(headerGradientColor ? { headerGradientColor } : {}),
    ...(headerText ? { headerText } : {}),
    ...(headerImage ? { headerImage } : {}),
  };
}

/** The stored theme a Save leaves out, read leniently (a damaged one is dropped) and compacted as a Save stores it. */
function keptTheme(raw: unknown, keep: boolean): Pick<StoredEmailStyle, "theme"> {
  if (!keep) return {};
  const stored = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const theme = compactTheme(StoredEmailStyleSchema.shape.theme.parse(stored.theme));
  return theme ? { theme } : {};
}

/** The pending suggestion's compare-and-clear key, read off the raw doc. */
function pendingSuggestedAt(data: Record<string, unknown> | undefined): unknown {
  return (data?.emailStyleSuggestion as { suggestedAt?: unknown } | undefined)?.suggestedAt;
}

/**
 * Save Vizzy's Email style suggestion (top-level `emailStyleSuggestion`), replacing any older
 * one. Never touches `emailStyle`: nothing changes until an admin applies it. Parsed strictly,
 * so nothing is stored that the lenient read would drop. Returns what was stored.
 */
export async function setTenantEmailStyleSuggestion(
  id: string,
  suggestion: EmailStyleSuggestion,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<EmailStyleSuggestion> {
  const next = EmailStyleSuggestionSchema.parse(suggestion);
  await db
    .collection("tenants")
    .doc(id)
    .update({ emailStyleSuggestion: next, updatedAt: new Date().toISOString() });
  return next;
}

/**
 * Dismiss the pending suggestion, but only if it's still the one made at `suggestedAt` (a
 * transaction), so a newer suggestion that arrived meanwhile survives. Returns whether it cleared.
 */
export async function clearTenantEmailStyleSuggestion(
  id: string,
  suggestedAt: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || pendingSuggestedAt(snap.data()) !== suggestedAt) return false;
    tx.update(ref, { emailStyleSuggestion: FieldValue.delete(), updatedAt: new Date().toISOString() });
    return true;
  });
}

/** The stored image style read leniently off a raw doc: a damaged value reads as none. */
function storedImageStyle(data: Record<string, unknown> | undefined): StoredImageStyle | null {
  const parsed = StoredImageStyleSchema.safeParse(data?.imageStyle);
  return parsed.success ? parsed.data : null;
}

/** The pending image style suggestion's compare-and-clear key, read off the raw doc. */
function pendingImageSuggestedAt(data: Record<string, unknown> | undefined): unknown {
  return (data?.imageStyleSuggestion as { suggestedAt?: unknown } | undefined)?.suggestedAt;
}

/**
 * Write the brand's image style (Brand › Image style). The input is parsed strictly. What the
 * page doesn't edit (what was learned per style, the fonts found on the website) is kept: the
 * whole map is rebuilt in a transaction from the lenient read, so a damaged stored value never
 * blocks a Save. An unset accent is stored as no key. With `clearSuggestionAt` (an admin saved
 * Vizzy's suggestion) the same transaction clears it, only if it's still that one.
 */
export async function setTenantImageStyle(
  id: string,
  input: ImageStyleInput,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
  opts: { updatedBy?: string; clearSuggestionAt?: string } = {},
): Promise<StoredImageStyle> {
  const given = ImageStyleInputSchema.parse(input);
  const ref = db.collection("tenants").doc(id);
  const now = new Date().toISOString();
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data();
    const kept = storedImageStyle(data);
    const next = StoredImageStyleSchema.parse({
      defaultStyleId: given.defaultStyleId,
      channels: given.channels,
      ...(given.accentHex ? { accentHex: given.accentHex.toLowerCase() } : {}),
      logoOnSocial: given.logoOnSocial,
      headlineOnSocial: given.headlineOnSocial,
      ...(kept?.siteFonts ? { siteFonts: kept.siteFonts } : {}),
      ...(kept?.learned ? { learned: kept.learned } : {}),
      updatedAt: now,
      ...(opts.updatedBy ? { updatedBy: opts.updatedBy } : {}),
    });
    // Firestore rejects `undefined` values: store only the channels that are set.
    const channels = Object.fromEntries(Object.entries(next.channels ?? {}).filter(([, v]) => v));
    const stored = JSON.parse(JSON.stringify({ ...next, channels })) as StoredImageStyle;
    const write = { imageStyle: stored, updatedAt: now };
    const clearAt = opts.clearSuggestionAt;
    const matches = !!clearAt && pendingImageSuggestedAt(data) === clearAt;
    tx.update(ref, matches ? { ...write, imageStyleSuggestion: FieldValue.delete() } : write);
    return stored;
  });
}

/**
 * Give one channel a style, for an admin who used an offer (IMAGE_PICKS_LEARNING_ENABLED, Work task
 * 54). The rest is kept as it is stored now, read in the same transaction, so a page opened earlier
 * never puts back what another admin has changed since. A brand with no style gets one with that
 * channel alone, and `bareArt`, so its other images come out as before.
 */
export async function setTenantImageChannel(
  id: string,
  input: { channel: ImageStyleChannel; styleId: ImageStyleId },
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
  opts: { updatedBy?: string } = {},
): Promise<StoredImageStyle> {
  const channel = ImageStyleChannelSchema.parse(input.channel);
  const styleId = ImageStyleIdSchema.parse(input.styleId);
  const ref = db.collection("tenants").doc(id);
  const now = new Date().toISOString();
  return db.runTransaction(async (tx) => {
    const kept = storedImageStyle((await tx.get(ref)).data()) ?? { defaultStyleId: null, bareArt: true };
    const next = { ...kept, channels: { ...kept.channels, [channel]: styleId }, updatedAt: now, ...(opts.updatedBy ? { updatedBy: opts.updatedBy } : {}) };
    const stored = JSON.parse(JSON.stringify(StoredImageStyleSchema.parse(next))) as StoredImageStyle;
    tx.update(ref, { imageStyle: stored, updatedAt: now });
    return stored;
  });
}

/**
 * "Reset": remove the image style, so images go back to today's presets. A pending suggestion
 * stays. With `learnedBrandLook`, the brand look learned before versions is removed as well.
 */
export async function clearTenantImageStyle(
  id: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
  opts: { learnedBrandLook?: boolean } = {},
): Promise<void> {
  await db
    .collection("tenants")
    .doc(id)
    .update({
      imageStyle: FieldValue.delete(),
      // Reset with image style versions on (learning loops step 4, decision 17): the brand look
      // learned before versions goes too, in the same write, once the seed has copied it.
      ...(opts.learnedBrandLook
        ? {
            "brandKit.learnedImageStyle": FieldValue.delete(),
            "brandKit.learnedImageStyleUpdatedAt": FieldValue.delete(),
            "brandKit.learnedImageStyleSampleCount": FieldValue.delete(),
          }
        : {}),
      updatedAt: new Date().toISOString(),
    });
}

/**
 * Clear looks kept on the brand record from before image style versions, once a person forgot
 * them (learning loops step 4, 3.5 Forget): the brand look, and the named entries of each style's
 * look, each only when it was written at or before `writtenBy`, so a look the old learner wrote
 * afterwards (with versions switched off) is left alone. Returns how many it cleared; the loops
 * lane calls it again on each visit until the old copy is gone.
 */
export async function clearOldLooks(
  id: string,
  which: { brand?: boolean; styleKeys?: readonly string[]; writtenBy: string },
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<number> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return 0;
    const data = snap.data() ?? {};
    const before = (at: unknown) => typeof at !== "string" || at <= which.writtenBy;
    const write: Record<string, unknown> = {};
    let cleared = 0;
    const kit = (data.brandKit ?? {}) as Record<string, unknown>;
    if (which.brand && typeof kit.learnedImageStyle === "string" && kit.learnedImageStyle.trim() && before(kit.learnedImageStyleUpdatedAt)) {
      write["brandKit.learnedImageStyle"] = FieldValue.delete();
      write["brandKit.learnedImageStyleUpdatedAt"] = FieldValue.delete();
      write["brandKit.learnedImageStyleSampleCount"] = FieldValue.delete();
      cleared += 1;
    }
    const kept = storedImageStyle(data);
    if (kept?.learned && which.styleKeys?.length) {
      const learned = { ...kept.learned } as Record<string, { directive?: string | null; updatedAt?: string } | undefined>;
      let styles = 0;
      for (const key of which.styleKeys) {
        const entry = learned[key];
        if (entry?.directive && before(entry.updatedAt)) {
          delete learned[key];
          styles += 1;
        }
      }
      if (styles > 0) write.imageStyle = JSON.parse(JSON.stringify({ ...kept, learned }));
      cleared += styles;
    }
    if (cleared === 0) return 0;
    tx.update(ref, { ...write, updatedAt: new Date().toISOString() });
    return cleared;
  });
}

/** Save Vizzy's image style suggestion, replacing any older one. Never touches `imageStyle`. */
export async function setTenantImageStyleSuggestion(
  id: string,
  suggestion: ImageStyleSuggestion,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<ImageStyleSuggestion> {
  const next = ImageStyleSuggestionSchema.parse(suggestion);
  await db
    .collection("tenants")
    .doc(id)
    .update({ imageStyleSuggestion: JSON.parse(JSON.stringify(next)), updatedAt: new Date().toISOString() });
  return next;
}

/** Dismiss the pending image style suggestion, only if it's still the one made at `suggestedAt`. */
export async function clearTenantImageStyleSuggestion(
  id: string,
  suggestedAt: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || pendingImageSuggestedAt(snap.data()) !== suggestedAt) return false;
    tx.update(ref, { imageStyleSuggestion: FieldValue.delete(), updatedAt: new Date().toISOString() });
    return true;
  });
}

/**
 * Record what was learned for one style from the brand's thumbs up and down (`directive: null`
 * = nothing learned yet). Only that style's entry changes: everything else in the map is kept.
 */
export async function setTenantStyleLearned(
  id: string,
  styleId: ImageStyleId,
  input: { directive: string | null; sampleCount: number },
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<void> {
  const style = ImageStyleIdSchema.parse(styleId);
  const ref = db.collection("tenants").doc(id);
  const now = new Date().toISOString();
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const kept = storedImageStyle(snap.data()) ?? { defaultStyleId: null };
    const learned = {
      ...(kept.learned ?? {}),
      [style]: { directive: input.directive ? input.directive.slice(0, 2000) : null, sampleCount: input.sampleCount, updatedAt: now },
    };
    tx.update(ref, { imageStyle: JSON.parse(JSON.stringify({ ...kept, learned })), updatedAt: now });
  });
}

/**
 * How often the brand's notes go into articles by themselves (Brand › What we've seen,
 * BRAND_NOTES_REST_ENABLED): top-level `brandNotesRest`, parsed strictly. Returns what was stored.
 */
export async function setTenantNotesRest(
  id: string,
  rest: NotesRest,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<NotesRest> {
  const next = NotesRestSchema.parse(rest);
  await db.collection("tenants").doc(id).update({ brandNotesRest: { ...next }, updatedAt: new Date().toISOString() });
  return next;
}

/**
 * Point the brand at its one newsletter (NEWSLETTER_ONE_PER_BRAND_ENABLED, src/lib/tenant/newsletter.ts):
 * `newsletterId` becomes `next` only while it is still `expected` (unset, or a programme the caller
 * found gone), in a transaction, so two clicks at once never leave a brand with two newsletters.
 * Returns whether this call set it and what the brand points at afterwards, or null with no such
 * brand. `next` null clears it, the same way.
 */
export async function claimTenantNewsletter(
  id: string,
  next: string | null,
  expected: string | null,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<{ set: boolean; current: string | null } | null> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const raw = snap.data()?.newsletterId;
    const current = typeof raw === "string" && raw ? raw : null;
    if (current !== expected) return { set: false, current };
    tx.update(ref, { newsletterId: next ?? FieldValue.delete(), updatedAt: new Date().toISOString() });
    return { set: true, current: next };
  });
}

/**
 * The deck look new decks and fund copies start in (RAISE_REASONS_ENABLED): top-level
 * `raiseDeckLook`, a look key the caller checked against src/lib/raise/docs/looks.ts.
 */
export async function setTenantDeckLook(
  id: string,
  look: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<string> {
  if (!/^[a-z][a-z0-9_]{0,23}$/.test(look)) throw new Error("invalid_look");
  await db.collection("tenants").doc(id).update({ raiseDeckLook: look, updatedAt: new Date().toISOString() });
  return look;
}

/**
 * Not for us on the investor board's suggestion to connect a tool that finds investors: hidden for
 * the whole brand from now on, with who pressed it (a user id, never an address) and when.
 */
export async function hideRaiseFindSuggestion(
  id: string,
  by: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
  now: Date = new Date(),
): Promise<void> {
  if (!by || by.length > 128 || by.includes("@")) throw new Error("invalid_user");
  const at = now.toISOString();
  await db.collection("tenants").doc(id).update({ raiseFindHidden: { by, at }, updatedAt: at });
}

/**
 * What the brand is raising (RAISE_BRIEF_ENABLED): the answers an admin saved on Find investors, with
 * who saved them (a user id, never an address) and when. A later save replaces the whole record.
 */
export async function setTenantRaiseBrief(
  id: string,
  answers: RaiseBriefAnswers,
  by: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
  now: Date = new Date(),
): Promise<RaiseBrief> {
  const at = now.toISOString();
  const brief = RaiseBriefSchema.parse({ ...answers, by, at });
  await db.collection("tenants").doc(id).update({ raiseBrief: brief, updatedAt: at });
  return brief;
}

/**
 * The brand's look (Brand › Look, SITES_LOOKS_ENABLED): top-level `look` with its key, who set it
 * and when. A deck look (Clean, Bold, Dark or Paper) also becomes where new decks start
 * (`raiseDeckLook`) in the same write, so decks read what they always read; Showcase and Friendly
 * leave the deck default as it was.
 */
export async function setTenantLook(
  id: string,
  input: { key: string; by?: string | null },
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
  now: Date = new Date(),
): Promise<{ key: PageLookKey; by?: string; at: string }> {
  if (!isPageLookKey(input.key)) throw new Error("invalid_look");
  const at = now.toISOString();
  const by = input.by?.trim().slice(0, 128) || undefined;
  const look = { key: input.key, ...(by ? { by } : {}), at };
  await db
    .collection("tenants")
    .doc(id)
    .update({ look, ...(isDeckLookKey(input.key) ? { raiseDeckLook: input.key } : {}), updatedAt: at });
  return look;
}

/**
 * Home's first visit (ONBOARDING_ENABLED): mark the brand's profile `started`, only when it has
 * none. True only for the call that wrote it, so the welcome shows once per brand, even when two
 * admins open Home together. A damaged value counts as a profile: the welcome never shows twice.
 */
export async function startBusinessProfile(
  id: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const raw = snap.data()?.businessProfile;
    if (raw !== undefined && raw !== null) return false;
    const now = new Date().toISOString();
    const profile: BusinessProfile = { status: "started", answers: {}, rev: 0, startedAt: now };
    tx.update(ref, { businessProfile: profile, updatedAt: now });
    return true;
  });
}

/** A change to the brand's profile, from the welcome, the questions, a call or Settings. */
export interface BusinessProfilePatch {
  answers?: ProfileAnswersInput;
  status?: "done" | "skipped";
  /** How the answers came. Kept only when this patch changes an answer or finishes the profile. */
  via?: ProfileVia;
}

const storedProfile = (raw: unknown): BusinessProfile | null => {
  const parsed = BusinessProfileSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
};

/**
 * Change the brand's profile in one transaction:
 * - the answers merge (an answer is changed, never cleared), and `rev` goes up when one changes;
 * - `skipped` only replaces `started`, and `done` never goes back;
 * - a brand with no profile, or a damaged one, gets one: `done`, unless the patch skips. Answers
 *   given outside the welcome (Settings) finish nothing, so they never start the welcome's flow.
 * Returns the profile before (null when there was none) and after, or null when there's no such
 * brand. Writes nothing when nothing changes.
 */
export async function setBusinessProfile(
  id: string,
  patch: BusinessProfilePatch,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<{ before: BusinessProfile | null; after: BusinessProfile } | null> {
  const input = ProfileAnswersInputSchema.parse(patch.answers ?? {});
  const status = patch.status === undefined ? undefined : ProfileStatus.extract(["done", "skipped"]).parse(patch.status);
  const via = patch.via === undefined ? undefined : ProfileVia.parse(patch.via);
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const before = storedProfile(snap.data()?.businessProfile);
    const answers: ProfileAnswers = { ...(before?.answers ?? {}) };
    let answered = false;
    for (const key of PROFILE_KEYS) {
      const value = input[key];
      if (value !== undefined && value !== answers[key]) {
        (answers as Record<string, string>)[key] = value;
        answered = true;
      }
    }
    const nextStatus: ProfileStatus = !before
      ? (status ?? "done")
      : status === "done" || (status === "skipped" && before.status === "started")
        ? status
        : before.status;
    const moved = !before || nextStatus !== before.status;
    if (before && !answered && !moved) return { before, after: before };
    const now = new Date().toISOString();
    const nextVia = via && (answered || (moved && nextStatus === "done")) ? via : before?.via;
    const after: BusinessProfile = {
      status: nextStatus,
      ...(nextVia ? { via: nextVia } : {}),
      answers,
      rev: (before?.rev ?? 0) + (answered ? 1 : 0),
      startedAt: before?.startedAt ?? now,
      updatedAt: now,
    };
    tx.update(ref, { businessProfile: JSON.parse(JSON.stringify(after)), updatedAt: now });
    return { before, after };
  });
}

/**
 * Something Vizzy knows about the brand changed beside the answers (a kept or removed fact): bump
 * the profile's `rev` so Vizzy reads it again. Returns the new rev, or null without a profile.
 */
export async function bumpBusinessProfileRev(
  id: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<number | null> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const before = storedProfile(snap.data()?.businessProfile);
    if (!before) return null;
    const now = new Date().toISOString();
    const rev = before.rev + 1;
    tx.update(ref, { businessProfile: JSON.parse(JSON.stringify({ ...before, rev, updatedAt: now })), updatedAt: now });
    return rev;
  });
}

/** Today's voice calls as stored, or a fresh day when the stored one is another day or damaged. */
function voiceDay(raw: unknown, day: string): OnboardingVoiceDay {
  const parsed = OnboardingVoiceDaySchema.safeParse(raw);
  return parsed.success && parsed.data.day === day ? parsed.data : { day, starts: 0, done: false };
}

/**
 * Talk with Vizzy's daily allowance (ONBOARDING_VOICE_ENABLED): take one start for `day` (UTC,
 * voiceDayOf) in a transaction. "done_today" once a call where someone spoke has ended today,
 * "too_many" after 3 starts, "missing" with no such brand. Only "ok" writes.
 */
export async function claimVoiceStart(
  id: string,
  day: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<"ok" | "done_today" | "too_many" | "missing"> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return "missing";
    const today = voiceDay(snap.data()?.onboardingVoice, day);
    if (today.done) return "done_today";
    if (today.starts >= VOICE_DAY.MAX_STARTS) return "too_many";
    tx.update(ref, { onboardingVoice: { ...today, starts: today.starts + 1 } });
    return "ok";
  });
}

/** Give a start back (the token couldn't be made). Only for that day; never below none. */
export async function releaseVoiceStart(
  id: string,
  day: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const stored = OnboardingVoiceDaySchema.safeParse(snap.data()?.onboardingVoice);
    if (!stored.success || stored.data.day !== day || stored.data.starts <= 0) return false;
    tx.update(ref, { onboardingVoice: { ...stored.data, starts: stored.data.starts - 1 } });
    return true;
  });
}

/**
 * A call where someone spoke has ended: that was the brand's call for `day` (the day it started).
 * A day that is no longer the stored one changes nothing.
 */
export async function markVoiceDone(
  id: string,
  day: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const stored = OnboardingVoiceDaySchema.safeParse(snap.data()?.onboardingVoice);
    if (!stored.success || stored.data.day !== day) return false;
    if (stored.data.done) return true;
    tx.update(ref, { onboardingVoice: { ...stored.data, done: true } });
    return true;
  });
}

/** `keys` added to `shown`: strings the schema can keep, once each, never past the cap. Nothing is removed. */
function unionShown(shown: readonly string[], keys: readonly string[]): string[] {
  const out = [...shown];
  for (const key of keys) {
    if (out.length >= SIDEBAR_REVEAL_MAX) break;
    if (typeof key === "string" && key.length > 0 && key.length <= 32 && !out.includes(key)) out.push(key);
  }
  return out;
}

/**
 * The welcome first finished with answers (ONBOARDING_ENABLED): start the brand's sidebar from the
 * sections that fit and those that hold data. When it was started already, `shown` is added to it.
 * A damaged value is left alone (it reads as today's sidebar). Returns the stored sections, or null
 * when there's no such brand or the value is damaged. Writes only when something is added.
 */
export async function startSidebarReveal(
  id: string,
  shown: readonly string[],
  at: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<string[] | null> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const raw = snap.data()?.sidebarReveal;
    if (raw === undefined || raw === null) {
      const next = unionShown([], shown);
      tx.update(ref, { sidebarReveal: { shown: next, opened: [], startedAt: at.slice(0, 40) } });
      return next;
    }
    const stored = SidebarRevealSchema.safeParse(raw);
    if (!stored.success) return null;
    const next = unionShown(stored.data.shown, shown);
    if (next.length === stored.data.shown.length) return stored.data.shown;
    tx.update(ref, { sidebarReveal: { ...stored.data, shown: next } });
    return next;
  });
}

/**
 * Show more of a brand's sidebar for good: data arrived, or someone chose Open early (`opened`,
 * kept as the key and when, with no user id; the newest 16). Only ever adds, and writes only when
 * something is new. Returns the stored sections, or null when the brand has no `sidebarReveal`
 * (or it's damaged): nothing here ever starts Coming up for a brand that didn't finish the welcome.
 */
export async function addSidebarShown(
  id: string,
  keys: readonly string[],
  opened?: { key: string; at: string },
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<string[] | null> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const stored = SidebarRevealSchema.safeParse(snap.data()?.sidebarReveal);
    if (!stored.success) return null;
    const next = unionShown(stored.data.shown, keys);
    if (next.length === stored.data.shown.length) return stored.data.shown;
    const record = opened && next.includes(opened.key) && !stored.data.shown.includes(opened.key);
    const nextOpened = record
      ? [...stored.data.opened, { key: opened.key, at: opened.at.slice(0, 40) }].slice(-SIDEBAR_REVEAL_MAX)
      : stored.data.opened;
    tx.update(ref, { sidebarReveal: { ...stored.data, shown: next, opened: nextOpened } });
    return next;
  });
}

/** Record the fonts found on the brand's website (null = forget them). Everything else is kept. */
export async function setTenantSiteFonts(
  id: string,
  fonts: SiteFonts | null,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<void> {
  const next = fonts === null ? null : SiteFontsSchema.parse(fonts);
  const ref = db.collection("tenants").doc(id);
  const now = new Date().toISOString();
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const { siteFonts: _old, ...kept } = storedImageStyle(snap.data()) ?? { defaultStyleId: null };
    tx.update(ref, { imageStyle: JSON.parse(JSON.stringify(next ? { ...kept, siteFonts: next } : kept)), updatedAt: now });
  });
}

/**
 * A logo was deleted: if the Email style uses it, null the style's logo so emails fall back
 * to the name band (never a broken image). A transaction, so a Save that picks another logo
 * meanwhile is never undone. Returns whether it cleared.
 */
export async function clearTenantEmailStyleLogo(
  tenantId: string,
  filename: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(tenantId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const style = snap.data()?.emailStyle as { logo?: { filename?: unknown } | null } | undefined;
    if (!snap.exists || style?.logo?.filename !== filename) return false;
    tx.update(ref, { "emailStyle.logo": null, updatedAt: new Date().toISOString() });
    return true;
  });
}

/**
 * A header image was deleted: if the Email style uses it, remove the style's `headerImage`
 * so emails go back to the header colour (never a broken image); everything else is kept.
 * A transaction on the raw doc, so a Save that picks another image meanwhile is never
 * undone. Returns whether it cleared.
 */
export async function clearTenantEmailStyleHeaderImage(
  tenantId: string,
  filename: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(tenantId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const style = snap.data()?.emailStyle as { headerImage?: { filename?: unknown } | null } | undefined;
    if (!snap.exists || style?.headerImage?.filename !== filename) return false;
    tx.update(ref, { "emailStyle.headerImage": FieldValue.delete(), updatedAt: new Date().toISOString() });
    return true;
  });
}

/**
 * Write one channel's learned post-performance patterns (top-level `learnedPostPatterns`,
 * control-plane). A DOTTED per-channel field-path update so it touches ONLY that channel's
 * fragment — a concurrent synthesis on another channel, or a whole-tenant write, can't clobber
 * it, and it can't clobber brandKit/brandVoice. Firestore auto-creates the intermediate maps.
 *
 * `after` is the newest version the writer knew of (0 for none). When there is a newer one by now, as when
 * a person went back to an earlier version meanwhile, nothing is written. Returns whether it was.
 */
export async function setTenantLearnedChannelPatterns(
  id: string,
  channel: string,
  fragment: LearnedChannelPatterns,
  after?: number,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const stored = (await tx.get(ref)).data()?.learnedPostPatterns as { channelFragments?: Record<string, { latestVersion?: number }> } | undefined;
    if (after !== undefined && (stored?.channelFragments?.[channel]?.latestVersion ?? 0) !== after) return false;
    const now = new Date().toISOString();
    tx.update(ref, {
      [`learnedPostPatterns.channelFragments.${channel}`]: { ...fragment, updatedAt: now },
      "learnedPostPatterns.updatedAt": now,
      updatedAt: now,
    });
    return true;
  });
}

/** Store/replace a tenant's encrypted git OAuth connection (control-plane). */
export async function setTenantGitConnection(
  id: string,
  provider: "github" | "gitlab",
  conn: GitConnection,
): Promise<void> {
  await getDb()
    .collection("tenants")
    .doc(id)
    .update({
      [`gitConnections.${provider}`]: conn,
      updatedAt: new Date().toISOString(),
    });
}

/**
 * Replace the repos a tenant's git connection may be used for. A transaction that
 * returns false and writes nothing when the connection is gone: a dotted write after a
 * racing Disconnect would leave a partial map (repos with no provider or connectedAt)
 * that TenantSchema.parse rejects, so the brand would fail to load for everyone.
 */
export async function setTenantGitRepos(
  id: string,
  provider: "github" | "gitlab",
  repos: GitSelectedRepo[],
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !storedGitConnection(snap.data(), provider)) return false;
    const now = new Date().toISOString();
    tx.update(ref, {
      [`gitConnections.${provider}.repos`]: repos,
      [`gitConnections.${provider}.reposUpdatedAt`]: now,
      updatedAt: now,
    });
    return true;
  });
}

/**
 * Keep a GitHub App connection's account as GitHub names it now (ADR-0030): the login, which an
 * organisation can rename, and whether it is a person or an organisation, for the install's own
 * settings link. A transaction that writes only while the brand's connection is still that install
 * (a relink or a Disconnect in between wins), and only what changed. A login GitHub didn't give
 * never clears the stored one. Returns whether it wrote.
 */
export async function refreshTenantGitAppAccount(
  id: string,
  installationId: number,
  account: { accountLogin: string | null; accountType: "User" | "Organization" | null },
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const conn = snap.exists ? (storedGitConnection(snap.data(), "github") as Record<string, unknown> | null) : null;
    if (!conn || conn.kind !== "app" || conn.installationId !== installationId) return false;
    const next: Record<string, string> = {};
    if (account.accountLogin && account.accountLogin !== conn.accountLogin) next["gitConnections.github.accountLogin"] = account.accountLogin;
    if (account.accountType && account.accountType !== conn.accountType) next["gitConnections.github.accountType"] = account.accountType;
    if (!Object.keys(next).length) return false;
    tx.update(ref, { ...next, updatedAt: new Date().toISOString() });
    return true;
  });
}

/**
 * Note whether a GitHub App connection's installation has accepted Work's delivery reads (pull
 * requests, checks and commit statuses, ADR-0038), as the delivery lane read it. A transaction that
 * writes only while the brand's connection is still that installation, and only when the value
 * changes, so a relink, another install or a Disconnect in between wins. The lane calls it for an
 * installation's own acceptance only, never when the App itself doesn't ask for the reads. Returns
 * whether it wrote.
 */
export async function noteTenantGitDelivery(
  id: string,
  installationId: number,
  accepted: boolean,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
  now: Date = new Date(),
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const conn = snap.exists ? (storedGitConnection(snap.data(), "github") as Record<string, unknown> | null) : null;
    if (!conn || conn.kind !== "app" || conn.installationId !== installationId) return false;
    const was = conn.delivery as { accepted?: unknown } | undefined;
    if (was && was.accepted === accepted) return false;
    const at = now.toISOString();
    tx.update(ref, { "gitConnections.github.delivery": { accepted, at }, updatedAt: at });
    return true;
  });
}

/**
 * Replace the repositories a GitHub App connection may read (ADR-0030, addendum of 2026-11-30), after an
 * admin who sees the whole install came back from changing it on GitHub. A transaction that writes only
 * while the brand's connection is still that install, so a relink, another install or a Disconnect in
 * between wins and nothing is written onto a gone connection. The list is replaced whole. Returns
 * whether it wrote.
 */
export async function setTenantGitSeenRepos(
  id: string,
  installationId: number,
  seen: GitSeenRepos,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const parsed = GitSeenReposSchema.parse(seen);
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const conn = snap.exists ? (storedGitConnection(snap.data(), "github") as Record<string, unknown> | null) : null;
    if (!conn || conn.kind !== "app" || conn.installationId !== installationId) return false;
    const now = new Date().toISOString();
    tx.update(ref, { "gitConnections.github.seenRepos": parsed, updatedAt: now });
    return true;
  });
}

/**
 * Drop the repositories that are no longer on a GitHub App install from the brand's list (ADR-0030, addendum
 * of 2026-11-30), so one removed and added back later needs a fresh whole-install check. `onInstall` is every
 * repository id a complete listing of the install gave. A compare-and-set like setTenantGitSeenRepos, keyed on
 * the install id, and also on the list the caller read (`takenAt`), so a newer list written meanwhile is never
 * cut. Only ever removes; keeps when and by whom the list was taken. Returns whether it wrote.
 */
export async function pruneTenantGitSeenRepos(
  id: string,
  installationId: number,
  takenAt: string,
  onInstall: readonly number[],
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  const still = new Set(onInstall);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const conn = snap.exists ? (storedGitConnection(snap.data(), "github") as Record<string, unknown> | null) : null;
    if (!conn || conn.kind !== "app" || conn.installationId !== installationId) return false;
    const seen = GitSeenReposSchema.safeParse(conn.seenRepos);
    if (!seen.success || seen.data.takenAt !== takenAt) return false;
    const repos = seen.data.repos.filter((r) => still.has(r.id));
    if (repos.length === seen.data.repos.length) return false;
    tx.update(ref, { "gitConnections.github.seenRepos": { ...seen.data, repos }, updatedAt: new Date().toISOString() });
    return true;
  });
}

type EncBlob = { ct: string; iv: string; tag: string };

/** The raw stored connection for a provider, or null when there is none. */
function storedGitConnection(
  data: Record<string, unknown> | undefined,
  provider: "github" | "gitlab",
): { enc?: { ct?: unknown } } | null {
  const conns = data?.gitConnections as Record<string, unknown> | undefined;
  const conn = conns?.[provider];
  return conn && typeof conn === "object" ? (conn as { enc?: { ct?: unknown } }) : null;
}

/**
 * Store a refreshed git access token, compare-and-set on the access token it replaces.
 * "gone" = the connection was removed (a Disconnect won: nothing is written, so a
 * refresh never brings it back). "stale" = another request already stored a newer
 * token (enc.ct differs): nothing is written, re-read and use the stored one. "saved"
 * = the new enc, refreshEnc and expiresAt are stored and any reconnect mark is cleared.
 * Dotted writes inside the transaction, so provider, connectedAt and repos stay.
 */
export async function swapTenantGitToken(
  id: string,
  provider: "github" | "gitlab",
  expectedCt: string,
  next: { enc: EncBlob; refreshEnc: EncBlob | null; expiresAt: string | null },
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<"saved" | "stale" | "gone"> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const conn = snap.exists ? storedGitConnection(snap.data(), provider) : null;
    if (!conn) return "gone";
    if (conn.enc?.ct !== expectedCt) return "stale";
    tx.update(ref, {
      [`gitConnections.${provider}.enc`]: next.enc,
      [`gitConnections.${provider}.refreshEnc`]: next.refreshEnc,
      [`gitConnections.${provider}.expiresAt`]: next.expiresAt,
      [`gitConnections.${provider}.reconnect`]: FieldValue.delete(),
      updatedAt: new Date().toISOString(),
    });
    return "saved";
  });
}

/**
 * Mark a git connection as needing reconnecting, only while it still holds the access
 * token the caller saw (enc.ct equals expectedCt). A slower request can't mark a
 * connection another request has just refreshed, and nothing is written onto a
 * deleted connection. Returns whether it wrote.
 */
export async function markTenantGitReconnect(
  id: string,
  provider: "github" | "gitlab",
  expectedCt: string,
  reason: GitReconnectReason,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const conn = snap.exists ? storedGitConnection(snap.data(), provider) : null;
    if (!conn || conn.enc?.ct !== expectedCt) return false;
    const now = new Date().toISOString();
    tx.update(ref, {
      [`gitConnections.${provider}.reconnect`]: { at: now, reason },
      updatedAt: now,
    });
    return true;
  });
}

/** Remove a git connection's reconnect mark, on the same compare-and-set terms as
 *  markTenantGitReconnect. Returns whether it wrote. */
export async function clearTenantGitReconnect(
  id: string,
  provider: "github" | "gitlab",
  expectedCt: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const conn = snap.exists ? storedGitConnection(snap.data(), provider) : null;
    if (!conn || conn.enc?.ct !== expectedCt) return false;
    tx.update(ref, {
      [`gitConnections.${provider}.reconnect`]: FieldValue.delete(),
      updatedAt: new Date().toISOString(),
    });
    return true;
  });
}

/** Remove a tenant's git OAuth connection for a provider. */
export async function deleteTenantGitConnection(
  id: string,
  provider: "github" | "gitlab",
): Promise<void> {
  await getDb()
    .collection("tenants")
    .doc(id)
    .update({
      [`gitConnections.${provider}`]: FieldValue.delete(),
      updatedAt: new Date().toISOString(),
    });
}

/** Store (or replace) a tenant's social OAuth connection for a platform. */
export async function setTenantSocialConnection(
  id: string,
  platform: "x" | "instagram" | "linkedin" | "linkedin_org",
  conn: SocialConnection,
): Promise<void> {
  await getDb()
    .collection("tenants")
    .doc(id)
    .update({
      [`socialConnections.${platform}`]: conn,
      updatedAt: new Date().toISOString(),
    });
}

/** The raw stored social connection for a platform, or null when there is none. */
function storedSocialConnection(
  data: Record<string, unknown> | undefined,
  platform: string,
): { enc?: { ct?: unknown } } | null {
  const conns = data?.socialConnections as Record<string, unknown> | undefined;
  const conn = conns?.[platform];
  return conn && typeof conn === "object" ? (conn as { enc?: { ct?: unknown } }) : null;
}

/**
 * Store a refreshed social token, compare-and-set on the access token it replaces (the
 * same terms as swapTenantGitToken). "gone" = the connection was removed (a Disconnect
 * won): nothing is written, so a refresh during a publish run never brings it back.
 * "stale" = the stored token is no longer the one that was refreshed (a reconnect or
 * another refresh got there first): nothing is written. "saved" = enc, refreshEnc,
 * expiresAt and scope are stored as dotted writes inside the transaction, so platform,
 * handle, userId, orgs and connectedAt stay as they are. A scope that isn't a string
 * keeps the stored one (the schema has no null scope).
 */
export async function swapTenantSocialToken(
  id: string,
  platform: "x" | "instagram" | "linkedin" | "linkedin_org",
  expectedCt: string,
  next: { enc: EncBlob; refreshEnc: EncBlob | null; expiresAt: string | null; scope?: string | null },
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<"saved" | "stale" | "gone"> {
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const conn = snap.exists ? storedSocialConnection(snap.data(), platform) : null;
    if (!conn) return "gone";
    if (conn.enc?.ct !== expectedCt) return "stale";
    tx.update(ref, {
      [`socialConnections.${platform}.enc`]: next.enc,
      [`socialConnections.${platform}.refreshEnc`]: next.refreshEnc,
      [`socialConnections.${platform}.expiresAt`]: next.expiresAt,
      ...(typeof next.scope === "string" ? { [`socialConnections.${platform}.scope`]: next.scope } : {}),
      updatedAt: new Date().toISOString(),
    });
    return "saved";
  });
}

/**
 * Remove a tenant's social OAuth connection for a platform, and its webhook map entry
 * when THIS tenant holds it. One transaction: the connection and the map entry go
 * together or not at all. Another brand that connected the same account first keeps
 * its attribution (this brand got `held_by_other` when it connected). When the holder
 * disconnects, the entry is freed, not handed to another brand.
 */
export async function deleteTenantSocialConnection(
  id: string,
  platform: "x" | "instagram" | "linkedin" | "linkedin_org",
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<void> {
  const ref = db.collection("tenants").doc(id);
  await db.runTransaction(async (tx) => {
    // All reads before any write.
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const conns = (snap.data()?.socialConnections ?? {}) as Record<string, { userId?: string }>;
    const userId = conns[platform]?.userId;
    const subRef =
      typeof userId === "string" && userId
        ? db.collection(SOCIAL_SUBSCRIPTIONS).doc(socialSubId(platform, userId))
        : null;
    const sub = subRef ? await tx.get(subRef) : null;
    if (subRef && sub?.exists && sub.data()?.tenantId === id) tx.delete(subRef);
    tx.update(ref, {
      [`socialConnections.${platform}`]: FieldValue.delete(),
      updatedAt: new Date().toISOString(),
    });
  });
}

/**
 * Reverse index `platform:userId → tenant`, in the control-plane DB. Inbound
 * engagement webhooks (X Account Activity) identify only the connected ACCOUNT
 * (for_user_id), so this O(1) lookup attributes an event to a tenant + region with
 * no scan. Written when an account connects, removed on disconnect.
 */
export interface SocialSubscription {
  tenantId: string;
  region: Region;
  platform: "x" | "instagram" | "linkedin";
  userId: string;
  handle?: string;
  connectedAt: string;
}
const SOCIAL_SUBSCRIPTIONS = "social_subscriptions";
const socialSubId = (platform: string, userId: string) => `${platform}:${userId}`;

/**
 * Claim the attribution map for an account, transactionally. First-active-connector-
 * wins: if the account is already mapped to a DIFFERENT tenant, we do NOT silently
 * reroute its inbound engagement (both parties proved OAuth ownership; the current
 * holder keeps attribution until it disconnects, which frees the map). Returns
 * "held_by_other" in that case so the caller can surface it.
 */
export async function setSocialSubscription(
  sub: SocialSubscription,
): Promise<"set" | "held_by_other"> {
  const db = getDb();
  const ref = db.collection(SOCIAL_SUBSCRIPTIONS).doc(socialSubId(sub.platform, sub.userId));
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const existing = snap.exists ? (snap.data() as SocialSubscription) : null;
    if (existing && existing.tenantId !== sub.tenantId) {
      return "held_by_other";
    }
    tx.set(ref, { ...sub, updatedAt: new Date().toISOString() });
    return "set";
  });
}

export async function getSocialSubscription(
  platform: string,
  userId: string,
): Promise<SocialSubscription | null> {
  const snap = await getDb()
    .collection(SOCIAL_SUBSCRIPTIONS)
    .doc(socialSubId(platform, userId))
    .get();
  return snap.exists ? (snap.data() as SocialSubscription) : null;
}

export async function deleteSocialSubscription(platform: string, userId: string): Promise<void> {
  await getDb().collection(SOCIAL_SUBSCRIPTIONS).doc(socialSubId(platform, userId)).delete();
}

/**
 * Atomically read-modify-write a tenant's `emailSenderConfig` inside a Firestore
 * transaction. The `domains[]` array has several concurrent writers — the domain
 * auto-poll, manual Verify, add-domain, and the web-routing DNS challenge — all
 * mutating the same map field, so a plain read-modify-write loses updates (the
 * last writer overwrites the whole array). `mutate` receives the FRESHEST config
 * read inside the transaction and returns the next one; returning it unchanged is
 * a valid no-op-ish write. Returns the persisted config.
 */
export async function updateTenantSenderConfig(
  id: string,
  mutate: (current: EmailSenderConfig) => EmailSenderConfig,
): Promise<EmailSenderConfig> {
  const db = getDb();
  const ref = db.collection("tenants").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = EmailSenderConfigSchema.parse(snap.data()?.emailSenderConfig ?? {});
    const next = mutate(current);
    tx.update(ref, { emailSenderConfig: next, updatedAt: new Date().toISOString() });
    return next;
  });
}

/**
 * Backfill the brand favicon on an EXISTING tenant (for docs created before the
 * field existed). Idempotent: only writes when `faviconUrl` is empty, deriving
 * it from the stored `rootDomain`. Unlike `region`, the favicon is mutable, so a
 * targeted update here is safe. Returns what it did.
 */
export async function backfillTenantFavicon(
  id: string,
): Promise<"set" | "already_set" | "not_found"> {
  const ref = getDb().collection("tenants").doc(id);
  const snap = await ref.get();
  if (!snap.exists) return "not_found";
  const data = snap.data() ?? {};
  if (typeof data.faviconUrl === "string" && data.faviconUrl.length > 0) {
    return "already_set";
  }
  const faviconUrl = deriveFaviconUrl(String(data.rootDomain ?? ""));
  if (!faviconUrl) return "already_set"; // no domain to derive from — nothing to do
  await ref.update({ faviconUrl, updatedAt: new Date().toISOString() });
  return "set";
}

/**
 * Add an allow-listed ORIGIN to a tenant (host→tenant routing for custom
 * domains). Read-modify-write on the control-plane doc; idempotent (a duplicate
 * is a no-op). Returns whether the array actually changed. Trust/uniqueness
 * checks live in the web-routing provisioner — this is the persistence step.
 */
export async function addAllowedOrigin(
  tenantId: string,
  origin: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<{ added: boolean }> {
  const ref = db.collection("tenants").doc(tenantId);
  // In a transaction, so of two calls at once only one is told it added the origin: the caller
  // that may take it back again (provisionWebRouting) never removes one another call granted.
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new TenantIsolationError(`tenant ${tenantId} not found`);
    const current = (snap.data()?.allowedOrigins as string[] | undefined) ?? [];
    if (current.includes(origin)) return { added: false };
    tx.update(ref, {
      allowedOrigins: [...current, origin],
      updatedAt: new Date().toISOString(),
    });
    return { added: true };
  });
}

/** Remove an allow-listed origin from a tenant (revoke web routing). Idempotent. */
export async function removeAllowedOrigin(
  tenantId: string,
  origin: string,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<{ removed: boolean }> {
  const ref = db.collection("tenants").doc(tenantId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { removed: false };
    const current = (snap.data()?.allowedOrigins as string[] | undefined) ?? [];
    if (!current.includes(origin)) return { removed: false };
    tx.update(ref, {
      allowedOrigins: current.filter((o) => o !== origin),
      updatedAt: new Date().toISOString(),
    });
    return { removed: true };
  });
}

/**
 * Append-only audit entry for a domain a brand was given or gave up, in the flat
 * control-plane `domain_grants` collection: web routing (including the email-match
 * fast path), a page address, or, with `use: "sending"`, a domain it may send
 * email from. So a domain claim is always traceable, and a domain one brand had
 * is known after it lets go of it (listDomainGrants in ./registry.ts).
 */
export interface DomainGrantAudit {
  tenantId: string;
  host: string;
  action: "grant" | "revoke";
  /** Set for a sending domain; absent for web routing and page addresses. */
  use?: "sending";
  method?: string;
  actorUid?: string;
  recaptcha?: string;
  createdAt: string;
}

export async function logDomainGrant(
  entry: DomainGrantAudit,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<void> {
  const id = `${entry.tenantId}_${entry.host}_${entry.createdAt}`.replace(/[^\w.-]/g, "_");
  try {
    await db.collection("domain_grants").doc(id).create({ ...entry });
  } catch (err) {
    if (isAlreadyExists(err)) return; // dup audit write — fine
    throw err;
  }
}

/**
 * Record a user↔tenant membership in the flat control-plane `tenant_users`
 * collection (the writer side of getTenantsForUser / getTenantMembership). The
 * doc id is deterministic (`${tenantId}_${userId}`) so a repeat call is a no-op
 * via the atomic `create()` rather than a duplicate row — i.e. idempotent.
 */
export async function addTenantMember(
  userId: string,
  tenantId: string,
  role: TenantRole = "admin",
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<void> {
  const id = `${tenantId}_${userId}`;
  try {
    await db
      .collection("tenant_users")
      .doc(id)
      .create({ userId, tenantId, role, joinedAt: new Date().toISOString() });
  } catch (err) {
    if (isAlreadyExists(err)) return; // already a member — idempotent
    throw err;
  }
}
