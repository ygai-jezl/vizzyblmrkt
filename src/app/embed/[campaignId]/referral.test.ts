import { Children, isValidElement, type ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { SignupForm } from "@/components/waitlist/SignupForm";

/**
 * What the embed hands its form: the friend's code the loader put on the frame's address, and that it
 * is in a frame, so a sign-up says the page around it. The brand and the idea are stand-ins.
 */

vi.mock("next/headers", () => ({
  headers: async () => ({ get: (k: string) => ({ host: "acme.example", "x-forwarded-proto": "https" })[k.toLowerCase()] ?? null }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/lib/tenant", () => ({
  resolveTenantForRequest: async () => ({ tenantId: "ten_A", region: "us", source: "host" }),
  getTenantById: async () => ({ id: "ten_A", tenantName: "Acme" }),
  forTenant: () => ({
    campaigns: { getById: async () => ({ id: "camp1", tenantId: "ten_A", waitlistName: "Fernhill Sensor", configurationStyleJson: {}, questions: [], requiredContactDetail: "EMAIL", usesFirstnameLastname: false, hideCounts: true }) },
    signups: { count: async () => 0 },
  }),
}));
vi.mock("@/lib/sites/reporting/takedowns", () => ({ isTakenDown: async () => false }));
vi.mock("@/lib/waitlist/voiceOffered", () => ({ withVoiceChatAsOffered: async (_ctx: unknown, c: unknown) => c }));
vi.mock("@/lib/consent/wordingStore", () => ({ shownWords: async () => null, formConsent: () => undefined }));
vi.mock("@/lib/waitlist/leaderboard", () => ({ getLeaderboard: async () => [] }));

const { default: EmbedPage } = await import("./page");

/** The props the page gives its form. */
function formProps(node: ReactNode): Record<string, unknown> | null {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<{ children?: ReactNode }>(child)) continue;
    if (child.type === SignupForm) return child.props as Record<string, unknown>;
    const inside = formProps(child.props.children);
    if (inside) return inside;
  }
  return null;
}
const open = async (sp: Record<string, string>) => formProps(await EmbedPage({ params: Promise.resolve({ campaignId: "camp1" }), searchParams: Promise.resolve(sp) }));

it("gives its form the friend's code on its address, and says it is in a frame", async () => {
  expect(await open({ type: "WIDGET_2", ref: "K7M2P9QXA" })).toMatchObject({ campaignId: "camp1", variant: "mini", referredBySignupToken: "K7M2P9QXA", embedded: true });
});

it("gives it no code when the address has none", async () => {
  expect(await open({ type: "WIDGET_1" })).toMatchObject({ variant: "full", referredBySignupToken: undefined, embedded: true });
});
