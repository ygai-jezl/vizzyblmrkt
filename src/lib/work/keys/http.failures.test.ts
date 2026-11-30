import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LUMEN_US, NINA } from "../testing/fixtures";
import { storedKey } from "../testing/keys";
import { makeWorld, type World } from "../testing/world";

// The Work key door when the control plane fails after the key checked out (K's Work slice, plan
// section 5): the plan's live read behind tools/list, and the Work scope read. Each answers a
// plain error, never a thrown one, and the call's work_key_call line is still written. Made up
// Lumen only; keys are made by the code.
const broken = vi.hoisted(() => ({ plan: false, scope: false }));
vi.mock("./service", async (importOriginal) => {
  const real = await importOriginal<typeof import("./service")>();
  return {
    ...real,
    brandMayWriteBack: async (...args: Parameters<typeof real.brandMayWriteBack>) => {
      if (broken.plan) throw new Error("UNAVAILABLE");
      return real.brandMayWriteBack(...args);
    },
  };
});
vi.mock("../scope", async (importOriginal) => {
  const real = await importOriginal<typeof import("../scope")>();
  return {
    ...real,
    workScopeFor: async (...args: Parameters<typeof real.workScopeFor>) => {
      if (broken.scope) throw new Error("UNAVAILABLE");
      return real.workScopeFor(...args);
    },
  };
});

const { __resetWorkKeyCaches } = await import("./auth");
const { handleWorkMcp, handleWorkRead } = await import("./http");

const HOST = "app.lumen.test";
let w: World;
let lines: Array<Record<string, unknown>>;
const deps = () => ({ ...w.deps, account: async () => ({ disabled: false, tenantId: null, role: null }), limit: async () => false, log: (l: Record<string, unknown>) => lines.push(l) });
const mcp = (header: string, method: string, params: Record<string, unknown> = {}) =>
  new Request(`https://${HOST}/api/mcp/work`, { method: "POST", headers: { host: HOST, authorization: header, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 7, method, params }) });

beforeEach(() => {
  __resetWorkKeyCaches();
  broken.plan = false;
  broken.scope = false;
  lines = [];
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.spyOn(console, "error").mockImplementation(() => {});
  w = makeWorld(new Date().toISOString());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a failure after the key checked out", () => {
  it("answers tools/list with a JSON-RPC error when the plan can't be read, and logs the call", async () => {
    const { header, key } = await storedKey(w.control, NINA, LUMEN_US);
    broken.plan = true;
    const r = await handleWorkMcp(mcp(header, "tools/list"), deps());
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ jsonrpc: "2.0", id: 7, error: { code: -32603, message: expect.stringContaining("just now") } });
    expect(lines).toEqual([expect.objectContaining({ event: "work_key_call", keyId: key.id, tool: "tools/list", status: 200 })]);
  });

  it("answers 503 with retry-after when the Work scope can't be read, on both doors, and logs each", async () => {
    const { header, key } = await storedKey(w.control, NINA, LUMEN_US);
    broken.scope = true;
    const a = await handleWorkMcp(mcp(header, "tools/list"), deps());
    const b = await handleWorkRead(new Request(`https://${HOST}/api/v2/work/me`, { headers: { host: HOST, authorization: header } }), "whoami", {}, deps());
    for (const r of [a, b]) {
      expect(r.status).toBe(503);
      expect(r.headers.get("retry-after")).toBe("5");
      expect(await r.json()).toMatchObject({ error: "unavailable" });
    }
    expect(lines.map((l) => [l.keyId, l.status])).toEqual([
      [key.id, 503],
      [key.id, 503],
    ]);
  });
});
