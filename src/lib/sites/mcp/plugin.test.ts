import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { ANTIGRAVITY_EVENTS } from "../../../../sdk/node/src/workHook/run";
import { pathsFor } from "../../../../sdk/node/src/workHook/state";
import { sourceRepoUrl } from "@/lib/developers/flags";
import { KEY_TOOLS } from "@/lib/work/keyTools";
import { WORK_KEY_SCAN_PATTERN } from "@/lib/work/keys/types";
import {
  ANTIGRAVITY_REMOVE_LINES,
  ANTIGRAVITY_SERVERS,
  CLAUDE_REMOVE_LINES,
  claudePluginLines,
  GROK_PLUGIN_FOLDER,
  VSCODE_MCP_FILE,
  workKeyUrls,
} from "@/lib/work/keys/screenWords";
import { HOSTING_TOOLS, SERVER_TOOLS, SITES_TOOLS } from "./catalog";
import { KIT_PARTS } from "./pageKit";
import { defaultPluginSource, pluginRepo, pluginRepoOf, pluginSource } from "./plugin";
import { PRODUCTS_FOR, SITES_INSTRUCTIONS, SITES_AUDIENCE_FROM, SITES_READ_WORDS, SITES_TONE_FROM, SITES_TOOL_NOTE, SITES_WRITE_WORDS } from "./words";

// The YouGrow plugin for Antigravity (slice 4), plugins/yougrow, checked against what Antigravity's
// plugin docs (antigravity.google/docs/plugins) say a plugin holds, and against this server. The
// real `agy plugin validate --strict` runs by hand before a release, not here.

