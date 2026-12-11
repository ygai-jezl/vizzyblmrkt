import { forTenant, getTenantById, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { actorOf } from "@/lib/ontology/events";
import { CONSENT_WAYS } from "@/lib/audience/newPerson";
import { resolvePrivacyUrl } from "@/lib/email/footer";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import {
  DEFAULT_EDITION,
  defaultVersion,
  defaultWords,
  fillWords,
  formKindOf,
  ideaKey,
  statementFor,
  WORDING_LABELS,
  WordingSaveSchema,
  type FormKind,
  type WordingItem,
  type WordingKind,
  type WordingSetting,
} from "./wording";
import { readWording, saveWording, wordingNames } from "./wordingStore";

/**
 * Settings › Sending › What people agree to, and an idea's own words (CONSENT_WORDING_ENABLED): what
 * the screens read and how a save is answered. The routes check the origin, the switch and the
 * session; members read, admins change. Nothing here is personal: statements, versions and names.
 */

/** One statement as the card shows it: the words as written (the names as {brand} and {idea}). */
export interface WordingRow {
  key: string;
  label: string;
  text: string;
  /** The version id a sign-up keeps: `4`, or `d1.signup` for YouGrow's words. */
  version: string;
  /** When these words were saved; null for YouGrow's. */
  since: string | null;
  by: "default" | "brand" | "idea";
  /** The offers box: shown on forms. */
  on?: boolean;
}

/** An idea's words, on its settings: what its forms show now, filled in, and whether they are its own. */
export interface IdeaWording {
  key: string;
  name: string;
  kind: FormKind;
  /** The words as written, and filled in with the names. */
  text: string;
  words: string;
  version: string;
  since: string | null;
  by: "default" | "brand" | "idea";
}

export interface WordingView {
  rev: number;
  rows: WordingRow[];
  /** How the team can record agreement by hand: a fixed list, shown for completeness. */
  hand: string[];
  privacyUrl: string | null;
  /** The brand set its own privacy policy; false: forms link to the deployment's default, if any. */
  privacyOwn: boolean;
  canEdit: boolean;
  idea?: IdeaWording;
}

const live = (items: readonly WordingItem[], key: string) => items.find((i) => i.key === key && !i.archivedAt) ?? null;

function brandRow(setting: WordingSetting | null, kind: WordingKind): WordingRow {
  const item = live(setting?.items ?? [], kind);
  const own = item?.text && item.version ? item : null;
  return {
    key: kind,
    label: WORDING_LABELS[kind],
    text: own?.text ?? defaultWords(DEFAULT_EDITION, kind)!,
    version: own ? String(own.version) : defaultVersion(kind),
    since: own?.since ?? null,
    by: own ? "brand" : "default",
    ...(kind === "offers" ? { on: item?.on === true } : {}),
  };
}

function ideaWording(setting: WordingSetting | null, campaign: Campaign, tenant: Tenant | null): IdeaWording {
  const kind = formKindOf(campaign);
  const s = statementFor(setting, campaign.id, kind);
  const item = s.by === "default" ? null : live(setting?.items ?? [], s.by === "idea" ? ideaKey(campaign.id) : kind);
  const names = wordingNames(tenant, campaign);
  return { key: ideaKey(campaign.id), name: names.idea, kind, text: s.text, words: fillWords(s.text, names), version: s.version, since: item?.since ?? null, by: s.by };
}

/** What the card (and an idea's settings, with `ideaId`) reads. Null when the idea isn't this brand's. */
export async function wordingView(ctx: TenantContext, opts: { ideaId?: string | null; db?: FirestoreLike; tenant?: Tenant | null } = {}): Promise<WordingView | null> {
  const [{ setting, rev }, tenant, campaign] = await Promise.all([
    readWording(ctx, opts.db),
    opts.tenant !== undefined ? opts.tenant : getTenantById(ctx.tenantId, ...(opts.db ? [opts.db] : [])).catch(() => null),
    opts.ideaId ? forTenant(ctx, opts.db).campaigns.getById(opts.ideaId) : Promise.resolve(null),
  ]);
  if (opts.ideaId && !campaign) return null;
  return {
    rev,
    rows: (["signup", "newsletter", "offers"] as const).map((k) => brandRow(setting, k)),
    hand: CONSENT_WAYS.map((w) => w.label),
    privacyUrl: resolvePrivacyUrl(tenant) || null,
    privacyOwn: Boolean(tenant?.emailSenderConfig?.privacyPolicyUrl?.trim()),
    canEdit: ctx.role === "admin",
    ...(campaign ? { idea: ideaWording(setting, campaign, tenant) } : {}),
  };
}

/** A route's answer: its status and body. */
export interface Answer {
  status: number;
  body: unknown;
}

/**
 * An admin's save: one statement's new words, the offers box on or off, or back to the words before.
 * 400 for a body that isn't one, 404 for another brand's idea, 409 when someone saved in between.
 * Nothing changed answers 200 with the view as it is, and makes no version.
 */
export async function saveWordingAnswer(ctx: TenantContext, body: unknown, opts: { db?: FirestoreLike; nowIso?: string } = {}): Promise<Answer> {
  const parsed = WordingSaveSchema.safeParse(body);
  if (!parsed.success) return { status: 400, body: { error: "invalid_input", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) } };
  const r = await saveWording(ctx, parsed.data, actorOf(ctx), opts);
  if (!r.ok && r.error === "idea_not_found") return { status: 404, body: { error: "not_found" } };
  if (!r.ok && r.error === "settings_changed") return { status: 409, body: { error: "settings_changed" } };
  const ideaId = parsed.data.key.startsWith("idea:") ? parsed.data.key.slice(5) : null;
  const view = await wordingView(ctx, { ideaId, db: opts.db });
  return { status: 200, body: { ...view, saved: r.ok } };
}
