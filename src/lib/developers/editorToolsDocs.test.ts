import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EditorToolsDocs from "@/app/developers/editor-tools/page";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { PRODUCTS_TOOLS, SITES_TOOLS } from "@/lib/sites/mcp/catalog";
import { inputSchemaOf } from "@/lib/work/keyTools";
import { KEY_CALL_MESSAGES } from "@/lib/work/keys/words";
import { docToMarkdown } from "./markdown";
import { DOC_PAGES, isDocPageShown } from "./docs";
import { pageMarkdown } from "./agentDocs";
import { PRODUCTS_TOOL_ERRORS, SITES_GATE_ERRORS, SITES_TOOL_ERRORS } from "./editorToolsDocs";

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

  it("gives each Products error the status its tool answers with", () => {
    const connect = read("src/lib/sites/mcp/connect.ts");
    for (const e of PRODUCTS_TOOL_ERRORS) {
      if (e.code === "no_products") expect(read("src/lib/sites/mcp/tools.ts")).toContain(`status: ${e.status}, error: "no_products"`);
      else if (["nothing_proposed", "duplicate_id", "proposals_daily_cap", "analysis_in_progress", "code_map_waiting"].includes(e.code)) expect(connect, e.code).toMatch(new RegExp(`${e.code}: \\{ status: ${e.status},`));
      else expect(connect, e.code).toContain(`sitesRefuse(${e.status}, "${e.code}"`);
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

  it("has a Markdown twin for agents", () => {
    expect(pageMarkdown("editor-tools", "https://app.example.com")).toContain("# Tools for your editor");
    expect(read("src/app/developers/editor-tools.md/route.ts")).toContain('pageMarkdown("editor-tools")');
  });
});
