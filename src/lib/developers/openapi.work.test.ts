import { existsSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { COMPONENTS, openApiSpec } from "./openapi";
import { HookEventSchema } from "@/lib/work/sessions/types";
import { HOOK_ROUTES, WORK_REST_READS } from "./workDocs";

type S = Record<string, unknown>;
type Spec = { paths: Record<string, Record<string, S>>; tags: Array<{ name: string; description: string }>; components: { securitySchemes: S } };
const ORIGIN = "https://yougrow.test";

afterEach(() => vi.unstubAllEnvs());

function spec(on: boolean): Spec {
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", on ? "true" : "false");
  return openApiSpec(ORIGIN) as unknown as Spec;
}

/** Every `examples` block under a node, with the schema it claims. */
function examples(node: unknown, out: Array<{ schema: string; label: string; value: unknown }> = []) {
  if (Array.isArray(node)) node.forEach((n) => examples(n, out));
  else if (node && typeof node === "object") {
    const o = node as S;
    if (o.examples && o.schema && typeof (o.schema as S).$ref === "string") {
      const schema = ((o.schema as S).$ref as string).split("/").pop()!;
      for (const [label, ex] of Object.entries(o.examples as S)) out.push({ schema, label, value: (ex as S).value });
    }
    Object.values(o).forEach((v) => examples(v, out));
  }
  return out;
}

describe("Work's reads in the OpenAPI spec (WORK_KEYS_ENABLED)", () => {
  it("aren't there while the switch is off", () => {
    const s = spec(false);
    expect(Object.keys(s.paths).filter((p) => p.startsWith("/api/v2/work"))).toEqual([]);
    expect(s.tags.map((t) => t.name)).not.toContain("Work");
    expect(s.components.securitySchemes).not.toHaveProperty("workKeyAuth");
  });

  it("are the reads while it's on, each a GET served by a route, with the Work key as its own Bearer scheme", () => {
    const s = spec(true);
    const hook = Object.values(HOOK_ROUTES) as string[];
    const work = Object.keys(s.paths).filter((p) => p.startsWith("/api/v2/work") && !hook.includes(p));
    expect(work.sort()).toEqual(WORK_REST_READS.map((r) => r.path).sort());
    expect(s.tags.map((t) => t.name)).toContain("Work");
    expect(s.components.securitySchemes.workKeyAuth).toMatchObject({ type: "http", scheme: "bearer" });
    // The JWT scheme for what YouGrow sends you is untouched.
    expect(s.components.securitySchemes.bearerAuth).toMatchObject({ bearerFormat: "JWT" });
    for (const r of WORK_REST_READS) {
      const item = s.paths[r.path]!;
      expect(Object.keys(item), r.path).toEqual(["get"]);
      const op = item.get!;
      expect(op.tags).toEqual(["Work"]);
      expect(op.security).toEqual([{ workKeyAuth: [] }]);
      const params = (op.parameters as Array<{ name: string; in: string; required: boolean }>).map((p) => `${p.in}:${p.name}:${p.required}`);
      expect(params, r.path).toEqual([...r.pathParams.map((p) => `path:${p}:true`), ...r.query.map((q) => `query:${q}:false`)]);
      const responses = op.responses as Record<string, S>;
      for (const code of ["200", "401", "403", "404", "429", "503"]) expect(responses, `${r.path} ${code}`).toHaveProperty(code);
      expect(responses["413"], r.path).toBeUndefined();
      const file = `${process.cwd()}/src/app${r.path.replace(/\{(\w+)\}/g, "[$1]")}/route.ts`;
      expect(existsSync(file), file).toBe(true);
      expect(readFileSync(file, "utf8")).toMatch(/export\s+async\s+function\s+GET\b/);
    }
    const ids = work.map((p) => s.paths[p]!.get!.operationId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("describe a session's id as the address needs it, and send include repeated, which the route reads", () => {
    const s = spec(true);
    const params = (path: string) => s.paths[path]!.get!.parameters as Array<{ name: string; in: string; description?: string; style?: string; explode?: boolean; schema: S }>;
    for (const path of ["/api/v2/work/sessions/{id}", "/api/v2/work/sessions/{id}/transcript"]) {
      const id = params(path).find((p) => p.name === "id")!;
      expect(id.in).toBe("path");
      expect(id.description, path).not.toMatch(/leave out/i);
    }
    const include = params("/api/v2/work/sessions/{id}/transcript").find((p) => p.name === "include")!;
    expect(include).toMatchObject({ in: "query", style: "form", explode: true, schema: { type: "array" } });
  });

  it("give every refusal as an Error example the API's own schema takes, in house style", () => {
    const s = spec(true);
    let n = 0;
    for (const r of WORK_REST_READS) {
      for (const { schema, label, value } of examples(s.paths[r.path])) {
        expect(schema, label).toBe("Error");
        expect(COMPONENTS[schema]!.schema.safeParse(value).success, `${r.path} ${label}`).toBe(true);
        n += 1;
      }
    }
    expect(n).toBeGreaterThan(40);
    const words = JSON.stringify(Object.fromEntries(Object.entries(s.paths).filter(([p]) => p.startsWith("/api/v2/work"))));
    expect(dashesIn(words)).toEqual([]);
    expect(aiTellsIn(words)).toEqual([]);
    expect(dashesIn(s.tags.find((t) => t.name === "Work")!.description)).toEqual([]);
  });

  it("list the hook's two writes apart, each served by its route, and the event body is the one Work parses", () => {
    expect(spec(false).paths).not.toHaveProperty(HOOK_ROUTES.events);
    const s = spec(true);
    const events = s.paths[HOOK_ROUTES.events]!;
    const part = s.paths[HOOK_ROUTES.part]!;
    expect(Object.keys(events)).toEqual(["post"]);
    expect(Object.keys(part)).toEqual(["put"]);
    for (const [path, method, op] of [[HOOK_ROUTES.events, "POST", events.post!], [HOOK_ROUTES.part, "PUT", part.put!]] as const) {
      expect(op.tags).toEqual(["Work"]);
      expect(op.security).toEqual([{ workKeyAuth: [] }]);
      for (const code of ["200", "201", "400", "401", "403", "404", "413", "429"]) expect(op.responses, `${path} ${code}`).toHaveProperty(code);
      const file = `${process.cwd()}/src/app${path.replace(/\{(\w+)\}/g, "[$1]")}/route.ts`;
      expect(existsSync(file), file).toBe(true);
      expect(readFileSync(file, "utf8")).toMatch(new RegExp(`export\\s+async\\s+function\\s+${method}\\b`));
    }
    const schema = ((events.post!.requestBody as S).content as S)["application/json"] as S;
    expect(JSON.stringify(schema.schema)).toContain('"start"');
    expect(HookEventSchema.safeParse({ v: 1, event: "end", agentSessionId: "7f3c2a10-5b9d-4e1f-8c6a-000000000001", reason: "other" }).success).toBe(true);
    const words = JSON.stringify([events, part]);
    expect(dashesIn(words)).toEqual([]);
    expect(aiTellsIn(words)).toEqual([]);
  });
});
