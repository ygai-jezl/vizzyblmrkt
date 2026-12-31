import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BETA_ASK } from "@/components/admin/connectors/words";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { DOC_PAGES, isDocPageShown } from "@/lib/developers/docs";
import { helpPage, isHelpPageShown } from "@/lib/help/pages";
import { siteOf } from "@/lib/knowledge/site";
import { PAGE_ADDRESS_WORDS, pageAddressHelp } from "@/lib/sites/words";
import { BUILT_WITH_PLATFORMS } from "@/lib/types/productConnection";
import { BUILDER_LIST, builderOf, builderPromptOf, BUILDERS } from "./index";
import { aiBuilderOf, appHostsOn, builderFlags, builderFor, buildersOn, isBuilderAiOn, isBuilderOn } from "./on";
import { buildBuilderPrompt, builderExtras } from "./prompt";

// The list of app builders (Work task 85): every entry has all its parts, each is on only by its own
// switch, and a name this version doesn't know is an ordinary product.

/** Each builder's own switch, spelled out: a new builder names its switch here too. */
const SWITCHES = { base44: "BASE44_CONNECT_ENABLED", lovable: "LOVABLE_CONNECT_ENABLED", n8n: "N8N_CONNECT_ENABLED" } as const satisfies Record<(typeof BUILT_WITH_PLATFORMS)[number], string>;

/** Every string in a builder's words, a function's with a sample place or time. */
const strings = (v: unknown): string[] =>
  typeof v === "string" ? [v] : typeof v === "function" ? [String(v("Settings › Sending"))] : v && typeof v === "object" ? Object.values(v).flatMap(strings) : [];

beforeEach(() => vi.stubEnv("API_V2_ENABLED", "true"));
afterEach(() => vi.unstubAllEnvs());

describe("the list of builders", () => {
  it("has one entry for each platform a product can be built with, in the same order", () => {
    expect(BUILDER_LIST.map((b) => b.id)).toEqual([...BUILT_WITH_PLATFORMS]);
    for (const id of BUILT_WITH_PLATFORMS) expect(BUILDERS[id].id).toBe(id);
  });

  it("knows no builder by any other name, even one a newer version stored", () => {
    for (const id of BUILT_WITH_PLATFORMS) expect(builderOf(id)).toBe(BUILDERS[id]);
    for (const name of [null, undefined, "", "bolt", "BASE44", "constructor", "__proto__", "toString"]) expect(builderOf(name), String(name)).toBeNull();
  });
});

