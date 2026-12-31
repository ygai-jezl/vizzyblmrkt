import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BETA_LABEL } from "@/components/admin/connectors/words";
import { BUILDERS } from "@/lib/connect/builders";
import type { BuilderOffer } from "@/lib/connect/builders/offers";
import { BUILT_WORDS } from "@/lib/connect/builders/words";
import { LOVABLE_SECRET } from "@/lib/connect/lovableNames";
import { LOVABLE_WORDS } from "@/lib/connect/lovableWords";
import type { BuiltWithPlatform } from "@/lib/types/productConnection";
import GrowYourLovableAppHelp from "@/components/help/pages/grow-your-lovable-app";
import type { PublicConnection } from "./api";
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

  it("offers no second way in here: Lovable's AI signs in from the product's own panel", () => {
    expect(renderToStaticMarkup(createElement(BuilderWhatsNext, { builder: LOVABLE, connectionId: "con_1" }))).toBe("");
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

  it("gives the one address Lovable's AI signs in at, only when it has one, and never for a revoked product", () => {
    const at = "https://app.example.test/api/mcp/sites";
    const panel = (over: { status?: PublicConnection["status"]; signInAt?: string | null; canEdit?: boolean } = {}) =>
      renderToStaticMarkup(
        createElement(BuilderConnection, {
          builder: LOVABLE,
          connection: conn("lovable", over.status ? { status: over.status } : {}),
          canEdit: over.canEdit ?? true,
          signInAt: over.signInAt === undefined ? at : over.signInAt,
        }),
      );
    // A member may add it too: what it may do there follows their own role.
    for (const canEdit of [true, false]) {
      expect(text(panel({ canEdit }))).toContain(`${P.signIn.title} ${P.signIn.body} ${P.signIn.address} ${at} Copy ${P.signIn.where} ${P.signIn.steps}`);
    }
    // Who it can propose for, and that a person decides.
    expect(P.signIn.body).toMatch(/If you're an admin on a plan that lets apps make changes, it can also propose .+, for you to review\.$/);
    // Its steps, and what to ask Lovable's AI, are one press away, at a section the help page has.
    expect(panel()).toContain('href="/help/grow-your-lovable-app#lovable-ai"');
    const help = renderToStaticMarkup(GrowYourLovableAppHelp({ builders: { lovableAi: true } }));
    expect(help).toContain('id="lovable-ai"');
    // A copy that runs only on this computer is out of Lovable's reach, and says so.
    const local = text(panel({ signInAt: "http://localhost:3002/api/mcp/sites" }));
    expect(local).toContain(`http://localhost:3002/api/mcp/sites Copy ${P.signIn.local}`);
    expect(local).not.toContain(P.signIn.where);
    // Paused, the connection can still be checked and its steps proposed.
    expect(panel({ status: "paused" })).toContain(at);
    for (const without of [panel({ signInAt: null }), panel({ status: "revoked" })]) {
      expect(without).not.toContain(at);
      expect(text(without)).not.toContain(P.signIn.title);
      expect(text(without)).toContain(P.secret.title);
    }
    // An address given for a builder whose AI calls with a key shows nothing.
    const base44 = renderToStaticMarkup(createElement(BuilderConnection, { builder: BUILDERS.base44, connection: conn("base44"), canEdit: true, signInAt: at }));
    expect(base44).not.toContain(at);
  });

  it("shows its logo beside its panel only when told to, so Base44's panel is as it was with only Base44 on", () => {
    expect(logos(renderToStaticMarkup(createElement(BuilderConnection, { builder: BUILDERS.base44, connection: conn("base44"), canEdit: true })))).toEqual([]);
  });
});
