import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// scripts/vizzy-chat-expiry.ts end to end (ADR-0035), on a fake engine: the dry run lists every
// page and changes nothing, --apply sets only the chats that would go late, and the output is
// counts only. Fetch and the credentials are mocked: nothing reaches Google.

vi.mock("google-auth-library", () => ({
  GoogleAuth: class {
    async getAccessToken() {
      return "op-tok";
    }
  },
}));

const NOW = Date.parse("2026-12-01T10:00:00.000Z");
const DAY = 86_400_000;
const ENGINE = "projects/proj-test/locations/us-central1/reasoningEngines/4242";
const at = (ms: number) => new Date(ms).toISOString();
const session = (id: number, ageDays: number, keptDays: number) => ({
  name: `${ENGINE}/sessions/${id}`,
  userId: `ten_A_usr_${id}`,
  createTime: at(NOW - ageDays * DAY),
  expireTime: at(NOW - ageDays * DAY + keptDays * DAY),
});

let fetchMock: ReturnType<typeof vi.fn>;
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.resetModules();
  vi.stubEnv("GOOGLE_CLOUD_PROJECT", "proj-test");
  vi.stubEnv("ROOT_AGENT_RESOURCE_ID", "4242");
  vi.stubEnv("ROOT_AGENT_LOCATION", "us-central1");
  vi.stubEnv("VIZZY_CHAT_DAYS", "");
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "PATCH") return Response.json({});
    const token = new URL(String(input)).searchParams.get("pageToken");
    if (!token) return Response.json({ sessions: [session(1, 10, 365), session(2, 5, 180)], nextPageToken: "p2" });
    return Response.json({ sessions: [session(3, 200, 365)] });
  });
  vi.stubGlobal("fetch", fetchMock);
  log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    throw new Error(`exit ${code}`);
  }) as never);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Run the script with these flags and wait for its last line. */
async function run(flags: string[], last: RegExp): Promise<string> {
  const argv = process.argv;
  process.argv = ["node", "scripts/vizzy-chat-expiry.ts", ...flags];
  try {
    await import("../vizzy-chat-expiry");
  } finally {
    process.argv = argv;
  }
  await vi.waitFor(() => expect(log.mock.calls.some((c) => last.test(String(c[0])))).toBe(true));
  return log.mock.calls.map((c) => c.join(" ")).join("\n");
}

const patches = () => fetchMock.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === "PATCH");

describe("scripts/vizzy-chat-expiry.ts", () => {
  it("lists every page on a dry run, counts, and changes nothing", async () => {
    const out = await run([], /Dry run: nothing changed/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(patches()).toEqual([]);
    expect(out).toContain("Chats read: 3.");
    expect(out).toContain("Due within 180 days of their start, left alone: 1 chat");
    expect(out).toContain("To set to 180 days after their start: 1 chat");
    expect(out).toContain("Older than that, to set to 24 hours from now: 1 chat");
    // Counts only: never a chat, a user or the engine's id.
    expect(out).not.toMatch(/sessions\/|ten_A_usr|4242/);
  });

  it("sets only the chats that would go late, with --apply", async () => {
    const out = await run(["--apply"], /Expiry set on/);
    const sent = new Map(patches().map((c) => [String(c[0]), (JSON.parse(String((c[1] as RequestInit).body)) as { expireTime: string }).expireTime]));
    const url = (id: number) => `https://us-central1-aiplatform.googleapis.com/v1beta1/${ENGINE}/sessions/${id}?updateMask=expireTime`;
    expect([...sent.keys()].sort()).toEqual([url(1), url(3)]);
    // 10 days old: its 180 days after its start.
    expect(sent.get(url(1))).toBe(at(NOW - 10 * DAY + 180 * DAY));
    // 200 days old: 24 hours from the run (the test's clock moves a few ms while it waits).
    expect(Math.abs(Date.parse(sent.get(url(3))!) - (NOW + DAY))).toBeLessThan(60_000);
    expect(out).toContain("Expiry set on 2 chats.");
    expect(out).not.toMatch(/sessions\/|ten_A_usr|4242/);
  });
});
