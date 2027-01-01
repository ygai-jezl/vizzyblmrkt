import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { SIGN_IN_DOOR_WORDS } from "@/lib/sites/words";
import { KEY_PLACEHOLDER, KEY_VARIABLE, SIGN_IN_EDITORS, SIGN_IN_LINE_WORDS, isSignInEditor, signInConnectLines, type ConnectUrls } from "./screenWords";

// Sign in with YouGrow (website builder 9): each editor's lines with no key. Made up copies of
// YouGrow; every address is example data.

const repo = { slug: "acme/yougrow", url: "https://github.com/acme/yougrow", folder: "plugins/yougrow" };
const urlsAt = (origin: string): ConnectUrls => ({
  mcp: `${origin}/api/mcp/work`,
  rest: `${origin}/api/v2/work`,
  plugin: "https://github.com/acme/yougrow/tree/main/plugins/yougrow",
  pluginRepo: repo,
});
const all = (app: (typeof SIGN_IN_EDITORS)[number], origin: string, opens: Array<"work" | "sites"> = ["work", "sites"]) => {
  const c = signInConnectLines(app, urlsAt(origin), opens);
  return { c, text: [...c.lines, ...(c.plugin?.lines ?? []), c.intro, c.note, c.plugin?.intro ?? "", c.plugin?.note ?? ""].join("\n") };
};

describe("the lines with no key", () => {
  it("name no key, header or key variable, in any editor", () => {
    for (const app of SIGN_IN_EDITORS) {
      const { c, text } = all(app, "https://app.fernhill.test");
      for (const bad of ["Authorization", "Bearer", "--header", "headers", KEY_VARIABLE, KEY_PLACEHOLDER, "ygk_", "export "]) expect(text, `${app}: ${bad}`).not.toContain(bad);
      expect(c.hookLine, app).toBeNull();
    }
  });

  it("add each server by its address, https everywhere but this computer", () => {
    for (const app of SIGN_IN_EDITORS) {
      const { text } = all(app, "http://app.fernhill.test");
      expect(text, app).toContain("https://app.fernhill.test/api/mcp/sites");
      expect(text, app).toContain("https://app.fernhill.test/api/mcp/work");
      expect(text, app).not.toContain("http://app.fernhill.test");
      const local = all(app, "http://localhost:3002").text;
      expect(local, app).toContain("http://localhost:3002/api/mcp/sites");
    }
  });

  it("add only the servers asked for: Sites alone leaves Work as it is", () => {
    for (const app of SIGN_IN_EDITORS) {
      const lines = all(app, "https://app.fernhill.test", ["sites"]).c.lines.join("\n");
      expect(lines, app).toContain("yougrow-sites");
      expect(lines, app).not.toContain("yougrow-work");
    }
  });

  it("take off a server added with a key before adding it again, in the two editors with a command line", () => {
    const claude = all("claude_code", "https://app.fernhill.test", ["sites"]).c.lines;
    const remove = claude.indexOf("claude mcp remove --scope user yougrow-sites 2>/dev/null");
    const add = claude.indexOf("claude mcp add --transport http --scope user yougrow-sites https://app.fernhill.test/api/mcp/sites");
    expect(remove).toBeGreaterThanOrEqual(0);
    expect(add).toBeGreaterThan(remove);
    expect(claude.some((l) => l.startsWith("claude plugin"))).toBe(true);
    const agy = all("antigravity", "https://app.fernhill.test", ["sites"]).c.lines;
    expect(agy).toContain("agy mcp remove yougrow-sites 2>/dev/null");
    expect(agy.indexOf("agy mcp add yougrow-sites https://app.fernhill.test/api/mcp/sites")).toBeGreaterThan(agy.indexOf("agy mcp remove yougrow-sites 2>/dev/null"));
  });

  it("give Grok Build and VS Code a file of addresses in the home folder, VS Code's typed http", () => {
    const cursor = all("cursor", "https://app.fernhill.test").c;
    expect(cursor.file).toBe("~/.cursor/mcp.json");
    expect(JSON.parse(cursor.lines.join("\n"))).toEqual({ mcpServers: { "yougrow-work": { url: "https://app.fernhill.test/api/mcp/work" }, "yougrow-sites": { url: "https://app.fernhill.test/api/mcp/sites" } } });
    const vscode = all("vscode", "https://app.fernhill.test", ["sites"]).c;
    expect(JSON.parse(vscode.lines.join("\n"))).toEqual({ mcpServers: { "yougrow-sites": { type: "http", url: "https://app.fernhill.test/api/mcp/sites" } } });
  });

  it("are for the four editors only", () => {
    expect([...SIGN_IN_EDITORS].sort()).toEqual(["antigravity", "claude_code", "cursor", "vscode"]);
    expect(isSignInEditor("base44")).toBe(false);
    expect(isSignInEditor("lovable")).toBe(false);
    expect(isSignInEditor("mcp_other")).toBe(false);
  });

  it("keep to house style", () => {
    const words = [
      ...Object.values(SIGN_IN_LINE_WORDS).map((w) => (typeof w === "function" ? w("Grok Build (Cursor)", ".cursor/mcp.json") : w)),
      ...Object.values(SIGN_IN_DOOR_WORDS).flatMap((w) => (typeof w === "string" ? [w] : Object.values(w))),
    ];
    for (const w of words) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
  });
});
