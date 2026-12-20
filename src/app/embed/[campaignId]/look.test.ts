import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pageTokens } from "@/lib/looks/tokens";
import { formLookOf } from "@/lib/sites/formLook";

/**
 * One design for the form (SITES_FORM_FOLLOWS_PAGE_ENABLED): once an idea's page is live, its embed
 * draws in the colours the page's Waitlist block has. An idea whose colours a person changed, or
 * code pasted with a colour of its own, keeps its colours, and with the switch off nothing changes.
 * The brand, the idea and its page are stand-ins; the page reads and the look are the real ones.
 */

const h = vi.hoisted(() => ({
  style: {} as Record<string, unknown>,
  liveVersion: 1 as number | null,
  pageReads: 0,
}));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (k: string) => ({ host: "acme.example", "x-forwarded-proto": "https" })[k.toLowerCase()] ?? null }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
const TENANT = { id: "ten_A", tenantName: "Acme", brandKit: { palette: [{ hex: "#2E7D32", role: "primary" }] } };
vi.mock("@/lib/tenant", () => ({
  resolveTenantForRequest: async () => ({ tenantId: "ten_A", region: "us", source: "host" }),
  getTenantById: async () => TENANT,
  forTenant: () => ({
    campaigns: {
      getById: async (id: string) =>
        id === "camp1"
          ? { id: "camp1", tenantId: "ten_A", waitlistName: "Fernhill Sensor", configurationStyleJson: h.style, questions: [], requiredContactDetail: "EMAIL", usesFirstnameLastname: false, hideCounts: true }
          : null,
    },
    signups: { count: async () => 0 },
    sitePages: {
      getById: async (id: string) => {
        h.pageReads++;
        return id === "camp1" ? { campaignId: "camp1", liveVersion: h.liveVersion } : null;
      },
    },
    sitePageVersions: {
      getById: async (id: string) => (id === "camp1_v1" ? { campaignId: "camp1", number: 1, draft: { look: "friendly" } } : null),
    },
  }),
}));
vi.mock("@/lib/sites/reporting/takedowns", () => ({ isTakenDown: async () => false }));
vi.mock("@/lib/waitlist/voiceOffered", () => ({ withVoiceChatAsOffered: async (_ctx: unknown, c: unknown) => c }));
vi.mock("@/lib/consent/wordingStore", () => ({ shownWords: async () => null, formConsent: () => undefined }));
vi.mock("@/lib/waitlist/leaderboard", () => ({ getLeaderboard: async () => [] }));

const { default: EmbedPage } = await import("./page");
const render = async (sp: Record<string, string> = {}) =>
  renderToStaticMarkup((await EmbedPage({ params: Promise.resolve({ campaignId: "camp1" }), searchParams: Promise.resolve(sp) })) as ReactElement);
const FRIENDLY = formLookOf(pageTokens({ tenantId: "ten_A", brandKit: TENANT.brandKit } as Parameters<typeof pageTokens>[0], "friendly")!);
const ON = ["SITES_FORM_FOLLOWS_PAGE_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED"];

beforeEach(() => {
  for (const s of ON) vi.stubEnv(s, "true");
  h.style = { widgetButtonColor: "#111827" };
  h.liveVersion = 1;
  h.pageReads = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe("the embed once the idea's page is live", () => {
  it("draws in the live page's look: its ground, text, fields and button", async () => {
    const html = await render();
    expect(html).toContain('class="mx-auto flex max-w-md flex-col gap-5 px-4 py-4 ygf"');
    expect(html).toContain(`background:${FRIENDLY.ground}`);
    expect(html).toContain(`--yg-accent-text:${FRIENDLY.style["--yg-accent-text" as keyof typeof FRIENDLY.style]}`);
    expect(html).toContain(`background-color:${FRIENDLY.button}`);
    expect(html).toContain(".ygf button.text-white:not(.bg-neutral-900){color:var(--yg-accent-text)!important}");
    expect(html).not.toContain("#111827");
  });

  it("does the same for Check your status", async () => {
    const html = await render({ mode: "CHECK" });
    expect(html).toContain(" ygf\"");
    expect(html).toContain(`background-color:${FRIENDLY.button}`);
  });

  it("keeps the colours a person chose, without reading the page", async () => {
    h.style = { widgetButtonColor: "#4937E7", widgetBackgroundColor: "#FFF8E1" };
    const html = await render();
    expect(html).not.toContain("ygf");
    expect(html).toContain("background-color:#4937E7");
    expect(html).toContain("background:#FFF8E1");
    expect(h.pageReads).toBe(0);
  });

  it("takes the page's look once own colours is turned off, whatever the colours", async () => {
    h.style = { widgetButtonColor: "#4937E7", embedOwnColours: false };
    const html = await render();
    expect(html).toContain(`background-color:${FRIENDLY.button}`);
  });

  it("keeps the colours code was pasted with, every one of them", async () => {
    const html = await render({ buttonColor: "#AA3300" });
    expect(html).not.toContain("ygf");
    expect(html).toContain("background-color:#AA3300");
    expect(h.pageReads).toBe(0);
  });

  it("draws as before until the first publish", async () => {
    h.liveVersion = null;
    const html = await render();
    expect(html).not.toContain("ygf");
    expect(html).toContain("background-color:#111827");
  });

  it("draws as before with the switch off, and reads no page", async () => {
    vi.stubEnv("SITES_FORM_FOLLOWS_PAGE_ENABLED", "false");
    const html = await render();
    expect(html).not.toContain("ygf");
    expect(html).toContain("background-color:#111827");
    expect(h.pageReads).toBe(0);
  });
});
