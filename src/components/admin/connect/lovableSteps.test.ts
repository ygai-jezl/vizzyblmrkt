import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BETA_LABEL } from "@/components/admin/connectors/words";
import { BUILDERS } from "@/lib/connect/builders";
import type { BuilderAi } from "@/lib/connect/builders/ai";
import type { BuilderOffer } from "@/lib/connect/builders/offers";
import { BUILT_WORDS } from "@/lib/connect/builders/words";
import { LOVABLE_SECRET } from "@/lib/connect/lovableNames";
import { LOVABLE_WORDS } from "@/lib/connect/lovableWords";
import type { BuiltWithPlatform } from "@/lib/types/productConnection";
import type { PublicConnection } from "./api";
import { BuilderAiKey, builderKeyName, builderKeyRequest } from "./BuilderAiKey";
import { BuilderConnection } from "./BuilderConnection";
import { BuilderStatus } from "./BuilderStatus";
import { BuilderSecretStep, BuilderSteps, BuilderWhatsNext, MASKED_SECRET } from "./BuilderSteps";
import { BuiltChoice } from "./BuiltChoice";
import { SetupWizard } from "./SetupWizard";

// Connect your Lovable app (LOVABLE_CONNECT_ENABLED, Work task 85): how is your app built, its three steps
// and its panel. With only Base44 on, each screen is as it was.

