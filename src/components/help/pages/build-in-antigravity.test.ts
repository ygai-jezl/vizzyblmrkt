import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawerBodyProps } from "@/components/help/HowToDrawer";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { docToMarkdown } from "@/lib/developers/markdown";
import { helpPage, isHelpPageShown } from "@/lib/help/pages";
import { SITES_TOOLS } from "@/lib/sites/mcp/catalog";
import { SITES_READ_WORDS, SITES_WRITE_WORDS } from "@/lib/sites/mcp/words";
import { EDITOR_DOOR_WORDS } from "@/lib/sites/words";
import { WORK_KEY_APP_LABEL } from "@/lib/work/keys/types";
import { KEY_CALL_MESSAGES, WORK_KEY_MESSAGES } from "@/lib/work/keys/words";
import { ANTIGRAVITY_READY, ANTIGRAVITY_REMOVE_LINES, KEYS_PAGE_COPY } from "@/lib/work/keys/screenWords";
import { STOPPED_LINES } from "@/lib/work/sessions/context";
import { antigravityHookLine, HOOK_UNINSTALL_ANTIGRAVITY_LINE } from "@/lib/work/sessions/transcriptWords";
import { SESSION_COPY } from "@/lib/work/sessions/view";
import BuildInAntigravityHelp, { SITES_TOOL_LINES } from "./build-in-antigravity";
import WaitlistOnAnyPageHelp from "./waitlist-on-any-page";
import WorkKeysHelp from "./work-keys";

// The words around Build in Antigravity (website builder slice 4): its help page, the lines it adds
// to Work keys and to Put your waitlist on any page, and the drawer's switch.
const md = (tree: ReactNode) => docToMarkdown(tree, "https://app.example.com");
const W = EDITOR_DOOR_WORDS;

