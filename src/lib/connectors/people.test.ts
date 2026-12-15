import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant";
import { deterministicContactId } from "@/lib/crm/identifiers";
import type { LiveAnswer } from "./live";
import { emailKey, matchPeople, personKeysOf, unmatchedNote, unnamedNote } from "./people";

/**
 * Matching the people in a connector's rows to the brand's own (the events shape). Made-up people
 * at example.test only.
 */

const A: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const B: TenantContext = { ...A, tenantId: "ten_b" };
const stream = { joins: { person: "person" as const } };

const contact = (db: FakeFirestore, tenantId: string, email: string, status = "active") =>
  db.seed("contacts", deterministicContactId(tenantId, email), { tenantId, contactKey: email, email, status, firstName: "Made", lastName: "Up" });

const answer = (rows: LiveAnswer["rows"]): LiveAnswer => ({
  connectorId: "acme-rooms",
  connector: "Acme Rooms",
  stream: "views",
  by: "person",
  period: { from: "2026-11-01", to: "2026-11-30", timeZone: "UTC", finalThrough: null, words: "1 to 30 November" },
  rows,
  totals: null,
  more: false,
  meanings: {},
  notes: ["Acme Rooms lists these as they are now, not only for the days asked."],
  asOf: "2026-12-01T10:00:00.000Z",
});

describe("matching people in a connector's rows", () => {
  it("names each person by their contact id in this brand, and never keeps an email", async () => {
    const db = new FakeFirestore();
    contact(db, "ten_a", "ada@example.test");
    const r = await matchPeople(A, stream, answer([{ view: "v1", person: " Ada@Example.test ", at: "2026-11-30T09:00:00.000Z" }]), db);
    expect(r.rows).toEqual([{ view: "v1", person: deterministicContactId("ten_a", "ada@example.test"), at: "2026-11-30T09:00:00.000Z" }]);
    expect(r.unmatchedPeople).toBe(0);
    expect(JSON.stringify(r)).not.toContain("example.test");
  });

  it("leaves out and counts, once each, people not in the brand, deleted people, and another brand's people", async () => {
    const db = new FakeFirestore();
    contact(db, "ten_a", "ada@example.test");
    contact(db, "ten_a", "gone@example.test", "deleted");
    contact(db, "ten_b", "ben@example.test");
    const rows = [
      { view: "v1", person: "ada@example.test" },
      { view: "v2", person: "ben@example.test" },
      { view: "v3", person: "ben@example.test" },
      { view: "v4", person: "gone@example.test" },
      { view: "v5", person: "cy@example.test" },
    ];
    const r = await matchPeople(A, stream, answer(rows), db);
    expect(r.rows.map((row) => row.view)).toEqual(["v1"]);
    expect(r.unmatchedPeople).toBe(3);
    expect(r.notes).toContain(unmatchedNote(3));
    expect(JSON.stringify(r)).not.toMatch(/ben@|gone@|cy@/);
    // Brand B sees its own person, never brand A's.
    const other = await matchPeople(B, stream, answer(rows), db);
    expect(other.rows).toEqual([
      { view: "v2", person: deterministicContactId("ten_b", "ben@example.test") },
      { view: "v3", person: deterministicContactId("ten_b", "ben@example.test") },
    ]);
    expect(other.unmatchedPeople).toBe(3);
  });

  it("leaves out rows that name nobody, without counting them as people", async () => {
    const db = new FakeFirestore();
    const r = await matchPeople(A, stream, answer([{ view: "v1", person: null }, { view: "v2", person: "not an email" }]), db);
    expect(r.rows).toEqual([]);
    expect(r.unmatchedPeople).toBe(0);
    expect(r.notes).toContain(unnamedNote);
    expect(unmatchedNote(1)).toBe("1 person in these rows isn't in this brand, so they are counted here and never shown.");
  });

  it("returns a stream that names no one as it is", async () => {
    const a = answer([{ link: "lnk_1" }]);
    expect(await matchPeople(A, { joins: { link: "link" } }, a, new FakeFirestore())).toBe(a);
    expect(personKeysOf({ joins: { person: "person", day: "day" } })).toEqual(["person"]);
    expect(emailKey(" Ada@Example.TEST ")).toBe("ada@example.test");
    expect(emailKey("ada")).toBeNull();
    expect(emailKey(3)).toBeNull();
  });
});
