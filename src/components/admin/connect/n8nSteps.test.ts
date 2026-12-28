import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BETA_LABEL } from "@/components/admin/connectors/words";
import { BUILDERS, type BuilderExtra } from "@/lib/connect/builders";
import type { BuilderOffer } from "@/lib/connect/builders/offers";
import { builderExtras } from "@/lib/connect/builders/prompt";
import { BUILT_WORDS } from "@/lib/connect/builders/words";
import { N8N_NAMES } from "@/lib/connect/n8nNames";
import { N8N_WORDS } from "@/lib/connect/n8nWords";
import type { BuiltWithPlatform } from "@/lib/types/productConnection";
import type { PublicConnection } from "./api";
import { BuilderConnection } from "./BuilderConnection";
import { BuilderStatus } from "./BuilderStatus";
import { BuilderSecretStep, BuilderSteps, BuilderWhatsNext, MASKED_SECRET } from "./BuilderSteps";
import { ConnectionSettings } from "./ConnectionSettings";
import { BuilderCopies, CopyAgentPrompt } from "./CopyAgentPrompt";
import { SetupWizard } from "./SetupWizard";

// Connect your n8n product (N8N_CONNECT_ENABLED, Work task 85): the nodes and where they go, their key as a
// User and a Password, the same four states as Lovable, and the panel on a connected product's guide.

vi.mock("@/components/admin/LogoutButton", () => ({ useSignInAgain: () => async () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

const N8N = BUILDERS.n8n;
const C = N8N_WORDS.connect;
const P = N8N_WORDS.panel;
const KEY_ID = "ygk_vbf2dacy2a32e7bf2zlcdt75";
const SECRET = "ygs_made_up_secret_for_this_test_only";
const STEPS = { builder: N8N, connectionId: "con_1", keyId: KEY_ID, origin: "https://app.example.test", secret: SECRET, guideUrl: null, onDone: () => {} };
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const logos = (html: string) => [...html.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1]);
/** Where each of these starts on the screen. All there, and in this order. */
const inOrder = (shown: string, parts: readonly string[]) => {
  const at = parts.map((t) => shown.indexOf(t));
  expect(at.every((i) => i >= 0), JSON.stringify(parts.filter((_, i) => at[i]! < 0))).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
};

const conn = (over: Partial<PublicConnection> = {}): PublicConnection =>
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
    builtWith: { platform: "n8n", appId: null, by: "chosen", at: "2026-12-28T09:00:00Z" },
    catalogRev: 0,
    consentPolicy: { marketingBases: ["consent"], verifyCorporateDomain: true },
    defaults: { timezone: "Europe/London", locale: "en" },
    health: {},
    createdAt: "2026-12-28T09:00:00Z",
    updatedAt: "2026-12-28T09:00:00Z",
    ...over,
  }) as unknown as PublicConnection;

describe("How is your app built?, with n8n", () => {
  const wizard = (ids: BuiltWithPlatform[]) => {
    const builders: BuilderOffer[] = ids.map((id) => ({ id, guideUrl: null, ai: null }));
    return renderToStaticMarkup(createElement(SetupWizard, { open: true, kind: "custom", builders, onClose: () => {}, onCreated: () => {} }));
  };

  it("offers it after the others, with its own logo", () => {
    const html = wizard(["base44", "lovable", "n8n"]);
    expect(text(html)).toContain(`Base44 ${BETA_LABEL} Lovable ${BETA_LABEL} n8n ${BETA_LABEL} ${BUILT_WORDS.other} ${BUILT_WORDS.hint}`);
    expect(logos(html)).toEqual([BUILDERS.base44.icon.light, BUILDERS.lovable.icon.light, N8N.icon.light]);
  });

  it("gives n8n's own hint when it is the only one on, and isn't there when it is off", () => {
    expect(text(wizard(["n8n"]))).toContain(N8N_WORDS.builtHint);
    expect(text(wizard(["base44", "lovable"]))).not.toContain("n8n");
  });
});

