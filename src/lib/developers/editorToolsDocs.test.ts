import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EditorToolsDocs from "@/app/developers/editor-tools/page";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { HOSTING_TOOLS, LOVABLE_PRODUCTS_TOOLS, PRODUCTS_TOOLS, SITES_TOOLS } from "@/lib/sites/mcp/catalog";
import { PROPOSALS_PER_DAY } from "@/lib/sites/mcp/connect";
import { LOVABLE_PRODUCTS_INSTRUCTIONS, LOVABLE_PRODUCTS_WORDS, PRODUCTS_INSTRUCTIONS, PRODUCTS_WORDS, SHARED_DAILY_CAP, SITES_WRITE_WORDS } from "@/lib/sites/mcp/words";
import { inputSchemaOf } from "@/lib/work/keyTools";
import { KEY_CALL_MESSAGES } from "@/lib/work/keys/words";
import { docToMarkdown } from "./markdown";
import { DOC_PAGES, isDocPageShown } from "./docs";
import { pageMarkdown } from "./agentDocs";
import { docsOrigin } from "./flags";
import { HOSTING_TOOL_ERRORS, LOVABLE_OWN_TOOL_ERRORS, LOVABLE_PRODUCTS_TOOL_ERRORS, PRODUCTS_TOOL_ERRORS, SITES_GATE_ERRORS, SITES_TOOL_ERRORS, UPLOAD_ERRORS } from "./editorToolsDocs";

// Tools for your editor (website builder slice 4): what /developers/editor-tools says has to be
// what the Sites server and its tools do.
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

