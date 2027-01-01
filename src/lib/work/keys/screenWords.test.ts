import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { newWorkKey } from "./token";
import { GROK_BUILD_LABEL, WORK_KEY_APP_LABEL, WORK_KEY_APPS } from "./types";
import {
  ADDRESS_PLACEHOLDER,
  agoWords,
  ANTIGRAVITY_HOOK_NOTE,
  connectLines,
  KEY_PROMPT_LINES,
  KEY_VARIABLE,
  keyBlock,
  copyOrigin,
  antigravityOrigin,
  antigravityMcpLines,
  claudePluginLines,
  GROK_PLUGIN_INTRO,
  grokPluginLines,
  ANTIGRAVITY_NOTE,
  VSCODE_MCP_FILE,
  vscodePluginLink,
  type PluginRepo,
  ANTIGRAVITY_READY,
  everyoneKeysTitle,
  freshUntilOf,
  KEY_CAN_WORDS,
  keyExpiryWords,
  keySessionsWords,
  keyTitle,
  keyUsedWords,
  KEYS_PAGE_COPY,
  maskedKey,
  pluginInstallLine,
  revokeTitle,
  signInFresh,
  workKeyUrls,
} from "./screenWords";

// The Work keys page's words (K's Work slice, plan section 9, screen 1). Made up hosts only.