const ROOT = join(process.cwd(), "plugins", "yougrow");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const json = (p: string) => JSON.parse(read(p)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const repoJson = (p: string) => JSON.parse(readFileSync(join(process.cwd(), p), "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
/** Each editor's manifest (website builder 8): Antigravity's at the root, Claude Code's (which VS Code reads too) and Grok Build's in their folders. */
const MANIFESTS = ["plugin.json", ".claude-plugin/plugin.json", ".cursor-plugin/plugin.json"];
/** The marketplaces at the repo root that Claude Code, VS Code and Grok Build add. */
const MARKETPLACES = [".claude-plugin/marketplace.json", ".cursor-plugin/marketplace.json"];
const SKILLS = readdirSync(join(ROOT, "skills"));
const RULES = readdirSync(join(ROOT, "rules"));
const TEXT_FILES = ["README.md", ...SKILLS.map((s) => `skills/${s}/SKILL.md`), ...RULES.map((r) => `rules/${r}`)];

function frontmatter(text: string): { name: string; description: string; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!m) throw new Error("no frontmatter");
  const name = /^name: (.+)$/m.exec(m[1]!)?.[1]?.trim() ?? "";
  const description = (/^description: >-\n((?: {2}.+\n?)+)/m.exec(m[1]! + "\n")?.[1] ?? "").replace(/\s+/g, " ").trim();
  return { name, description, body: m[2]! };
}

/** Prose only: code spans and fenced code taken out, so CSS names and paths aren't read as words. */
const prose = (text: string) => text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`]*`/g, " ");

afterEach(() => vi.unstubAllEnvs());

describe("the manifest", () => {
  it("names the plugin in kebab case, with a version, a description and suggested prompts", () => {
    const p = json("plugin.json");
    expect(p.$schema).toBe("https://antigravity.google/schemas/v1/plugin.json");
    expect(p.name).toMatch(/^[a-z][a-z0-9-]*$/);
    expect(p.name).toBe("yougrow");
    expect(p.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(p.description.length).toBeGreaterThan(20);
    expect(p.suggestedPrompts.length).toBeGreaterThan(0);
    for (const s of p.suggestedPrompts) expect(typeof s).toBe("string");
    expect(Object.keys(p).sort()).toEqual(["$schema", "author", "description", "displayName", "keywords", "license", "logo", "name", "suggestedPrompts", "version"]);
  });

  it("gives what Antigravity's Marketplace asks for: an author, a licence, keywords and a short description", () => {
    // antigravity.google/docs/build-plugins: the Marketplace needs an author, and asks for a licence,
    // lowercase keywords and a description of 120 to 160 characters. The pack script adds the
    // copy's address as the homepage and the author's link, since this repo names no copy.
    const p = json("plugin.json");
    expect(p.displayName).toBe("YouGrow");
    expect(p.author).toEqual({ name: "YouGrow" });
    expect(p.license).toBe("MIT");
    expect(p.keywords.length).toBeGreaterThan(0);
    for (const k of p.keywords) expect(k).toBe(k.toLowerCase());
    expect(p.description.length).toBeGreaterThanOrEqual(120);
    expect(p.description.length).toBeLessThanOrEqual(160);
    expect(p).not.toHaveProperty("homepage");
  });

  it("has its logo in the plugin, a square PNG of at least 128 pixels on a solid ground", () => {
    // Antigravity's listing asks for a square logo of at least 128 pixels in the plugin. The mark is
    // black, so a see-through ground would hide it on a dark theme.
    const logo = json("plugin.json").logo as string;
    expect(logo).toBe("assets/logo.png");
    const png = readFileSync(join(ROOT, logo));
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(png.subarray(12, 16).toString("ascii")).toBe("IHDR");
    const width = png.readUInt32BE(16);
    expect(png.readUInt32BE(20)).toBe(width);
    expect(width).toBeGreaterThanOrEqual(128);
    // Colour types 4 and 6 carry an alpha channel, and a tRNS chunk makes other types see-through.
    expect([4, 6]).not.toContain(png[25]);
    expect(png.includes(Buffer.from("tRNS"))).toBe(false);
  });

  it("is MIT licensed", () => {
    expect(read("LICENSE")).toMatch(/^MIT License/);
  });
});

describe("the manifests for Claude Code, VS Code and Grok Build", () => {
  // Claude Code reads .claude-plugin/plugin.json (code.claude.com/docs/en/plugins-reference), and VS
  // Code reads the Claude format too; Grok Build reads .cursor-plugin/plugin.json
  // (docs.grok.com/build/agents-window/reference/plugins). The real `claude plugin validate --strict`
  // runs by hand before a release.
  it("each name the plugin yougrow, with the version, description, author, licence and keywords Antigravity's has", () => {
    const [antigravity, ...others] = MANIFESTS.map(json);
    for (const m of others) {
      expect(m!.name).toBe(antigravity!.name);
      expect(m!.version).toBe(antigravity!.version);
      expect(m!.description).toBe(antigravity!.description);
      expect(m!.author).toEqual(antigravity!.author);
      expect(m!.license).toBe(antigravity!.license);
      expect(m!.keywords).toEqual(antigravity!.keywords);
      expect(m!.repository).toBe(sourceRepoUrl());
    }
  });

  it("carry no servers, hooks or paths of their own, so each editor finds the skills and rules where they are", () => {
    expect(Object.keys(json(".claude-plugin/plugin.json")).sort()).toEqual(["author", "description", "keywords", "license", "name", "repository", "version"]);
    expect(Object.keys(json(".cursor-plugin/plugin.json")).sort()).toEqual(["author", "description", "keywords", "license", "logo", "name", "repository", "version"]);
    expect(json(".cursor-plugin/plugin.json").logo).toBe(json("plugin.json").logo);
  });

  it("leave no hooks for Claude Code, VS Code or Grok Build to run", () => {
    // Claude Code and Grok Build read hooks/hooks.json; VS Code's Copilot format reads a hooks.json at
    // the root, which is Antigravity's. Antigravity's names its hooks by group, with no version or
    // hooks key, so the Copilot format finds none there.
    expect(existsSync(join(ROOT, "hooks", "hooks.json"))).toBe(false);
    const hooks = json("hooks.json");
    expect(hooks).not.toHaveProperty("hooks");
    expect(hooks).not.toHaveProperty("version");
    expect(existsSync(join(ROOT, ".mcp.json"))).toBe(false);
    expect(existsSync(join(ROOT, "CLAUDE.md"))).toBe(false);
  });

  it("keep every path inside the plugin, and no key anywhere in it", () => {
    const files = [...TEXT_FILES, ...MANIFESTS, "hooks.json", "hooks/work-session.mjs"];
    const key = new RegExp(WORK_KEY_SCAN_PATTERN);
    for (const f of files) {
      expect(read(f), f).not.toContain("../");
      expect(read(f), f).not.toMatch(key);
    }
    for (const m of MANIFESTS) {
      const logo = json(m).logo as string | undefined;
      if (logo) expect(logo, m).toMatch(/^[a-z][a-z0-9/._-]*$/);
    }
  });
});

describe("the marketplaces", () => {
  it("each list the one plugin, yougrow, from plugins/yougrow", () => {
    const claude = repoJson(".claude-plugin/marketplace.json");
    expect(claude.name).toBe("yougrow");
    expect(claude.owner).toEqual({ name: "YouGrow" });
    expect(claude.plugins).toHaveLength(1);
    expect(claude.plugins[0]).toMatchObject({ name: "yougrow", source: "./plugins/yougrow" });
    // Grok Build's sources are names under metadata.pluginRoot.
    const grok = repoJson(".cursor-plugin/marketplace.json");
    expect(grok.name).toBe("yougrow");
    expect(grok.owner).toEqual({ name: "YouGrow" });
    expect(grok.plugins).toHaveLength(1);
    expect(grok.plugins[0]).toMatchObject({ name: "yougrow", source: "yougrow" });
    expect(join(process.cwd(), grok.metadata.pluginRoot, grok.plugins[0].source)).toBe(ROOT);
    for (const m of MARKETPLACES) expect(repoJson(m).plugins[0].description, m).toBe(json("plugin.json").description);
  });
});

describe("the README", () => {
  // Website builder 8: the plugin installs in Claude Code, Grok Build and VS Code too, so its README
  // gives each editor's way in and out, in the words their lines and the help page use.
  it("sets up and takes off each of the four editors", () => {
    const readme = read("README.md");
    for (const editor of ["### Antigravity", "### Claude Code", "### Grok Build", "### VS Code"]) expect(readme, editor).toContain(editor);
    for (const m of MANIFESTS) expect(readme, m).toContain(`\`${m}\``);
    const repo = { slug: "your-org/yougrow", url: "https://github.com/your-org/yougrow", folder: "plugins/yougrow" };
    for (const line of claudePluginLines(repo)) expect(readme, line).toContain(line);
    expect(readme).toContain("claude plugin marketplace update yougrow");
    expect(readme).toContain("claude plugin update yougrow@yougrow");
    for (const line of CLAUDE_REMOVE_LINES) expect(readme, line).toContain(line);
    for (const path of [GROK_PLUGIN_FOLDER, "~/.cursor/mcp.json", VSCODE_MCP_FILE, "chat.plugins.enabled"]) expect(readme, path).toContain(path);
    expect(readme.replace(/\s+/g, " ")).toContain("Grok Build and VS Code chats aren't recorded yet");
    expect(readme).toContain("`SITES_MORE_EDITORS_ENABLED`");
  });
});

describe("the README with Sign in with YouGrow (website builder 9)", () => {
  it("leads with signing in, and keeps keys for recording chats, in the sheet's words", () => {
    const readme = read("README.md");
    const signIn = readme.indexOf("## Set it up: sign in with YouGrow");
    const withKey = readme.indexOf("## With a key, to record your chats");
    expect(signIn).toBeGreaterThan(0);
    expect(withKey).toBeGreaterThan(signIn);
    expect(readme.indexOf("### Record these chats in Work")).toBeGreaterThan(withKey);
    const first = readme.slice(signIn, withKey);
    for (const words of ["**How it connects**", "**Sign in with YouGrow**", "`MCP_SIGN_IN_ENABLED`", "**Connected apps**", "Authenticate", "`/mcp`", "port 8787"]) expect(first, words).toContain(words);
    // No key in the way in: the servers go in by address alone.
    expect(first).not.toMatch(/Bearer|<your key>|YOUGROW_WORK_KEY/);
    expect(first).toContain("npm run plugin:pack -- --origin https://your-yougrow-address --out");
    expect(JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")).scripts["plugin:pack"]).toBe("node scripts/plugin-pack.mjs");
    for (const line of readme.split("\n")) expect(dashesIn(line), line).toEqual([]);
  });
});

describe("the MCP servers", () => {
  // A plugin whose servers need values installs switched off until someone fills them in inside
  // Antigravity (antigravity.google/docs/plugins). So the plugin carries none: the terminal lines
  // add both with `agy mcp add` and the key, and the plugin installs switched on.
  it("aren't in the plugin: the setup lines add Sites and Work, by the names its README gives, at this copy's paths", () => {
    expect(existsSync(join(ROOT, "mcp_config.json"))).toBe(false);
    expect(existsSync(join(ROOT, "mcp.json"))).toBe(false);
    const paths = workKeyUrls("https://x.example");
    expect(ANTIGRAVITY_SERVERS).toEqual([
      { name: "yougrow-sites", path: new URL(paths.sites).pathname },
      { name: "yougrow-work", path: new URL(paths.mcp).pathname },
    ]);
    for (const s of ANTIGRAVITY_SERVERS) expect(read("README.md"), s.name).toContain(`\`${s.name}\``);
    // Stopping the hook leaves the servers and their key: the README says how to take them off.
    for (const line of ANTIGRAVITY_REMOVE_LINES) expect(read("README.md"), line).toContain(line);
    // The SDK is its own package, so its uninstall message spells them out: it must say the same.
    const sdkInstall = readFileSync(join(process.cwd(), "sdk", "node", "src", "workHook", "install.ts"), "utf8");
    for (const line of ANTIGRAVITY_REMOVE_LINES) expect(sdkInstall, line).toContain(line);
    expect(existsSync(join(process.cwd(), "src", "app", "api", "mcp", "sites", "route.ts"))).toBe(true);
  });
});

describe("the hooks", () => {
  // Antigravity reads only <plugin>/hooks.json, runs each command in the plugin's folder (sh -c, or
  // cmd /c on Windows), and parses what it prints strictly (antigravity.google/docs/hooks).
  const hooks = json("hooks.json") as Record<string, Record<string, Array<{ type: string; command: string; timeout: number }>>>;
  const SCRIPT = "hooks/work-session.mjs";

  it("record Work sessions only, from SessionStart and Stop, through the plugin's own script", () => {
    expect(Object.keys(hooks)).toEqual(["yougrow-work"]);
    const group = hooks["yougrow-work"]!;
    expect(Object.keys(group)).toEqual(["SessionStart", "Stop"]);
    expect(group).not.toHaveProperty("enabled");
    const events = { SessionStart: "start", Stop: "stop" } as const;
    for (const [name, handlers] of Object.entries(group)) {
      expect(handlers).toEqual([{ type: "command", command: `node ./${SCRIPT} ${events[name as keyof typeof events]}`, timeout: 10 }]);
    }
    expect([...ANTIGRAVITY_EVENTS].sort()).toEqual(Object.values(events).sort());
    expect(existsSync(join(ROOT, SCRIPT))).toBe(true);
  });

  it("look for the files work-hook install --for antigravity leaves, and no others", () => {
    const script = read(SCRIPT);
    const paths = pathsFor("/home/tom", "antigravity");
    expect(script).toContain(`join(homedir(), "${basename(paths.dir)}")`);
    expect(script).toContain(`"${basename(paths.hookFile)}"`);
    expect(script).toContain(`"${basename(paths.config)}"`);
    expect(script).not.toMatch(/https?:|fetch\(|require\(|process\.env/);
  });

  describe("the script", () => {
    let home = "";
    afterEach(() => {
      if (home) rmSync(home, { recursive: true, force: true });
      home = "";
    });

    const run = (event: string, input = "{}") => spawnSync(process.execPath, [join(ROOT, SCRIPT), event], { cwd: ROOT, input, encoding: "utf8", env: { NODE_ENV: "test", PATH: process.env.PATH, HOME: home, USERPROFILE: home }, timeout: 15_000 });
    /** A made up hook in ~/.yougrow that prints what it is given to print. */
    const installHook = (body: string, config = true) => {
      mkdirSync(join(home, ".yougrow"), { recursive: true });
      writeFileSync(join(home, ".yougrow", "work-hook.mjs"), body);
      if (config) writeFileSync(join(home, ".yougrow", "work-hook.antigravity.json"), "{}");
    };

    it("prints {} and nothing else where Work's hook for Antigravity isn't installed", () => {
      home = mkdtempSync(join(tmpdir(), "yougrow-plugin-"));
      expect(run("start")).toMatchObject({ status: 0, stdout: "{}\n" });
      installHook('process.stdout.write("{\\"injectSteps\\":[]}");', false);
      expect(run("start")).toMatchObject({ status: 0, stdout: "{}\n" });
    });

    it("passes the input to the installed hook, and prints its one JSON object, or {} for anything else", () => {
      home = mkdtempSync(join(tmpdir(), "yougrow-plugin-"));
      installHook(
        [
          'let input = "";',
          'process.stdin.on("data", (c) => (input += c));',
          'process.stdin.on("end", () => {',
          '  const [, , app, event] = process.argv;',
          '  const said = JSON.parse(input).say;',
          '  process.stdout.write(said === "object" ? JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: `${app} ${event}` } }] }) : said === "array" ? "[1]" : said === "words" ? "Hello" : "");',
          "});",
        ].join("\n"),
      );
      expect(JSON.parse(run("start", JSON.stringify({ say: "object" })).stdout)).toEqual({ injectSteps: [{ systemMessage: { systemMessage: "antigravity start" } }] });
      expect(JSON.parse(run("stop", JSON.stringify({ say: "object" })).stdout)).toEqual({ injectSteps: [{ systemMessage: { systemMessage: "antigravity stop" } }] });
      for (const say of ["array", "words", "nothing"]) expect(run("start", JSON.stringify({ say })), say).toMatchObject({ status: 0, stdout: "{}\n" });
      expect(run("precompact", JSON.stringify({ say: "object" }))).toMatchObject({ status: 0, stdout: "{}\n" });
    });

    it("prints {} when the installed hook fails", () => {
      home = mkdtempSync(join(tmpdir(), "yougrow-plugin-"));
      installHook('throw new Error("broken");');
      expect(run("stop")).toMatchObject({ status: 0, stdout: "{}\n" });
    });
  });
});

describe("the skills", () => {
  it("each have a SKILL.md whose name is its folder, and a description of when to use it", () => {
    expect(SKILLS.sort()).toEqual(["yougrow-page", "yougrow-results", "yougrow-waitlist"]);
    for (const s of SKILLS) {
      const f = frontmatter(read(`skills/${s}/SKILL.md`));
      expect(f.name).toBe(s);
      expect(f.description).toMatch(/Use when/);
    }
  });

  it("name only tools the servers have, and only parts and CSS variables the kit has", () => {
    const tools = new Set([...SITES_TOOLS.map((t) => t.name), ...HOSTING_TOOLS.map((t) => t.name), ...KEY_TOOLS.map((t) => t.name)]);
    const kit = readFileSync(join(process.cwd(), "src", "lib", "sites", "kit", "kit.ts"), "utf8");
    for (const s of SKILLS) {
      const text = read(`skills/${s}/SKILL.md`);
      for (const [, name] of text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) expect(tools.has(name!), `${s}: ${name}`).toBe(true);
      for (const [, tag] of text.matchAll(/`(yg-[a-z]+)`/g)) expect(KIT_PARTS.some((p) => p.tag === tag), `${s}: ${tag}`).toBe(true);
      for (const [, v] of text.matchAll(/`(--yg-[a-z-]+)`/g)) expect(kit, `${s}: ${v}`).toContain(v);
    }
  });

  it("between them use every Sites tool, and the hosting tools only where a copy has them", () => {
    const all = SKILLS.map((s) => read(`skills/${s}/SKILL.md`)).join("\n");
    expect(all).toContain("When YouGrow's tools include `save_page_draft`");
    for (const t of [...SITES_TOOLS, ...HOSTING_TOOLS]) expect(all, t.name).toContain(`\`${t.name}\``);
  });
});

describe("the skills' Rules sections", () => {
  // Claude Code and VS Code load skills but no rules, so each skill carries the rules that apply to
  // it, word for word: the keys rule in every skill, all three in the skills that build a page.
  const rule = (r: string) => {
    const body = read(`rules/${r}`).split("\n---\n")[1]!;
    const title = /^# YouGrow: (.+)$/m.exec(body)![1]!;
    return { heading: `### ${title[0]!.toUpperCase()}${title.slice(1)}`, points: body.slice(body.indexOf("\n- ") + 1).trimEnd() };
  };
  const section = (s: string) => {
    const text = read(`skills/${s}/SKILL.md`);
    const at = text.indexOf("\n## Rules\n");
    return at < 0 ? "" : text.slice(at);
  };

  it("give each rule's points word for word, under the rule's own heading", () => {
    for (const s of SKILLS) {
      const text = section(s);
      expect(text, s).not.toBe("");
      const headings = [...text.matchAll(/^### .+$/gm)].map((m) => m[0]);
      expect(headings.length, s).toBeGreaterThan(0);
      for (const h of headings) {
        const r = RULES.map(rule).find((x) => x.heading === h);
        expect(r, `${s}: ${h}`).toBeTruthy();
        expect(text, `${s}: ${h}`).toContain(`${h}\n\n${r!.points}`);
      }
    }
  });

  it("carry the keys rule in every skill, and every rule in the skills that build or change a page", () => {
    const keys = rule("keys-and-emails.md");
    for (const s of SKILLS) expect(section(s), s).toContain(keys.heading);
    for (const s of ["yougrow-page", "yougrow-waitlist"]) for (const r of RULES) expect(section(s), `${s}: ${r}`).toContain(rule(r).heading);
  });
});

describe("the rules", () => {
  // Antigravity drops a rule without valid frontmatter (antigravity.google/docs/rules).
  const TRIGGERS = ["always_on", "model_decision", "glob", "manual"];

  it("each start with a trigger Antigravity knows, and a description it can decide on", () => {
    expect(RULES.sort()).toEqual(["accessibility.md", "house-words.md", "keys-and-emails.md"]);
    for (const r of RULES) {
      const m = /^---\n([\s\S]*?)\n---\n/.exec(read(`rules/${r}`));
      expect(m, r).toBeTruthy();
      const trigger = /^trigger: (\S+)$/m.exec(m![1]!)?.[1];
      expect(TRIGGERS, r).toContain(trigger);
      const description = /^description: (.+)$/m.exec(m![1]!)?.[1]?.trim() ?? "";
      if (trigger === "model_decision") expect(description.length, r).toBeGreaterThan(20);
      if (trigger === "glob") expect(m![1], r).toMatch(/^globs: \S/m);
    }
  });

  it("keep keys and people's details always in view", () => {
    expect(read("rules/keys-and-emails.md")).toMatch(/^---\ntrigger: always_on\n/);
  });
});

describe("the words", () => {
  it("keep the house style: no dashes as punctuation and no AI tells", () => {
    const lines = [
      ...TEXT_FILES.map((f) => prose(read(f))),
      json("plugin.json").description,
      ...json("plugin.json").suggestedPrompts,
      ...MARKETPLACES.map((m) => repoJson(m).metadata.description),
      SITES_INSTRUCTIONS,
      SITES_TOOL_NOTE,
      ...Object.values(SITES_READ_WORDS),
      ...Object.values(SITES_AUDIENCE_FROM),
      ...Object.values(SITES_TONE_FROM),
      ...Object.values(SITES_WRITE_WORDS).flat(),
      ...Object.values(PRODUCTS_FOR).flatMap((p) => [p.instructions, ...Object.values(p.words)]),
      ...SERVER_TOOLS.flatMap((t) => [t.title, t.description]),
    ];
    for (const line of lines) {
      expect(dashesIn(line), line.slice(0, 80)).toEqual([]);
      expect(aiTellsIn(line), line.slice(0, 80)).toEqual([]);
    }
  });

  it("name no copy of YouGrow: the only addresses in the plugin are Antigravity's schema, the source repo and the made up one in the install line", () => {
    const allowed = new Set(["https://antigravity.google/schemas/v1/plugin.json", "https://your-yougrow-address", sourceRepoUrl()]);
    for (const f of [...TEXT_FILES, ...MANIFESTS, "hooks.json", "hooks/work-session.mjs"]) {
      const urls = [...read(f).matchAll(/https?:\/\/[A-Za-z0-9][^\s"'`)<>,]*/g)].map((m) => m[0]);
      expect(urls.filter((u) => !allowed.has(u)), f).toEqual([]);
    }
    for (const m of MARKETPLACES) expect(readFileSync(join(process.cwd(), m), "utf8"), m).not.toMatch(/https?:\/\//);
  });
});

describe("where it installs from", () => {
  it("is the plugins/yougrow folder of the source repo, or a plain https address a deployment sets", () => {
    expect(pluginSource()).toBe(defaultPluginSource());
    expect(defaultPluginSource()).toMatch(/^https:\/\/[^\s]+\/tree\/main\/plugins\/yougrow$/);
    vi.stubEnv("SOURCE_REPO_URL", "https://github.com/acme/yougrow");
    expect(pluginSource()).toBe("https://github.com/acme/yougrow/tree/main/plugins/yougrow");
    vi.stubEnv("SITES_PLUGIN_SOURCE", "https://github.com/acme/yougrow-plugin/");
    expect(pluginSource()).toBe("https://github.com/acme/yougrow-plugin");
    // It goes into a line people run, so anything with shell signs, quotes or spaces falls back.
    for (const bad of ["https://github.com/acme/x;rm -rf ~", "https://github.com/$(whoami)", "http://github.com/acme/x", "https://github.com/acme/x y", "file:///tmp/x"]) {
      vi.stubEnv("SITES_PLUGIN_SOURCE", bad);
      expect(pluginSource(), bad).toBe("https://github.com/acme/yougrow/tree/main/plugins/yougrow");
    }
  });
});

describe("where Claude Code, VS Code and Grok Build take it from (website builder 8)", () => {
  it("is the GitHub repo of the plugin's source, with the plugin's folder on its main branch", () => {
    expect(pluginRepo()).toEqual({ ...pluginRepoOf(defaultPluginSource())!, folder: "plugins/yougrow" });
    expect(pluginRepo().url).toBe(sourceRepoUrl());
    vi.stubEnv("SOURCE_REPO_URL", "https://github.com/acme/yougrow");
    expect(pluginRepo()).toEqual({ slug: "acme/yougrow", url: "https://github.com/acme/yougrow", folder: "plugins/yougrow" });
    vi.stubEnv("SITES_PLUGIN_SOURCE", "https://github.com/acme/yougrow-plugin");
    expect(pluginRepo()).toEqual({ slug: "acme/yougrow-plugin", url: "https://github.com/acme/yougrow-plugin", folder: "" });
    vi.stubEnv("SITES_PLUGIN_SOURCE", "https://github.com/acme/tools/tree/main/editors/yougrow");
    expect(pluginRepo()).toEqual({ slug: "acme/tools", url: "https://github.com/acme/tools", folder: "editors/yougrow" });
    expect(pluginRepoOf("https://github.com/acme/tools.git")).toEqual({ slug: "acme/tools", url: "https://github.com/acme/tools", folder: "" });
  });

  it("falls back to the source repo for another host, another branch or a path that climbs", () => {
    vi.stubEnv("SOURCE_REPO_URL", "https://github.com/acme/yougrow");
    for (const other of ["https://gitlab.com/acme/yougrow", "https://github.com/acme/yougrow/tree/dev/plugins/yougrow", "https://github.com/acme/yougrow/tree/main/../../x", "https://github.com/acme", "https://github.com/acme/.x"]) {
      expect(pluginRepoOf(other), other).toBeNull();
      vi.stubEnv("SITES_PLUGIN_SOURCE", other);
      expect(pluginRepo().slug, other).toBe("acme/yougrow");
    }
    // A source repo that isn't on GitHub gives the open source repo, which has the marketplaces.
    vi.stubEnv("SITES_PLUGIN_SOURCE", "");
    vi.stubEnv("SOURCE_REPO_URL", "https://gitlab.com/acme/yougrow");
    expect(pluginRepo()).toEqual({ slug: "ygai-jezl/vizzyblmrkt", url: "https://github.com/ygai-jezl/vizzyblmrkt", folder: "plugins/yougrow" });
  });
});