describe("Connect your n8n product", () => {
  it("goes in n8n's order: the nodes, then their key, then a test run, in n8n's words only", () => {
    const html = renderToStaticMarkup(createElement(BuilderSteps, { ...STEPS, guideUrl: "/developers/n8n", logo: true }));
    const shown = text(html);
    inOrder(shown, [N8N_WORDS.stepsTitle, C.prompt.title, C.prompt.note, N8N_WORDS.copyTitle, N8N_WORDS.copyButton, C.secret.title, C.publish.title, C.publish.waiting]);
    expect(shown).toContain(`${N8N_WORDS.stepsTitle} ${BETA_LABEL}`);
    for (const words of [N8N_WORDS.beta, N8N_WORDS.preview, N8N_WORDS.guideLink]) expect(shown).toContain(words);
    expect(shown).not.toMatch(/Base44|Lovable|Copy prompt|Preview the prompt/);
    expect(logos(html)).toEqual([N8N.icon.light]);
  });

  it("draws where the two nodes go, named as the nodes are, and says it in words too", () => {
    const html = renderToStaticMarkup(createElement(BuilderSteps, STEPS));
    expect(C.prompt.picture.boxes).toEqual(["Your sign up step", N8N_NAMES.person, N8N_NAMES.send]);
    expect(text(html)).toContain(C.prompt.picture.boxes.join(" "));
    expect(html).toContain(`role="img" aria-label="${C.prompt.picture.label}"`);
    for (const box of C.prompt.picture.boxes) expect(C.prompt.picture.label).toContain(box);
    // A builder with an AI to hand a prompt to has no picture.
    expect(renderToStaticMarkup(createElement(BuilderSteps, { ...STEPS, builder: BUILDERS.lovable }))).not.toContain('role="img"');
  });

  it("keeps the secret closed until the nodes are copied, and the key id under Details for developers", () => {
    const html = renderToStaticMarkup(createElement(BuilderSteps, STEPS));
    expect(html).not.toContain(SECRET);
    expect(html).not.toContain(MASKED_SECRET);
    expect(text(html)).toContain(`${C.secret.locked} ${C.secret.openNow}`);
    expect(html.indexOf(KEY_ID)).toBeGreaterThan(html.indexOf("<details"));
  });

  it("gives the key as n8n's form asks for it: the key id as User and the secret as Password, masked until Show", () => {
    const props = { builder: N8N, keyId: KEY_ID, open: true, secret: SECRET, shown: false, made: false, busy: false, onOpen: () => {}, onToggle: () => {}, onMakeNew: () => {} };
    const masked = renderToStaticMarkup(createElement(BuilderSecretStep, props));
    expect(masked).not.toContain(SECRET);
    expect(text(masked)).toContain(`User ${KEY_ID} ${C.secret.copyName} Password ${MASKED_SECRET}`);
    expect(text(masked)).toContain(`${C.secret.keep} ${C.secret.lost} ${C.secret.makeNew}`);
    const made = renderToStaticMarkup(createElement(BuilderSecretStep, { ...props, shown: true, made: true }));
    expect(made).toContain(SECRET);
    expect(text(made)).toContain(C.secret.madeNew);
  });

  it("says waiting, connected, or that a different secret came, with what to do next", () => {
    const at = "2026-12-28T10:12:00Z";
    const render = (status: "waiting" | "connected" | "wrong_secret") =>
      text(renderToStaticMarkup(createElement(BuilderStatus, { builder: N8N, status, at, busy: false, onCopyAgain: () => {}, onMakeNew: () => {} })));
    expect(render("waiting")).toContain(C.publish.waiting);
    expect(render("connected")).toContain(C.publish.connectedTitle);
    expect(render("connected")).toContain("Not published yet? Publish now: your workflow runs by itself only after that.");
    const wrong = render("wrong_secret");
    expect(wrong).toContain(C.publish.wrongTitle);
    expect(wrong).toContain("paste it as the Password of its credential in n8n, save, then run it again");
    expect(wrong).toContain(`${C.publish.copyAgain} ${C.secret.makeNew}`);
  });

  it("offers no second way in: n8n has no AI to give a key to", () => {
    expect(renderToStaticMarkup(createElement(BuilderWhatsNext, { builder: N8N, connectionId: "con_1" }))).toBe("");
  });
});

