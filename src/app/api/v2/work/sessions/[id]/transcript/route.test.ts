import { beforeEach, describe, expect, it, vi } from "vitest";

// GET /api/v2/work/sessions/{id}/transcript reads `include` both ways a client sends an array:
// repeated, as the OpenAPI spec's array parameter is sent by default, or in one value with commas.
// The read itself (handleWorkRead, the gate and read_transcript) is tested in src/lib/work/keys.
vi.mock("@/lib/auth/session", () => ({ getAdminContext: vi.fn(async () => null) }));
const read = vi.hoisted(() => ({ args: null as Record<string, unknown> | null }));
vi.mock("@/lib/work/keys/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/work/keys/http")>()),
  handleWorkRead: vi.fn(async (_req: Request, _tool: string, args: Record<string, unknown>) => {
    read.args = args;
    return new Response("{}", { status: 200 });
  }),
}));

const route = await import("./route");
const ID = `ws_${"a".repeat(20)}`;
const get = (query: string) => route.GET(new Request(`https://app.lumen.test/api/v2/work/sessions/${ID}/transcript${query}`), { params: Promise.resolve({ id: ID }) });

beforeEach(() => {
  read.args = null;
});

describe("/api/v2/work/sessions/{id}/transcript", () => {
  it("takes include repeated or in one value, with the part, page and find", async () => {
    await get("?include=tool_calls&include=tool_results&part=2&page=3&find=cut-off");
    expect(read.args).toEqual({ id: ID, include: ["tool_calls", "tool_results"], part: 2, page: 3, find: "cut-off" });
    await get("?include=tool_calls,tool_results");
    expect(read.args).toEqual({ id: ID, include: ["tool_calls", "tool_results"] });
    await get("");
    expect(read.args).toEqual({ id: ID });
  });
});
