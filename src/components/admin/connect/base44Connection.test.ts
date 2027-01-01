import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { BASE44_SECRET } from "@/lib/connect/base44Code";
import { BASE44_WORDS } from "@/lib/connect/base44Words";
import { BETA_LABEL } from "@/components/admin/connectors/words";
import type { PublicConnection } from "./api";
import { appSecretStatus, Base44Connection, whenText } from "./Base44Connection";
import { BASE44_AI_ANCHOR } from "./Base44Steps";
import { ConnectionSettings } from "./ConnectionSettings";

// The product's Base44 panel (build plan v3): the app secret and Base44's AI key by plain names,
// each with where it goes in Base44; Settings points to it for a Base44 product (Work task 34).

vi.mock("@/components/admin/LogoutButton", () => ({ useSignInAgain: () => async () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

const P = BASE44_WORDS.panel;
const URLS = { mcp: "https://app.example.test/api/mcp/work", rest: "https://app.example.test/api/v2/work", plugin: "https://app.example.test/plugin" };
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

const conn = (over: Partial<PublicConnection> = {}): PublicConnection =>
  ({
    id: "pcn_1",
    name: "base44test",
    kind: "custom",
    status: "active",
    keyId: "ygk_madeupkeyforthesetests22",
    secretPrefix: "ygs_ab",
    rotating: false,
    linkDomains: [],
    catalog: { onboardingSteps: [], events: [], traits: [], facts: [] },
    builtWith: { platform: "base44", appId: null, by: "chosen", at: "2026-12-17T20:23:00Z" },
    catalogRev: 0,
    consentPolicy: { marketingBases: ["consent"], verifyCorporateDomain: true },
    defaults: { timezone: "Europe/London", locale: "en" },
    health: {},
    createdAt: "2026-12-17T20:23:00Z",
    updatedAt: "2026-12-17T20:23:00Z",
    ...over,
  }) as unknown as PublicConnection;

describe("the product's Base44 panel", () => {
  it("names both credentials plainly, each with where it goes in Base44", () => {
    const html = text(renderToStaticMarkup(createElement(Base44Connection, { connection: conn(), canEdit: true, ai: { urls: URLS } })));
    expect(html).toContain(`${P.title} ${P.ai.lead} ${BETA_LABEL}`);
    expect(html).toContain(`${P.secret.title} ${P.secret.waiting} ${P.secret.body} ${P.secret.where} ${BASE44_SECRET}`);
    expect(html).toContain(`${P.ai.title} ${P.ai.body} ${P.ai.where} ${P.ai.note} ${P.ai.setUp}`);
    expect(html).toContain(P.secret.makeNew);
    expect(html).not.toContain("Rotate secret");
  });

  it("keeps Base44's AI steps closed until Set it up, under the anchor What's next links to", () => {
    const html = renderToStaticMarkup(createElement(Base44Connection, { connection: conn(), canEdit: true, ai: { urls: URLS } }));
    const at = html.indexOf(`id="${BASE44_AI_ANCHOR}"`);
    expect(at).toBeGreaterThan(-1);
    expect(html.slice(html.lastIndexOf("<div", at), at + 40)).toContain('hidden=""');
    expect(text(html.slice(at))).toContain(BASE44_WORDS.ai.keyTitle);
    expect(html).toContain(`aria-controls="${BASE44_AI_ANCHOR}"`);
    expect(html).toContain('aria-expanded="false"');
  });

  it("shows the app secret alone while BASE44_MCP_ENABLED is off, and for a revoked product, which its AI can't read", () => {
    for (const over of [{ connection: conn() }, { connection: conn({ status: "revoked" }), ai: { urls: URLS } }]) {
      const html = text(renderToStaticMarkup(createElement(Base44Connection, { canEdit: true, ...over })));
      expect(html).toContain(`${P.title} ${P.lead} ${BETA_LABEL} ${P.secret.title}`);
      for (const gone of [P.ai.lead, P.ai.title, P.ai.setUp, BASE44_WORDS.ai.keyTitle]) expect(html).not.toContain(gone);
    }
  });

  it("offers Make a new secret only to someone who can edit a live connection", () => {
    expect(text(renderToStaticMarkup(createElement(Base44Connection, { connection: conn(), canEdit: false })))).not.toContain(P.secret.makeNew);
    expect(text(renderToStaticMarkup(createElement(Base44Connection, { connection: conn({ status: "revoked" }), canEdit: true })))).not.toContain(P.secret.makeNew);
  });

  it("keeps the key id under Details for developers", () => {
    const html = renderToStaticMarkup(createElement(Base44Connection, { connection: conn(), canEdit: true }));
    expect(html.indexOf("ygk_madeupkeyforthesetests22")).toBeGreaterThan(html.indexOf("<details"));
    expect(html.indexOf(BASE44_WORDS.connect.detailsWhy)).toBeGreaterThan(html.indexOf("<details"));
  });

  it("says when the app secret was last used, or that Base44 sent a different one", () => {
    expect(appSecretStatus({})).toEqual({ tone: "none", text: P.secret.waiting });
    const used = "2026-12-17T20:31:00Z";
    expect(appSecretStatus({ lastEventAt: used })).toEqual({ tone: "ok", text: P.secret.lastUsed(whenText(used)) });
    const wrong = "2026-12-17T20:40:00Z";
    expect(appSecretStatus({ lastEventAt: used, lastWrongSecretAt: wrong })).toEqual({ tone: "wrong", text: P.secret.wrong(whenText(wrong)) });
    expect(appSecretStatus({ lastEventAt: used, lastWrongSecretAt: wrong, lastAuthOkAt: "2026-12-17T20:41:00Z" }).tone).toBe("ok");
    expect(whenText(null)).toBe("");
  });
});

describe("Settings for a Base44 product", () => {
  it("points to the panel in place of Rotate secret, and keeps Revoke", () => {
    const html = text(renderToStaticMarkup(createElement(ConnectionSettings, { connection: conn(), canEdit: true, base44: true, onOpenGuide: () => {}, onSaved: () => {} })));
    expect(html).toContain(`${P.settings} ${P.openGuide}`);
    expect(html).not.toContain("Rotate secret");
    expect(html).toContain("Revoke connection");
  });

  it("keeps Rotate secret for every other product", () => {
    const html = text(renderToStaticMarkup(createElement(ConnectionSettings, { connection: conn({ builtWith: null }), canEdit: true, onSaved: () => {} })));
    expect(html).toContain("Rotate secret");
    expect(html).not.toContain(P.openGuide);
  });
});
