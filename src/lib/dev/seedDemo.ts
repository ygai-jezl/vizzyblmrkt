import {
  addAllowedOrigin,
  createTenant,
  backfillTenantFavicon,
  ensureBrandOrganisation,
  forTenant,
  TenantIsolationError,
  type EnsureOrganisationResult,
} from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";

/**
 * Demo seed: a made-up brand ("Acme") with two waitlist campaigns, so a fresh
 * local copy has something to show. Shared by the dev seed route and the CLI
 * seed script (`npm run local` runs it on every start). Idempotent: re-running
 * reports "exists" instead of overwriting.
 */
export const SEED_TENANT_ID = "ten_demo";
export const SEED_TENANT_NAME = "Acme";
/** A reserved test domain (RFC 2606), so the demo brand never points at a real site. */
export const SEED_ROOT_DOMAIN = "acme.test";
export const SEED_CAMPAIGN_ID = "beta-launch";
/** Second demo campaign with double opt-in ON (for testing email verification). */
export const SEED_VERIFY_CAMPAIGN_ID = "beta-verify";

/**
 * A page on your own computer the demo brand treats as verified, so the waitlist parts' real
 * sign-up path (SITES_PAGE_KEYS_ENABLED) can be tried on `npm run local`: serve a test page from
 * http://127.0.0.1:5501. A page on localhost (any port) takes the test path instead. Emulator only.
 */
export const SEED_PAGE_ORIGIN = "http://127.0.0.1:5501";

/** The local app ports: `npm run dev` / `npm run local` (3002) and the smoke test (3099), and the page origin above. */
export const SEED_ALLOWED_ORIGINS = ["http://localhost:3002", "http://localhost:3099", SEED_PAGE_ORIGIN];

/**
 * The origins the demo brand answers on. Public pages find their brand by host,
 * so a local run on another port (LOCAL_APP_PORT) is added too.
 */
export function seedAllowedOrigins(appPort: string | undefined = process.env.LOCAL_APP_PORT): string[] {
  const port = Number(appPort);
  const extra = Number.isInteger(port) && port > 0 && port < 65536 ? `http://localhost:${port}` : null;
  return extra && !SEED_ALLOWED_ORIGINS.includes(extra) ? [...SEED_ALLOWED_ORIGINS, extra] : [...SEED_ALLOWED_ORIGINS];
}

export interface SeedResult {
  tenant: "created" | "exists";
  /** Outcome of the favicon backfill on the (possibly pre-existing) tenant doc. */
  favicon: "set" | "already_set" | "not_found";
  campaign: "created" | "exists";
  /**
   * The demo brand's organisation, on the Self-hosted plan, so a local run (which turns
   * PLANS_ENABLED on) stays fully open.
   */
  organisation: EnsureOrganisationResult;
  hostedPage: string;
}

export async function seedDemoData(): Promise<SeedResult> {
  const now = new Date().toISOString();
  const result: SeedResult = {
    tenant: "created",
    favicon: "already_set",
    campaign: "created",
    organisation: { status: "created" },
    hostedPage: `/waitlist/${SEED_CAMPAIGN_ID}`,
  };

  try {
    await createTenant({
      id: SEED_TENANT_ID,
      tenantName: SEED_TENANT_NAME,
      rootDomain: SEED_ROOT_DOMAIN,
      status: "active",
      region: "us",
      allowedOrigins: seedAllowedOrigins(),
      // Unread, but builds from before plans require it to list brands: kept until the field goes.
      billingTier: "mvp_free",
      ownerId: "seed",
      createdAt: now,
      updatedAt: now,
    });
  } catch (err) {
    if (err instanceof TenantIsolationError) result.tenant = "exists";
    else throw err;
  }
  // A demo brand seeded before the page origin existed gets it too (idempotent).
  if (result.tenant === "exists") await addAllowedOrigin(SEED_TENANT_ID, SEED_PAGE_ORIGIN).catch(() => {});

  // Its own organisation on Self-hosted. A brand that has one already keeps it (a re-run
  // never moves the demo brand, nor changes a plan set with scripts/set-plan.ts).
  result.organisation = await ensureBrandOrganisation(SEED_TENANT_ID, { plan: "self_hosted", createdBy: "seed" });

  // Backfill the brand favicon so tenant docs created before the field gain one
  // (no-op when already set, e.g. a tenant just created above).
  result.favicon = await backfillTenantFavicon(SEED_TENANT_ID);

  const ctx: TenantContext = {
    tenantId: SEED_TENANT_ID,
    region: "us",
    source: "system",
  };
  try {
    await forTenant(ctx).campaigns.create(SEED_CAMPAIGN_ID, {
      waitlistName: "Acme Beta",
      productName: "Acme",
      waitlistUrlLocation: null,
      spotsToMoveUponReferral: 10,
      usesFirstnameLastname: false,
      usesLeaderboard: true,
      usesSignupVerification: false,
      hideCounts: false,
      removeWidgetHeaders: false,
      requiredContactDetail: "EMAIL",
      questions: [
        {
          question_value: "What will you use Acme for?",
          optional: true,
          answer_value: null,
        },
      ],
      twitterMessage: "I just joined the Acme waitlist!",
      sendEmailCongratulationsOnReferral: true,
      leaderboardLength: 5,
      configurationStyleJson: {
        widgetBackgroundColor: "#4937E7",
        widgetButtonColor: "#111827",
        widgetFontColor: "#111827",
        statusDescription: "You're on the list!",
      },
      strategy: {
        campaignGoal: "PRE_LAUNCH_WAITLIST",
        targetCount: 10000,
        targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS",
        brandTone: "TECHNICAL_PEER",
        chosen: ["audience", "tone"],
        customToneInstructions:
          "Avoid corporate fluff. Speak like a peer. Focus on speed and APIs.",
      },
      createdAt: now,
    } as never);
  } catch (err) {
    if (err instanceof TenantIsolationError) result.campaign = "exists";
    else throw err;
  }

  // Second campaign with double opt-in enabled (idempotent).
  try {
    await forTenant(ctx).campaigns.create(SEED_VERIFY_CAMPAIGN_ID, {
      waitlistName: "Acme Beta (verified)",
      productName: "Acme",
      waitlistUrlLocation: null,
      spotsToMoveUponReferral: 10,
      usesFirstnameLastname: false,
      usesLeaderboard: true,
      usesSignupVerification: true,
      hideCounts: false,
      removeWidgetHeaders: false,
      requiredContactDetail: "EMAIL",
      questions: [],
      twitterMessage: "I just joined the Acme waitlist!",
      sendEmailCongratulationsOnReferral: true,
      leaderboardLength: 5,
      configurationStyleJson: {
        widgetButtonColor: "#111827",
        statusDescription: "You're on the list!",
      },
      strategy: {
        campaignGoal: "PRE_LAUNCH_WAITLIST",
        targetCount: 10000,
        targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS",
        brandTone: "TECHNICAL_PEER",
        chosen: ["audience", "tone"],
      },
      createdAt: now,
    } as never);
  } catch (err) {
    if (!(err instanceof TenantIsolationError)) throw err;
  }

  return result;
}