beforeEach(() => {
  for (const k of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "SITES_MCP_ENABLED", "DEVELOPERS_DOCS_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("Tools for your editor", () => {
  it("is listed and served only while the Sites tools are on", () => {
    const page = DOC_PAGES.find((p) => p.slug === "editor-tools")!;
    expect(page).toMatchObject({ path: "/developers/editor-tools", onlyWhen: "sites_mcp" });
    expect(isDocPageShown(page)).toBe(true);
    vi.stubEnv("SITES_MCP_ENABLED", "false");
    expect(isDocPageShown(page)).toBe(false);
    expect(() => EditorToolsDocs()).toThrow("NEXT_NOT_FOUND");
  });

  it("lists every tool with its arguments as tools/list gives them", () => {
    const text = docToMarkdown(EditorToolsDocs(), "https://app.example.com");
    for (const t of SITES_TOOLS) {
      expect(text, t.name).toContain(`### ${t.name}`);
      expect(text, t.name).toContain(t.description);
      const props = Object.keys(((inputSchemaOf(t) as { properties?: object }).properties ?? {}) as object);
      for (const p of props) expect(text, `${t.name}.${p}`).toContain(p);
    }
    expect(text).toContain("/api/mcp/sites`");
    for (const line of text.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("shows Antigravity's agy mcp add lines, says they use https but for localhost, and quotes the quiet answers", () => {
    const text = docToMarkdown(EditorToolsDocs(), "https://app.example.com");
    expect(text).toContain('agy mcp add --header "Authorization: Bearer $YOUGROW_WORK_KEY" yougrow-sites ');
    expect(text).toContain(" yougrow-work ");
    expect(text).toContain("`~/.gemini/config/mcp_config.json`");
    expect(text).toContain("for every address except `localhost`");
    expect(text).not.toContain("YOUGROW_HOST");
    expect(text).toContain(KEY_CALL_MESSAGES.no_sites);
    expect(text).toContain(KEY_CALL_MESSAGES.no_work);
    expect(SITES_GATE_ERRORS.map((e) => e.code)).not.toContain("no_sites");
  });

  it("gives each gate error the status the gate answers with", () => {
    const http = read("src/lib/work/keys/http.ts");
    const auth = read("src/lib/work/keys/auth.ts");
    const server = read("src/lib/sites/mcp/server.ts");
    for (const e of SITES_GATE_ERRORS) {
      if (e.code === "sites_off") expect(server).toContain(`said("sites_off", ${e.status})`);
      else if (e.code === "brand_unavailable") expect(http).toContain(`json(${e.status}, { error: "brand_unavailable"`);
      else if (["key_invalid", "key_expired", "key_revoked", "account_disabled", "not_on_team"].includes(e.code)) expect(auth, e.code).toMatch(new RegExp(`\\b${e.code}: ${e.status},`));
      else expect(http, e.code).toContain(`said("${e.code}", ${e.status}`);
    }
  });

  it("gives each tool error the status its tool answers with", () => {
    const kit = read("src/lib/sites/mcp/pageKit.ts");
    for (const e of SITES_TOOL_ERRORS) {
      if (["invalid_address", "https_only", "too_many_checks", "too_many_pages"].includes(e.code)) continue;
      if (["read_only", "plan_read_only"].includes(e.code)) expect(read("src/lib/sites/mcp/tools.ts")).toContain("status: 403, error: access");
      else if (e.code === "invalid_input") expect(read("src/lib/sites/mcp/tools.ts")).toContain(`status: ${e.status},\n  error: "invalid_input"`);
      else if (e.code === "internal") expect(read("src/lib/sites/mcp/server.ts")).toContain(`status: ${e.status}, error: "internal"`);
      else if (e.code === "not_found") expect(kit).toContain(`sitesRefuse(${e.status}, "not_found"`);
      else expect(kit, e.code).toContain(`sitesRefuse(${e.status}, "${e.code}"`);
    }
    // connect_page answers the address errors as the admin route does.
    expect(kit).toContain('out.error === "too_many_checks" ? 429 : out.error === "too_many_pages" ? 409 : 400');
  });

  it("shows Products, its tools and its errors only with BASE44_MCP_ENABLED on (Work task 34)", () => {
    const off = docToMarkdown(EditorToolsDocs(), "https://app.example.com");
    expect(off).not.toContain("## Products");
    expect(off).not.toContain("base44_off");
    expect(off).not.toContain("get_connect_kit");
    for (const k of ["BASE44_MCP_ENABLED", "BASE44_CONNECT_ENABLED", "API_V2_ENABLED"]) vi.stubEnv(k, "true");
    const text = docToMarkdown(EditorToolsDocs(), "https://app.example.com");
    expect(text).toContain("## Products");
    for (const t of PRODUCTS_TOOLS) {
      expect(text, t.name).toContain(`### ${t.name}`);
      expect(text, t.name).toContain(t.description);
      for (const p of Object.keys(((inputSchemaOf(t) as { properties?: object }).properties ?? {}) as object)) expect(text, `${t.name}.${p}`).toContain(p);
    }
    for (const e of PRODUCTS_TOOL_ERRORS) expect(text, e.code).toContain(e.code);
    expect(text).toContain("html, react, next, astro, base44");
    for (const line of text.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  describe("for Lovable's AI, which calls with a key (Work task 85)", () => {
    const md = () => docToMarkdown(EditorToolsDocs(), "https://app.example.com");
    const products = (text: string) => text.slice(text.indexOf("## Products"), text.indexOf("## Errors"));
    beforeEach(() => {
      for (const k of ["LOVABLE_CONNECT_ENABLED", "API_V2_ENABLED", "MCP_SIGN_IN_ENABLED", "LIFECYCLE_ENABLED"]) vi.stubEnv(k, "true");
    });

    it("shows Products in its own words only with LOVABLE_MCP_ENABLED on, and names no other builder", () => {
      expect(md()).not.toMatch(/lovable/i);
      vi.stubEnv("LOVABLE_MCP_ENABLED", "true");
      const text = md();
      const part = products(text);
      expect(part).toContain(`"${LOVABLE_PRODUCTS_INSTRUCTIONS}"`);
      expect(part).toContain(LOVABLE_PRODUCTS_WORDS.secret);
      expect(part).toContain(`When the latest call used a different secret, it has \`wrongSecretAt\` and says: ${LOVABLE_PRODUCTS_WORDS.wrongSecret}`);
      expect(part).toContain("with this server's address and the key as a bearer token: YouGrow takes no sign in from Lovable.");
      expect(part).toContain("For a key with Products, the instructions go on:");
      const key = text.slice(text.indexOf("## The key"), text.indexOf("## The tools"));
      expect(key).toContain("A key made for Lovable opens `Sites` and `Products`, and never Work. Products adds the tools for the brand's app built with Lovable:");
      const kit = text.slice(text.indexOf("## The kit"), text.indexOf("## Products"));
      expect(kit).toContain(SITES_WRITE_WORDS.lovableKit);
      expect(kit).not.toContain(SITES_WRITE_WORDS.base44Kit);
      expect(text).toContain(`${PROPOSALS_PER_DAY} proposals a day a brand`);
      for (const t of LOVABLE_PRODUCTS_TOOLS) {
        expect(part, t.name).toContain(`### ${t.name}`);
        expect(part, t.name).toContain(t.description);
        for (const p of Object.keys(((inputSchemaOf(t) as { properties?: object }).properties ?? {}) as object)) expect(part, `${t.name}.${p}`).toContain(p);
      }
      for (const e of LOVABLE_PRODUCTS_TOOL_ERRORS) expect(text, e.code).toContain(`${e.message.replace(/ …$/, "")}`);
      expect(text).toContain("html, react, next, astro, lovable");
      expect(text.slice(text.indexOf("## Sign in with YouGrow"), text.indexOf("## The key"))).not.toMatch(/lovable|products/i);
      for (const own of [part, text.slice(text.indexOf("And a Products tool:"), text.indexOf("## Limits"))]) expect(own).not.toMatch(/base44/i);
      for (const line of text.replace(/```[\s\S]*?```/g, " ").split("\n")) {
        expect(dashesIn(line), line).toEqual([]);
        expect(aiTellsIn(line), line).toEqual([]);
      }
    });

    it("lists the three tools once with Base44's AI on too, then only the errors that read differently", () => {
      vi.stubEnv("LOVABLE_MCP_ENABLED", "true");
      for (const k of ["BASE44_MCP_ENABLED", "BASE44_CONNECT_ENABLED"]) vi.stubEnv(k, "true");
      const text = md();
      const part = products(text);
      for (const [who, line] of [["Base44", PRODUCTS_INSTRUCTIONS], ["Lovable", LOVABLE_PRODUCTS_INSTRUCTIONS]]) expect(part).toContain(`For a ${who} key with Products, the instructions go on: "${line}"`);
      expect(text).toContain("A key made for Base44 or for Lovable opens `Sites` and `Products`, and never Work. Products adds the tools for the brand's app built with that builder:");
      for (const t of PRODUCTS_TOOLS) {
        expect(part.split(`### ${t.name}`), t.name).toHaveLength(2);
        expect(part, t.name).toContain(t.description);
      }
      expect(part).toContain(`To Lovable's AI: ${LOVABLE_PRODUCTS_WORDS.secret}`);
      expect(part).toContain("To Lovable's AI, when the latest call used a different secret");
      const kit = text.slice(text.indexOf("## The kit"), text.indexOf("## Products"));
      for (const line of [SITES_WRITE_WORDS.base44Kit, SITES_WRITE_WORDS.lovableKit]) expect(kit).toContain(line);
      expect(LOVABLE_OWN_TOOL_ERRORS.map((e) => e.code)).toEqual(["no_products", "no_lovable_app", "app_missing", "which_app", "admin_only", "read_only", "plan_read_only"]);
      const own = text.slice(text.indexOf("Lovable's AI reads these in other words:"), text.indexOf("## Limits"));
      // They share the day's limit, so it's listed once, in the words that name neither.
      const first = text.slice(text.indexOf("And a Products tool:"), text.indexOf("Lovable's AI reads these in other words:"));
      expect(first).toContain(SHARED_DAILY_CAP);
      expect(text).not.toContain(PRODUCTS_WORDS.dailyCap);
      expect(own.split("\n").filter((l) => l.startsWith("| ")).length).toBe(LOVABLE_OWN_TOOL_ERRORS.length + 2);
      for (const e of LOVABLE_OWN_TOOL_ERRORS) expect(own, e.code).toContain(e.message.replace(/ …$/, ""));
      for (const line of text.replace(/```[\s\S]*?```/g, " ").split("\n")) expect(dashesIn(line), line).toEqual([]);
    });
  });

  it("gives each Products error the status its tool answers with", () => {
    const connect = read("src/lib/sites/mcp/connect.ts");
    for (const e of [...PRODUCTS_TOOL_ERRORS, ...LOVABLE_PRODUCTS_TOOL_ERRORS]) {
      if (e.code === "no_products") expect(read("src/lib/sites/mcp/tools.ts")).toContain(`status: ${e.status}, error: "no_products"`);
      else if (["read_only", "plan_read_only"].includes(e.code)) expect(read("src/lib/sites/mcp/tools.ts")).toContain(`status: ${e.status}, error: access`);
      else if (["nothing_proposed", "duplicate_id", "proposals_daily_cap", "analysis_in_progress", "code_map_waiting"].includes(e.code)) expect(connect, e.code).toMatch(new RegExp(`${e.code}: \\{ status: ${e.status},`));
      else expect(connect, e.code).toContain(`sitesRefuse(${e.status}, "${e.code}"`);
    }
  });

  it("shows saving a page to YouGrow, its tools, its limits and its errors, only with SITES_HOSTING_ENABLED on (Work task 28)", () => {
    const off = docToMarkdown(EditorToolsDocs(), "https://app.example.com");
    for (const word of ["save_page_draft", "/api/sites/draft", "takes the built page"]) expect(off, word).not.toContain(word);
    for (const k of ["SITES_LOOKS_ENABLED", "SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED", "SITES_PAGES_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_HOSTING_ENABLED"]) vi.stubEnv(k, "true");
    const text = docToMarkdown(EditorToolsDocs(), "https://app.example.com");
    expect(text).toContain("## Save a page to YouGrow");
    for (const t of HOSTING_TOOLS) {
      expect(text, t.name).toContain(`### ${t.name}`);
      expect(text, t.name).toContain(t.description);
    }
    for (const e of [...HOSTING_TOOL_ERRORS, ...UPLOAD_ERRORS]) expect(text, e.code).toContain(e.code);
    expect(new Set(UPLOAD_ERRORS.map((e) => e.code)).size).toBe(UPLOAD_ERRORS.length);
    for (const line of text.replace(/```[\s\S]*?```/g, " ").split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("gives each hosting error the status the tool and the upload answer with", () => {
    const hosting = read("src/lib/sites/mcp/hosting.ts");
    for (const e of HOSTING_TOOL_ERRORS) {
      if (e.code === "not_allowed") expect(read("src/lib/sites/mcp/tools.ts")).toContain(`status: ${e.status}, error: "not_allowed"`);
      else expect(hosting, e.code).toContain(`sitesRefuse(${e.status}, "${e.code}"`);
    }
    const upload = read("src/lib/sites/built/upload.ts");
    for (const e of UPLOAD_ERRORS) {
      if (e.code === "sites_hosting_off") expect(upload).toContain(`json(${e.status}, { error: "sites_hosting_off"`);
      else if (e.status === 422) expect(upload).toContain("say(422, unpacked.problem");
      else expect(upload, e.code).toContain(`say(${e.status}, "${e.code}"`);
    }
  });

  it("names the other editors and their help page only with SITES_MORE_EDITORS_ENABLED on (website builder 8)", () => {
    const off = docToMarkdown(EditorToolsDocs(), "https://app.example.com");
    expect(off).toContain("**Build in Antigravity**");
    expect(off).toContain("/help/build-in-antigravity");
    expect(off).not.toContain("Grok Build");
    for (const k of ["SITES_EDITOR_DOOR_ENABLED", "SITES_MORE_EDITORS_ENABLED"]) vi.stubEnv(k, "true");
    const on = docToMarkdown(EditorToolsDocs(), "https://app.example.com");
    expect(on).toContain("**Build in your editor**");
    expect(on).toContain("(https://app.example.com/help/build-in-your-editor.md)");
    expect(on).not.toContain("/help/build-in-antigravity");
    expect(on).toContain("In Claude Code, Grok Build and VS Code, the lines install the same plugin");
    expect(on).toContain("from Build in your editor, which");
    for (const line of on.split("\n")) expect(dashesIn(line), line).toEqual([]);
  });

  it("explains Sign in with YouGrow, at this copy's real addresses, only with MCP_SIGN_IN_ENABLED on (website builder 9)", async () => {
    const { llmsTxt } = await import("./agentDocs");
    const { resourceDocumentUrl } = await import("@/lib/oauth/metadata");
    const off = docToMarkdown(EditorToolsDocs(), "https://app.example.com");
    expect(off).not.toContain("## Sign in with YouGrow");
    expect(llmsTxt("https://app.example.com")).not.toContain("oauth-authorization-server");
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
    const on = docToMarkdown(EditorToolsDocs(), "https://app.example.com");
    const section = on.slice(on.indexOf("## Sign in with YouGrow"), on.indexOf("## The key"));
    expect(section).toContain("## Sign in with YouGrow");
    expect(section).not.toMatch(/Authorization|headers|YOUGROW_KEY/);
    expect(section).toContain("`resource_metadata`");
    expect(section).toContain(`\`${resourceDocumentUrl(docsOrigin(), "sites")}\``);
    expect(section).toContain("/.well-known/oauth-authorization-server`");
    for (const path of ["/oauth/authorize", "/oauth/token", "/oauth/revoke", "/oauth/register"]) {
      expect(section, path).toContain(`\`${path}\``);
      expect(existsSync(join(process.cwd(), "src/app", path, "route.ts")) || existsSync(join(process.cwd(), "src/app", path, "page.tsx")), path).toBe(true);
    }
    expect(existsSync(join(process.cwd(), "src/app/.well-known/oauth-authorization-server/route.ts"))).toBe(true);
    expect(section).toContain("access token for 60 minutes");
    expect(section).toContain("after 30 days unused and after 365 days at most");
    for (const line of section.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
    expect(llmsTxt("https://app.example.com")).toContain("(https://app.example.com/.well-known/oauth-authorization-server)");
    expect(llmsTxt("https://app.example.com")).toContain("https://app.example.com/api/mcp/sites or https://app.example.com/api/mcp/work");
    // With Sites' tools off, only Work signs in, and the line names Work alone.
    vi.stubEnv("SITES_MCP_ENABLED", "false");
    const workOnly = llmsTxt("https://app.example.com");
    expect(workOnly).toContain("signs in to https://app.example.com/api/mcp/work with no key");
    expect(workOnly).not.toContain("api/mcp/sites");
  });

  it("has a Markdown twin for agents", () => {
    expect(pageMarkdown("editor-tools", "https://app.example.com")).toContain("# Tools for your editor");
    expect(read("src/app/developers/editor-tools.md/route.ts")).toContain('pageMarkdown("editor-tools")');
  });
});
