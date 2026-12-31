import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { BASE44_SECRET } from "@/lib/connect/base44Code";
import { BASE44_WORDS } from "@/lib/connect/base44Words";
import { Base44AiKey, base44KeyName, base44KeyRequest, CopyLine } from "./Base44AiKey";
import { BASE44_AI_ANCHOR, Base44SecretStep, Base44Steps, Base44WhatsNext, MASKED_SECRET } from "./Base44Steps";
import { Base44Status } from "./Base44Status";
import { CopyAgentPrompt } from "./CopyAgentPrompt";
import { Base44Card } from "@/components/admin/home/Base44Card";
import { BETA_ASK, BETA_LABEL } from "@/components/admin/connectors/words";
import { PAGE_ADDRESS_WORDS } from "@/lib/sites/words";

// Connect your Base44 app (BASE44_CONNECT_ENABLED): the three rows, the copy box for Base44's AI
// and the guide link, in words that keep to the house style. With BASE44_MCP_ENABLED, route 2: a
// key for Base44's AI (Work task 34).

vi.mock("@/components/admin/LogoutButton", () => ({ useSignInAgain: () => async () => {} }));

const KEY_ID = "ygk_madeupkeyforthesetests22";
const SECRET = "ygs_made_up_secret_for_this_test_only";
const STEPS = { connectionId: "con_1", keyId: KEY_ID, origin: "https://app.example.test", secret: SECRET, guideUrl: null, onDone: () => {} };
const C = BASE44_WORDS.connect;
const URLS = { mcp: "https://app.example.test/api/mcp/work", rest: "https://app.example.test/api/v2/work", plugin: "https://app.example.test/plugin" };

/** Every string in the words, a function's with a sample place. */
const words = (v: unknown = BASE44_WORDS): string[] =>
  typeof v === "string" ? [v] : typeof v === "function" ? [String(v("Settings › Sending"))] : v && typeof v === "object" ? Object.values(v).flatMap((x) => words(x)) : [];
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("Base44 in beta, open to every brand", () => {
  it("tags the Base44 steps, its copy box and Home's card Beta, and says what beta means where the steps start", () => {
    const steps = text(renderToStaticMarkup(createElement(Base44Steps, STEPS)));
    expect(steps).toContain(`${BASE44_WORDS.stepsTitle} ${BETA_LABEL}`);
    expect(steps).toContain(BASE44_WORDS.beta);
    expect(text(renderToStaticMarkup(createElement(CopyAgentPrompt, { connectionId: "con_1", prompt: "A prompt.", which: "base44" })))).toContain(`${BASE44_WORDS.copyTitle} ${BETA_LABEL}`);
    // The coding agent's copy box is no beta.
    expect(text(renderToStaticMarkup(createElement(CopyAgentPrompt, { connectionId: "con_1", prompt: "A prompt." })))).not.toContain(BETA_LABEL);
    const card = text(renderToStaticMarkup(createElement(Base44Card, { view: { title: BASE44_WORDS.card.title, lead: BASE44_WORDS.card.lead, rows: [], domain: null } })));
    expect(card).toContain(`${BASE44_WORDS.card.title} ${BETA_LABEL}`);
  });

  it("asks a person what a connector in beta asks", () => {
    expect(BASE44_WORDS.beta.endsWith(BETA_ASK)).toBe(true);
    expect(PAGE_ADDRESS_WORDS.beta.endsWith(BETA_ASK)).toBe(true);
    for (const line of [BASE44_WORDS.beta, PAGE_ADDRESS_WORDS.beta]) {
      expect(dashesIn(line)).toEqual([]);
      expect(aiTellsIn(line)).toEqual([]);
    }
  });
});

