import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LovableDocs from "@/app/developers/lovable/page";
import { GET as lovableMarkdown } from "@/app/developers/lovable.md/route";
import { buildLovablePrompt } from "@/lib/connect/lovablePrompt";
import {
  lovableDeleteCode,
  lovableEveryoneCode,
  lovableNewerCode,
  lovableOlderCode,
  lovableSharedCode,
  lovableSignInCode,
} from "@/lib/connect/lovableCode";
import { LOVABLE_FILES, LOVABLE_MOVED_TITLE, LOVABLE_NEWER_PACKAGE, LOVABLE_SECRET } from "@/lib/connect/lovableNames";
import { LOVABLE_WORDS } from "@/lib/connect/lovableWords";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { LOVABLE_PRODUCTS_TOOLS } from "@/lib/sites/mcp/catalog";
import { pageStacks } from "@/lib/sites/mcp/pageKit";
import { LOVABLE_PRODUCTS_WORDS } from "@/lib/sites/mcp/words";
import { PAGE_ADDRESS_WORDS } from "@/lib/sites/words";
import { TAG_NAME } from "@/lib/types/pageTag";
import { connectUrlsFor } from "@/lib/work/keys/screen";
import { connectLines } from "@/lib/work/keys/screenWords";
import { llmsFullTxt, llmsTxt, pageMarkdown } from "./agentDocs";
import { DOC_PAGES, isDocPageShown } from "./docs";
import { docsOrigin } from "./flags";

// Apps built with Lovable (Work task 85, LOVABLE_CONNECT_ENABLED): the guide Lovable's AI reads.

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const APP = "https://app.example.com";
const guide = () => pageMarkdown("lovable", APP)!;
/** What lets a key be made for Lovable's AI, besides the guide's own switches. */
const AI_ON = ["LOVABLE_MCP_ENABLED", "LIFECYCLE_ENABLED", "SITES_MCP_ENABLED", "MCP_SIGN_IN_ENABLED", "WORK_ENABLED", "WORK_KEYS_ENABLED"];
/** Every line of a file, as the page or the prompt shows it. */
const lines = (code: string) => code.split("\n").filter((l) => l.trim());

