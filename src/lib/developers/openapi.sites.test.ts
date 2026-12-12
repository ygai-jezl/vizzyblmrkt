import { existsSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openApiSpec } from "./openapi";

type S = Record<string, unknown>;
const ORIGIN = "https://yougrow.test";

afterEach(() => vi.unstubAllEnvs());

describe("GET /api/sites/form in the OpenAPI spec (SITES_COMPONENTS_ENABLED and SITES_PAGE_KEYS_ENABLED)", () => {
  it("isn't there while either switch is off", () => {
    vi.stubEnv("SITES_COMPONENTS_ENABLED", "true");
    const spec = openApiSpec(ORIGIN) as { paths: S; tags: Array<{ name: string }> };
    expect(Object.keys(spec.paths)).not.toContain("/api/sites/form");
    expect(spec.tags.map((t) => t.name)).not.toContain("Page components");
  });

  it("is there while both are on: public, keyed by its page key, served by a route", () => {
    vi.stubEnv("SITES_COMPONENTS_ENABLED", "true");
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
    const spec = openApiSpec(ORIGIN) as { paths: Record<string, Record<string, S>>; tags: Array<{ name: string }>; components: { schemas: S } };
    const op = spec.paths["/api/sites/form"]!.get!;
    expect(op.security).toEqual([]);
    expect((op.parameters as Array<{ name: string; required: boolean }>).map((p) => [p.name, p.required])).toEqual([
      ["key", true],
      ["test", false],
      ["lang", false],
    ]);
    expect(Object.keys(op.responses as S).sort()).toEqual(["200", "403", "404", "429", "503"]);
    expect(spec.tags.map((t) => t.name)).toContain("Page components");
    expect(spec.components.schemas).toHaveProperty("SitesFormSettings");
    expect(spec.components.schemas).toHaveProperty("SitesRefusal");
    expect(existsSync(`${process.cwd()}/src/app/api/sites/form/route.ts`)).toBe(true);
  });
});
