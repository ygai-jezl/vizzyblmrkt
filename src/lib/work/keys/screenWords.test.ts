import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { newWorkKey } from "./token";
import { WORK_KEY_APPS } from "./types";
import {
  ADDRESS_PLACEHOLDER,
  agoWords,
  ANTIGRAVITY_HOOK_NOTE,
  connectLines,
  KEY_PROMPT_LINES,
  KEY_VARIABLE,
  keyBlock,
  copyOrigin,
  pluginAddress,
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
    expect(keyExpiryWords({ ...base, state: "live" }, NOW)).toEqual({ text: "expires 24 Feb", tone: "neutral" });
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
    expect(pluginAddress("https://App.Lumen.Example/")).toBe("app.lumen.example");
    expect(pluginAddress("http://localhost:3002")).toBe("localhost:3002");
    expect(pluginAddress("javascript:alert(1)")).toBe("your-yougrow-address");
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
      "npx -y @yougrowai/node@0.7.0 work-hook install https://app.lumen.example",
      ")",
    ]);
    expect(claude.hookLine).toBe("npx -y @yougrowai/node@0.7.0 work-hook install https://app.lumen.example");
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
    for (const app of WORK_KEY_APPS) {
      const all = JSON.stringify(connectLines(app, urls));
      expect(all, app).not.toMatch(/ygw_[a-z2-7]{20}_/);
      expect(all, app).not.toContain("--scope project ");
    }
  });

  it("for Antigravity, install the plugin and let Antigravity ask for the address and the key, never a line with the key", () => {
    const plugin = "https://github.com/acme/yougrow-plugin";
    const ag = connectLines("antigravity", { ...urls, plugin }, { records: false });
    expect(ag.label).toBe("Antigravity");
    expect(ag.lines).toEqual([pluginInstallLine(plugin)]);
    expect(ag.lines).toEqual(["agy plugin install https://github.com/acme/yougrow-plugin"]);
    // The plugin asks for the host alone and always puts https:// in front.
    expect(ag.intro).toContain("address, app.lumen.example, without https://");
    expect(ag.intro).not.toContain("https://app.lumen.example");
    expect(ag.intro).not.toContain("/api/mcp");
    expect(ag.note).toContain("Never paste the key into a chat");
    expect(ag.hookLine).toBeNull();
    expect(ag.file).toBeNull();
    // Without a plugin source (the Sites tools off) there's nothing to run.
    expect(connectLines("antigravity", urls, { records: false }).lines).toEqual([]);
  });

  it("for an Antigravity key that records sessions, add the hook's line in a block that asks for the key (website builder slice 4)", () => {
    const plugin = "https://github.com/acme/yougrow-plugin";
    const ag = connectLines("antigravity", { ...urls, plugin });
    expect(ag.hookLine).toBe("npx -y @yougrowai/node@0.7.0 work-hook install https://app.lumen.example --for antigravity");
    expect(ag.lines).toEqual([pluginInstallLine(plugin), ...keyBlock([`export ${KEY_VARIABLE}`, ag.hookLine!])]);
    expect(ag.lines.join("\n")).not.toMatch(/ygw_/);
    expect(ag.intro).toContain("paste the key and press Enter");
    expect(ag.intro).toContain("address, app.lumen.example, without https://");
    expect(ag.note).toContain(ANTIGRAVITY_HOOK_NOTE);
    expect(ag.note).toContain("Never paste the key into a chat");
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
    ];
    for (const line of lines) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});