describe.each(BUILDER_LIST.map((b) => [b.id, b] as const))("%s", (id, b) => {
  it("names itself, its secret and its pages", () => {
    expect(b.label.trim()).toBe(b.label);
    expect(b.label).not.toBe("");
    // Where the secret is a login's password it has no name of its own: the key id beside it does the naming.
    expect(b.secretName ?? "THE_KEY_ID").toMatch(/^[A-Z][A-Z0-9_]+$/);
    expect(b.secretName === null).toBe(b.words.connect.secret.name === "User");
    expect(b.guide).toMatch(/^[a-z0-9-]+$/);
    expect(b.help).toMatch(/^[a-z0-9-]+$/);
  });

  it("has a guide its AI reads and a page for the people who use it, each shown only while it is on", () => {
    const guide = DOC_PAGES.find((p) => p.slug === b.guide);
    const help = helpPage(b.help);
    expect(guide).toMatchObject({ path: `/developers/${b.guide}`, onlyWhen: id });
    expect(help).toMatchObject({ path: `/help/${b.help}`, onlyWhen: id });
    expect([isDocPageShown(guide!), isHelpPageShown(help!)]).toEqual([false, false]);
    vi.stubEnv(SWITCHES[id], "true");
    expect([isDocPageShown(guide!), isHelpPageShown(help!)]).toEqual([true, true]);
  });

  it.runIf(b.appHost)("gives each app a name of its own on its host, so two apps there are never one brand's site", () => {
    expect(siteOf(`https://fernhill.${b.appHost}`)).toBe(`fernhill.${b.appHost}`);
    expect(siteOf(`https://www.fernhill.${b.appHost}/pricing`)).toBe(`fernhill.${b.appHost}`);
    expect(siteOf(`https://other.${b.appHost}`)).not.toBe(siteOf(`https://fernhill.${b.appHost}`));
  });

  it("says everything its screens need, in the house style, and what beta asks of a person", () => {
    const all = strings(b.words);
    expect(all.length).toBeGreaterThan(40);
    for (const s of all) {
      expect(s.trim(), s).not.toBe("");
      expect(dashesIn(s), s).toEqual([]);
      expect(aiTellsIn(s), s).toEqual([]);
    }
    expect(b.words.beta.endsWith(BETA_ASK)).toBe(true);
  });

  it("is on only at exactly true, with API v2 on, and by no other builder's switch", () => {
    expect(isBuilderOn(id)).toBe(false);
    for (const [other, name] of Object.entries(SWITCHES)) if (other !== id) vi.stubEnv(name, "true");
    expect(isBuilderOn(id)).toBe(false);
    expect(builderFor({ platform: id })).toBeNull();
    for (const v of ["TRUE", "1", "yes", " true"]) {
      vi.stubEnv(SWITCHES[id], v);
      expect(isBuilderOn(id), v).toBe(false);
    }
    vi.stubEnv(SWITCHES[id], "true");
    expect(isBuilderOn(id)).toBe(true);
    expect(buildersOn()).toContain(id);
    expect(builderFlags()[id]).toBe(true);
    expect(builderFor({ platform: id })).toBe(b);
    vi.stubEnv("API_V2_ENABLED", "false");
    expect(isBuilderOn(id)).toBe(false);
    expect(builderFlags()[id]).toBe(false);
  });

  it("has something of its own to paste, with the address and no secret", () => {
    const prompt = buildBuilderPrompt(id, { productName: "Fernhill Plant Care", keyId: "ygk_fernhill", origin: "https://yougrow.test", docs: true, steps: [], facts: [] });
    expect(prompt).toContain("https://yougrow.test");
    expect(prompt).not.toMatch(/ygs_|secret:\s*"[^"]+"/);
    // A prompt says which product, with its key id and the secret's name. Nodes hold none of it: both go in the login they use.
    if (b.secretName) for (const part of ["Fernhill Plant Care", "ygk_fernhill", b.secretName, b.label]) expect(prompt).toContain(part);
    else expect(prompt).not.toMatch(/fernhill|ygk_/i);
    // Every copy of the prompt starts by naming the product: no two builders share one.
    for (const other of BUILDER_LIST) if (other.id !== id) expect(prompt).not.toContain(`built on ${other.label}`);
  });
});

describe("what else a product may copy", () => {
  it("is what its builder's words name, each with the address and no secret or key", () => {
    for (const b of BUILDER_LIST) {
      const extras = builderExtras(b.id, "https://yougrow.test");
      expect(Object.keys(extras ?? {}).sort(), b.id).toEqual(Object.keys(b.words.more ?? {}).sort());
      for (const text of Object.values(extras ?? {})) {
        expect(text).toContain("https://yougrow.test/api/v2/users/");
        expect(text).not.toMatch(/ygs_|ygk_/);
      }
    }
    expect(Object.keys(builderExtras("n8n", "https://yougrow.test")!)).toEqual(["everyone", "changes", "remove"]);
  });
});

