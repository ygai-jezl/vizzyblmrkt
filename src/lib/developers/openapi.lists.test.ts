import { existsSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { LIST_KEY_TOOLS, LIST_REST_READS } from "@/lib/lists/keyTools";
import { openApiSpec } from "./openapi";
import { isDocPageShown, DOC_PAGES } from "./docs";

type S = Record<string, unknown>;
type Spec = { paths: Record<string, Record<string, S>>; tags: Array<{ name: string; description: string }>; components: { securitySchemes: Record<string, S> } };
const ORIGIN = "https://yougrow.test";
const ON = ["WORK_ENABLED", "WORK_KEYS_ENABLED", "AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_FIELDS_ENABLED", "LISTS_ENABLED"];

afterEach(() => vi.unstubAllEnvs());

function spec(on: boolean): Spec {
  for (const k of ON) vi.stubEnv(k, "true");
  vi.stubEnv("LISTS_API_ENABLED", on ? "true" : "false");
  return openApiSpec(ORIGIN) as unknown as Spec;
}

describe("Lists over API v2 in the docs and the OpenAPI spec (LISTS_API_ENABLED)", () => {
  it("aren't there while the switch is off", () => {
    const s = spec(false);
    expect(Object.keys(s.paths).filter((p) => p.startsWith("/api/v2/lists"))).toEqual([]);
    expect(s.tags.map((t) => t.name)).not.toContain("Lists");
    expect(isDocPageShown(DOC_PAGES.find((p) => p.slug === "lists")!)).toBe(false);
  });

  it("are the three reads while it's on, each a GET served by a route, with the Work key's Bearer scheme", () => {
    const s = spec(true);
    expect(isDocPageShown(DOC_PAGES.find((p) => p.slug === "lists")!)).toBe(true);
    const paths = Object.keys(s.paths).filter((p) => p.startsWith("/api/v2/lists"));
    expect(paths.sort()).toEqual(LIST_REST_READS.map((r) => r.path).sort());
    expect(s.tags.map((t) => t.name)).toContain("Lists");
    expect(String(s.components.securitySchemes.workKeyAuth?.description)).toContain("/api/v2/lists");
    for (const r of LIST_REST_READS) {
      expect(LIST_KEY_TOOLS.map((t) => t.name)).toContain(r.tool);
      const op = s.paths[r.path]!.get!;
      expect(op.security).toEqual([{ workKeyAuth: [] }]);
      const params = (op.parameters as Array<{ name: string; in: string; required: boolean }>).map((p) => `${p.in}:${p.name}:${p.required}`);
      expect(params, r.path).toEqual([...r.pathParams.map((p) => `path:${p}:true`), ...r.query.map((q) => `query:${q}:false`)]);
      const responses = op.responses as Record<string, S>;
      for (const code of ["200", "401", "403", "404", "429", "503"]) expect(responses, `${r.path} ${code}`).toHaveProperty(code);
      const file = `${process.cwd()}/src/app${r.path.replace(/\{(\w+)\}/g, "[$1]")}/route.ts`;
      expect(existsSync(file), file).toBe(true);
      expect(readFileSync(file, "utf8")).toMatch(/export\s+async\s+function\s+GET\b/);
    }
    const words = JSON.stringify(Object.fromEntries(Object.entries(s.paths).filter(([p]) => p.startsWith("/api/v2/lists"))));
    expect(dashesIn(words)).toEqual([]);
    expect(aiTellsIn(words)).toEqual([]);
  });
});
