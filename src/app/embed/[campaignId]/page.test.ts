import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The embed draws no form for a page taken down after a report (SITES_PUBLISH_ENABLED): sign-ups
 * from it are refused, so it is not found, as the idea's own address is. The brand and the idea are
 * stand-ins; the brand read after the check stops the render, so a test sees it got past.
 */

const h = vi.hoisted(() => ({ takenDown: false, checked: [] as string[] }));
vi.mock("@/lib/sites/reporting/takedowns", () => ({
  isTakenDown: async (tenantId: string, campaignId: string) => {
    h.checked.push(`${tenantId}/${campaignId}`);
    return h.takenDown;
  },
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
vi.mock("@/lib/tenant", () => ({
  resolveTenantForRequest: async () => ({ tenantId: "ten_A", region: "us", source: "host" }),
  forTenant: () => ({ campaigns: { getById: async (id: string) => (id === "camp1" ? { id: "camp1", tenantId: "ten_A", waitlistName: "Fernhill Sensor" } : null) } }),
  getTenantById: async () => {
    throw new Error("PAST_THE_CHECK");
  },
}));
vi.mock("@/lib/waitlist/voiceOffered", () => ({
  withVoiceChatAsOffered: async () => {
    throw new Error("PAST_THE_CHECK");
  },
}));

const { default: EmbedPage } = await import("./page");
const open = (campaignId: string) => EmbedPage({ params: Promise.resolve({ campaignId }), searchParams: Promise.resolve({}) });

beforeEach(() => {
  h.takenDown = false;
  h.checked = [];
});

describe("the embed of a page taken down", () => {
  it("is not found, so no form is drawn for sign-ups that would be refused", async () => {
    h.takenDown = true;
    await expect(open("camp1")).rejects.toThrow("NOT_FOUND");
    expect(h.checked).toEqual(["ten_A/camp1"]);
  });

  it("goes on as before for a page that isn't taken down", async () => {
    await expect(open("camp1")).rejects.toThrow("PAST_THE_CHECK");
  });

  it("is not found for an idea that isn't there, before any take down is read", async () => {
    await expect(open("nope")).rejects.toThrow("NOT_FOUND");
    expect(h.checked).toEqual([]);
  });
});