beforeEach(() => {
  for (const k of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED", "SITES_EDITOR_DOOR_ENABLED", "SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("Build your page in Antigravity", () => {
  it("is shown only while the editor door is on, which needs the Sites tools and Work keys", () => {
    const page = helpPage("build-in-antigravity")!;
    expect(page).toMatchObject({ group: "launch", onlyWhen: "editor_door" });
    expect(isHelpPageShown(page)).toBe(true);
    vi.stubEnv("SITES_EDITOR_DOOR_ENABLED", "false");
    expect(isHelpPageShown(page)).toBe(false);
    vi.stubEnv("SITES_EDITOR_DOOR_ENABLED", "true");
    vi.stubEnv("SITES_MCP_ENABLED", "false");
    expect(isHelpPageShown(page)).toBe(false);
  });

  it("walks the sheet's four steps in the sheet's own words, with the idea's name filled in", () => {
    const text = md(BuildInAntigravityHelp({ ideaWords: true }));
    for (const words of [W.button, W.keyTitle, W.setupTitle, W.makeKey, W.shownOnce, W.workTick, W.recordTick, W.keyOpens, W.keySites, W.keyWork, W.askTitle, W.liveTitle, W.canTitle, W.cantTitle, ANTIGRAVITY_READY]) {
      expect(text, words).toContain(words);
    }
    expect(text).toContain("Build the page for my YouGrow idea “Spring seed box”");
    expect(text).toContain("Make a key for Fernhill Plants.");
    expect(text).toContain('<yg-waitlist page-key="ygp_..."></yg-waitlist>');
    for (const c of W.can) expect(text).toContain(c.replace("{one}", "idea"));
    for (const c of W.cant) expect(text).toContain(c);
    expect(text).not.toMatch(/\{(one|brand|name)\}/);
    // Before nav phase 3 it says launch.
    expect(md(BuildInAntigravityHelp({ ideaWords: false }))).toContain("YouGrow launch “Spring seed box”");
  });

  it("names every Sites tool, in tools/list's order, and which ones write", () => {
    expect(SITES_TOOL_LINES.map((t) => [t.name, t.kind])).toEqual(SITES_TOOLS.map((t) => [t.name, t.kind]));
    const text = md(BuildInAntigravityHelp({ ideaWords: true }));
    for (const t of SITES_TOOLS) expect(text).toContain(`\`${t.name}\`${t.kind === "write" ? " (writes)" : ""}:`);
  });

  it("quotes the messages people and the editor can get, each with what to do", () => {
    const text = md(BuildInAntigravityHelp({ ideaWords: true }));
    const messages = text.slice(text.indexOf("## If you see a message"));
    for (const m of [
      WORK_KEY_MESSAGES.sign_in_again,
      W.readOnly,
      WORK_KEY_MESSAGES.sites_off,
      KEY_CALL_MESSAGES.sites_off,
      KEY_CALL_MESSAGES.no_sites,
      KEY_CALL_MESSAGES.no_work,
      KEY_CALL_MESSAGES.plan_read_only,
      SITES_WRITE_WORDS.adminKey,
      SITES_WRITE_WORDS.adminConnect,
      SITES_WRITE_WORDS.componentsOff,
      SITES_WRITE_WORDS.pageKeysOff,
      SITES_WRITE_WORDS.pagesOff,
      SITES_READ_WORDS.noOrigins,
      SITES_READ_WORDS.lookOff,
    ]) {
      expect(messages, m).toContain(`"${m}"`);
    }
  });

  it("says the key opens Sites, Work only when ticked, with recording under Work", () => {
    const text = md(BuildInAntigravityHelp({ ideaWords: true }));
    const key = text.slice(text.indexOf("## Make your key"), text.indexOf("## Set up Antigravity"));
    expect(key).toContain(`Tick **${W.workTick}** first`);
    expect(key).toContain(`**${W.recordTick}** then shows`);
    expect(key).not.toMatch(/Sites\*\* and \*\*Work\*\* ticked/);
  });

  it("shows the one terminal block: the plugin, both servers with the key from the prompt, https except this computer, nothing to fill in", () => {
    const text = md(BuildInAntigravityHelp({ ideaWords: true }));
    const setup = text.slice(text.indexOf("## Set up Antigravity"), text.indexOf("## Ask for the page"));
    expect(setup).toContain("agy plugin install https://github.com/your-org/yougrow/tree/main/plugins/yougrow");
    expect(setup).toContain('agy mcp add --header "Authorization: Bearer $YOUGROW_WORK_KEY" yougrow-sites https://your-yougrow-address/api/mcp/sites');
    expect(setup).toContain("yougrow-work https://your-yougrow-address/api/mcp/work");
    expect(setup).toContain("read -rs YOUGROW_WORK_KEY");
    expect(setup).toContain("~/.gemini/config/mcp_config.json");
    expect(setup).toContain("https for every address except your own computer");
    expect(setup).toContain(`**${KEYS_PAGE_COPY.copy}**`);
    expect(setup).not.toContain("without https://");
    expect(setup).not.toMatch(/ygw_[a-z2-7]/);
    expect(setup).toContain("Git Bash on Windows");
    for (const line of ANTIGRAVITY_REMOVE_LINES) expect(setup, line).toContain(line);
  });

  it("says how to record these chats in Work, with the one line, and quotes why Work may not be recording", () => {
    const text = md(BuildInAntigravityHelp({ ideaWords: true }));
    const work = text.slice(text.indexOf("## Record these chats in Work"), text.indexOf("## Check it worked"));
    expect(work).toContain("npx -y @yougrowai/node@0.7.0 work-hook install https://your-yougrow-address --for antigravity");
    expect(work).toContain(`**${SESSION_COPY.record}**`);
    expect(work).toContain(`**${W.recordTick}** is on unless you untick it`);
    expect(work).toContain("with no transcript");
    expect(text.slice(text.indexOf("## If you see a message"))).toContain(`"${STOPPED_LINES.sites_off}"`);
  });

  it("keeps to house style and names no hosted copy", () => {
    const text = md(BuildInAntigravityHelp({ ideaWords: true }));
    expect(text).not.toMatch(/vizzybl/i);
    for (const line of text.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});

describe("Work keys with the Sites tools on", () => {
  it("adds the Antigravity app, the two ticks, what Sites opens and its refusals only while keys can open Sites", () => {
    const on = md(WorkKeysHelp({ ideaWords: true, sitesKeys: true }));
    expect(on).toContain(`${WORK_KEY_APP_LABEL.antigravity}, `);
    expect(on).toContain(`under **${KEYS_PAGE_COPY.opens}**`);
    expect(on).toContain(`### ${WORK_KEY_APP_LABEL.antigravity}`);
    expect(on).toContain("(https://app.example.com/help/build-in-antigravity.md)");
    expect(on).toContain(`"${KEY_CALL_MESSAGES.no_work}"`);
    expect(on).toContain(`"${KEY_CALL_MESSAGES.no_sites}"`);
    for (const line of on.split("\n")) expect(dashesIn(line), line).toEqual([]);

    const off = md(WorkKeysHelp({ ideaWords: true, sitesKeys: false }));
    expect(off).not.toContain(WORK_KEY_APP_LABEL.antigravity);
    expect(off).not.toContain(KEYS_PAGE_COPY.opens);
    expect(off).not.toContain(KEY_CALL_MESSAGES.no_sites);
  });

  it("says how Antigravity conversations are recorded and how to stop, only while keys can open Sites", () => {
    const on = md(WorkKeysHelp({ ideaWords: true, sitesKeys: true }));
    expect(on).toContain(antigravityHookLine("https://your-yougrow-address"));
    expect(on).toContain(HOOK_UNINSTALL_ANTIGRAVITY_LINE);
    // Stopping the hook leaves the servers and their key in Antigravity: the page says how to take them off.
    for (const line of ANTIGRAVITY_REMOVE_LINES) expect(on, line).toContain(`\`${line}\``);
    expect(on).toContain("### Record Antigravity conversations");
    expect(on).toContain(`"${STOPPED_LINES.sites_off}"`);
    const off = md(WorkKeysHelp({ ideaWords: true, sitesKeys: false }));
    expect(off).not.toContain("--for antigravity");
    expect(off).not.toContain(STOPPED_LINES.sites_off);
  });

  it("gets the switch from the shell in the drawer", () => {
    expect(drawerBodyProps(null)).toMatchObject({ sitesKeys: false });
    expect(drawerBodyProps({ sitesKeys: true } as never)).toMatchObject({ sitesKeys: true });
  });
});

describe("Put your waitlist on any page", () => {
  it("says React takes page-key, and points at Build in Antigravity only while the door is on", () => {
    const on = md(WaitlistOnAnyPageHelp({ ideaWords: true }));
    expect(on).toContain(SITES_WRITE_WORDS.reactKey);
    expect(on).toContain("/help/build-in-antigravity");
    vi.stubEnv("SITES_EDITOR_DOOR_ENABLED", "false");
    const off = md(WaitlistOnAnyPageHelp({ ideaWords: true }));
    expect(off).toContain(SITES_WRITE_WORDS.reactKey);
    expect(off).not.toContain("/help/build-in-antigravity");
  });
});
