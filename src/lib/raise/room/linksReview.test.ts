import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { reasonsOn } from "@/lib/raise/said/testing/env";
import { deleteRoomLink, getRoomLink } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { readRoomLinks, roomTokenHash } from "./links";
import { ROOM_PAGE_HEADERS } from "./pageHtml";
import { roomPage, type RoomPageDeps } from "./public";
import { roomLinkRequest, roomSendContext } from "./sendApi";
import { ROOM_SEND_MESSAGES } from "./words";

/** The security review's points on room links (RAISE_ROOM_LINKS_ENABLED). Made-up brands and people at .test. */

const NOW = new Date("2026-12-09T10:00:00.000Z");
const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const yes = async () => true;
const active = (id: string) => ({ id, tenantName: "Acme", timeZone: "Europe/London", status: "active" }) as unknown as Tenant;

let db: FakeFirestore;
let w: BoardWorld;
let jo: string;
const sendDeps = (extra: Record<string, unknown> = {}) => ({ db, now: () => NOW, granted: yes, loadTenant: async (id: string) => active(id), origin: "https://app.example.test", ...extra });
const pageDeps = (extra: Partial<RoomPageDeps> = {}): RoomPageDeps => ({ db, granted: yes, loadTenant: async (id) => active(id), logo: async () => null, rateLimited: async () => false, ...extra });
const tokenOf = (link: string) => link.split("/room/")[1]!;
async function makeLink(personId = jo, op: "make" | "new" = "make") {
  const r = await roomLinkRequest(ACME, { op, personId }, sendDeps());
  expect(r.status).toBe(200);
  return tokenOf((r.body as { link: string }).link);
}

beforeEach(async () => {
  reasonsOn(["RAISE_ROOM_ENABLED", "RAISE_ROOM_LINKS_ENABLED"]);
  db = new FakeFirestore();
  w = await boardWorld(db, { ctx: ACME });
  jo = await w.add({ email: "jo@meadow.example.test", first: "Jo", last: "Example", stage: "contacted", firm: "Meadow Seed Fund" });
});
afterEach(() => vi.unstubAllEnvs());

describe("the security review's points", () => {
  it("a suspended brand's room pages are not found, like every other public page", async () => {
    const token = await makeLink();
    const page = await roomPage(token, { ip: "203.0.113.9" }, pageDeps({ loadTenant: async (id) => ({ ...active(id), status: "suspended" }) as unknown as Tenant }));
    expect(page.status).toBe(404);
  });

  it("a link is capped per link as well as per visitor, with the same 429, and only once the link is real", async () => {
    const token = await makeLink();
    const perLink = async (s: string) => s.startsWith("room:");
    expect((await roomPage(token, { ip: "203.0.113.9" }, pageDeps({ rateLimited: perLink }))).status).toBe(429);
    // An unknown token never reaches the per link cap: same not found page as always.
    expect((await roomPage("r-BBBBBBBBBBBBBBBBBBBBBBBB", { ip: "203.0.113.9" }, pageDeps({ rateLimited: perLink }))).status).toBe(404);
  });

  it("making the link again puts back a routing row that was lost, so it never hands back a dead link", async () => {
    const token = await makeLink();
    await deleteRoomLink(roomTokenHash(token), ACME.tenantId, db);
    expect(await makeLink()).toBe(token);
    expect(await getRoomLink(roomTokenHash(token), db)).not.toBeNull();
    expect((await roomPage(token, { ip: "203.0.113.9" }, pageDeps())).status).toBe(200);
  });

  it("opening Send the room puts back a lost routing row too", async () => {
    const token = await makeLink();
    await deleteRoomLink(roomTokenHash(token), ACME.tenantId, db);
    expect((await roomSendContext(ACME, jo, sendDeps()))?.link).toContain(token);
    expect(await getRoomLink(roomTokenHash(token), db)).not.toBeNull();
  });

  it("a new link writes the room first: the old link stops at once and the new one works", async () => {
    const old = await makeLink();
    const next = await makeLink(jo, "new");
    expect((await readRoomLinks(ACME, db))[jo]?.token).toBe(next);
    expect((await roomPage(old, { ip: "203.0.113.9" }, pageDeps())).status).toBe(404);
    expect((await roomPage(next, { ip: "203.0.113.9" }, pageDeps())).status).toBe(200);
    const src = await readFile("src/lib/raise/room/links.ts", "utf8");
    // Switching off removes the room's entry before the routing row, so a failure never leaves a link a repair could bring back.
    expect(src.indexOf("await changeLinks(", src.indexOf("export async function switchOffRoomLink"))).toBeLessThan(src.indexOf("await deleteRoomLink(", src.indexOf("export async function switchOffRoomLink")));
  });

  it("only makes a link for someone on the board, and always lets one be switched off", async () => {
    const off = await w.add({ email: "pat@example.test", first: "Pat" });
    for (const op of ["make", "new"] as const) expect((await roomLinkRequest(ACME, { op, personId: off }, sendDeps())).body).toEqual({ error: "not_on_board" });
    expect(ROOM_SEND_MESSAGES.not_on_board).toBeTruthy();
    expect((await roomLinkRequest(ACME, { op: "off", personId: off }, sendDeps())).status).toBe(200);
  });

  it("sends a strict content policy with every room page", async () => {
    expect(ROOM_PAGE_HEADERS["Content-Security-Policy"]).toBe("default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    const config = await readFile("next.config.ts", "utf8");
    const rule = config.slice(config.indexOf('source: "/room/:path*"'));
    expect(rule.slice(0, 600)).toContain("default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  });
});