describe("a connected n8n product", () => {
  it("has its panel: the secret, the credential it goes in, and a new one for an admin only", () => {
    const html = renderToStaticMarkup(createElement(BuilderConnection, { builder: N8N, connection: conn(), canEdit: true, logo: true }));
    expect(text(html)).toContain(`${P.title} ${P.lead} ${BETA_LABEL}`);
    expect(text(html)).toContain(`${P.secret.title} ${P.secret.waiting} ${P.secret.body} ${P.secret.where} ${KEY_ID}`);
    expect(text(html)).toContain(P.secret.makeNew);
    expect(logos(html)).toEqual([N8N.icon.light]);
    expect(text(renderToStaticMarkup(createElement(BuilderConnection, { builder: N8N, connection: conn(), canEdit: false })))).not.toContain(P.secret.makeNew);
  });

  it("copies nodes for a sign up, then for everyone, for what someone does later and for a deleted account, each named for what it does", () => {
    const box = (extra?: BuilderExtra) => text(renderToStaticMarkup(createElement(CopyAgentPrompt, { connectionId: "con_1", prompt: "{}", which: "n8n", extra })));
    expect(box()).toContain(`${N8N_WORDS.copyTitle} ${BETA_LABEL} ${N8N_WORDS.copyBody} ${N8N_WORDS.copyButton}`);
    const more = builderExtras("n8n", "https://app.example.test")!;
    const props = { builder: N8N, connectionId: "con_1", prompt: { builder: "n8n", prompt: "{the sign up nodes}", more } } as const;
    inOrder(text(renderToStaticMarkup(createElement(BuilderCopies, props))), [N8N_WORDS.copyTitle, N8N_WORDS.more.everyone.title, N8N_WORDS.more.changes.title, N8N_WORDS.more.remove.title]);
    for (const extra of ["everyone", "changes", "remove"] as const) {
      const { title, body } = N8N_WORDS.more[extra];
      expect(box(extra)).toContain(`${title} ${body} ${N8N_WORDS.copyButton}`);
      expect(box(extra)).toContain(N8N_WORDS.preview);
    }
    // Which nodes each box hands over: the wrong ones would erase people, or date everyone as now.
    const boxes = (BuilderCopies(props) as ReactElement<{ children: [ReactElement, ReactElement[]] }>).props.children.flat() as Array<ReactElement<{ extra?: BuilderExtra; prompt: string }>>;
    expect(boxes.map((b) => [b.props.extra, b.props.prompt])).toEqual([[undefined, "{the sign up nodes}"], ["everyone", more.everyone], ["changes", more.changes], ["remove", more.remove]]);
    for (const [extra, first] of [["everyone", N8N_NAMES.everyone], ["changes", N8N_NAMES.changed], ["remove", N8N_NAMES.deleted]] as const) expect(JSON.parse(more[extra]).nodes[0].name, extra).toBe(first);
    // A server a version behind doesn't know them all: a box it gave nothing for isn't there, and an AI's builder has none.
    const older = text(renderToStaticMarkup(createElement(BuilderCopies, { ...props, prompt: { ...props.prompt, more: { everyone: more.everyone } } })));
    expect(older).toContain(N8N_WORDS.more.everyone.title);
    expect(older).not.toContain(N8N_WORDS.more.changes.title);
    expect(text(renderToStaticMarkup(createElement(BuilderCopies, { ...props, builder: BUILDERS.lovable })))).not.toContain(N8N_WORDS.more.everyone.title);
    // The others keep the button they have always had.
    for (const which of ["agent", "base44", "lovable"] as const) expect(text(renderToStaticMarkup(createElement(CopyAgentPrompt, { connectionId: "con_1", prompt: "x", which }))), which).toContain("Copy prompt");
  });

  it("is in Built with in Settings, which sends it to its guide for a new secret", () => {
    const settings = (on: { base44?: boolean; n8n?: boolean }) =>
      text(renderToStaticMarkup(createElement(ConnectionSettings, { connection: conn(), canEdit: true, ...on, onOpenGuide: () => {}, onSaved: () => {} })));
    expect(settings({ base44: true, n8n: true })).toContain(`${BUILT_WORDS.setting.label} Base44 n8n ${BUILT_WORDS.other}`);
    expect(settings({ base44: true, n8n: true })).toContain(`${P.settings} ${P.openGuide}`);
    expect(settings({ base44: true, n8n: true })).not.toContain("Rotate secret");
    expect(settings({ base44: true })).toContain("Rotate secret");
    expect(settings({ base44: true })).not.toContain("n8n");
  });
});
