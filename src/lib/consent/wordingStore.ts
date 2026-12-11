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
  isVersionId,
  offersFor,
  parseVersion,
  statementFor,
  textInVersion,
  WORDING_SUBJECT,
  type Statement,
  type VersionMatch,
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

/**
 * A version's words as saved (the names still as {brand} and {idea}), and when they came in, for the
 * statements `match` allows; null when YouGrow has none for them (another statement's version reads
 * as none too).
 */
export async function wordsOfVersion(ctx: TenantContext, version: string | null | undefined, match: VersionMatch, db?: FirestoreLike): Promise<{ text: string; since: string | null } | null> {
  const ref = parseVersion(version);
  if (!ref) return null;
  if (ref.by === "default") {
    const text = match.kinds.includes(ref.kind) ? defaultWords(ref.edition, ref.kind) : null;
    return text ? { text, since: null } : null;
  }
  const v = await getSettingsVersion(ctx, WORDING_SUBJECT, ref.rev, db).catch(() => null);
  const text = v ? textInVersion(v.snapshot, ref.rev, match.keys) : null;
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
 * The version a sign-up keeps of the words its form showed: what the form sent, as sent, when it is a
 * version id at all; null when it sent none (a page from before the switch, or a scripted post), so
 * the Proof says the words weren't kept, never today's words in their place. One YouGrow has no words
 * for is kept too, and its Proof says so. Never rejects the sign-up.
 */
export function keptVersion(sent: string | null | undefined): string | null {
  return isVersionId(sent) ? sent : null;
}

/**
 * The offers box's version a sign-up keeps when they ticked it: only while the brand has the box on
 * now. With the box off, a sent tick is ignored (no grant, nothing kept), so a made-up post can never
 * agree to all of the brand's marketing.
 */
export function keptOffersVersion(sent: string | null | undefined, boxOn: boolean): string | null {
  return boxOn ? keptVersion(sent) : null;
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
  campaign: Pick<Campaign, "id" | "linkOnly">,
  sent: { consentVersion?: string | null; offersVersion?: string | null },
  db?: FirestoreLike,
): Promise<{ textVersion: string | null; offersVersion: string | null } | null> {
  if (!isConsentWordingEnabled() || campaign.linkOnly) return null;
  const { setting } = await readWording(ctx, db).catch(() => ({ setting: null, rev: 0 }));
  return { textVersion: keptVersion(sent.consentVersion), offersVersion: keptOffersVersion(sent.offersVersion, offersFor(setting) !== null) };
}

/** Whether the brand has the offers box on now (the sign-up route asks before it keeps a tick). */
export async function offersBoxOn(ctx: TenantContext, db?: FirestoreLike): Promise<boolean> {
  const { setting } = await readWording(ctx, db).catch(() => ({ setting: null, rev: 0 }));
  return offersFor(setting) !== null;
}
