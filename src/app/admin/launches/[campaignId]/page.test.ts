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

it("adds up the answers to its questions once the switch is on, and never shows anyone's own words", async () => {
  for (const key of ["LAUNCH_IDEAS_ENABLED", "IDEA_OFFER_ENABLED"]) vi.stubEnv(key, "true");
  const questions = [
    { id: "q_aaaaaaaa", question_value: "What would you pay for a supper?", optional: true, answer_value: ["£20", "£25", "£30"], ask: "price", currency: "GBP", amounts: [2000, 2500, 3000] },
    { id: "q_bbbbbbbb", question_value: "What do you never eat?", optional: true, answer_value: null },
  ];
  db.seed("campaigns", "fern-lane-suppers", { tenantId: "ten_fern_lane", waitlistName: "Fern Lane Suppers", createdAt: "2026-12-29T00:00:00.000Z", archivedAt: null, questions, idea: { status: "testing", offer: { price: "£25 a seat" } } });
  const joins = (id: string, tenantId: string, answers: unknown[], status = "verified_active") => db.seed("signups", id, { tenantId, campaignId: "fern-lane-suppers", email: `${id}@example.com`, status, createdAt: "2026-12-30T00:00:00.000Z", amountReferred: 0, answers });
  const pays = (label: string, amount: number) => ({ question_id: "q_aaaaaaaa", question_value: "What would you pay for a supper?", answer_value: label, optional: true, amount, currency: "GBP" });
  joins("s1", "ten_fern_lane", [pays("£20", 2000), { question_id: "q_bbbbbbbb", question_value: "What do you never eat?", answer_value: "Anchovies, ever", optional: true }]);
  joins("s2", "ten_fern_lane", [pays("£30", 3000)]);
  joins("s3", "ten_fern_lane", [pays("£30", 3000)], "deleted");
  joins("s4", "ten_main", [pays("£30", 3000)]);
  joins("s5", "ten_fern_lane", []);
  const overview = async () => renderToStaticMarkup((await OverviewPage({ params })) as ReactElement);
  expect(await overview()).not.toContain("Answers to your questions");
  vi.stubEnv("IDEA_SIGNALS_ENABLED", "true");
  const html = await overview();
  expect(html).toContain("2 of the 3 people who joined answered");
  expect(html).toContain("1 of 2 would pay your £25 or more.");
  expect(html).toContain("1 person answered in their own words.");
  expect(html).not.toContain("Anchovies");
});

it("puts an idea's own steps in place of the tiles, only with its switch on and steps to show (IDEA_SIGNALS_ENABLED)", async () => {
  for (const key of ["LAUNCH_IDEAS_ENABLED", "IDEA_OFFER_ENABLED", "IDEA_SIGNALS_ENABLED"]) vi.stubEnv(key, "true");
  const ids = async (offer?: object, over: object = {}) => {
    db.seed("campaigns", "fern-lane-suppers", { tenantId: "ten_fern_lane", waitlistName: "Fern Lane Suppers", createdAt: "2026-12-29T00:00:00.000Z", archivedAt: null, questions: [], idea: { status: "testing", ...(offer ? { offer } : {}), ...over } });
    const kinds: string[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk);
      const el = node as ReactElement<{ children?: unknown; fallback?: unknown; label?: string }> | null;
      if (!el || typeof el !== "object" || !("props" in el)) return;
      const type = el.type as { name?: string } | string;
      kinds.push(typeof type === "string" ? type : (type.name ?? ""));
      walk(el.props.children);
    };
    walk(await OverviewPage({ params }));
    return { steps: kinds.includes("IdeaSteps"), tiles: kinds.includes("Tile") };
  };
  const offer = { run: "service", then: [{ id: "st_aaaaaaaa", label: "Booked a table" }] };
  expect(await ids(offer)).toEqual({ steps: true, tiles: false });
  expect(await ids({ run: "service" })).toEqual({ steps: false, tiles: true });
  expect(await ids(offer, { justAList: true })).toEqual({ steps: false, tiles: true });
  vi.stubEnv("IDEA_SIGNALS_ENABLED", "");
  expect(await ids(offer)).toEqual({ steps: false, tiles: true });
});
