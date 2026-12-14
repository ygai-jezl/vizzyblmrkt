import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { KEY_TOOLS } from "@/lib/work/keyTools";
import { workKeyUrls } from "@/lib/work/keys/screenWords";
import { SITES_TOOLS } from "./catalog";
import { KIT_PARTS } from "./pageKit";
import { defaultPluginSource, pluginSource } from "./plugin";
import { SITES_INSTRUCTIONS, SITES_READ_WORDS, SITES_TOOL_NOTE, SITES_WRITE_WORDS } from "./words";

// The YouGrow plugin for Antigravity (slice 4), plugins/yougrow, checked against what Antigravity's
// plugin docs (antigravity.google/docs/plugins) say a plugin holds, and against this server. The
// real `agy plugin validate --strict` runs by hand before a release, not here.

const ROOT = join(process.cwd(), "plugins", "yougrow");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const json = (p: string) => JSON.parse(read(p)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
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
    expect(Object.keys(p).sort()).toEqual(["$schema", "description", "displayName", "logo", "name", "suggestedPrompts", "version"]);
  });

  it("has its logo in the plugin, as a plain SVG with no scripts or links out", () => {
    const logo = json("plugin.json").logo as string;
    expect(logo).toBe("assets/logo.svg");
    const svg = read(logo);
    expect(svg).toMatch(/^<svg[\s>]/);
    expect(svg).not.toMatch(/<script|on[a-z]+=|href=|<foreignObject/i);
  });

  it("is MIT licensed", () => {
    expect(read("LICENSE")).toMatch(/^MIT License/);
  });
});

describe("the MCP servers", () => {
  const servers = json("mcp_config.json").mcpServers as Record<string, { url: string; headers: Record<string, string>; variables: Array<{ name: string; title: string; description: string }> }>;

  it("are this copy's Sites and Work servers, always over https at the host the person enters, with the key as a Bearer header", () => {
    expect(Object.keys(servers).sort()).toEqual(["yougrow-sites", "yougrow-work"]);
    const paths = workKeyUrls("https://x.example");
    expect(servers["yougrow-sites"]!.url).toBe(`https://\${YOUGROW_HOST}${new URL(paths.sites).pathname}`);
    expect(servers["yougrow-work"]!.url).toBe(`https://\${YOUGROW_HOST}${new URL(paths.mcp).pathname}`);
    for (const s of Object.values(servers)) {
      const host = s.variables.find((v) => v.name === "YOUGROW_HOST")!;
      expect(host.description).toContain("without https://");
      expect(host.description).toContain("always adds https://");
    }
    expect(existsSync(join(process.cwd(), "src", "app", "api", "mcp", "sites", "route.ts"))).toBe(true);
    for (const s of Object.values(servers)) expect(s.headers).toEqual({ Authorization: "Bearer ${YOUGROW_KEY}" });
  });

  it("ask for every value they use, with a title and a description, and nothing else", () => {
    for (const [id, s] of Object.entries(servers)) {
      const used = [...JSON.stringify({ url: s.url, headers: s.headers }).matchAll(/\$\{([A-Z_]+)\}/g)].map((m) => m[1]);
      expect(s.variables.map((v) => v.name).sort(), id).toEqual([...new Set(used)].sort());
      for (const v of s.variables) {
        expect(v.title, id).toBeTruthy();
        expect(v.description, id).toBeTruthy();
        expect(v, id).not.toHaveProperty("link");
      }
    }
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
    const tools = new Set([...SITES_TOOLS.map((t) => t.name), ...KEY_TOOLS.map((t) => t.name)]);
    const kit = readFileSync(join(process.cwd(), "src", "lib", "sites", "kit", "kit.ts"), "utf8");
    for (const s of SKILLS) {
      const text = read(`skills/${s}/SKILL.md`);
      for (const [, name] of text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) expect(tools.has(name!), `${s}: ${name}`).toBe(true);
      for (const [, tag] of text.matchAll(/`(yg-[a-z]+)`/g)) expect(KIT_PARTS.some((p) => p.tag === tag), `${s}: ${tag}`).toBe(true);
      for (const [, v] of text.matchAll(/`(--yg-[a-z-]+)`/g)) expect(kit, `${s}: ${v}`).toContain(v);
    }
  });

  it("between them use every Sites tool", () => {
    const all = SKILLS.map((s) => read(`skills/${s}/SKILL.md`)).join("\n");
    for (const t of SITES_TOOLS) expect(all, t.name).toContain(`\`${t.name}\``);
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
      ...Object.values(json("mcp_config.json").mcpServers as Record<string, { variables: Array<{ title: string; description: string }> }>).flatMap((s) => s.variables.flatMap((v) => [v.title, v.description])),
      SITES_INSTRUCTIONS,
      SITES_TOOL_NOTE,
      ...Object.values(SITES_READ_WORDS),
      ...Object.values(SITES_WRITE_WORDS).flat(),
      ...SITES_TOOLS.flatMap((t) => [t.title, t.description]),
    ];
    for (const line of lines) {
      expect(dashesIn(line), line.slice(0, 80)).toEqual([]);
      expect(aiTellsIn(line), line.slice(0, 80)).toEqual([]);
    }
  });

  it("name no copy of YouGrow: the only address in the plugin is Antigravity's schema", () => {
    for (const f of [...TEXT_FILES, "plugin.json", "mcp_config.json"]) {
      const urls = [...read(f).matchAll(/https?:\/\/[A-Za-z0-9][^\s"'`)<>,]*/g)].map((m) => m[0]);
      expect(urls.filter((u) => u !== "https://antigravity.google/schemas/v1/plugin.json"), f).toEqual([]);
    }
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
