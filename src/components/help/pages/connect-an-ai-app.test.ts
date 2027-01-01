import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { docToMarkdown } from "@/lib/developers/markdown";
import { helpLlmsTxt } from "@/lib/help/agentFiles";
import { helpPage, isHelpPageShown } from "@/lib/help/pages";
import { ALLOW_WORDS, LOVABLE_KEY_NEXT, PAGE_REFUSAL_TITLE, PAGE_REFUSALS, SIGN_IN_CAN, STALE_WORDS } from "@/lib/oauth/words";
import { CONNECTED_APPS_COPY } from "@/lib/work/keys/screenWords";
import ConnectAnAiAppHelp from "./connect-an-ai-app";

const nav = vi.hoisted(() => ({ notFound: vi.fn(() => { throw new Error("not found"); }) }));
vi.mock("next/navigation", () => ({ notFound: nav.notFound, redirect: vi.fn() }));

// Connect Claude, ChatGPT or another AI app (website builder 9, MCP_SIGN_IN_ENABLED): its help page,
// listed and served only while apps may sign in.
const md = (tree: ReactNode) => docToMarkdown(tree, "https://app.example.com");
const ON = ["WORK_ENABLED", "WORK_KEYS_ENABLED", "MCP_SIGN_IN_ENABLED", "NEXT_PUBLIC_HELP_PAGES_ENABLED"];

beforeEach(() => {
  for (const k of ON) vi.stubEnv(k, "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  nav.notFound.mockClear();
});

describe("Connect Claude, ChatGPT or another AI app", () => {
  it("is listed, served and in llms.txt only while apps may sign in, with Work keys on", async () => {
    const page = helpPage("connect-an-ai-app")!;
    expect(page).toMatchObject({ path: "/help/connect-an-ai-app", group: "start", onlyWhen: "mcp_sign_in" });
    expect(isHelpPageShown(page)).toBe(true);
    expect(helpLlmsTxt("https://app.example.com")).toContain("https://app.example.com/help/connect-an-ai-app.md");
    const { default: Page } = await import("@/app/help/connect-an-ai-app/page");
    const { GET } = await import("@/app/help/connect-an-ai-app.md/route");
    expect(() => Page()).not.toThrow();
    expect((await GET()).status).toBe(200);
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "false");
    expect(isHelpPageShown(page)).toBe(false);
    expect(helpLlmsTxt("https://app.example.com")).not.toContain("connect-an-ai-app");
    expect(() => Page()).toThrow("not found");
    expect((await GET()).status).toBe(404);
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "false");
    expect(isHelpPageShown(page)).toBe(false);
  });

  it("gives both addresses with stand ins, and Claude's and ChatGPT's steps", () => {
    const text = md(ConnectAnAiAppHelp({ ideaWords: true, sitesKeys: true, moreEditors: false }));
    expect(text).toContain("`https://your-yougrow-address/api/mcp/sites`");
    expect(text).toContain("`https://your-yougrow-address/api/mcp/work`");
    expect(text).toContain(CONNECTED_APPS_COPY.noneAdd);
    for (const words of ["## Claude", "**Add custom connector**", "**Sign-in method**", "## ChatGPT", "**Add custom MCP server**", "**Create as a plugin**", "## Another app"]) expect(text, words).toContain(words);
    // Only the address: no key, no header.
    expect(text).not.toMatch(/Bearer|YOUGROW_WORK_KEY|<your key>/);
  });

  it("walks Allow in the screen's own words, and what each server lets the app do", () => {
    const text = md(ConnectAnAiAppHelp({ ideaWords: true, sitesKeys: true }));
    for (const words of [STALE_WORDS.title, STALE_WORDS.button, ALLOW_WORDS.address, ALLOW_WORDS.whichBrand, ALLOW_WORDS.access, ALLOW_WORDS.readWrite, ALLOW_WORDS.readOnly, ALLOW_WORDS.allow, ALLOW_WORDS.unverified]) {
      expect(text, words).toContain(words.replace(/&#x27;/g, "'"));
    }
    for (const line of [...SIGN_IN_CAN.sites.read, ...SIGN_IN_CAN.sites.write, SIGN_IN_CAN.sites.never, ...SIGN_IN_CAN.work.read, ...SIGN_IN_CAN.work.write, SIGN_IN_CAN.work.never]) expect(text, line).toContain(line);
    expect(text).toContain("30 days unused, and after 365 days at most");
    expect(text).toContain(`"${PAGE_REFUSAL_TITLE}"`);
  });

  it("explains Lovable's refused sign in as its page does: make a key while one can be made, and nothing to do while none can", () => {
    const text = (lovableAi: boolean) => md(ConnectAnAiAppHelp({ ideaWords: true, sitesKeys: true, builders: { lovableAi } }));
    const said = (lovableAi: boolean) => [PAGE_REFUSALS.builder_off, PAGE_REFUSALS.lovable_key, LOVABLE_KEY_NEXT, "connects with a key instead"].map((line) => text(lovableAi).includes(line));
    expect([said(false), said(true)]).toEqual([[true, false, false, false], [false, true, true, true]]);
  });

  it("names only Work while Sites' tools are off, as the Connected apps box does", () => {
    const text = md(ConnectAnAiAppHelp({ ideaWords: true, sitesKeys: false, moreEditors: true }));
    expect(text).not.toContain("/api/mcp/sites");
    expect(text).not.toContain("Sites address");
    expect(text).not.toContain("### Sites");
    expect(text).toContain("Paste the Work address");
    expect(text).toContain("`https://your-yougrow-address/api/mcp/work`");
    expect(text).not.toContain("build-in-your-editor");
  });

  it("links the editors' lines only while Build in your editor is on", () => {
    expect(md(ConnectAnAiAppHelp({ ideaWords: true, sitesKeys: true, moreEditors: true }))).toContain("(https://app.example.com/help/build-in-your-editor.md)");
    expect(md(ConnectAnAiAppHelp({ ideaWords: true, moreEditors: false }))).not.toContain("build-in-your-editor");
  });

  it("keeps to house style and names no hosted copy", () => {
    const text = md(ConnectAnAiAppHelp({ ideaWords: true, sitesKeys: true, moreEditors: true }));
    const prose = text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`]*`/g, " ");
    expect(dashesIn(prose)).toEqual([]);
    expect(aiTellsIn(prose)).toEqual([]);
    const hosts = [...text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1]);
    for (const h of hosts) expect(["your-yougrow-address", "app.example.com"], h).toContain(h);
  });
});
