import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Base44Docs from "@/app/developers/base44/page";
import { GET as base44Markdown } from "@/app/developers/base44.md/route";
import { base44BackfillCode, base44DeleteCode, base44FunctionCode } from "@/lib/connect/base44Code";
import { BASE44_WORDS } from "@/lib/connect/base44Words";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { llmsTxt, pageMarkdown } from "./agentDocs";
import { DOC_PAGES, isDocPageShown } from "./docs";
import { docsOrigin } from "./flags";

// Apps built with Base44 (BASE44_CONNECT_ENABLED): the guide Base44's AI reads.
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

beforeEach(() => {
  for (const k of ["API_V2_ENABLED", "BASE44_CONNECT_ENABLED", "DEVELOPERS_DOCS_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("Apps built with Base44", () => {
  it("is listed and served only while the switch is on", async () => {
    const page = DOC_PAGES.find((p) => p.slug === "base44")!;
    expect(page).toMatchObject({ path: "/developers/base44", onlyWhen: "base44" });
    expect(isDocPageShown(page)).toBe(true);
    expect(llmsTxt("https://app.example.com")).toContain("(https://app.example.com/developers/base44.md)");
    expect((await base44Markdown()).status).toBe(200);
    vi.stubEnv("BASE44_CONNECT_ENABLED", "false");
    expect(isDocPageShown(page)).toBe(false);
    expect(llmsTxt("https://app.example.com")).not.toContain("/developers/base44");
    expect((await base44Markdown()).status).toBe(404);
    expect(() => Base44Docs()).toThrow("NEXT_NOT_FOUND");
    // Off with API v2 off too: the guide is for a connection that sends to API v2.
    vi.stubEnv("BASE44_CONNECT_ENABLED", "true");
    vi.stubEnv("API_V2_ENABLED", "false");
    expect(isDocPageShown(page)).toBe(false);
  });

  it("shows the same code as the prompt, with a placeholder key id", () => {
    const md = pageMarkdown("base44", "https://app.example.com")!;
    const code = { origin: docsOrigin(), keyId: "ygk_..." };
    for (const block of [base44FunctionCode(code), base44BackfillCode(code)]) {
      for (const line of block.split("\n").filter((l) => l.trim())) expect(md, line).toContain(line);
    }
    expect(md).toContain("## The secret");
    expect(md).toContain("**Set secrets**");
    expect(read("src/app/developers/base44.md/route.ts")).toContain('pageMarkdown("base44")');
  });

  it("shows the waitlist snippet and its domain rule only while page components are on", () => {
    expect(pageMarkdown("base44", "https://app.example.com")).not.toContain("## A waitlist on your pages");
    vi.stubEnv("SITES_COMPONENTS_ENABLED", "true");
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    const md = pageMarkdown("base44", "https://app.example.com")!;
    expect(md).toContain("## A waitlist on your pages");
    expect(md).toContain(`<script src="${docsOrigin()}/sites.js" defer></script>`);
    // React keeps key for itself: the part takes page-key, as get_page_kit gives it for a Base44 app.
    expect(md).toContain('<yg-waitlist page-key="ygp_..."></yg-waitlist>');
    expect(md).not.toContain('<yg-waitlist key="');
    expect(md).toContain("You can't add DNS records to a `base44.app` address");
  });

  it("offers route 2, a key for Base44's AI, only with BASE44_MCP_ENABLED on", () => {
    expect(pageMarkdown("base44", "https://app.example.com")).not.toContain("## Let Base44's AI call YouGrow");
    for (const k of ["BASE44_MCP_ENABLED", "SITES_MCP_ENABLED", "WORK_ENABLED", "WORK_KEYS_ENABLED"]) vi.stubEnv(k, "true");
    const md = pageMarkdown("base44", "https://app.example.com")!;
    expect(md).toContain("## Let Base44's AI call YouGrow");
    // Made on the product's Integration guide once the app is connected, and never the app secret.
    expect(md).toContain(BASE44_WORDS.panel.ai.title);
    expect(md).toContain("not the app secret");
    expect(md).toContain("Name: YouGrow");
    expect(md).toContain("/api/mcp/sites");
    for (const t of ["get_connect_kit", "check_connection", "propose_catalog"]) expect(md, t).toContain(`\`${t}\``);
    const prose = md.replace(/```[\s\S]*?```/g, "");
    for (const line of prose.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("says who gets which emails, and what to send for each answer, as the prompt does", () => {
    const md = pageMarkdown("base44", "https://app.example.com")!;
    const consent = md.slice(md.indexOf("## Consent and opt outs"), md.indexOf("## Deleting an account"));
    expect(consent).not.toContain("nothing after it");
    expect(consent).toContain("People still get the welcome and the getting started emails, which need no yes");
    expect(consent).toContain("`subscribed: true` when they turn it back on");
    expect(consent).toContain("Leave `consent` out for anyone who was never asked");
    expect(consent).toContain("Base44's own login page can't be changed");
  });

  it("erases before the account goes, and sends the people it already has last", () => {
    const md = pageMarkdown("base44", "https://app.example.com")!;
    const deletion = md.slice(md.indexOf("## Deleting an account"), md.indexOf("## People you already have"));
    expect(deletion).toContain("erase the person in YouGrow first, in the same backend function. If that fails, stop and ask them to try again");
    for (const line of base44DeleteCode().split("\n")) expect(deletion).toContain(line);
    expect(deletion).toContain("Before you revoke the product's key, take this code out of the app and publish.");
    expect(md.slice(md.indexOf("## People you already have"))).toContain("YouGrow takes a step it was never sent as not done");
  });

  it("names the key check", () => {
    expect(pageMarkdown("base44", "https://app.example.com")).toContain("`await yg.me()`");
  });

  it("keeps to the house style outside the code", () => {
    vi.stubEnv("SITES_COMPONENTS_ENABLED", "true");
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    const md = pageMarkdown("base44", "https://app.example.com")!;
    const prose = md.replace(/```[\s\S]*?```/g, "");
    for (const line of prose.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});
