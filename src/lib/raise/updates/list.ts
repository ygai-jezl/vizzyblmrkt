import { createLaunch } from "@/lib/admin/createLaunch";
import { defaultCampaignSettings } from "@/lib/admin/campaignSettings";
import { isSuppressed } from "@/lib/email/suppression";
import { mayEmailMany } from "@/lib/email/consentCheck";
import { isConsentCheckEnabled } from "@/lib/consent/flags";
import { appendTenantParam } from "@/lib/http/tenantParam";
import { platformOrigin } from "@/lib/platform/origin";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Signup } from "@/lib/types/signup";
import { randomId, RAISE_UPDATE_LIMITS as L } from "./types";
import { UPDATE_WORDS } from "./words";

/**
 * The brand's updates list (RAISE_UPDATES_ENABLED): one launch, marked `raiseUpdates`, that is
 * Just a list (no idea card), link only (its page kept out of search, with no counts, leaderboard,
 * referrals or status check, and its people never sent to Mailchimp) and always confirmed by email.
 * Its id is unguessable, so only people given the link find it. People who join land in People
 * like anyone on a launch.
 */

/** An updates list's id: "ul-" and 20 letters and digits. */
export const LIST_ID = /^ul-[a-z0-9]{20}$/;
export const newListId = () => randomId("ul-", 20);

/** The brand's updates list, or null before it is set up. */
export async function findList(ctx: TenantContext, db?: FirestoreLike): Promise<Campaign | null> {
  const rows = await forTenant(ctx, db).campaigns.find({ where: [["raiseUpdates", "==", true]], limit: 5 });
  return rows.filter((c) => !c.archivedAt).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0] ?? null;
}

/** The list's page, as a person opens it from the link: on the platform's own address, naming the brand. */
export function listPageUrl(ctx: Pick<TenantContext, "tenantId">, campaignId: string, origin: string = platformOrigin()): string {
  return appendTenantParam(`${origin.replace(/\/+$/, "")}/waitlist/${encodeURIComponent(campaignId)}`, ctx.tenantId);
}

/** The launch a list is: its settings, before it is stamped with an id and the brand. Pure. */
export function listLaunch(brand: string, now: string, buttonColor?: string | null): Omit<Campaign, "id" | "tenantId"> {
  const base = defaultCampaignSettings();
  return {
    ...base,
    waitlistName: UPDATE_WORDS.pageTitle(brand),
    productName: UPDATE_WORDS.listName(brand),
    usesFirstnameLastname: false,
    usesLeaderboard: false,
    usesSignupVerification: true,
    hideCounts: true,
    spotsToMoveUponReferral: 0,
    sendEmailCongratulationsOnReferral: false,
    leaderboardLength: 0,
    requiredContactDetail: "EMAIL",
    questions: [{ question_value: UPDATE_WORDS.firmLabel.replace(" (optional)", ""), optional: true, answer_value: null }],
    configurationStyleJson: {
      ...base.configurationStyleJson,
      ...(buttonColor ? { widgetButtonColor: buttonColor } : {}),
      statusDescription: UPDATE_WORDS.pageConfirmed,
      joinButtonLabel: UPDATE_WORDS.pageButton,
      enabledSharePlatforms: [],
    },
    aiConversation: { ...base.aiConversation, enabled: false },
    offboardingEmail: { enabled: false },
    idea: { justAList: true },
    linkOnly: true,
    raiseUpdates: true,
    createdAt: now,
  } as Omit<Campaign, "id" | "tenantId">;
}

/**
 * The settings an updates list must keep, which the launch settings editor may not change: it
 * always asks people to confirm, and shows no counts, leaderboard, referrals, sharing or voice
 * chat. Returns the names of any a save would change. Pure.
 */
export function lockedListFields(settings: Pick<Campaign, "usesSignupVerification" | "usesLeaderboard" | "leaderboardLength" | "hideCounts" | "requiredContactDetail" | "spotsToMoveUponReferral" | "sendEmailCongratulationsOnReferral" | "configurationStyleJson"> & { aiConversation?: { enabled?: boolean } | null }): string[] {
  const out: string[] = [];
  if (settings.usesSignupVerification !== true) out.push("usesSignupVerification");
  if (settings.usesLeaderboard !== false) out.push("usesLeaderboard");
  if (settings.leaderboardLength !== 0) out.push("leaderboardLength");
  if (settings.hideCounts !== true) out.push("hideCounts");
  if (settings.requiredContactDetail !== "EMAIL") out.push("requiredContactDetail");
  if (settings.spotsToMoveUponReferral !== 0) out.push("spotsToMoveUponReferral");
  if (settings.sendEmailCongratulationsOnReferral !== false) out.push("sendEmailCongratulationsOnReferral");
  if ((settings.configurationStyleJson?.enabledSharePlatforms ?? []).length) out.push("enabledSharePlatforms");
  if (settings.aiConversation?.enabled) out.push("aiConversation");
  return out;
}