describe("Page addresses' help", () => {
  it("names the hosts of the builders that are on, and with Base44 alone or none reads as it always has", () => {
    expect(appHostsOn()).toEqual([]);
    expect(pageAddressHelp(appHostsOn())).toBe(PAGE_ADDRESS_WORDS.help);
    vi.stubEnv(SWITCHES.base44, "true");
    expect(pageAddressHelp(appHostsOn())).toBe(PAGE_ADDRESS_WORDS.help);
    vi.stubEnv(SWITCHES.lovable, "true");
    expect(pageAddressHelp(appHostsOn())).toContain("such as an app on base44.app or lovable.app.");
    vi.stubEnv(SWITCHES.base44, "false");
    expect(pageAddressHelp(appHostsOn())).toContain("such as an app on lovable.app.");
    // n8n hosts no pages, so it adds no address.
    vi.stubEnv(SWITCHES.n8n, "true");
    expect(appHostsOn()).toEqual(["lovable.app"]);
  });
});

describe("the builder whose AI a call comes from", () => {
  const AI_SWITCHES = { base44: "BASE44_MCP_ENABLED", lovable: "LOVABLE_MCP_ENABLED" } as const;
  const app = { client: "https://api.lovable.dev/.well-known/oauth-client", host: "api.lovable.dev", back: "api.lovable.dev" };
  const KEYS = {
    base44: { app: "base44" },
    lovable: { app: "mcp_other", signIn: { ...app, builder: "lovable" } },
  } as const;
  const on = () =>
    ["WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED", "MCP_SIGN_IN_ENABLED", "LIFECYCLE_ENABLED", ...Object.values(SWITCHES), ...Object.values(AI_SWITCHES)].forEach((v) => vi.stubEnv(v, "true"));

  it("is the one its key was made for, or its sign in went back to, while that builder's AI is on", () => {
    on();
    for (const id of ["base44", "lovable"] as const) {
      expect(aiBuilderOf(KEYS[id])).toBe(BUILDERS[id]);
      vi.stubEnv(AI_SWITCHES[id], "");
      expect([isBuilderAiOn(id), aiBuilderOf(KEYS[id])]).toEqual([false, null]);
      vi.stubEnv(AI_SWITCHES[id], "true");
    }
    // Product connections are what the tools read, so with them off no builder's AI has the tools.
    vi.stubEnv("LIFECYCLE_ENABLED", "");
    expect([aiBuilderOf(KEYS.base44), aiBuilderOf(KEYS.lovable)]).toEqual([null, null]);
  });

  it("is none for any other key or app, however it is named and wherever it says it came from", () => {
    on();
    for (const key of [
      { app: "claude_code" },
      { app: "mcp_other" },
      { app: "mcp_other", signIn: app },
      { app: "mcp_other", signIn: { ...app, client: "ygc_abcdefghijklmnopqrst", host: null } },
      { app: "mcp_other", signIn: { ...app, builder: "bolt" } },
      { app: "mcp_other", signIn: { ...app, builder: "constructor" } },
      // A connection is only ever its sign in's builder's, never by the app a key would be made for.
      { app: "base44", signIn: app },
    ] as const) {
      expect(aiBuilderOf(key), JSON.stringify(key)).toBeNull();
    }
  });
});

describe("the prompt in a product's guide", () => {
  it("is its builder's, and Base44's alone from a server a version behind, so a rollout hides no one's panel", () => {
    const lovable = { builder: "lovable", prompt: "# Connect Fernhill" } as const;
    expect(builderPromptOf({ builderPrompt: lovable, base44Prompt: null })).toBe(lovable);
    expect(builderPromptOf({ base44Prompt: "# Connect Fernhill" })).toEqual({ builder: "base44", prompt: "# Connect Fernhill" });
    expect(builderPromptOf({ builderPrompt: null, base44Prompt: null })).toBeNull();
  });
});

describe("a product's builder", () => {
  it("is null with nothing chosen, and for a name this version doesn't know", () => {
    for (const name of Object.values(SWITCHES)) vi.stubEnv(name, "true");
    expect(builderFor(null)).toBeNull();
    expect(builderFor(undefined)).toBeNull();
    expect(builderFor({ platform: "bolt" })).toBeNull();
  });
});
