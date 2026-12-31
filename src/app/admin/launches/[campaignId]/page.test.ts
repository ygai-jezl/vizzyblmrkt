import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resolveTenantForRequest } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { seedBrand } from "@/lib/tenant/testing/brand";

// An idea's Overview and its header (Work task 81): both give the address that opens this brand's page.
// On the app's own host an address with no ?t= is its main brand's, so a founder's idea wasn't found.
const session = vi.hoisted(() => ({ requireAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("next/navigation", async (orig) => ({ ...(await orig<object>()), usePathname: () => "/admin/launches/fern-lane-suppers", useSelectedLayoutSegment: () => null, useRouter: () => ({ refresh: () => undefined }) }));
// Reads on its own, as the page streams.
vi.mock("@/components/admin/LaunchSenderWarning", () => ({ LaunchSenderWarning: () => null }));
vi.mock("@/lib/analytics/analytics", () => ({ computeCampaignAnalytics: async () => ({ totalSignups: 0, verifiedSignups: 0, totalReferrals: 0, lastSignupAt: null }) }));
const db = new FakeFirestore();
vi.mock("@/lib/tenant/firestore", async (orig) => ({ ...(await orig<object>()), getDb: () => db }));

const { default: OverviewPage } = await import("./page");
const { default: IdeaLayout } = await import("./layout");

const params = Promise.resolve({ campaignId: "fern-lane-suppers" });

beforeEach(() => {
  seedBrand(db, "ten_main", { allowedOrigins: ["https://app.example.com"] });
  seedBrand(db, "ten_fern_lane", { allowedOrigins: [] });
  db.seed("campaigns", "fern-lane-suppers", { tenantId: "ten_fern_lane", waitlistName: "Fern Lane Suppers", createdAt: "2026-12-29T00:00:00.000Z", archivedAt: null });
  session.requireAdminContext.mockResolvedValue({ tenantId: "ten_fern_lane", region: "us", userId: "usr_ada", role: "admin", source: "idtoken" });
});

afterEach(() => vi.unstubAllEnvs());

it("asks a festival to invite nobody into an app it doesn't have, until something is connected (IDEA_OFFER_ENABLED)", async () => {
  for (const key of ["NEXT_PUBLIC_NAV_V2_ENABLED", "NEXT_PUBLIC_NAV_V2_PHASE2_ENABLED", "NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED", "NEXT_PUBLIC_NAV_V2_PHASE4_ENABLED", "NEXT_PUBLIC_INVITES_ENABLED", "INVITES_ENABLED", "NEXT_PUBLIC_LIFECYCLE_ENABLED", "LIFECYCLE_ENABLED", "LAUNCH_IDEAS_ENABLED", "IDEA_OFFER_ENABLED"]) vi.stubEnv(key, "true");
  const asks = async (run?: string | null, status = "testing") => {
    db.seed("campaigns", "fern-lane-suppers", { tenantId: "ten_fern_lane", waitlistName: "Fern Lane Suppers", createdAt: "2026-12-29T00:00:00.000Z", archivedAt: null, idea: { status, ...(run === undefined ? {} : { offer: { run } }) } });
    const step = renderToStaticMarkup((await OverviewPage({ params })) as ReactElement).includes("Invite your waitlist when the product is ready");
    // The button at the top goes with the checklist's step.
    expect(renderToStaticMarkup((await IdeaLayout({ params, children: null })) as ReactElement).includes("Invite waitlist to product"), String(run)).toBe(step);
    return step;
  };
  expect([await asks(), await asks("app"), await asks("shop"), await asks(null), await asks(null, "parked")]).toEqual([true, true, false, false, false]);
  db.seed("product_connections", "con_1", { tenantId: "ten_fern_lane", name: "Suppers app", kind: "custom", status: "active", createdAt: "2026-12-30T00:00:00.000Z" });
  expect(await asks("shop")).toBe(true);
  vi.stubEnv("IDEA_OFFER_ENABLED", "");
  expect(await asks(null)).toBe(true);
});

it("opens the brand's own page, from the link and from the address in the header", async () => {
  const overview = renderToStaticMarkup((await OverviewPage({ params })) as ReactElement);
  const header = renderToStaticMarkup((await IdeaLayout({ params, children: null })) as ReactElement);
  const path = "/waitlist/fern-lane-suppers?t=ten_fern_lane";
  expect(overview).toContain(`href="${path}"`);
  expect(header).toContain(`>${path}</code>`);
  const opens = async (p: string) => {
    const url = new URL(p, "https://app.example.com");
    return (await resolveTenantForRequest({ origin: url.origin, tenantId: url.searchParams.get("t") ?? undefined }, db)).tenantId;
  };
  expect(await opens(path)).toBe("ten_fern_lane");
  expect(await opens("/waitlist/fern-lane-suppers")).toBe("ten_main");
});