/** Make the brand's list, or give back the one it has. */
export async function setUpList(ctx: TenantContext, brand: string, opts: { db?: FirestoreLike; now?: Date; buttonColor?: string | null } = {}): Promise<{ list: Campaign; made: boolean }> {
  const had = await findList(ctx, opts.db);
  if (had) return { list: had, made: false };
  const now = (opts.now ?? new Date()).toISOString();
  const repo = forTenant(ctx, opts.db).campaigns;
  const id = await createLaunch(repo, newListId(), listLaunch(brand, now, opts.buttonColor), { explicit: true });
  const list = await repo.getById(id);
  if (!list) throw new Error("list_not_made");
  return { list, made: true };
}

export interface ListPeople {
  /** Confirmed, never unsubscribed, not suppressed, with an email: who an update goes to. */
  confirmed: Signup[];
  waiting: number;
  /** Unsubscribed from the updates. */
  unsubscribed: number;
  /**
   * Confirmed on the list but unsubscribed from all the brand's emails before: joining the updates
   * never lifts that, so they get no update.
   */
  optedOut: number;
}

/**
 * Who is on the list, read whole (it holds at most a few hundred people). With the consent check on
 * (F2) the record says who an update goes to, as each email asks it: someone who unsubscribed from
 * everything and then confirmed this list again gets updates again (that list only), and anyone the
 * record stops is opted out. A confirmed person the record says nothing about counts as confirmed:
 * their email writes the agreement again from the sign-up.
 */
export async function listPeople(ctx: TenantContext, campaignId: string, db?: FirestoreLike): Promise<ListPeople> {
  const rows = await forTenant(ctx, db).signups.find({ where: [["campaignId", "==", campaignId]], limit: L.recipients * 2 + 100 });
  if (isConsentCheckEnabled()) return listPeopleFromRecord(ctx, campaignId, rows, db);
  let waiting = 0;
  let unsubscribed = 0;
  let optedOut = 0;
  const confirmed: Signup[] = [];
  for (const s of rows) {
    if (s.status === "deleted" || s.status === "offboarded") continue;
    if (s.unsubscribedAt) {
      unsubscribed += 1;
      continue;
    }
    if (s.status === "unverified") {
      waiting += 1;
      continue;
    }
    if (s.status !== "verified_active" || !s.email) continue;
    if (await isSuppressed(ctx, s.email, db)) {
      optedOut += 1;
      continue;
    }
    confirmed.push(s);
  }
  confirmed.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  return { confirmed, waiting, unsubscribed, optedOut };
}

async function listPeopleFromRecord(ctx: TenantContext, campaignId: string, rows: Signup[], db?: FirestoreLike): Promise<ListPeople> {
  let waiting = 0;
  let unsubscribed = 0;
  let optedOut = 0;
  const ask: Signup[] = [];
  for (const s of rows) {
    if (s.status === "deleted" || s.status === "offboarded") continue;
    // Unsubscribed from the updates: confirming the list again clears it.
    if (s.unsubscribedAt) {
      unsubscribed += 1;
      continue;
    }
    if (s.status === "unverified") {
      waiting += 1;
      continue;
    }
    if (s.status !== "verified_active" || !s.email) continue;
    ask.push(s);
  }
  const answers = await mayEmailMany(ctx, ask.map((s) => ({ email: s.email, purpose: "marketing_email" as const, scope: `idea:${campaignId}` as const })), { db });
  const confirmed: Signup[] = [];
  ask.forEach((s, i) => {
    const a = answers[i]!;
    if (a.ok || a.why === "never_agreed" || a.why === "not_confirmed") confirmed.push(s);
    else optedOut += 1;
  });
  confirmed.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  return { confirmed, waiting, unsubscribed, optedOut };
}
