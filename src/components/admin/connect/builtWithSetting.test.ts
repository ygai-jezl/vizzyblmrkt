import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BUILDERS } from "@/lib/connect/builders";
import { BUILT_WORDS } from "@/lib/connect/builders/words";
import type { PublicConnection } from "./api";
import { ConnectionSettings } from "./ConnectionSettings";

// Built with, in a connected product's settings (Work task 44): which builders it lists, what it shows as
// picked, and where a new secret is made. With only Base44 on, Settings is as it was.

vi.mock("@/components/admin/LogoutButton", () => ({ useSignInAgain: () => async () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

const LOVABLE = BUILDERS.lovable;
const P = LOVABLE.words.panel;
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const logos = (html: string) => [...html.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1]);

const conn = (builtWith: string | null, over: Partial<PublicConnection> = {}): PublicConnection =>
  ({
    id: "pcn_1",
    name: "Fernhill Plant Care",
    kind: "custom",
    status: "active",
    keyId: "ygk_fernhill",
    secretPrefix: "ygs_ab",
    rotating: false,
    linkDomains: [],
    catalog: { onboardingSteps: [], events: [], traits: [], facts: [] },
    builtWith: builtWith ? { platform: builtWith, appId: null, by: "chosen", at: "2026-12-28T09:00:00Z" } : null,
    catalogRev: 0,
    consentPolicy: { marketingBases: ["consent"], verifyCorporateDomain: true },
    defaults: { timezone: "Europe/London", locale: "en" },
    health: {},
    createdAt: "2026-12-28T09:00:00Z",
    updatedAt: "2026-12-28T09:00:00Z",
    ...over,
  }) as unknown as PublicConnection;

describe("Built with, in a product's settings (Work task 44)", () => {
  const settings = (builtWith: string | null, on: { base44?: boolean; lovable?: boolean }, over: Partial<PublicConnection> = {}) =>
    renderToStaticMarkup(createElement(ConnectionSettings, { connection: conn(builtWith, over), canEdit: true, ...on, onOpenGuide: () => {}, onSaved: () => {} }));
  const picked = (html: string) => html.match(/<option value="([^"]*)" selected="">/)?.[1];
  const both = { base44: true, lovable: true };

  it("lists the builders that are on and Something else, with the product's own picked", () => {
    const html = settings("lovable", both);
    expect(text(html)).toContain(`${BUILT_WORDS.setting.label} Base44 Lovable ${BUILT_WORDS.other} ${BUILT_WORDS.setting.hint}`);
    expect(picked(html)).toBe("lovable");
    expect(logos(html)).toEqual([LOVABLE.icon.light]);
    expect(picked(settings(null, both))).toBe("");
    expect(logos(settings(null, both))).toEqual([]);
  });

  it("isn't there with only Base44 on or with none, or for a sandbox", () => {
    for (const on of [{}, { base44: true }, { base44: true, lovable: false }]) expect(text(settings("base44", on)), JSON.stringify(on)).not.toContain(BUILT_WORDS.setting.label);
    expect(text(settings(null, both, { kind: "sandbox" } as Partial<PublicConnection>))).not.toContain(BUILT_WORDS.setting.label);
  });

  it("treats a product built with one that is off, or one this version doesn't know, as Something else", () => {
    expect(picked(settings("base44", { lovable: true }))).toBe("");
    expect(picked(settings("bolt", both))).toBe("");
    expect(text(settings("bolt", both))).toContain("Rotate secret");
  });

  it("sends a Lovable product to its guide for a new secret", () => {
    expect(text(settings("lovable", both))).toContain(`${P.settings} ${P.openGuide}`);
    expect(text(settings("lovable", both))).not.toContain("Rotate secret");
    expect(text(settings("lovable", { base44: true }))).toContain("Rotate secret");
  });
});