const NOW = new Date("2026-11-26T15:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const MIN = 60_000;
const DAY = 86_400_000;

describe("when a key was used", () => {
  it("reads near times as minutes, hours, yesterday and days, older ones as a day", () => {
    expect(agoWords(ago(20_000), NOW)).toBe("just now");
    expect(agoWords(ago(2 * MIN), NOW)).toBe("2 minutes ago");
    expect(agoWords(ago(1 * MIN), NOW)).toBe("1 minute ago");
    expect(agoWords(ago(3 * 60 * MIN), NOW)).toBe("3 hours ago");
    expect(agoWords(ago(DAY), NOW)).toBe("yesterday");
    expect(agoWords(ago(3 * DAY), NOW)).toBe("3 days ago");
    expect(agoWords(ago(20 * DAY), NOW)).toBe("on 6 Nov");
    // A day is the brand's own: 01:00 in Berlin today is still today there.
    expect(agoWords("2026-11-26T00:30:00.000Z", NOW, "Europe/Berlin")).toBe("14 hours ago");
    expect(keyUsedWords(ago(2 * MIN), NOW)).toBe("last used 2 minutes ago");
    expect(keyUsedWords(null, NOW)).toBe("not used yet");
  });
});

describe("a key's coding sessions", () => {
  it("are counted on its row, or said to be recorded before its first, and not shown for a key that records none", () => {
    expect(keySessionsWords(true, 0)).toBe("Records coding sessions");
    expect(keySessionsWords(true, 1)).toBe("1 coding session");
    expect(keySessionsWords(false, 1200)).toBe("1,200 coding sessions");
    expect(keySessionsWords(false, 0)).toBeNull();
    expect(keySessionsWords(false, null)).toBeNull();
  });
});

describe("a key's state", () => {
  const base = { expiresAt: "2027-02-24T15:00:00.000Z", expiresDay: "2027-02-24", revokedAt: null, revokedBy: null, revokedWhyLabel: null, stopped: null };

  it("says when it expires, in amber with 7 days or fewer left, and when it was revoked by whom and why", () => {
    expect(keyExpiryWords({ ...base, state: "live" }, NOW)).toEqual({ text: "expires 24 Feb 2027", tone: "neutral" });
    expect(keyExpiryWords({ ...base, state: "expiring", expiresAt: new Date(NOW.getTime() + 6 * DAY).toISOString(), expiresDay: "2026-12-02" }, NOW)).toEqual({ text: "expires in 6 days", tone: "amber" });
    expect(keyExpiryWords({ ...base, state: "expiring", expiresAt: new Date(NOW.getTime() + 3 * 60 * MIN).toISOString() }, NOW)).toEqual({ text: "expires within a day", tone: "amber" });
    expect(keyExpiryWords({ ...base, state: "expired", expiresDay: "2026-11-20" }, NOW)).toEqual({ text: "expired on 20 Nov", tone: "red" });
    expect(keyExpiryWords({ ...base, state: "revoked", revokedAt: "2026-11-12T10:00:00.000Z", revokedBy: "You", revokedWhyLabel: "Lost or leaked" }, NOW)).toEqual({ text: "revoked 12 Nov by you, Lost or leaked", tone: "neutral" });
    expect(keyExpiryWords({ ...base, state: "revoked", revokedAt: "2026-11-12T10:00:00.000Z", revokedBy: "Nina", revokedWhyLabel: "Left the team" }, NOW).text).toBe("revoked 12 Nov by Nina, Left the team");
    expect(keyExpiryWords({ ...base, state: "stopped", stopped: "Stopped: its person isn't on Lumen Notes's team now." }, NOW)).toEqual({ text: "Stopped: its person isn't on Lumen Notes's team now.", tone: "red" });
  });

  it("names a key with whose it is, and asks before revoking it", () => {
    expect(keyTitle({ name: "Laptop", mine: true, person: "You" })).toBe("“Laptop”");
    expect(keyTitle({ name: "Desk", mine: false, person: "Sam" })).toBe("Sam's “Desk”");
    expect(revokeTitle({ name: "Desk", mine: false, person: "Sam" })).toBe("Revoke Sam's “Desk”?");
    expect(revokeTitle({ name: "Laptop", mine: true, person: "You" })).toBe("Revoke “Laptop”?");
    expect(revokeTitle({ name: "Build box", mine: false, person: "Former team member" })).toBe("Revoke a former team member's “Build box”?");
    expect(everyoneKeysTitle("Lumen")).toBe("Everyone's keys in Lumen");
  });

  it("shows a key once copied away as its prefix and last 4 characters only", () => {
    const { token } = newWorkKey();
    const m = maskedKey(token);
    expect(m).toBe(`ygw_…${token.slice(-4)}`);
    expect(m.length).toBeLessThan(12);
  });
});

describe("the lines that connect an app", () => {
  const urls = workKeyUrls("https://app.lumen.example");

  it("name this copy's MCP server and REST reads, from the address the page was opened on", () => {
    expect(urls).toEqual({ mcp: "https://app.lumen.example/api/mcp/work", rest: "https://app.lumen.example/api/v2/work", sites: "https://app.lumen.example/api/mcp/sites" });
    expect(copyOrigin("http://localhost:3002")).toBe("http://localhost:3002");
    expect(copyOrigin("https://App.Lumen.Example/")).toBe("https://app.lumen.example");
    // Antigravity's lines use https for every copy but one on this computer.
    expect(antigravityOrigin("https://App.Lumen.Example/")).toBe("https://app.lumen.example");
    expect(antigravityOrigin("http://app.lumen.example")).toBe("https://app.lumen.example");
    expect(antigravityOrigin("http://app.lumen.example:8080")).toBe("https://app.lumen.example:8080");
    expect(antigravityOrigin("http://localhost:3002")).toBe("http://localhost:3002");
    expect(antigravityOrigin("http://127.0.0.1:3002")).toBe("http://127.0.0.1:3002");
    expect(antigravityOrigin("http://localhost.evil.example")).toBe("https://localhost.evil.example");
    expect(antigravityOrigin("javascript:alert(1)")).toBe(ADDRESS_PLACEHOLDER);
    // The lines go into a shell, so anything but a plain host is a placeholder.
    for (const bad of ["https://app.lumen.example;rm -rf ~", "https://$(whoami).example", "https://a b.example", "ftp://app.lumen.example", "", "https://.example", "https://a..example"]) {
      expect(copyOrigin(bad), bad).toBe(ADDRESS_PLACEHOLDER);
    }
  });

  it("read the key into a shell variable, keep Claude Code at user scope and Cursor in the global file, and never write the key", () => {
    const claude = connectLines("claude_code", urls);
    // One ( ... ) block that says it is waiting for the key: pasted as a block, no line of it can be
    // read as the key, and the key leaves the terminal with the block (no unset line needed).
    expect(claude.lines).toEqual([
      "(",
      "printf 'Paste your Work key, then press Enter: '",
      "read -rs YOUGROW_WORK_KEY",
      "echo",
      "export YOUGROW_WORK_KEY",
      "claude mcp remove --scope user yougrow-work 2>/dev/null",
      'claude mcp add --transport http --scope user yougrow-work https://app.lumen.example/api/mcp/work --header "Authorization: Bearer $YOUGROW_WORK_KEY"',
      "npx -y @yougrowai/node@0.8.0 work-hook install https://app.lumen.example",
      ")",
    ]);
    expect(claude.hookLine).toBe("npx -y @yougrowai/node@0.8.0 work-hook install https://app.lumen.example");
    expect(claude.lines).toContain(claude.hookLine);
    expect(claude.intro).toContain("When it asks for your Work key, paste the key and press Enter");
    expect(claude.note).toContain("Never use --scope project");
    expect(claude.note).toContain("The npx line installs the hook");
    // claude mcp add refuses a name that is already there and the block runs on, so a newer key or
    // another copy's lines would move the hook and leave Work's tools on the old key: the old
    // connection comes off first, right before the new one goes on.
    const removeAt = claude.lines.indexOf("claude mcp remove --scope user yougrow-work 2>/dev/null");
    expect(removeAt).toBeGreaterThan(0);
    expect(claude.lines[removeAt + 1]).toMatch(/^claude mcp add .* yougrow-work /);
    expect(claude.note).toContain("so this key replaces it");
    expect(claude.note).toContain("start a new chat to use this key");
    // A key that records no sessions never exports the key, and has no hook line.
    const noRecord = connectLines("claude_code", urls, { records: false });
    expect(noRecord.lines).toEqual([
      "(",
      "printf 'Paste your Work key, then press Enter: '",
      "read -rs YOUGROW_WORK_KEY",
      "echo",
      "claude mcp remove --scope user yougrow-work 2>/dev/null",
      'claude mcp add --transport http --scope user yougrow-work https://app.lumen.example/api/mcp/work --header "Authorization: Bearer $YOUGROW_WORK_KEY"',
      ")",
    ]);
    expect(noRecord.hookLine).toBeNull();
    expect(noRecord.note).not.toContain("hook");
    expect(noRecord.note).toContain("so this key replaces it");
    // Every terminal app's lines are one block opened and closed on their own lines, with the prompt.
    for (const app of ["claude_code", "script"] as const) {
      const lines = connectLines(app, urls).lines;
      expect([lines[0], lines.at(-1)], app).toEqual(["(", ")"]);
      expect(lines.filter((l) => l === "(" || l === ")"), app).toHaveLength(2);
      expect(lines.slice(1, 4), app).toEqual(KEY_PROMPT_LINES);
    }
    const cursor = connectLines("cursor", urls);
    expect(cursor.file).toBe("~/.cursor/mcp.json");
    expect(JSON.parse(cursor.lines.join("\n"))).toEqual({
      mcpServers: { "yougrow-work": { url: "https://app.lumen.example/api/mcp/work", headers: { Authorization: "Bearer <your key>" } } },
    });
    expect(cursor.intro).toContain("never to a project's .cursor/mcp.json");
    // The key sits in Cursor's global file, never in a shell profile: every command an agent runs
    // would hold it there, and the Claude Code hook would inherit another app's key.
    expect(cursor.intro).toContain("paste the key in place of <your key>");
    expect(cursor.note).not.toMatch(/set it in your shell profile|env:/);
    expect(JSON.stringify(cursor)).not.toContain("${env:");
    expect(connectLines("script", urls).lines).toContain('curl -s -H "Authorization: Bearer $YOUGROW_WORK_KEY" https://app.lumen.example/api/v2/work/tasks');
    expect(connectLines("mcp_other", urls).lines).toEqual(["Address: https://app.lumen.example/api/mcp/work", "Header: Authorization: Bearer <your key>"]);
    // Base44 (Work task 34): the fields of a custom MCP server in Base44, the Sites server over https, the key in the header.
    const b44 = connectLines("base44", urls);
    expect(b44.lines).toEqual(["Name: YouGrow", "Address: https://app.lumen.example/api/mcp/sites", "Sign in: Not required", "Header: Authorization: Bearer <your key>", "Access: Read & write"]);
    expect(b44.intro).toContain("paste the key in place of <your key>");
    expect(b44.note).toContain("Never paste the key into the AI chat");
    expect(connectLines("base44", workKeyUrls("http://app.lumen.example")).lines[1]).toBe("Address: https://app.lumen.example/api/mcp/sites");
    // Lovable (Work task 85): the fields of its own form, by its names, the same Sites server; the key is never in them.
    const lov = connectLines("lovable", urls);
    expect(lov.settings).toEqual([
      { label: "Server name", value: "YouGrow", copy: true },
      { label: "Server URL", value: "https://app.lumen.example/api/mcp/sites", copy: true },
      { label: "Authentication", value: "Bearer token or API key" },
      { label: "Token", value: "Your new key" },
      { label: "Sharing", value: "Only me" },
    ]);
    expect(lov.lines).toEqual(lov.settings!.map((s) => `${s.label}: ${s.value}`));
    expect(lov.note).toContain("never into the chat or your app's code");
    expect(connectLines("lovable", workKeyUrls("http://app.lumen.example")).lines[1]).toBe("Server URL: https://app.lumen.example/api/mcp/sites");
    for (const app of WORK_KEY_APPS) {
      if (app !== "lovable") expect(connectLines(app, urls).settings, app).toBeUndefined();
      const all = JSON.stringify(connectLines(app, urls));
      expect(all, app).not.toMatch(/ygw_[a-z2-7]{20}_/);
      expect(all, app).not.toContain("--scope project ");
    }
  });

  it("for Antigravity, one block: install the plugin, then add both servers with the key from the prompt, never a line with the key", () => {
    const plugin = "https://github.com/acme/yougrow-plugin";
    const ag = connectLines("antigravity", { ...urls, plugin }, { records: false });
    expect(ag.label).toBe("Antigravity");
    const mcp = [
      'agy mcp add --header "Authorization: Bearer $YOUGROW_WORK_KEY" yougrow-sites https://app.lumen.example/api/mcp/sites',
      'agy mcp add --header "Authorization: Bearer $YOUGROW_WORK_KEY" yougrow-work https://app.lumen.example/api/mcp/work',
    ];
    expect(antigravityMcpLines("https://app.lumen.example")).toEqual(mcp);
    expect(ag.lines).toEqual([pluginInstallLine(plugin), ...keyBlock(mcp)]);
    expect(ag.lines[0]).toBe("agy plugin install https://github.com/acme/yougrow-plugin");
    expect(ag.lines.join("\n")).not.toMatch(/ygw_/);
    // Nothing to fill in inside Antigravity: no address to type, no plugin dialog.
    expect(ag.intro).toContain("paste the key and press Enter");
    expect(ag.intro).toContain(ANTIGRAVITY_READY);
    expect(ag.intro).not.toContain("without https://");
    expect(ag.note).toBe(ANTIGRAVITY_NOTE);
    expect(ag.note).toContain("Never paste the key into a chat");
    expect(ag.hookLine).toBeNull();
    expect(ag.file).toBeNull();
    // Without a plugin source (the Sites tools off) the block still adds the servers.
    expect(connectLines("antigravity", urls, { records: false }).lines).toEqual(keyBlock(mcp));
  });

  it("for Antigravity, https for every copy but one on this computer, so npm run local works too", () => {
    const remote = connectLines("antigravity", { ...workKeyUrls("http://app.lumen.example"), plugin: "https://github.com/acme/p" }).lines.join("\n");
    expect(remote).toContain("yougrow-sites https://app.lumen.example/api/mcp/sites");
    expect(remote).toContain("work-hook install https://app.lumen.example --for antigravity");
    expect(remote).not.toContain("http://app.lumen.example");
    const local = connectLines("antigravity", workKeyUrls("http://localhost:3002"), { records: false }).lines.join("\n");
    expect(local).toContain("yougrow-work http://localhost:3002/api/mcp/work");
  });

  it("for an Antigravity key that records sessions, add the hook's line after the servers, in the same block (website builder slice 4)", () => {
    const plugin = "https://github.com/acme/yougrow-plugin";
    const ag = connectLines("antigravity", { ...urls, plugin });
    expect(ag.hookLine).toBe("npx -y @yougrowai/node@0.8.0 work-hook install https://app.lumen.example --for antigravity");
    expect(ag.lines).toEqual([pluginInstallLine(plugin), ...keyBlock([...antigravityMcpLines("https://app.lumen.example"), `export ${KEY_VARIABLE}`, ag.hookLine!])]);
    expect(ag.lines.join("\n")).not.toMatch(/ygw_/);
    expect(ag.intro).toContain("paste the key and press Enter");
    expect(ag.note).toContain(ANTIGRAVITY_HOOK_NOTE);
    expect(ag.note).toContain("Never paste the key into a chat");
  });
});

describe("the lines for the other editors (website builder 8, SITES_MORE_EDITORS_ENABLED)", () => {
  const base = workKeyUrls("https://app.lumen.example");
  const repo: PluginRepo = { slug: "acme/yougrow", url: "https://github.com/acme/yougrow", folder: "plugins/yougrow" };
  const on = { ...base, plugin: `${repo.url}/tree/main/plugins/yougrow`, pluginRepo: repo };
  const both = ["work", "sites"] as const;
  const keyIn = (lines: string[]) => lines.join("\n").match(/ygw_|Bearer (?!\$YOUGROW_WORK_KEY|<your key>)/);

  it("are exactly as before while the switch is off, whatever the key opens", () => {
    const off = { ...base, plugin: on.plugin };
    for (const app of WORK_KEY_APPS) {
      for (const opens of [undefined, ["work"], ["sites"], both] as const) {
        expect(connectLines(app, off, { opens }), `${app} ${opens}`).toEqual(connectLines(app, off));
        expect(connectLines(app, off, { opens }).plugin, app).toBeUndefined();
      }
    }
    expect(connectLines("cursor", off).label).toBe("Cursor");
  });

  it("are as before for a key that doesn't open Sites, with Cursor's new name", () => {
    for (const app of ["claude_code", "mcp_other", "script"] as const) expect(connectLines(app, on, { opens: ["work"] }), app).toEqual(connectLines(app, base));
    const grok = connectLines("cursor", on, { opens: ["work"] });
    expect(grok.label).toBe(GROK_BUILD_LABEL);
    expect(grok.lines).toEqual(connectLines("cursor", base).lines);
    expect(grok.intro).toContain("the Grok Build file in your home folder");
    expect(grok.plugin).toBeUndefined();
  });

  it("for Claude Code, install the plugin from the repo's marketplace, then both servers at user scope, then the hook", () => {
    const c = connectLines("claude_code", on, { opens: both });
    expect(claudePluginLines(repo)).toEqual(["claude plugin marketplace add acme/yougrow --sparse .claude-plugin plugins/yougrow", "claude plugin install yougrow@yougrow"]);
    expect(c.lines).toEqual([
      ...claudePluginLines(repo),
      "(",
      ...KEY_PROMPT_LINES,
      "export YOUGROW_WORK_KEY",
      "claude mcp remove --scope user yougrow-sites 2>/dev/null",
      'claude mcp add --transport http --scope user yougrow-sites https://app.lumen.example/api/mcp/sites --header "Authorization: Bearer $YOUGROW_WORK_KEY"',
      "claude mcp remove --scope user yougrow-work 2>/dev/null",
      'claude mcp add --transport http --scope user yougrow-work https://app.lumen.example/api/mcp/work --header "Authorization: Bearer $YOUGROW_WORK_KEY"',
      "npx -y @yougrowai/node@0.8.0 work-hook install https://app.lumen.example",
      ")",
    ]);
    expect(c.hookLine).toBe("npx -y @yougrowai/node@0.8.0 work-hook install https://app.lumen.example");
    expect(c.note).toContain("the desktop app and the VS Code extension share");
    expect(c.note).toContain("The npx line installs the hook");
    // Without recording, or without Work, no hook and no export; Sites alone adds only its server.
    expect(connectLines("claude_code", on, { opens: both, records: false }).lines).not.toContain("export YOUGROW_WORK_KEY");
    const sites = connectLines("claude_code", on, { opens: ["sites"] });
    expect(sites.hookLine).toBeNull();
    expect(sites.lines.join("\n")).not.toContain("yougrow-work");
    expect(sites.lines.filter((l) => l.startsWith("claude mcp add"))).toHaveLength(1);
    // A plugin that is its whole repo needs no sparse checkout.
    expect(claudePluginLines({ ...repo, folder: "" })[0]).toBe("claude plugin marketplace add acme/yougrow");
  });

  it("for Grok Build, copy the plugin into its local plugins folder, then both servers in its home file", () => {
    const g = connectLines("cursor", on, { opens: both });
    expect(g.label).toBe(GROK_BUILD_LABEL);
    expect(g.plugin).toEqual({ intro: GROK_PLUGIN_INTRO, lines: grokPluginLines(repo), link: null, note: expect.stringContaining("Developer: Reload Window") });
    expect(grokPluginLines(repo)).toEqual([
      "(",
      "set -e",
      'd="$(mktemp -d)"',
      'git clone --quiet --depth 1 --filter=blob:none --sparse https://github.com/acme/yougrow.git "$d"',
      'git -C "$d" sparse-checkout set plugins/yougrow',
      "mkdir -p ~/.cursor/plugins/local",
      "rm -rf ~/.cursor/plugins/local/yougrow",
      'cp -R "$d/plugins/yougrow" ~/.cursor/plugins/local/yougrow',
      'rm -rf "$d"',
      ")",
    ]);
    expect(grokPluginLines({ ...repo, folder: "" })).toContain('cp -R "$d/." ~/.cursor/plugins/local/yougrow');
    expect(grokPluginLines({ ...repo, folder: "" })).toContain("rm -rf ~/.cursor/plugins/local/yougrow/.git");
    expect(g.file).toBe("~/.cursor/mcp.json");
    expect(JSON.parse(g.lines.join("\n"))).toEqual({
      mcpServers: {
        "yougrow-sites": { url: "https://app.lumen.example/api/mcp/sites", headers: { Authorization: "Bearer <your key>" } },
        "yougrow-work": { url: "https://app.lumen.example/api/mcp/work", headers: { Authorization: "Bearer <your key>" } },
      },
    });
    expect(g.intro).toContain("never to a project's .cursor/mcp.json");
  });

  it("for VS Code, the install link and the command for the plugin, then the servers in Copilot's home file", () => {
    const v = connectLines("vscode", on, { opens: both });
    expect(v.label).toBe(WORK_KEY_APP_LABEL.vscode);
    expect(vscodePluginLink(repo)).toBe("vscode://chat-plugin/install?source=acme%2Fyougrow&plugin=yougrow");
    expect(v.plugin?.link).toEqual({ href: vscodePluginLink(repo), label: "Open in VS Code" });
    expect(v.plugin?.lines).toEqual([]);
    expect(v.plugin?.intro).toContain("Chat: Install Plugin from Source");
    expect(v.plugin?.intro).toContain("https://github.com/acme/yougrow");
    expect(v.plugin?.note).toContain("use the Claude Code lines instead");
    expect(v.file).toBe(VSCODE_MCP_FILE);
    expect(JSON.parse(v.lines.join("\n"))).toEqual({
      mcpServers: {
        "yougrow-sites": { type: "http", url: "https://app.lumen.example/api/mcp/sites", headers: { Authorization: "Bearer <your key>" } },
        "yougrow-work": { type: "http", url: "https://app.lumen.example/api/mcp/work", headers: { Authorization: "Bearer <your key>" } },
      },
    });
    // A Work only key: Work's server alone, and no plugin.
    const work = connectLines("vscode", on, { opens: ["work"] });
    expect(work.plugin).toBeUndefined();
    expect(Object.keys(JSON.parse(work.lines.join("\n")).mcpServers)).toEqual(["yougrow-work"]);
    expect(work.intro).toMatch(/^Add this to Copilot's file/);
  });

  it("never hold the key, and use https for every address but this computer's", () => {
    const http = { ...workKeyUrls("http://app.lumen.example"), pluginRepo: repo };
    const local = { ...workKeyUrls("http://localhost:3002"), pluginRepo: repo };
    for (const app of ["claude_code", "cursor", "vscode"] as const) {
      for (const records of [true, false]) {
        const c = connectLines(app, http, { opens: both, records });
        const all = [...(c.plugin?.lines ?? []), ...c.lines];
        expect(keyIn(all), app).toBeNull();
        expect(all.join("\n"), app).not.toContain("http://");
        expect(connectLines(app, local, { opens: both }).lines.join("\n"), app).toContain("http://localhost:3002/api/mcp/sites");
      }
    }
    expect(new URL(vscodePluginLink(repo)).protocol).toBe("vscode:");
  });
});

describe("making a key needs a fresh sign in", () => {
  it("for 10 minutes after it", () => {
    const at = new Date("2026-11-26T14:55:00.000Z");
    expect(freshUntilOf(at)).toBe("2026-11-26T15:05:00.000Z");
    expect(signInFresh(freshUntilOf(at), NOW)).toBe(true);
    expect(signInFresh(freshUntilOf(new Date("2026-11-26T14:49:00.000Z")), NOW)).toBe(false);
    expect(signInFresh(null, NOW)).toBe(false);
  });
});

describe("house style", () => {
  it("holds on every line the page says", () => {
    const urls = workKeyUrls("https://app.lumen.example");
    const lines = [
      ...Object.values(KEYS_PAGE_COPY),
      KEY_CAN_WORDS.read,
      ...KEY_CAN_WORDS.write,
      ...KEY_CAN_WORDS.never,
      ...WORK_KEY_APPS.flatMap((a) => {
        const c = connectLines(a, urls);
        return [c.intro, c.note];
      }),
      // The other editors' words, while SITES_MORE_EDITORS_ENABLED is on (website builder 8).
      ...WORK_KEY_APPS.flatMap((a) => {
        const c = connectLines(a, { ...urls, pluginRepo: { slug: "acme/yougrow", url: "https://github.com/acme/yougrow", folder: "plugins/yougrow" } }, { opens: ["work", "sites"] });
        return [c.label, c.intro, c.note, ...(c.plugin ? [c.plugin.intro, c.plugin.note, c.plugin.link?.label ?? ""] : [])];
      }),
    ];
    for (const line of lines) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});