describe("Connect your Base44 app", () => {
  it("goes in Base44's order: the prompt, then the secret, then the live check", () => {
    const html = text(renderToStaticMarkup(createElement(Base44Steps, { ...STEPS, guideUrl: "/developers/base44" })));
    const at = [C.prompt.title, BASE44_WORDS.copyTitle, C.secret.title, C.publish.title].map((t) => html.indexOf(t));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).toContain(C.publish.waiting);
    expect(html).toContain(BASE44_WORDS.guideLink);
    expect(html).toContain(C.done);
  });

  it("keeps the secret closed until the prompt is copied, with a way to open it by hand", () => {
    const html = renderToStaticMarkup(createElement(Base44Steps, STEPS));
    expect(html).not.toContain(SECRET);
    expect(html).not.toContain(MASKED_SECRET);
    expect(text(html)).toContain(`${C.secret.locked} ${C.secret.openNow}`);
  });

  it("shows the secret as the Name and Value Base44's form asks for, masked until Show", () => {
    const props = { open: true, secret: SECRET, shown: false, made: false, busy: false, onOpen: () => {}, onToggle: () => {}, onMakeNew: () => {} };
    const masked = renderToStaticMarkup(createElement(Base44SecretStep, props));
    expect(masked).not.toContain(SECRET);
    expect(masked).toContain(MASKED_SECRET);
    expect(text(masked)).toContain(`${C.secret.name} ${BASE44_SECRET} ${C.secret.copyName}`);
    expect(text(masked)).toContain(`${C.secret.value} ${MASKED_SECRET}`);
    expect(masked).toContain(`aria-label="${C.secret.show}"`);
    expect(text(masked)).toContain(`${C.secret.keep} ${C.secret.lost} ${C.secret.makeNew}`);
    expect(text(masked)).not.toContain(C.secret.madeNew);
    const shown = renderToStaticMarkup(createElement(Base44SecretStep, { ...props, shown: true, made: true }));
    expect(shown).toContain(SECRET);
    expect(shown).toContain(`aria-label="${C.secret.hide}"`);
    expect(text(shown)).toContain(C.secret.madeNew);
    expect(text(renderToStaticMarkup(createElement(Base44SecretStep, { ...props, busy: true })))).toContain(C.secret.making);
  });

  it("puts the key id and address only under Details for developers", () => {
    const html = renderToStaticMarkup(createElement(Base44Steps, STEPS));
    const details = html.indexOf("<details");
    expect(details).toBeGreaterThan(-1);
    expect(html.indexOf(KEY_ID)).toBeGreaterThan(details);
    expect(html.indexOf("https://app.example.test")).toBeGreaterThan(details);
    expect(text(html.slice(details))).toContain(C.details);
    expect(text(html.slice(details))).toContain(C.detailsWhy);
  });

  it("says waiting, connected or that Base44 sent a different secret, live", () => {
    const at = "2026-12-17T20:26:00Z";
    const render = (status: "waiting" | "connected" | "wrong_secret") =>
      renderToStaticMarkup(createElement(Base44Status, { status, at, onCopyAgain: () => {}, onMakeNew: () => {} }));
    for (const s of ["waiting", "connected", "wrong_secret"] as const) expect(render(s)).toContain('role="status"');
    expect(text(render("waiting"))).toContain(C.publish.waiting);
    const connected = text(render("connected"));
    expect(connected).toContain(C.publish.connectedTitle);
    // A test in Base44's editor gets here too, before the live app sends anyone.
    expect(connected).toContain("Not published yet? Publish now: your live app sends people only after that.");
    expect(connected).not.toContain(C.publish.copyAgain);
    const wrong = text(render("wrong_secret"));
    expect(wrong).toContain(C.publish.wrongTitle);
    expect(wrong).toContain(`${C.publish.copyAgain} ${C.secret.makeNew}`);
    expect(wrong).toContain(C.publish.stillWaiting);
    expect(wrong).not.toContain(C.publish.waiting);
  });

  it("links the guide only when this YouGrow publishes docs", () => {
    const html = renderToStaticMarkup(createElement(Base44Steps, STEPS));
    expect(html).not.toContain(BASE44_WORDS.guideLink);
  });

  it("keeps every text link readable on hover in dark mode", () => {
    const hovers = (html: string) => [...html.matchAll(/class="([^"]*hover:text-[^"]*)"/g)].map((m) => m[1]);
    const shown = [
      renderToStaticMarkup(createElement(Base44Steps, { ...STEPS, guideUrl: "https://app.example.test/developers/base44" })),
      renderToStaticMarkup(createElement(CopyAgentPrompt, { connectionId: "con_1", which: "base44" })),
      renderToStaticMarkup(
        createElement(Base44SecretStep, { open: false, secret: SECRET, shown: false, made: false, busy: false, onOpen: () => {}, onToggle: () => {}, onMakeNew: () => {} }),
      ),
    ];
    const classes = shown.flatMap(hovers);
    expect(classes.length).toBeGreaterThanOrEqual(3);
    for (const c of classes) expect(c, c).toMatch(/dark:hover:text-/);
  });

  it("no longer offers Base44's AI as a second way to connect: it waits on the product's guide", () => {
    const html = text(renderToStaticMarkup(createElement(Base44Steps, { ...STEPS, aiOffered: true })));
    expect(html).not.toContain("Connect Base44's AI"); // the old second tab
    expect(html).not.toContain(BASE44_WORDS.ai.keyTitle);
    expect(html).not.toContain(C.next.ai); // only once the app is connected
    const next = renderToStaticMarkup(createElement(Base44WhatsNext, { connectionId: "con 1" }));
    expect(text(next)).toContain(`${C.next.ai} ${C.next.optional} ${C.next.aiBody}`);
    expect(next).toContain(`href="/admin/products/con%201?tab=guide#${BASE44_AI_ANCHOR}"`);
  });

  it("masks the key it shows until the person asks to see it, and shows other lines whole", () => {
    const KEY = "ygw_live_abcdefghijklmnopqrstuvwxyz0123456789";
    const masked = renderToStaticMarkup(createElement(CopyLine, { text: KEY, label: "key", secret: true }));
    expect(masked).not.toContain(KEY);
    expect(masked).toContain("ygw_…6789");
    expect(masked).toContain('aria-label="Show the key"');
    const plain = renderToStaticMarkup(createElement(CopyLine, { text: "Ask YouGrow", label: "ask" }));
    expect(plain).toContain("Ask YouGrow");
    expect(plain).not.toContain("Show the key");
  });

  it("Base44's AI key is for Sites and Products only, and waits for it before the settings", () => {
    expect(base44KeyRequest("Notes app")).toEqual({ name: "Base44 workspace, from Notes app", app: "base44", access: "read_write", expiresInDays: 90, sessions: false, transcripts: false, permissions: ["sites", "products"] });
    expect(base44KeyName("x".repeat(80))).toHaveLength(60);
    const html = text(renderToStaticMarkup(createElement(Base44AiKey, { ai: { urls: URLS }, productName: "Notes app", afterSignIn: "/admin/products/con_1?tab=guide" })));
    for (const w of [BASE44_WORDS.ai.intro, BASE44_WORDS.ai.keyTitle, BASE44_WORDS.ai.makeKey, BASE44_WORDS.ai.addTitle, BASE44_WORDS.ai.addWait, BASE44_WORDS.ai.askTitle, BASE44_WORDS.ai.prompt]) expect(html, w).toContain(w);
    expect(html).not.toContain("/api/mcp/sites");
    // Made once the app is connected: Base44 already has the secret, so it never asks for it here.
    expect(BASE44_WORDS.ai.askText).not.toContain(BASE44_SECRET);
    expect(BASE44_WORDS.ai.signInNote).not.toContain(BASE44_SECRET);
    expect(BASE44_WORDS.ai.askText).toContain("Learn from repo");
  });

  it("keeps the coding agent's copy box as it was", () => {
    const html = text(renderToStaticMarkup(createElement(CopyAgentPrompt, { connectionId: "con_1" })));
    expect(html).toContain("Hand this to your coding agent");
    expect(html).not.toContain(BASE44_WORDS.copyTitle);
  });

  it("names the secret only through a Set secrets request, never asks for it in the chat", () => {
    expect(C.secret.body).toBe("Base44's AI asks with a Set secrets request. Paste each line into that form, never into the chat.");
    expect(C.secret.madeNew).toContain(BASE44_SECRET);
    expect(C.publish.wrong("20:26")).toContain(BASE44_SECRET);
  });

  it("keeps to the house style", () => {
    expect(words().length).toBeGreaterThan(25);
    for (const w of words()) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
  });
});
