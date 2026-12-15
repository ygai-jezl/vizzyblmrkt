import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { deterministicContactId } from "@/lib/crm/identifiers";
import type { ConnectorActor } from "@/lib/connectors/grants";
import { connect, setGrants } from "@/lib/connectors/service";
import { fakeMcpServer, toolCalls, type FakeToolAnswer } from "@/lib/connectors/testing/mcpServer";
import { PLANNING } from "@/lib/connectors/testing/signals";
import { papermarkManifest } from "@/lib/connectors/manifests/papermark";
import { roomAdminChange, type RoomRead } from "./api";
import { ROOM_VIEWS_BATCH_PEOPLE, checkRoomViews, staleViews } from "./papermark";
import { readRoom } from "./store";

/**
 * A round of Papermark checks against the connectors' own per request limiter (50 a minute for a
 * connection and for a brand), through a made-up Papermark MCP server, each link opened by twelve of
 * the brand's people (the connector times the latest view of ten). With people on, a background round
 * checks one item, so an admin's Check again straight after still fits in the minute; a third check
 * in the same minute meets our limiter's busy, which keeps no try, so the item stays due and goes
 * first next time. Every link, person and number is invented, and the people are at example.test.
 */

const A: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const admin: ConnectorActor = { kind: "human", uid: "usr_admin", role: "admin" };
const KEY = "pm_live_madeup0000000000000000";
const ID = "dcn_pppppppppppppppppppp";
const NOW = new Date("2026-12-15T10:00:00.000Z");
const emailOf = (n: number) => `p${n}@example.test`;
const personOf = (n: number) => deterministicContactId("ten_a", emailOf(n));
type Args = Record<string, unknown>;

const LINKS = [1, 2, 3].map((i) => ({ id: `lnk_${i}`, object: "link", target_type: "document", document_id: `doc_${i}`, dataroom_id: null, url: `https://papermark.com/view/lnk_${i}` }));
/** Twelve views of each link, one each by twelve of the brand's people, newest first. */
const viewsOf = (linkId: string) =>
  Array.from({ length: 12 }, (_, n) => ({ id: `${linkId}_v${n}`, object: "view", link_id: linkId, viewer_email: emailOf(n), viewed_at: new Date(Date.UTC(2026, 11, 14, 12 - n)).toISOString() }));

const tools: Record<string, (args: Args) => FakeToolAnswer> = {
  list_links: () => ({ data: LINKS, next_cursor: null }),
  get_link_analytics: (args) => ({ link_id: args.link_id, total_views: 12, unique_viewers: 1, total_duration_seconds: 600 }),
  list_link_views: (args) => ({ data: viewsOf(String(args.link_id)), next_cursor: null }),
  get_view_analytics: (args) => ({ view_id: args.view_id, total_duration_seconds: 50 }),
};

let db: FakeFirestore;
let server: ReturnType<typeof fakeMcpServer>;
const setup = () => ({ db, transport: server.transport, limit: async () => false, log: () => {}, newId: () => ID, now: NOW });
/** The connectors' own limiter, as it runs in production, on this test's store. */
const realLimit = (subject: string, config: RateLimitConfig) => isRateLimited(subject, config, { db });
const checkDeps = () => ({ db, now: () => NOW, connectors: { transport: server.transport, limit: realLimit, log: () => {} } });
const roomDeps = () => ({ ...checkDeps(), granted: async () => true, log: () => {} });

beforeEach(async () => {
  db = new FakeFirestore();
  __resetRateLimitState();
  server = fakeMcpServer({ tools, sessionId: "made-up-session" });
  for (const k of ["RAISE_KIT_ENABLED", "RAISE_ROOM_ENABLED", "RAISE_ROOM_VIEWS_ENABLED", "CONNECTORS_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_PAPERMARK_ENABLED", "CONNECTOR_PERSONAL_DATA_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("CONNECTORS_VAULT_KEY", "papermark-test-vault-root-0123456789abcdef");
  for (let n = 0; n < 12; n++) db.seed("contacts", personOf(n), { tenantId: "ten_a", contactKey: emailOf(n), email: emailOf(n), status: "active", firstName: "Made", lastName: `Up ${n}` });
  // Connecting checks the token with a call of its own: kept out of the minute the round is counted in.
  expect(await connect(A, admin, "papermark", { fields: { apiToken: KEY } }, setup())).toMatchObject({ ok: true });
  expect(await setGrants(A, admin, ID, { grants: PLANNING }, setup())).toMatchObject({ ok: true });
  const room = { db, now: () => NOW, granted: async () => true, log: () => {} };
  for (const [item, link] of [["s_key_numbers", 1], ["s_cap_table", 2], ["s_forecast", 3]] as const) {
    expect((await roomAdminChange(A, { op: "item", id: item, link: `https://papermark.com/view/lnk_${link}`, where: "papermark" }, room)).status).toBe(200);
  }
  server.requests.length = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe("a round of Papermark checks and the connectors' limiter", () => {
  it("with people on, checks 1 item a round, so a Check again straight after fits in the 50 calls a minute, and a third keeps no try and stays due", async () => {
    const per = papermarkManifest.api.limits;
    expect(Math.min(per.connection.perMinute, per.brand.perMinute)).toBe(50);
    const due = staleViews(await readRoom(A, db), NOW);
    expect(due).toEqual(["s_key_numbers"]);
    expect(due).toHaveLength(ROOM_VIEWS_BATCH_PEOPLE);

    // The round when the Room tab opens.
    const first = await checkRoomViews(A, ["s_key_numbers", "s_cap_table", "s_forecast"], checkDeps());
    expect(first).toEqual({ recorded: 1, failed: 0, stopped: null, failures: [] });
    // The budget papermark.ts counts: 4 requests for the list, then 18 for the item (4 for its totals, 4 for who opened it, 10 timed).
    expect(server.requests).toHaveLength(22);
    // Ten views timed, the most a read times, so no line says a time wasn't read.
    expect(toolCalls(server.requests).filter((c) => c.name === "get_view_analytics")).toHaveLength(10);
    const after = (await readRoom(A, db))!;
    expect(after.items.s_key_numbers!.views).toMatchObject({ state: "ok", views: 12, withPeople: true });
    expect(after.items.s_key_numbers!.views!.people).toHaveLength(12);
    expect(after.items.s_key_numbers!.views!.people[0]).toEqual({ person: personOf(0), at: viewsOf("lnk_1")[0]!.viewed_at, seconds: 50 });
    expect(after.items.s_key_numbers!.views!.untimed).toBeUndefined();

    // An admin presses Check again on another item in the same minute: it fits.
    const again = await roomAdminChange(A, { op: "views", id: "s_cap_table" }, roomDeps());
    expect(again.status).toBe(200);
    expect((again.body as RoomRead).room.items.find((i) => i.id === "s_cap_table")!.views).toMatchObject({ state: "ok", views: 12, untimed: false });
    expect(server.requests).toHaveLength(44);

    // A third check in the same minute meets our own limiter. No try is kept for that, and the round stops.
    const third = await checkRoomViews(A, ["s_forecast"], checkDeps());
    expect(third.stopped).toBe("slow_down");
    expect(third.recorded).toBe(0);
    expect(third.failures).toEqual([{ itemId: "s_forecast", state: "failed", code: "busy" }]);
    const later = (await readRoom(A, db))!;
    expect(later.items.s_forecast!.views).toBeUndefined();
    expect(later.items.s_forecast!.viewsTried).toBeUndefined();
    // It goes first next time.
    expect(staleViews(later, new Date(NOW.getTime() + 60_000))[0]).toBe("s_forecast");
  });
});