beforeEach(() => {
  for (const k of ["API_V2_ENABLED", "LOVABLE_CONNECT_ENABLED", "DEVELOPERS_DOCS_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("Apps built with Lovable", () => {
  it("is listed and served only while its own switch is on", async () => {
    const page = DOC_PAGES.find((p) => p.slug === "lovable")!;
    expect(page).toMatchObject({ path: "/developers/lovable", onlyWhen: "lovable" });
    expect(isDocPageShown(page)).toBe(true);
    expect(llmsTxt(APP)).toContain(`(${APP}/developers/lovable.md)`);
    expect((await lovableMarkdown()).status).toBe(200);
    vi.stubEnv("LOVABLE_CONNECT_ENABLED", "false");
    // Base44's switch doesn't open it.
    vi.stubEnv("BASE44_CONNECT_ENABLED", "true");
    expect(isDocPageShown(page)).toBe(false);
    for (const text of [llmsTxt(APP), llmsFullTxt(APP)]) expect(text).not.toMatch(/lovable/i);
    expect((await lovableMarkdown()).status).toBe(404);
    expect(() => LovableDocs()).toThrow("NEXT_NOT_FOUND");
    // Off with API v2 off too: the guide is for a connection that sends to API v2.
    vi.stubEnv("LOVABLE_CONNECT_ENABLED", "true");
    vi.stubEnv("API_V2_ENABLED", "false");
    expect(isDocPageShown(page)).toBe(false);
  });

  it("shows the same code as the prompt, with a placeholder key id, and where each file goes", () => {
    const md = guide();
    const prompt = buildLovablePrompt({ productName: "Fernhill Plant Care", keyId: "ygk_...", origin: docsOrigin(), docs: true, steps: [], facts: [] });
    for (const code of [lovableSharedCode({ origin: docsOrigin(), keyId: "ygk_..." }), lovableNewerCode(), lovableOlderCode(), lovableSignInCode()]) {
      for (const line of lines(code)) {
        expect(md, line).toContain(line);
        expect(prompt, line).toContain(line);
      }
    }
    // The prompt points here for the rest.
    expect(prompt).toContain(`${docsOrigin()}/developers/lovable.md`);
    for (const code of [lovableEveryoneCode("newer"), lovableEveryoneCode("older"), lovableDeleteCode()]) for (const line of lines(code)) expect(md, line).toContain(line);
    for (const f of [LOVABLE_FILES.shared, LOVABLE_FILES.send, LOVABLE_FILES.everyone]) for (const path of [f.newer, f.older]) expect(md, path).toContain(path);
    expect(md).toContain(`\`${LOVABLE_NEWER_PACKAGE}\``);
  });

  it("says where the secret goes, and to stop when the server can't tell who is signed in", () => {
    const md = guide();
    expect(md).toContain(LOVABLE_WORDS.beta);
    expect(md).toContain(`named \`${LOVABLE_SECRET}\``);
    expect(md).toContain("Never paste it into a message");
    expect(md).toContain("stop there and send no one");
    expect(md).not.toMatch(/ygs_/);
  });

  /** One section, from its heading to the next. */
  const section = (title: string) => {
    const md = guide();
    return md.slice(md.indexOf(`\n## ${title}\n`)).split("\n## ")[1]!;
  };

  it("holds everything about an app moved here in one section, which the prompt and the start of the page name", () => {
    const prompt = buildLovablePrompt({ productName: "Fernhill Plant Care", keyId: "ygk_...", origin: docsOrigin(), docs: true, steps: [], facts: [] });
    expect(prompt).toContain(`"${LOVABLE_MOVED_TITLE}" in the guide`);
    expect(section("Before you start")).toMatch(new RegExp(`came to Lovable from another tool, read ${LOVABLE_MOVED_TITLE}, below, before you send anyone`));
    const moved = section(LOVABLE_MOVED_TITLE);
    // Moved accounts are made the day they move: that date would welcome people who joined long ago. Without its own
    // line, a careful reader could leave the date out for everyone, and no one new would be welcomed.
    expect(moved).toMatch(/`created_at` is the day they moved, not the day they joined.*send the date from their old records as `signedUpAt`, and leave it out for any of them who has none/);
    expect(moved).toMatch(/Someone who signs up after the move keeps `created_at`/);
    // One line each, so none is read past. A new product or a new id would hold everyone a second time, with no error anywhere.
    const items = moved.split("\n").filter((l) => l.startsWith("- "));
    for (const [i, start] of [
      "- **The same product.** The prompt must come from the product YouGrow already has",
      "- **The same secret.** A product has one secret.",
      "- **Their old user ids.** YouGrow knows each person who moved by their old user id. Use it as their `id` in every call on this page",
      "- **The old YouGrow code.** Take out any that came with the app",
      "- **Check with someone who moved.** Once they've signed in, **Users → Look up** finds them by their old user id",
      "- **Turn the old app off** once this one is live, or take YouGrow out of it.",
    ].entries()) expect(items[i], start).toContain(start);
    expect(items).toHaveLength(6);
    expect(items[2]).toContain("If you can't tell whose old id is whose, stop there and send no one. Someone who signs up after the move has only the new id, so use that.");
    // Their old id decides whose record is written and erased: never one the person can set.
    expect(items[2]).toContain("Read it on the server, from a place only the server writes: a person can change their own `user_metadata`");
    // The rest of the page is for every app, and says none of it.
    expect(section("The function")).not.toMatch(/old user id|old records|another tool/);
  });

  it("covers consent, a mobile app, and taking the code out before the key is revoked", () => {
    expect(section("Consent and opt outs")).toMatch(/Leave `consent` out for anyone who was never asked/);
    expect(section("Consent and opt outs")).toMatch(/If the app never asks, leave both out\. People still get the welcome and the getting started emails, which need no yes/);
    expect(section("New sign ups")).toMatch(/mobile app too needs a call of its own there.*an API route that checks who is signed in on the server/);
    expect(section("Deleting an account")).toMatch(/Before you revoke the product's key, take this code out of the app and publish.*A remix of the app is the same/);
    expect(section("People you already have")).toMatch(/After a move from another tool most people can be left out/);
  });

  it("shows the waitlist only while page components are on, for a newer app and an older one", () => {
    expect(guide()).not.toContain("## A waitlist on your pages");
    vi.stubEnv("SITES_COMPONENTS_ENABLED", "true");
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    const md = guide();
    expect(md).toContain("## A waitlist on your pages");
    expect(md).toContain(LOVABLE_FILES.head.newer);
    expect(md).toContain(`scripts: [{ src: "${docsOrigin()}/sites.js", defer: true }]`);
    expect(md).toContain(`<script src="${docsOrigin()}/sites.js" defer></script>`);
    // React keeps key for itself: the part takes page-key, with its types for TypeScript.
    expect(md).toContain('<yg-waitlist page-key="ygp_..."></yg-waitlist>');
    expect(md).not.toContain('<yg-waitlist key="');
    expect(md).toContain('"yg-waitlist": YgPart;');
    // Without page addresses, only a domain of the brand's own.
    expect(md).toContain("connect your own domain in Lovable first");
    expect(md).not.toContain(TAG_NAME);
  });

  it("proves a lovable.app address with a tag only while page addresses are on", () => {
    for (const k of ["SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED", "SITES_TAG_VERIFY_ENABLED"]) vi.stubEnv(k, "true");
    const md = guide();
    expect(md).toContain(`meta: [{ name: "${TAG_NAME}"`);
    expect(md).toContain(`<meta name="${TAG_NAME}"`);
    expect(md).toContain("You can't add DNS records to a `lovable.app` address, so prove it with a tag");
    expect(md).toContain(PAGE_ADDRESS_WORDS.title);
  });

  it("says how Lovable's AI calls YouGrow with a key only while LOVABLE_MCP_ENABLED is on, with the settings Work keys shows", () => {
    const TITLE = "Let Lovable's AI call YouGrow";
    for (const k of AI_ON) vi.stubEnv(k, "true");
    vi.stubEnv("LOVABLE_MCP_ENABLED", "");
    expect(guide()).not.toContain(TITLE);
    expect(guide()).not.toMatch(/\/api\/mcp|get_connect_kit/);
    vi.stubEnv("LOVABLE_MCP_ENABLED", "true");
    const text = section(TITLE);
    const key = connectLines("lovable", connectUrlsFor(docsOrigin(), true));
    expect(text).toContain(`**Integration guide** makes one, under **${LOVABLE_WORDS.panel.ai!.title}**`);
    for (const words of [key.intro, key.lines.join("\n"), key.note!, LOVABLE_PRODUCTS_WORDS.secret]) expect(text, words).toContain(words);
    for (const words of [`Server URL: ${docsOrigin()}/api/mcp/sites`, "Authentication: Bearer token or API key", "Sharing: Only me"]) expect(text, words).toContain(words);
    for (const t of LOVABLE_PRODUCTS_TOOLS) expect(text, t.name).toContain(`\`${t.name}\``);
    expect(text).toContain("It takes an admin's key that writes back.");
    // The page's kit is named only beside the waitlist files it points to.
    expect(text).not.toContain("get_page_kit");
    for (const k of ["SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED"]) vi.stubEnv(k, "true");
    expect(section(TITLE)).toMatch(/`get_page_kit` with `stack` set to `lovable`: the waitlist files above, .*\. It takes a key that writes back too\./);
    expect(pageStacks()).toContain("lovable");
    expect(text).toContain("/developers/editor-tools.md)");
    // No sign in, and no key's own characters anywhere in it.
    expect(text).not.toMatch(/OAuth|sign(s|ed)? in\b|Allow|ygw_|ygk_|ygs_/);
  });

  it("keeps to the house style outside the code", () => {
    for (const k of ["SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED", "SITES_TAG_VERIFY_ENABLED", ...AI_ON]) vi.stubEnv(k, "true");
    const prose = guide().replace(/```[\s\S]*?```/g, "");
    for (const line of prose.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});