vi.mock("@/components/admin/LogoutButton", () => ({ useSignInAgain: () => async () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

const LOVABLE = BUILDERS.lovable;
const C = LOVABLE_WORDS.connect;
const P = LOVABLE_WORDS.panel;
const KEY_ID = "ygk_madeupkeyforthesetests22";
const SECRET = "ygs_made_up_secret_for_this_test_only";
const STEPS = { builder: LOVABLE, connectionId: "con_1", keyId: KEY_ID, origin: "https://app.example.test", secret: SECRET, guideUrl: null, onDone: () => {} };
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const logos = (html: string) => [...html.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1]);

const conn = (builtWith: string | null, over: Partial<PublicConnection> = {}): PublicConnection =>
  ({
    id: "pcn_1",
    name: "Fernhill Plant Care",
    kind: "custom",
    status: "active",
    keyId: KEY_ID,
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

describe("How is your app built?", () => {
  const wizard = (ids: BuiltWithPlatform[], kind: "custom" | "sandbox" = "custom") => {
    const builders: BuilderOffer[] = ids.map((id) => ({ id, guideUrl: null, ai: null }));
    return renderToStaticMarkup(createElement(SetupWizard, { open: true, kind, builders, onClose: () => {}, onCreated: () => {} }));
  };

  it("isn't asked with no builder on, or for a sandbox", () => {
    expect(text(wizard([]))).not.toContain(BUILT_WORDS.label);
    expect(text(wizard(["base44", "lovable"], "sandbox"))).not.toContain(BUILT_WORDS.label);
  });

  it("is a short row with Base44's hint while only Base44 is on, with no logos", () => {
    const html = wizard(["base44"]);
    expect(text(html)).toContain(`${BUILT_WORDS.label} Base44 ${BETA_LABEL} ${BUILT_WORDS.other}`);
    expect(text(html)).toContain(BUILDERS.base44.words.builtHint);
    expect(logos(html)).toEqual([]);
  });

  it("gives each builder its own logo and Beta once Lovable is on, with nothing picked for anyone", () => {
    const html = wizard(["base44", "lovable"]);
    expect(text(html)).toContain(`${BUILT_WORDS.label} Base44 ${BETA_LABEL} Lovable ${BETA_LABEL} ${BUILT_WORDS.other} ${BUILT_WORDS.hint}`);
    expect(logos(html)).toEqual([BUILDERS.base44.icon.light, LOVABLE.icon.light]);
    expect(html.match(/<input type="radio"[^>]*checked=""[^>]*>/g)).toEqual([expect.stringContaining('value="other"')]);
  });

  it("gives Lovable's own hint when it is the only one on, with its logo", () => {
    const html = wizard(["lovable"]);
    expect(text(html)).toContain(LOVABLE_WORDS.builtHint);
    expect(text(html)).not.toContain("Base44");
    expect(logos(html)).toEqual([LOVABLE.icon.light]);
  });

  it("marks the one picked", () => {
    const html = renderToStaticMarkup(createElement(BuiltChoice, { builders: ["base44", "lovable"], value: "lovable", logos: true, onChange: () => {} }));
    expect(html.match(/<input type="radio"[^>]*checked=""[^>]*>/g)).toEqual([expect.stringContaining('value="lovable"')]);
  });
});

describe("Connect your Lovable app", () => {
  it("goes in Lovable's order: the prompt, then the secret, then the live check, in Lovable's words only", () => {
    const html = renderToStaticMarkup(createElement(BuilderSteps, { ...STEPS, guideUrl: "/developers/lovable", logo: true }));
    const shown = text(html);
    const at = [LOVABLE_WORDS.stepsTitle, C.prompt.title, C.prompt.note, LOVABLE_WORDS.copyTitle, C.secret.title, C.publish.title].map((t) => shown.indexOf(t));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(shown).toContain(`${LOVABLE_WORDS.stepsTitle} ${BETA_LABEL}`);
    expect(shown).toContain(LOVABLE_WORDS.beta);
    expect(shown).toContain(C.publish.waiting);
    expect(shown).toContain(LOVABLE_WORDS.guideLink);
    expect(shown).not.toContain("Base44");
    expect(logos(html)).toEqual([LOVABLE.icon.light]);
  });

  it("keeps the secret closed until the prompt is copied, and the key id under Details for developers", () => {
    const html = renderToStaticMarkup(createElement(BuilderSteps, STEPS));
    expect(html).not.toContain(SECRET);
    expect(html).not.toContain(MASKED_SECRET);
    expect(text(html)).toContain(`${C.secret.locked} ${C.secret.openNow}`);
    expect(html.indexOf(KEY_ID)).toBeGreaterThan(html.indexOf("<details"));
    expect(text(html)).not.toContain(LOVABLE_WORDS.guideLink); // no guide without developer docs
  });

  it("gives the secret as the name and value Lovable's form asks for, masked until Show", () => {
    const props = { builder: LOVABLE, keyId: KEY_ID, open: true, secret: SECRET, shown: false, made: false, busy: false, onOpen: () => {}, onToggle: () => {}, onMakeNew: () => {} };
    const masked = renderToStaticMarkup(createElement(BuilderSecretStep, props));
    expect(masked).not.toContain(SECRET);
    expect(text(masked)).toContain(`${C.secret.name} ${LOVABLE_SECRET} ${C.secret.copyName}`);
    expect(text(masked)).toContain(`${C.secret.keep} ${C.secret.lost} ${C.secret.makeNew}`);
    const made = renderToStaticMarkup(createElement(BuilderSecretStep, { ...props, shown: true, made: true }));
    expect(made).toContain(SECRET);
    expect(text(made)).toContain(C.secret.madeNew);
    expect(C.secret.madeNew).toContain("Then publish.");
  });

  it("says waiting, connected, or that a different secret came, with what to do next", () => {
    const at = "2026-12-28T10:12:00Z";
    const render = (status: "waiting" | "connected" | "wrong_secret") =>
      text(renderToStaticMarkup(createElement(BuilderStatus, { builder: LOVABLE, status, at, busy: false, onCopyAgain: () => {}, onMakeNew: () => {} })));
    expect(render("waiting")).toContain(C.publish.waiting);
    expect(render("connected")).toContain(C.publish.connectedTitle);
    expect(render("connected")).not.toContain(C.publish.copyAgain);
    // The preview can send the first one, so it says what publishing is still for.
    expect(render("connected")).toContain("Not published yet? Publish now: your live app sends people only after that.");
    const wrong = render("wrong_secret");
    expect(wrong).toContain(C.publish.wrongTitle);
    expect(wrong).toContain(
      `In Lovable, open More → Secrets, press Add secret and save it as ${LOVABLE_SECRET}, which replaces the value there. Publish, then sign in again.`,
    );
    expect(wrong).toContain(`${C.publish.copyAgain} ${C.secret.makeNew}`);
  });

  it("offers Lovable's AI a key of its own once the app is connected, on the product's guide and never beside the app secret", () => {
    const steps = text(renderToStaticMarkup(createElement(BuilderSteps, { ...STEPS, aiOffered: true })));
    for (const later of [C.next.ai, LOVABLE_WORDS.ai.keyTitle]) expect(steps).not.toContain(later);
    const next = renderToStaticMarkup(createElement(BuilderWhatsNext, { builder: LOVABLE, connectionId: "con 1" }));
    expect(text(next)).toContain(`${C.next.ai} ${C.next.optional} ${C.next.aiBody} ${C.next.setUp}`);
    expect(next).toContain('href="/admin/products/con%201?tab=guide#lovable-ai"');
  });
});

describe("a connected Lovable product", () => {
  it("has its panel: the app secret, where it goes in Lovable, and a new one for an admin only", () => {
    const html = renderToStaticMarkup(createElement(BuilderConnection, { builder: LOVABLE, connection: conn("lovable"), canEdit: true, logo: true }));
    expect(text(html)).toContain(`${P.title} ${P.lead} ${BETA_LABEL}`);
    expect(text(html)).toContain(`${P.secret.title} ${P.secret.waiting} ${P.secret.body} ${P.secret.where} ${LOVABLE_SECRET}`);
    expect(text(html)).toContain(P.secret.makeNew);
    expect(logos(html)).toEqual([LOVABLE.icon.light]);
    expect(text(renderToStaticMarkup(createElement(BuilderConnection, { builder: LOVABLE, connection: conn("lovable"), canEdit: false })))).not.toContain(P.secret.makeNew);
  });

  const URLS = { mcp: "https://app.example.test/api/mcp/work", rest: "https://app.example.test/api/v2/work", plugin: "https://app.example.test/plugin" };
  const LOCAL = { mcp: "http://localhost:3002/api/mcp/work", rest: "http://localhost:3002/api/v2/work" };
  const panel = (over: { status?: PublicConnection["status"]; ai?: BuilderAi | null; canEdit?: boolean } = {}) =>
    renderToStaticMarkup(
      createElement(BuilderConnection, {
        builder: LOVABLE,
        connection: conn("lovable", over.status ? { status: over.status } : {}),
        canEdit: over.canEdit ?? true,
        ai: over.ai === undefined ? { urls: URLS } : over.ai,
      }),
    );

  it("has two secrets while a key can be made for Lovable's AI, and one while it can't", () => {
    // A member may make one too: what it may do follows their own role.
    for (const canEdit of [true, false]) {
      const html = panel({ canEdit });
      expect(text(html)).toContain(`${P.title} ${P.ai.lead} ${BETA_LABEL}`);
      expect(text(html)).toContain(`${P.ai.title} ${P.ai.body} ${P.ai.where} ${P.ai.note} ${P.ai.setUp}`);
      // Its steps wait under the anchor What's next links to, closed until Set it up.
      const at = html.indexOf('id="lovable-ai"');
      expect(html.slice(html.lastIndexOf("<div", at), at + 40)).toContain('hidden=""');
      expect(text(html.slice(at))).toContain(LOVABLE_WORDS.ai.keyTitle);
    }
    // Paused, the connection can still be checked and its steps proposed.
    expect(text(panel({ status: "paused" }))).toContain(P.ai.setUp);
    // Its tools read no revoked product, so there is nothing a key could do for one.
    for (const without of [panel({ ai: null }), panel({ status: "revoked" })]) {
      for (const gone of [P.ai.title, P.ai.lead, LOVABLE_WORDS.ai.keyTitle]) expect(text(without)).not.toContain(gone);
      expect(text(without)).toContain(`${P.title} ${P.lead}`);
      expect(text(without)).toContain(P.secret.title);
    }
  });

  it("makes no key on a copy that runs only on this computer, and says why", () => {
    const html = panel({ ai: { urls: LOCAL } });
    expect(text(html)).toContain(`${P.ai.title} ${P.ai.body} ${P.ai.local}`);
    expect(text(html)).toContain(`${P.title} ${P.lead} ${BETA_LABEL}`);
    for (const gone of [P.ai.lead, P.ai.setUp, P.ai.note, LOVABLE_WORDS.ai.keyTitle, LOVABLE_WORDS.ai.makeKey]) expect(text(html)).not.toContain(gone);
    // Base44's panel has no such line, and is as it was there.
    const base44 = renderToStaticMarkup(createElement(BuilderConnection, { builder: BUILDERS.base44, connection: conn("base44"), canEdit: true, ai: { urls: LOCAL } }));
    expect(text(base44)).toContain(BUILDERS.base44.words.panel.ai!.setUp);
  });

  it("has steps that say who the key is for, who can use it and who can propose, and wait for the key before the settings", () => {
    const W = LOVABLE_WORDS.ai;
    expect(builderKeyRequest("lovable", W, "Fernhill Plant Care")).toEqual({
      name: "Lovable, from Fernhill Plant Care",
      app: "lovable",
      access: "read_write",
      expiresInDays: 90,
      sessions: false,
      transcripts: false,
      permissions: ["sites", "products"],
    });
    expect(builderKeyName(W, "x".repeat(80))).toHaveLength(60);
    const html = text(renderToStaticMarkup(createElement(BuilderAiKey, { app: "lovable", words: W, ai: { urls: URLS }, productName: "Fernhill", afterSignIn: "/admin/products/pcn_1?tab=guide#lovable-ai" })));
    const at = [W.intro, W.keyTitle, W.keyText, W.makeKey, W.addTitle, W.addWait, W.askTitle, W.prompt, W.askText].map((w) => html.indexOf(w));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).not.toContain("/api/mcp/sites");
    expect(W.intro).toMatch(/If you're an admin on a plan that lets keys write back, it can also propose .+, for you to review on Learn from repo\.$/);
    expect(JSON.stringify(W)).not.toMatch(/Base44/);
  });

  it("shows its logo beside its panel only when told to, so Base44's panel is as it was with only Base44 on", () => {
    expect(logos(renderToStaticMarkup(createElement(BuilderConnection, { builder: BUILDERS.base44, connection: conn("base44"), canEdit: true })))).toEqual([]);
  });
});
