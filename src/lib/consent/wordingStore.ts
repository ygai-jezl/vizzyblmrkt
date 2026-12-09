import { commitSettingsChange, forTenant, readSetting, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { EventActor } from "@/lib/ontology/events";
import { getSettingsVersion } from "@/lib/settings/history";
import { resolvePrivacyUrl } from "@/lib/email/footer";
import { resolveFooterBrand } from "@/lib/email/sender";
import { resolveProductName, type Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import { isConsentWordingEnabled } from "./flags";
import {
  applyWordingSave,
  defaultWords,
  fillWords,
  formKindOf,
  ideaOfKey,
  offersFor,
  parseVersion,
  statementFor,
  textInVersion,
  WORDING_SUBJECT,
  type Statement,
  type WordingKind,
  type WordingSave,
  type WordingSetting,
} from "./wording";

/**
 * Reads and saves of what people agree to (piece F3, CONSENT_WORDING_ENABLED), through the settings
 * log only: the setting is the newest version of `consent:wording`, and each save is one version
 * (src/lib/tenant/settingsLog.ts). The callers check the switch; `shownWords` checks it itself, so
 * a public page shows nothing new while it is off.
 */

export interface StoredWording {
  setting: WordingSetting | null;
  /** The setting's rev: 0 before the first save. A save names it. */
  rev: number;
}

export async function readWording(ctx: TenantContext, db?: FirestoreLike): Promise<StoredWording> {
  const stored = await readSetting<WordingSetting>(ctx, WORDING_SUBJECT, db);
  return { setting: stored?.value ?? null, rev: stored?.rev ?? 0 };
}

export type SaveWordingResult =
  | { ok: true; rev: number; setting: WordingSetting }
  /** settings_changed: someone saved since (409). unchanged: nothing to save. idea_not_found: no such idea in this brand (404). */
  | { ok: false; error: "settings_changed" | "unchanged" | "idea_not_found" };

/** What an idea's own words are called in History. */
export const ownWordsLabel = (ideaName: string) => `Own words for ${ideaName}`.slice(0, 200);

/** One statement's save: new words, the offers box on or off, or back to the words before. */
export async function saveWording(
  ctx: TenantContext,
  save: WordingSave,
  by: EventActor,
  opts: { db?: FirestoreLike; nowIso?: string } = {},
): Promise<SaveWordingResult> {
  const nowIso = opts.nowIso ?? new Date().toISOString();
  const campaignId = ideaOfKey(save.key);
  let label = "";
  if (campaignId) {
    const campaign = await forTenant(ctx, opts.db).campaigns.getById(campaignId);
    if (!campaign) return { ok: false, error: "idea_not_found" };
    label = ownWordsLabel(resolveProductName(campaign) || campaign.id);
  }
  const now = await readWording(ctx, opts.db);
  if (now.rev !== save.baseRev) return { ok: false, error: "settings_changed" };
  const next = applyWordingSave(now.setting, save, save.baseRev + 1, label, nowIso);
  if (next === "unchanged") return { ok: false, error: "unchanged" };
  const r = await commitSettingsChange(ctx, { subject: WORDING_SUBJECT, baseRev: save.baseRev, value: next, by, source: "editor", nowIso }, opts.db);
  if (!r.ok) return { ok: false, error: "settings_changed" };
  return { ok: true, rev: r.rev, setting: next };
}

/** A version's words as saved (the names still as {brand} and {idea}), and when they came in; null when YouGrow has none. */
export async function wordsOfVersion(ctx: TenantContext, version: string | null | undefined, db?: FirestoreLike): Promise<{ text: string; since: string | null } | null> {
  const ref = parseVersion(version);
  if (!ref) return null;
  if (ref.by === "default") {
    const text = defaultWords(ref.edition, ref.kind);
    return text ? { text, since: null } : null;
  }
  const v = await getSettingsVersion(ctx, WORDING_SUBJECT, ref.rev, db).catch(() => null);
  const text = v ? textInVersion(v.snapshot, ref.rev) : null;
  return text ? { text, since: v!.savedAt } : null;
}

/** The names the words are filled in with: the brand's and the idea's. */
export function wordingNames(tenant: Tenant | null | undefined, campaign: Pick<Campaign, "productName" | "waitlistName"> & Partial<Campaign>): { brand: string; idea: string } {
  return { brand: tenant?.tenantName?.trim() || resolveFooterBrand(tenant, campaign), idea: resolveProductName(campaign) };
}

/** A statement as a page shows it: the words with the names filled in, and the version it keeps. */
export interface ShownStatement {
  words: string;
  version: string;
}

/** What a public form shows under its button (switch on), and the optional box. */
export interface ShownWording {
  statement: ShownStatement;
  /** The offers box, while the brand has it on. */
  offers: ShownStatement | null;
  /** The brand's privacy policy, linked beside the words; null when there is none. */
  privacyUrl: string | null;
}

const shown = (s: Statement, names: { brand: string; idea: string }): ShownStatement => ({ words: fillWords(s.text, names), version: s.version });

/**
 * What an idea's public form shows (the hosted page, the embed, the Confirm page), or null while
 * the switch is off. A setting that can't be read shows YouGrow's words, so a form never goes
 * without them.
 */
export async function shownWords(ctx: TenantContext, campaign: Campaign, tenant: Tenant | null, db?: FirestoreLike): Promise<ShownWording | null> {
  if (!isConsentWordingEnabled()) return null;
  const { setting } = await readWording(ctx, db).catch(() => ({ setting: null, rev: 0 }));
  const names = wordingNames(tenant, campaign);
  const offers = offersFor(setting);
  return {
    statement: shown(statementFor(setting, campaign.id, formKindOf(campaign)), names),
    offers: offers ? shown(offers, names) : null,
    privacyUrl: resolvePrivacyUrl(tenant) || null,
  };
}

/**
 * The version a sign-up keeps, from what its form sent: the version the page showed when it is one
 * YouGrow has words for (the words may have changed since the page loaded), else the one shown now.
 * Never rejects the sign-up.
 */
export async function keptVersion(ctx: TenantContext, sent: string | null | undefined, now: string, kind: WordingKind, db?: FirestoreLike): Promise<string> {
  if (!sent || sent === now) return now;
  const ref = parseVersion(sent);
  // YouGrow's words of another kind (the box's words sent as the form's) never stand for these.
  if (!ref || (ref.by === "default" && ref.kind !== kind)) return now;
  return (await wordsOfVersion(ctx, sent, db)) ? sent : now;
}

/**
 * The offers box's version a sign-up keeps when they ticked it: as `keptVersion`, against the box
 * shown now; when the brand turned the box off since the page loaded, the version the page showed if
 * YouGrow has those words (they did tick it). Null when nothing was ticked.
 */
export async function keptOffersVersion(ctx: TenantContext, sent: string | null | undefined, now: ShownStatement | null, db?: FirestoreLike): Promise<string | null> {
  if (!sent) return null;
  if (now) return keptVersion(ctx, sent, now.version, "offers", db);
  const ref = parseVersion(sent);
  if (!ref || (ref.by === "default" && ref.kind !== "offers")) return null;
  return (await wordsOfVersion(ctx, sent, db)) ? sent : null;
}

/** What a sign-up form is given (SignupForm's `consent`): the words, the versions it sends back and the privacy link's label. */
export function formConsent(shown: ShownWording | null, privacyLabel: string): { words: string; version: string; privacyUrl: string | null; privacyLabel: string; offers: ShownStatement | null } | undefined {
  if (!shown) return undefined;
  return { words: shown.statement.words, version: shown.statement.version, privacyUrl: shown.privacyUrl, privacyLabel, offers: shown.offers };
}

/**
 * What a press of Confirm subscription agreed to (F3): the version of the words the Confirm page
 * showed and the offers box's when ticked, each checked as a form's are. Null while the switch is off,
 * or for a link only list, whose page keeps its own line.
 */
export async function confirmPageWords(
  ctx: TenantContext,
  campaign: Pick<Campaign, "id" | "linkOnly" | "idea">,
  sent: { consentVersion?: string | null; offersVersion?: string | null },
  db?: FirestoreLike,
): Promise<{ textVersion: string; offersVersion: string | null } | null> {
  if (!isConsentWordingEnabled() || campaign.linkOnly) return null;
  const { setting } = await readWording(ctx, db).catch(() => ({ setting: null, rev: 0 }));
  const kind = formKindOf(campaign);
  const now = statementFor(setting, campaign.id, kind);
  const box = offersFor(setting);
  return {
    textVersion: await keptVersion(ctx, sent.consentVersion, now.version, kind, db).catch(() => now.version),
    offersVersion: await keptOffersVersion(ctx, sent.offersVersion, box ? { words: box.text, version: box.version } : null, db).catch(() => null),
  };
}
