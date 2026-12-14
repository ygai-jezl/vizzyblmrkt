import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EditorToolsDocs from "@/app/developers/editor-tools/page";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { SITES_TOOLS } from "@/lib/sites/mcp/catalog";
import { inputSchemaOf } from "@/lib/work/keyTools";
import { KEY_CALL_MESSAGES } from "@/lib/work/keys/words";
import { docToMarkdown } from "./markdown";
import { DOC_PAGES, isDocPageShown } from "./docs";
import { pageMarkdown } from "./agentDocs";
import { SITES_GATE_ERRORS, SITES_TOOL_ERRORS } from "./editorToolsDocs";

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

  it("names the plugin's own variables, says it always uses https, and quotes the quiet answers", () => {
    const text = docToMarkdown(EditorToolsDocs(), "https://app.example.com");
    const plugin = JSON.parse(read("plugins/yougrow/mcp_config.json")) as { mcpServers: Record<string, { variables?: Array<{ name: string }> }> };
    const names = [...new Set(Object.values(plugin.mcpServers).flatMap((s) => (s.variables ?? []).map((v) => v.name)))];
    expect(names).toEqual(["YOUGROW_HOST", "YOUGROW_KEY"]);
    for (const v of names) expect(text, v).toContain(`\`${v}\``);
    expect(text).toContain("always puts `https://` in front");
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

  it("has a Markdown twin for agents", () => {
    expect(pageMarkdown("editor-tools", "https://app.example.com")).toContain("# Tools for your editor");
    expect(read("src/app/developers/editor-tools.md/route.ts")).toContain('pageMarkdown("editor-tools")');
  });
});
