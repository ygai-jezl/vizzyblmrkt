import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawerBodyProps } from "@/components/help/HowToDrawer";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { docToMarkdown } from "@/lib/developers/markdown";
import { helpLlmsTxt } from "@/lib/help/agentFiles";
import { helpPage, isHelpPageShown } from "@/lib/help/pages";
import { SITES_TOOLS } from "@/lib/sites/mcp/catalog";
import { EDITOR_APPS, EDITOR_DOOR_WORDS, MORE_EDITORS_WORDS } from "@/lib/sites/words";
import { CLAUDE_PLUGIN_NOTE, CLAUDE_REMOVE_LINES, GROK_PLUGIN_INTRO, VSCODE_MCP_FILE, VSCODE_PLUGIN_LINK } from "@/lib/work/keys/screenWords";
import { GROK_BUILD_LABEL, WORK_KEY_APP_LABEL } from "@/lib/work/keys/types";
import { KEY_CALL_MESSAGES, WORK_KEY_MESSAGES } from "@/lib/work/keys/words";
import BuildInYourEditorHelp, { EDITOR_SETUP, EDITOR_SIGN_IN } from "./build-in-your-editor";
import { SIGN_IN_DOOR_WORDS } from "@/lib/sites/words";
import WorkKeysHelp from "./work-keys";

const nav = vi.hoisted(() => ({ redirect: vi.fn((to: string) => { throw new Error(`redirect ${to}`); }), notFound: vi.fn(() => { throw new Error("not found"); }) }));
vi.mock("next/navigation", () => ({ redirect: nav.redirect, notFound: nav.notFound }));

// Build your page in your editor (website builder 8, SITES_MORE_EDITORS_ENABLED): its help page,
// which takes Build your page in Antigravity's place while the switch is on, and the lines it adds
// to Use Work from Claude Code, Cursor or a script.
const md = (tree: ReactNode) => docToMarkdown(tree, "https://app.example.com");
const W = EDITOR_DOOR_WORDS;
const M = MORE_EDITORS_WORDS;
const DOOR = ["WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED", "SITES_EDITOR_DOOR_ENABLED", "SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED", "NEXT_PUBLIC_HELP_PAGES_ENABLED"];

