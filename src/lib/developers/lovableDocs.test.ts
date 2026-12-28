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
import { LOVABLE_FILES, LOVABLE_NEWER_PACKAGE, LOVABLE_SECRET } from "@/lib/connect/lovableNames";
import { LOVABLE_WORDS } from "@/lib/connect/lovableWords";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { PAGE_ADDRESS_WORDS } from "@/lib/sites/words";
import { TAG_NAME } from "@/lib/types/pageTag";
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

  it("covers people moved from another tool, a mobile app, and taking the code out before the key is revoked", () => {
    const md = guide();
    const section = (title: string) => md.slice(md.indexOf(`\n## ${title}\n`)).split("\n## ")[1]!;
    expect(section("The function")).toMatch(/moved to Lovable from another tool, `created_at` is the day they moved/);
    expect(section("The function")).toMatch(/Someone who signs up after the move keeps `created_at`/);
    expect(section("The function")).toMatch(/If YouGrow knew the app before that move, keep the same product/);
    expect(section("The function")).toMatch(/knows each of those people by their old user id\. Use that as their `id` in every call on this page/);
    expect(section("The function")).toMatch(/Once this app is live, turn the old one off, or take YouGrow out of it/);
    expect(section("Consent and opt outs")).toMatch(/Leave `consent` out for anyone who was never asked/);
    expect(section("Consent and opt outs")).toMatch(/If the app never asks, leave both out\. People then get the welcome and nothing after it/);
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

  it("keeps to the house style outside the code", () => {
    for (const k of ["SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED", "SITES_TAG_VERIFY_ENABLED"]) vi.stubEnv(k, "true");
    const prose = guide().replace(/```[\s\S]*?```/g, "");
    for (const line of prose.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});