beforeEach(() => {
  for (const k of DOOR) vi.stubEnv(k, "true");
  vi.stubEnv("SITES_MORE_EDITORS_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  nav.redirect.mockClear();
  nav.notFound.mockClear();
});

describe("Build your page in your editor", () => {
  it("is shown only while the switch is on, and Build your page in Antigravity only while it's off", () => {
    const page = helpPage("build-in-your-editor")!;
    const old = helpPage("build-in-antigravity")!;
    expect(page).toMatchObject({ group: "launch", onlyWhen: "more_editors" });
    expect(isHelpPageShown(page)).toBe(true);
    expect(isHelpPageShown(old)).toBe(false);
    const index = helpLlmsTxt("https://app.example.com");
    expect(index).toContain("https://app.example.com/help/build-in-your-editor.md");
    expect(index).not.toContain("https://app.example.com/help/build-in-antigravity.md");
    vi.stubEnv("SITES_MORE_EDITORS_ENABLED", "false");
    expect(isHelpPageShown(page)).toBe(false);
    expect(isHelpPageShown(old)).toBe(true);
    // It needs the Build in Antigravity sheet on.
    vi.stubEnv("SITES_MORE_EDITORS_ENABLED", "true");
    vi.stubEnv("SITES_EDITOR_DOOR_ENABLED", "false");
    expect(isHelpPageShown(page)).toBe(false);
  });

  it("sends the old address here while the switch is on, and serves it as before while off", async () => {
    const { default: Old } = await import("@/app/help/build-in-antigravity/page");
    expect(() => Old()).toThrow("redirect /help/build-in-your-editor");
    vi.stubEnv("SITES_MORE_EDITORS_ENABLED", "false");
    expect(() => Old()).not.toThrow();
    expect(nav.redirect).toHaveBeenCalledTimes(1);
    const { default: New } = await import("@/app/help/build-in-your-editor/page");
    expect(() => New()).toThrow("not found");
  });

  it("names the four editors as the sheet does, and walks its steps in its own words", () => {
    const text = md(BuildInYourEditorHelp({ ideaWords: true }));
    for (const e of EDITOR_APPS) expect(text, e).toContain(M.about[e]);
    for (const words of [M.button, M.editorTitle, M.editorNote, W.keyTitle, W.makeKey, W.shownOnce, W.workTick, W.recordTick, W.keyOpens, W.keySites, W.askTitle, W.liveTitle, W.canTitle, W.cantTitle, GROK_BUILD_LABEL]) {
      expect(text, words).toContain(words);
    }
    for (const title of ["Set up Antigravity", "Set up Claude Code", "Set up Grok Build (Cursor)", "Set up VS Code"]) expect(text, title).toContain(`### ${title}`);
    expect(text).toContain("Claude Code: Rare plant box");
    expect(text).toContain("Build the page for my YouGrow idea “Rare plant box”");
    expect(text).not.toMatch(/\{(one|brand|name|editor)\}/);
  });

  it("shows each editor's step 2 as the sheet does, with stand ins for the addresses", () => {
    const text = md(BuildInYourEditorHelp({ ideaWords: true }));
    for (const e of EDITOR_APPS) {
      const c = EDITOR_SETUP[e];
      expect(text, e).toContain(c.lines.join("\n"));
      if (c.plugin?.lines.length) expect(text, e).toContain(c.plugin.lines.join("\n"));
    }
    expect(text).toContain("claude plugin marketplace add your-org/yougrow --sparse .claude-plugin plugins/yougrow");
    expect(text).toContain(CLAUDE_PLUGIN_NOTE);
    expect(text).toContain(GROK_PLUGIN_INTRO.replace(/'/g, "'"));
    expect(text).toContain(`**${VSCODE_PLUGIN_LINK}**`);
    expect(text).toContain(VSCODE_MCP_FILE);
    for (const line of CLAUDE_REMOVE_LINES) expect(text, line).toContain(line);
    expect(text).not.toMatch(/ygw_[a-z2-7]/);
    expect(text).not.toContain("http://");
  });

  it("names every Sites tool, and says only Antigravity and Claude Code chats are recorded", () => {
    const text = md(BuildInYourEditorHelp({ ideaWords: true }));
    for (const t of SITES_TOOLS) expect(text).toContain(`\`${t.name}\`${t.kind === "write" ? " (writes)" : ""}:`);
    const work = text.slice(text.indexOf("## Record these chats in Work"), text.indexOf("## Check it worked"));
    expect(work).toContain("npx -y @yougrowai/node@0.7.0 work-hook install https://your-yougrow-address");
    expect(work).toContain("--for antigravity");
    expect(work).toContain("Grok Build and VS Code chats aren't recorded yet");
  });

  it("quotes the messages, with VS Code keys switched off among them", () => {
    const text = md(BuildInYourEditorHelp({ ideaWords: true }));
    const messages = text.slice(text.indexOf("## If you see a message"));
    for (const m of [WORK_KEY_MESSAGES.sign_in_again, WORK_KEY_MESSAGES.sites_off, WORK_KEY_MESSAGES.vscode_off, KEY_CALL_MESSAGES.no_sites, KEY_CALL_MESSAGES.no_work, W.readOnly]) {
      expect(messages, m).toContain(`"${m}"`);
    }
  });

  it("keeps to house style and names no hosted copy", () => {
    const text = md(BuildInYourEditorHelp({ ideaWords: true }));
    const prose = text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`]*`/g, " ");
    expect(dashesIn(prose)).toEqual([]);
    expect(aiTellsIn(prose)).toEqual([]);
    const hosts = [...text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1]);
    for (const h of hosts) expect(["your-yougrow-address", "github.com", "app.example.com"], h).toContain(h);
  });
});

describe("Sign in from your editor (website builder 9, MCP_SIGN_IN_ENABLED)", () => {
  const S = SIGN_IN_DOOR_WORDS;

  it("walks How it connects and each editor's lines with no key, then how it signs in, while sign in is on", () => {
    const text = md(BuildInYourEditorHelp({ ideaWords: true, mcpSignIn: true }));
    for (const words of [S.choiceTitle, S.signIn, S.signInAbout, S.withKey, S.withKeyAbout, S.signInTitle, S.workToo, S.grokPort, S.connected]) expect(text, words).toContain(words);
    for (const title of ["Add YouGrow to Antigravity", "Add YouGrow to Claude Code", "Add YouGrow to Grok Build (Cursor)", "Add YouGrow to VS Code"]) expect(text, title).toContain(`### ${title}`);
    for (const e of EDITOR_APPS) {
      expect(text, e).toContain(EDITOR_SIGN_IN[e].lines.join("\n"));
      expect(text, e).toContain(S.steps[e].replace("{brand}", "Fernhill Plants"));
    }
    const signIn = text.slice(text.indexOf("## Sign in from your editor"), text.indexOf("## With a key: make your key"));
    expect(signIn).not.toMatch(/Bearer|Authorization|YOUGROW_WORK_KEY|<your key>/);
    expect(signIn).toContain("30 days unused, and after 365 days at most");
    expect(text).toContain("(https://app.example.com/help/connect-an-ai-app.md)");
    // With a key stays, as the sheet's other way.
    expect(text).toContain("## With a key: make your key");
    expect(text).toContain("### Set up Claude Code");
  });

  it("says nothing of signing in while the switch is off", () => {
    const text = md(BuildInYourEditorHelp({ ideaWords: true, mcpSignIn: false }));
    expect(text).not.toContain(S.choiceTitle);
    expect(text).not.toContain("Add YouGrow to");
    expect(text).not.toContain("connect-an-ai-app");
    expect(text).toContain("## Make your key");
  });

  it("gets the switch from the admin shell in the How to drawer, off when there is no shell", () => {
    expect(drawerBodyProps(null).mcpSignIn).toBe(false);
    expect(drawerBodyProps({ mcpSignIn: true } as never).mcpSignIn).toBe(true);
  });
});

describe("Use Work from Claude Code, Cursor or a script, with Build in your editor on", () => {
  it("adds VS Code and calls Cursor by its new name only while the switch is on", () => {
    const on = md(WorkKeysHelp({ ideaWords: true, sitesKeys: true, moreEditors: true }));
    expect(on).toContain(`### ${WORK_KEY_APP_LABEL.vscode}`);
    expect(on).toContain(`### ${GROK_BUILD_LABEL}`);
    expect(on).toContain("~/.copilot/mcp-config.json");
    // Markdown links to a help page's own Markdown copy.
    expect(on).toContain("(https://app.example.com/help/build-in-your-editor.md)");
    expect(on).not.toContain("/help/build-in-antigravity");
    const off = md(WorkKeysHelp({ ideaWords: true, sitesKeys: true, moreEditors: false }));
    expect(off).not.toContain(`### ${WORK_KEY_APP_LABEL.vscode}`);
    expect(off).not.toContain("Grok Build");
    expect(off).toContain("(https://app.example.com/help/build-in-antigravity.md)");
  });

  it("gets the switch from the admin shell in the How to drawer, off when there is no shell", () => {
    expect(drawerBodyProps(null).moreEditors).toBe(false);
    expect(drawerBodyProps({ moreEditors: true } as never).moreEditors).toBe(true);
  });
});
