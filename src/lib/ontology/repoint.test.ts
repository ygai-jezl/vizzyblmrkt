import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendEvents, forTenant, getRoomLink, proposeAgentAction, recordConsent } from "@/lib/tenant";
import { MESSAGES_MOVED_AT_ONCE } from "@/lib/tenant/personMessages";
import { readRecord } from "./consent";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { EmailJob } from "@/lib/types/emailJob";
import { personIdOf } from "@/lib/audience/personSync";
import { personIdForAddress } from "./personRef";
import { HISTORY_STORES, MAX_VALUE_TRIES, processPersonRepointJob, REPOINT_STORES } from "./repoint";
import { fieldChangedEvent } from "./eventBuilders";
import type { ContactPersonId } from "./person";
import { agentDedupeKey } from "@/lib/types/agentAction";
import { saveFieldListChange, type FieldListChange } from "@/lib/audience/fieldList";
import { deterministicListEntryId } from "@/lib/crm/identifiers";
import { boardWorld } from "@/lib/raise/pipeline/testing/world";
import { roomLinkIdOf, saveRoomQuestion } from "@/lib/raise/room/chat/store";
import { makeRoomLink, readRoomLinks, roomTokenHash } from "@/lib/raise/room/links";
import { reasonsOn } from "@/lib/raise/said/testing/env";

// The external audience is out of scope for the erase checks below.
vi.mock("@/lib/mailchimp", () => ({ removeSignupFromAudience: vi.fn(async () => ({ ok: true })) }));

// A sync of one address that fails (syncPersonSafe flags it for the sweep), for the cases that say so.
const failingSync = { key: null as string | null };
vi.mock("@/lib/audience/personSync", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/audience/personSync")>();
  return {
    ...real,
    syncPersonSafe: async (c: TenantContext, key: string | null | undefined, deps: Parameters<typeof real.syncPersonSafe>[2]) =>
      failingSync.key && key === failingSync.key ? real.markNeedsSync(c, key, deps?.db) : real.syncPersonSafe(c, key, deps),
  };
});

const ctx: TenantContext = { tenantId: "ten_demo", region: "us", source: "system" };
const T = Date.parse("2026-11-20T10:00:00Z");
const OLD = personIdOf("ten_demo", "pu:pu_1");
const ADA = personIdForAddress("ten_demo", "ada@example.com")!;
const NEW = personIdForAddress("ten_demo", "ada@new.example.com")!;

/** The five stores, and the field that names the product user on each. */
const COLLECTIONS = [
  ["product_events", "productUserId"],
  ["lifecycle_enrolments", "productUserId"],
  ["person_plans", "productUserId"],
  ["email_sends", "signupId"],
  ["email_events", "signupId"],
] as const;

function world(opts: { rowsEach?: number } = {}) {
  const db = new FakeFirestore();
  db.seed("product_connections", "pcn_1", { tenantId: "ten_demo", kind: "custom", status: "active" });
  db.seed("product_users", "pu_1", { tenantId: "ten_demo", connectionId: "pcn_1", status: "active", emailNormalized: "ada@example.com" });
  for (const [col, field] of COLLECTIONS) {
    for (let i = 0; i < (opts.rowsEach ?? 3); i += 1) db.seed(col, `${col}_pu1_${i}`, { tenantId: "ten_demo", [field]: "pu_1", personId: OLD });
    // Someone else in this brand, and another brand's row that happens to name the same id.
    db.seed(col, `${col}_pu2`, { tenantId: "ten_demo", [field]: "pu_2", personId: OLD });
    db.seed(col, `${col}_theirs`, { tenantId: "ten_other", [field]: "pu_1", personId: OLD });
  }
  db.seed("person_moves", "mv_1", { tenantId: "ten_demo", productUserId: "pu_1", personId: ADA, fromPersonId: OLD, repoint: "pending", kind: "record.merged", createdAt: new Date(T).toISOString() });
  db.seed("person_moves", "mv_2", { tenantId: "ten_demo", productUserId: "pu_2", personId: ADA, fromPersonId: OLD, repoint: "pending", kind: "record.merged", createdAt: new Date(T).toISOString() });
  db.seed("email_jobs", "pr_1", { tenantId: "ten_demo", type: "person_repoint", status: "processing", payload: { productUserId: "pu_1" } });
  const job = async () => (await forTenant(ctx, db).emailJobs.getById("pr_1")) as EmailJob;
  /** The person on each of pu_1's rows in a collection, in id order. */
  const people = (col: string) =>
    [...db.cols.get(col)!.entries()]
      .filter(([id]) => id.startsWith(`${col}_pu1_`))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, row]) => row.personId);
  return { db, job, people };
}

describe("processPersonRepointJob", () => {
  beforeEach(() => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("walks the stores in order", () => {
    expect(REPOINT_STORES.map((s) => s.store)).toEqual(["productEvents", "lifecycleEnrolments", "personPlans", "emailSends", "emailEvents"]);
  });

  it("moves only that product user's rows in all five stores, across page boundaries, and marks their moves done", async () => {
    const w = world({ rowsEach: 5 });
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T, pageSize: 2 })).toBe("drop");
    for (const [col] of COLLECTIONS) {
      expect(w.people(col), col).toEqual([ADA, ADA, ADA, ADA, ADA]);
      expect(w.db.raw(col, `${col}_pu2`)?.personId, col).toBe(OLD);
      expect(w.db.raw(col, `${col}_theirs`)?.personId, col).toBe(OLD);
    }
    expect(w.db.raw("person_moves", "mv_1")).toMatchObject({ repoint: "done", personId: ADA, fromPersonId: OLD, kind: "record.merged" });
    expect(w.db.raw("person_moves", "mv_2")).toMatchObject({ repoint: "pending" });
  });

  it("changes nothing on a second run", async () => {
    const w = world();
    await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T });
    const writes = () => COLLECTIONS.map(([col]) => [0, 1, 2].map((i) => w.db.writeCountFor(col, `${col}_pu1_${i}`)));
    const before = writes();
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T })).toBe("drop");
    expect(writes()).toEqual(before);
  });

  it("ends on the person they belong to now, whatever job it is and whenever it runs", async () => {
    const w = world();
    // The job was queued for an earlier move; they have moved again since.
    w.db.seed("product_users", "pu_1", { ...w.db.raw("product_users", "pu_1")!, emailNormalized: "ada@new.example.com" });
    await forTenant(ctx, w.db).emailJobs.update("pr_1", { payload: { productUserId: "pu_1", cursor: { store: "emailSends", after: null, target: ADA } } });
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T })).toBe("drop");
    // The old cursor was for someone else: the walk started over, so every store has the new person.
    for (const [col] of COLLECTIONS) expect(w.people(col), col).toEqual([NEW, NEW, NEW]);
  });

  it("starts over when they move while it runs", async () => {
    const w = world({ rowsEach: 4 });
    let ticks = 0;
    const now = () => {
      ticks += 1;
      // After a few pages, their address changes.
      if (ticks === 4) w.db.seed("product_users", "pu_1", { ...w.db.raw("product_users", "pu_1")!, emailNormalized: "ada@new.example.com" });
      return T;
    };
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now, pageSize: 2 })).toBe("drop");
    for (const [col] of COLLECTIONS) expect(w.people(col), col).toEqual([NEW, NEW, NEW, NEW]);
  });

  it("saves its cursor and asks to go again when the slice runs out, then resumes from it", async () => {
    const w = world({ rowsEach: 4 });
    let clock = T;
    const now = () => (clock += 5_000);
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now, pageSize: 2, sliceMs: 20_000 })).toBe("again");
    const saved = (await w.job()).payload;
    expect(saved).toMatchObject({ productUserId: "pu_1", cursor: { target: ADA } });
    // Three pages a store (two full, one empty), one page a tick: product events are done, enrolments are next.
    expect(saved.cursor).toEqual({ store: "lifecycleEnrolments", after: null, target: ADA });
    expect(w.people("email_events")).toEqual([OLD, OLD, OLD, OLD]);
    expect(w.db.raw("person_moves", "mv_1")?.repoint).toBe("pending");

    // The next run picks up where it stopped: the first store is not read again.
    const eventsBefore = w.db.collectionCalls("product_events");
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T, pageSize: 2 })).toBe("drop");
    expect(w.db.collectionCalls("product_events")).toBe(eventsBefore);
    for (const [col] of COLLECTIONS) expect(w.people(col), col).toEqual([ADA, ADA, ADA, ADA]);
    expect(w.db.raw("person_moves", "mv_1")?.repoint).toBe("done");
  });

  it("drops itself and writes nothing while the switch is off", async () => {
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "false");
    const w = world();
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T })).toBe("drop");
    for (const [col] of COLLECTIONS) expect(w.people(col)).toEqual([OLD, OLD, OLD]);
    expect(w.db.raw("person_moves", "mv_1")?.repoint).toBe("pending");
  });

  it("drops itself for an erased user, a user who isn't a person any more, or no user at all", async () => {
    const erased = world();
    erased.db.seed("product_users", "pu_1", { tenantId: "ten_demo", connectionId: "pcn_1", status: "deleted" });
    expect(await processPersonRepointJob(ctx, await erased.job(), erased.db, { now: () => T })).toBe("drop");
    expect(erased.people("product_events")).toEqual([OLD, OLD, OLD]);

    const revoked = world();
    revoked.db.seed("product_connections", "pcn_1", { tenantId: "ten_demo", kind: "custom", status: "revoked" });
    expect(await processPersonRepointJob(ctx, await revoked.job(), revoked.db, { now: () => T })).toBe("drop");
    expect(revoked.people("product_events")).toEqual([OLD, OLD, OLD]);

    const none = world();
    expect(await processPersonRepointJob(ctx, { ...(await none.job()), payload: {} }, none.db, { now: () => T })).toBe("drop");
    expect(none.db.raw("person_moves", "mv_1")?.repoint).toBe("pending");
  });

  it("marks the moves of a user who can't be a person any more dropped, so the tick stops queueing them", async () => {
    for (const change of ["erased", "revoked", "gone", "no product"] as const) {
      const w = world();
      if (change === "erased") w.db.seed("product_users", "pu_1", { tenantId: "ten_demo", connectionId: "pcn_1", status: "deleted" });
      if (change === "revoked") w.db.seed("product_connections", "pcn_1", { tenantId: "ten_demo", kind: "custom", status: "revoked" });
      if (change === "gone") w.db.cols.get("product_users")!.delete("pu_1");
      if (change === "no product") w.db.cols.get("product_connections")!.delete("pcn_1");
      expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T, pageSize: 1 }), change).toBe("drop");
      expect(w.db.raw("person_moves", "mv_1"), change).toMatchObject({ repoint: "dropped", personId: ADA, fromPersonId: OLD, kind: "record.merged" });
      // Someone else's move is theirs to settle.
      expect(w.db.raw("person_moves", "mv_2")?.repoint, change).toBe("pending");
    }
  });

  it("never reaches another brand's product user", async () => {
    const w = world();
    expect(await processPersonRepointJob({ ...ctx, tenantId: "ten_other" }, await w.job(), w.db, { now: () => T })).toBe("drop");
    expect(w.db.raw("product_events", "product_events_theirs")?.personId).toBe(OLD);
    expect(w.people("product_events")).toEqual([OLD, OLD, OLD]);
    expect(w.db.raw("person_moves", "mv_1")?.repoint).toBe("pending");
  });
});

describe("processPersonRepointJob and the history stores", () => {
  beforeEach(() => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  const MEMBER = { type: "member" as const, id: "uid_1" };
  const AT = "2026-11-20T09:00:00.000Z";
  const FORMER = personIdForAddress("ten_demo", "ada@old.example.com")!;

  /** A field change filed under a person (naming pu_1 when asked) and an open suggestion about them. */
  async function history(db: ReturnType<typeof world>["db"], c: TenantContext, personKey: string, key: string, productUserId?: string) {
    const person = personKey as ContactPersonId;
    await appendEvents(
      c,
      [fieldChangedEvent({ subject: { type: "person", id: person }, personId: person, productUserId: productUserId ?? null, fieldId: "plan", object: "person", before: null, after: "pro", source: "sync", actor: MEMBER, at: AT, nonce: () => key })],
      { db },
    );
    await proposeAgentAction(
      c,
      {
        dedupeKey: agentDedupeKey("person_fields.suggest", key),
        agent: "vizzy",
        action: "person_fields.suggest",
        target: { type: "person", id: person },
        personId: person,
        proposal: null,
        basis: null,
        signals: [],
        review: null,
        requestedBy: MEMBER,
        expiresAt: "2026-12-20T09:00:00.000Z",
        at: AT,
      },
      { db },
    );
  }
  const filed = (db: ReturnType<typeof world>["db"], tenantId: string, person: string) =>
    [...db.dump("ontology_events"), ...db.dump("agent_actions")].filter((r) => r.tenantId === tenantId && r.personId === person).length;

  it("walks the history stores by their repository keys after the five", () => {
    expect([...HISTORY_STORES]).toEqual(["ontologyEvents", "agentActions"]);
  });

  it("moves the product user's rows, and everything filed under the pu: person they merged from", async () => {
    const w = world();
    await history(w.db, ctx, OLD, "named", "pu_1");
    await history(w.db, ctx, OLD, "filed");
    await history(w.db, { ...ctx, tenantId: "ten_other" }, OLD, "theirs");
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T, pageSize: 2 })).toBe("drop");
    expect(filed(w.db, "ten_demo", OLD)).toBe(0);
    expect(filed(w.db, "ten_demo", ADA)).toBe(6);
    expect(w.db.dump("agent_actions").filter((a) => a.tenantId === "ten_demo").every((a) => a.targetKey === `person:${ADA}`)).toBe(true);
    expect(filed(w.db, "ten_other", OLD)).toBe(3);
    expect(w.db.raw("person_moves", "mv_1")?.repoint).toBe("done");
  });

  it("after an address change, moves what was filed under the former person only when their record is gone", async () => {
    const kept = world();
    kept.db.seed("person_moves", "mv_1", { ...kept.db.raw("person_moves", "mv_1")!, kind: "record.repointed", fromPersonId: FORMER });
    kept.db.seed("contacts", FORMER, { tenantId: "ten_demo", email: "ada@old.example.com" });
    await history(kept.db, ctx, FORMER, "former", undefined);
    await history(kept.db, ctx, FORMER, "named_former", "pu_1");
    expect(await processPersonRepointJob(ctx, await kept.job(), kept.db, { now: () => T })).toBe("drop");
    // Their own rows from the product move; the former person's own stay with them.
    expect(filed(kept.db, "ten_demo", FORMER)).toBe(5);
    expect(filed(kept.db, "ten_demo", ADA)).toBe(1);

    const gone = world();
    gone.db.seed("person_moves", "mv_1", { ...gone.db.raw("person_moves", "mv_1")!, kind: "record.repointed", fromPersonId: FORMER });
    await history(gone.db, ctx, FORMER, "former", undefined);
    expect(await processPersonRepointJob(ctx, await gone.job(), gone.db, { now: () => T })).toBe("drop");
    expect(filed(gone.db, "ten_demo", FORMER)).toBe(0);
    expect(filed(gone.db, "ten_demo", ADA)).toBe(3);
  });

  it("resumes a saved cursor inside a history store", async () => {
    const w = world({ rowsEach: 1 });
    await history(w.db, ctx, OLD, "a", "pu_1");
    await history(w.db, ctx, OLD, "b", "pu_1");
    await forTenant(ctx, w.db).emailJobs.update("pr_1", { payload: { productUserId: "pu_1", cursor: { store: "agentActions", after: null, target: ADA, from: OLD } } });
    const eventsBefore = w.db.collectionCalls("product_events");
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T })).toBe("drop");
    // It started at the agent actions filed under the pu: person, so the five stores were not walked again.
    expect(w.db.collectionCalls("product_events")).toBe(eventsBefore);
    expect(w.db.dump("agent_actions").filter((a) => a.tenantId === "ten_demo").every((a) => a.personId === ADA)).toBe(true);
  });
});

describe("processPersonRepointJob and the team's field values", () => {
  beforeEach(() => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  const BY = { type: "member" as const, id: "uid_1" };
  const AT = "2026-11-20T09:00:00.000Z";
  const PLAN = "fld_000000000001";
  const SEATS = "fld_000000000002";
  const FORMER = personIdForAddress("ten_demo", "ada@old.example.com")!;

  /**
   * pu_1 moved to `to` (its product user now has that address) from `from`, a record left behind
   * holding the team's values; `to` holds `theirs`. The field list has Plan and Seats.
   */
  async function valuesWorld(a: { kind: "record.merged" | "record.repointed"; from: ContactPersonId; fromKey: string; to: ContactPersonId; toKey: string; theirs?: Record<string, unknown> }) {
    const db = new FakeFirestore();
    db.seed("product_connections", "pcn_1", { tenantId: "ten_demo", kind: "custom", status: "active" });
    db.seed("product_users", "pu_1", { tenantId: "ten_demo", connectionId: "pcn_1", status: "active", emailNormalized: a.toKey });
    let o = 0;
    const changes: FieldListChange[] = [
      { op: "add", label: "Plan", type: "select", options: ["Starter", "Pro"] },
      { op: "add", label: "Seats", type: "number" },
    ];
    let f = 0;
    for (const [i, change] of changes.entries()) {
      const r = await saveFieldListChange(ctx, "person", { baseRev: i, change, by: BY, nowIso: AT, newFieldId: () => `fld_${String((f += 1)).padStart(12, "0")}`, newOptionId: () => `opt_${String((o += 1)).padStart(8, "0")}` }, db);
      if (!r.ok) throw new Error(r.error);
    }
    db.seed("contacts", a.to, { tenantId: "ten_demo", contactKey: a.toKey, email: a.toKey, consentStatus: "none", campaigns: [], memberOf: ["all", "product:any", "product:pcn_1"], fields: a.theirs ?? {} });
    db.seed("contacts", a.from, { tenantId: "ten_demo", contactKey: a.fromKey, consentStatus: "none", campaigns: [], memberOf: [], fields: { [PLAN]: "opt_00000002", [SEATS]: 5 } });
    // Who set the old record's values, filed under it.
    await appendEvents(ctx, [fieldChangedEvent({ subject: { type: "person", id: a.from }, personId: a.from, fieldId: SEATS, object: "person", before: null, after: 5, source: "editor", actor: BY, at: AT, nonce: () => "set" })], { db });
    db.seed("person_moves", "mv_1", { tenantId: "ten_demo", productUserId: "pu_1", personId: a.to, fromPersonId: a.from, repoint: "pending", kind: a.kind, createdAt: new Date(T).toISOString() });
    db.seed("email_jobs", "pr_1", { tenantId: "ten_demo", type: "person_repoint", status: "processing", payload: { productUserId: "pu_1" } });
    const job = async () => (await forTenant(ctx, db).emailJobs.getById("pr_1")) as EmailJob;
    const fields = (id: string) => (db.raw("contacts", id) as { fields?: Record<string, unknown> } | undefined)?.fields;
    const fieldEvents = () => db.dump("ontology_events").filter((e) => e.kind === "record.field_changed" && e.tenantId === "ten_demo");
    return { db, job, fields, fieldEvents };
  }

  it("moves them on an address change, and the emptied record goes with its history", async () => {
    const w = await valuesWorld({ kind: "record.repointed", from: FORMER, fromKey: "ada@old.example.com", to: NEW, toKey: "ada@new.example.com" });
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T })).toBe("drop");
    expect(w.fields(NEW)).toEqual({ [PLAN]: "opt_00000002", [SEATS]: 5 });
    expect((w.db.raw("contacts", NEW) as { memberOf: string[] }).memberOf).toContain(`field:${PLAN}:opt_00000002`);
    // Nothing kept the old record but its values, so it went, and what was filed under it followed.
    expect(w.db.raw("contacts", FORMER)).toBeUndefined();
    expect(w.fieldEvents().every((e) => e.personId === NEW)).toBe(true);
    const moved = w.fieldEvents().filter((e) => (e.properties as { source: string }).source === "sync" && (e.properties as { before: unknown }).before === null);
    expect(moved.map((e) => e.fieldId).sort()).toEqual([PLAN, SEATS]);
    expect(w.db.raw("person_moves", "mv_1")?.repoint).toBe("done");
  });

  it("takes the product's consent along: its entry and its one-click stops, leaving the rest", async () => {
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "true");
    vi.stubEnv("CONSENT_RECORD_ENABLED", "true");
    const w = await valuesWorld({ kind: "record.repointed", from: FORMER, fromKey: "ada@old.example.com", to: NEW, toKey: "ada@new.example.com" });
    const at = "2026-11-19T09:00:00.000Z";
    await recordConsent(ctx, { personId: FORMER, purpose: "product_email", scope: "product:pcn_1", state: "granted", basis: "consent", how: "your_app", source: "your_app", at, refs: { connectionId: "pcn_1" }, productUserId: "pu_1" }, { db: w.db });
    await recordConsent(ctx, { personId: FORMER, stop: "topic:tips", how: "unsubscribed_topic", source: "one_click", at, refs: { connectionId: "pcn_1" }, productUserId: "pu_1" }, { db: w.db });
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T })).toBe("drop");
    const moved = readRecord((w.db.raw("contacts", NEW) as { consents?: unknown }).consents);
    expect(moved.entries).toEqual([expect.objectContaining({ scope: "product:pcn_1", state: "granted" })]);
    expect(moved.stops).toEqual([expect.objectContaining({ stop: "topic:tips" })]);
    // Their events followed them too, filed under the product user.
    expect(w.db.dump("ontology_events").filter((e) => e.kind === "consent.recorded").every((e) => e.personId === NEW)).toBe(true);
  });

  it("moves them when a pu: record merges into an address", async () => {
    const w = await valuesWorld({ kind: "record.merged", from: OLD as ContactPersonId, fromKey: "pu:pu_1", to: ADA, toKey: "ada@example.com" });
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T })).toBe("drop");
    expect(w.fields(ADA)).toEqual({ [PLAN]: "opt_00000002", [SEATS]: 5 });
    expect(w.db.raw("contacts", OLD)).toBeUndefined();
    expect(w.fieldEvents().filter((e) => e.personId === OLD)).toHaveLength(0);
  });

  it("keeps the new record's own value, and the old record stays holding the other", async () => {
    const w = await valuesWorld({ kind: "record.repointed", from: FORMER, fromKey: "ada@old.example.com", to: NEW, toKey: "ada@new.example.com", theirs: { [PLAN]: "opt_00000001" } });
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T })).toBe("drop");
    expect(w.fields(NEW)).toEqual({ [PLAN]: "opt_00000001", [SEATS]: 5 });
    expect(w.fields(FORMER)).toEqual({ [PLAN]: "opt_00000002" });
    // The old record stays, so its own history stays with it.
    expect(w.fieldEvents().some((e) => e.personId === FORMER && (e.properties as { source: string }).source === "editor")).toBe(true);
  });

  it("moves nothing twice when the job is retried or put back in the queue", async () => {
    const w = await valuesWorld({ kind: "record.repointed", from: FORMER, fromKey: "ada@old.example.com", to: NEW, toKey: "ada@new.example.com", theirs: { [PLAN]: "opt_00000001" } });
    let clock = T;
    // A slice that ends at once: the values move before the walk, then it asks to go again.
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => (clock += 30_000), sliceMs: 1 })).toBe("again");
    const once = { events: w.fieldEvents().length, now: w.fields(NEW), then: w.fields(FORMER) };
    expect(once.now).toEqual({ [PLAN]: "opt_00000001", [SEATS]: 5 });
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T })).toBe("drop");
    expect(w.fieldEvents()).toHaveLength(once.events);
    expect(w.fields(NEW)).toEqual(once.now);
    expect(w.fields(FORMER)).toEqual(once.then);
  });

  /** The next transaction fails, as Firestore's do under contention or past a deadline. */
  function failNextTransaction(db: FakeFirestore) {
    const real = db.runTransaction.bind(db);
    db.runTransaction = (async () => {
      db.runTransaction = real;
      throw Object.assign(new Error("ABORTED: transaction contention"), { code: 10 });
    }) as FakeFirestore["runTransaction"];
  }

  it("goes again with its moves pending when moving the values fails, and a later run moves them", async () => {
    const w = await valuesWorld({ kind: "record.merged", from: OLD as ContactPersonId, fromKey: "pu:pu_1", to: ADA, toKey: "ada@example.com" });
    failNextTransaction(w.db);
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T })).toBe("again");
    expect(w.fields(OLD)).toEqual({ [PLAN]: "opt_00000002", [SEATS]: 5 });
    expect(w.fields(ADA)).toEqual({});
    expect(w.db.raw("person_moves", "mv_1")?.repoint).toBe("pending");
    // The pu: record's history stays with the values it still holds.
    expect(w.fieldEvents().filter((e) => e.personId === OLD)).toHaveLength(1);
    // It picks up from the history stores: the five are done for this person.
    expect((await w.job()).payload).toMatchObject({ valueTries: 1, cursor: { store: HISTORY_STORES[0], after: null, target: ADA } });

    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T + 60_000 })).toBe("drop");
    expect(w.fields(ADA)).toEqual({ [PLAN]: "opt_00000002", [SEATS]: 5 });
    expect(w.db.raw("contacts", OLD)).toBeUndefined();
    expect(w.fieldEvents().filter((e) => e.personId === OLD)).toHaveLength(0);
    expect(w.db.raw("person_moves", "mv_1")?.repoint).toBe("done");
  });

  it("makes the sync a product write couldn't, so a record left behind that still looks like someone in People gives up its values", async () => {
    const w = await valuesWorld({ kind: "record.repointed", from: FORMER, fromKey: "ada@old.example.com", to: NEW, toKey: "ada@new.example.com" });
    // The write's sync failed: the old record is still in Everyone, flagged for the sweep.
    w.db.seed("contacts", FORMER, { ...w.db.raw("contacts", FORMER)!, memberOf: ["all", "product:any", "product:pcn_1"], needsSync: true });
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T })).toBe("drop");
    expect(w.fields(NEW)).toEqual({ [PLAN]: "opt_00000002", [SEATS]: 5 });
    expect(w.db.raw("contacts", FORMER)).toBeUndefined();
    expect(w.db.raw("person_moves", "mv_1")?.repoint).toBe("done");
  });

  it("takes their list entries along once the sync it owed is made, so none stay under a record that goes", async () => {
    const w = await valuesWorld({ kind: "record.repointed", from: FORMER, fromKey: "ada@old.example.com", to: NEW, toKey: "ada@new.example.com" });
    w.db.seed("contacts", FORMER, { ...w.db.raw("contacts", FORMER)!, memberOf: ["all", "product:any", "product:pcn_1"], needsSync: true });
    const LIST = "lst_000000000001";
    const was = deterministicListEntryId("ten_demo", LIST, FORMER);
    w.db.seed("list_entries", was, { tenantId: "ten_demo", listId: LIST, object: "person", recordId: FORMER, personId: FORMER, companyId: null, stage: "opt_0000000a", stageAt: AT, values: {}, addedAt: AT, addedBy: BY, how: "hand", updatedAt: AT });
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T })).toBe("drop");
    expect(w.db.raw("contacts", FORMER)).toBeUndefined();
    // The entry followed them: nothing is left keyed to a person with no record, where an erase can't find it.
    expect(w.db.raw("list_entries", was)).toBeUndefined();
    expect(w.db.raw("list_entries", deterministicListEntryId("ten_demo", LIST, NEW))).toMatchObject({ personId: NEW, recordId: NEW, stage: "opt_0000000a" });
    expect(w.db.raw("person_moves", "mv_1")?.repoint).toBe("done");
  });

  it("makes the sync a product write couldn't, so values reach a new record that wasn't there yet", async () => {
    const w = await valuesWorld({ kind: "record.repointed", from: FORMER, fromKey: "ada@old.example.com", to: NEW, toKey: "ada@new.example.com" });
    w.db.cols.get("contacts")!.delete(NEW);
    // Enough of the product for a sync to build their link.
    w.db.seed("product_connections", "pcn_1", { ...w.db.raw("product_connections", "pcn_1")!, catalog: { onboardingSteps: [], events: [], facts: [], entityKinds: [] }, consentPolicy: { marketingBases: ["consent"] } });
    w.db.seed("product_users", "pu_1", { ...w.db.raw("product_users", "pu_1")!, email: "ada@new.example.com", firstSeenAt: AT });
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T })).toBe("drop");
    expect(w.fields(NEW)).toEqual({ [PLAN]: "opt_00000002", [SEATS]: 5 });
    expect((w.db.raw("contacts", NEW) as { memberOf: string[] }).memberOf).toContain("all");
    expect(w.db.raw("person_moves", "mv_1")?.repoint).toBe("done");
  });

  it("leaves the values with a record that is still someone in People, and settles its moves", async () => {
    const w = await valuesWorld({ kind: "record.repointed", from: FORMER, fromKey: "ada@old.example.com", to: NEW, toKey: "ada@new.example.com" });
    w.db.seed("contacts", FORMER, { ...w.db.raw("contacts", FORMER)!, memberOf: ["all", "launch:any"] });
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T })).toBe("drop");
    expect(w.fields(FORMER)).toEqual({ [PLAN]: "opt_00000002", [SEATS]: 5 });
    expect(w.fields(NEW)).toEqual({});
    expect(w.db.raw("person_moves", "mv_1")?.repoint).toBe("done");
  });

  it("settles its moves after its last try, leaving the values behind, so it never loops", async () => {
    const w = await valuesWorld({ kind: "record.repointed", from: FORMER, fromKey: "ada@old.example.com", to: NEW, toKey: "ada@new.example.com" });
    await forTenant(ctx, w.db).emailJobs.update("pr_1", { payload: { productUserId: "pu_1", valueTries: MAX_VALUE_TRIES - 1 } });
    failNextTransaction(w.db);
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T })).toBe("drop");
    expect(w.fields(FORMER)).toEqual({ [PLAN]: "opt_00000002", [SEATS]: 5 });
    expect(w.db.raw("person_moves", "mv_1")?.repoint).toBe("done");
  });

  it("never touches another brand's records", async () => {
    const w = await valuesWorld({ kind: "record.repointed", from: FORMER, fromKey: "ada@old.example.com", to: NEW, toKey: "ada@new.example.com" });
    const theirs = personIdForAddress("ten_other", "ada@old.example.com")!;
    w.db.seed("contacts", theirs, { tenantId: "ten_other", contactKey: "ada@old.example.com", memberOf: [], fields: { [SEATS]: 9 } });
    expect(await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T })).toBe("drop");
    expect(w.fields(theirs)).toEqual({ [SEATS]: 9 });
    expect(w.db.dump("ontology_events").filter((e) => e.tenantId === "ten_other")).toHaveLength(0);
  });

  it("leaves nothing an erase can't reach: erasing the person takes every value and event", async () => {
    const { processContactEraseJob } = await import("@/lib/crm/eraseWorker");
    const w = await valuesWorld({ kind: "record.repointed", from: FORMER, fromKey: "ada@old.example.com", to: NEW, toKey: "ada@new.example.com" });
    await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T });
    expect(await processContactEraseJob(ctx, { id: "erase_ada", payload: { contactId: NEW } } as unknown as EmailJob, w.db)).toBe("done");
    expect(w.db.dump("contacts").filter((c) => c.tenantId === "ten_demo" && c.fields && Object.keys(c.fields as object).length)).toHaveLength(0);
    expect(w.db.dump("ontology_events").filter((e) => e.tenantId === "ten_demo" && (e.personId === NEW || e.personId === FORMER))).toHaveLength(0);
  });

  it("leaves nothing an erase can't reach when the old record stays: the product user's erase takes it", async () => {
    const { eraseProductUser } = await import("@/lib/connect/erase");
    const w = await valuesWorld({ kind: "record.repointed", from: FORMER, fromKey: "ada@old.example.com", to: NEW, toKey: "ada@new.example.com", theirs: { [PLAN]: "opt_00000001" } });
    await processPersonRepointJob(ctx, await w.job(), w.db, { now: () => T });
    expect(w.fields(FORMER)).toEqual({ [PLAN]: "opt_00000002" });
    await eraseProductUser(ctx, "pcn_1", "pu_1", w.db, T);
    expect(w.db.raw("contacts", FORMER)).toBeUndefined();
    expect(w.db.dump("ontology_events").filter((e) => e.tenantId === "ten_demo" && e.personId === FORMER)).toHaveLength(0);
  });
});

describe("processPersonRepointJob and the messages the team recorded", () => {
  const FORMER = personIdForAddress("ten_demo", "ada@old.example.com")!;
  const BY = { type: "member" as const, id: "uid_1" };
  const AT = "2026-11-20T09:00:00.000Z";
  const PLAN = "fld_000000000001";

  async function messagesWorld(a: { values: boolean; owesSync: boolean }) {
    const db = new FakeFirestore();
    db.seed("product_connections", "pcn_1", { tenantId: "ten_demo", kind: "custom", status: "active" });
    db.seed("product_users", "pu_1", { tenantId: "ten_demo", connectionId: "pcn_1", status: "active", emailNormalized: "ada@new.example.com" });
    let o = 0;
    const change: FieldListChange = { op: "add", label: "Plan", type: "select", options: ["Starter", "Pro"] };
    const r = await saveFieldListChange(ctx, "person", { baseRev: 0, change, by: BY, nowIso: AT, newFieldId: () => PLAN, newOptionId: () => `opt_${String((o += 1)).padStart(8, "0")}` }, db);
    if (!r.ok) throw new Error(r.error);
    db.seed("contacts", NEW, { tenantId: "ten_demo", contactKey: "ada@new.example.com", email: "ada@new.example.com", consentStatus: "none", campaigns: [], memberOf: ["all", "product:any", "product:pcn_1"], fields: {} });
    db.seed("contacts", FORMER, {
      tenantId: "ten_demo",
      contactKey: "ada@old.example.com",
      consentStatus: "none",
      campaigns: [],
      memberOf: a.owesSync ? ["all", "product:any", "product:pcn_1"] : [],
      ...(a.owesSync ? { needsSync: true } : {}),
      fields: a.values ? { [PLAN]: "opt_00000002" } : {},
      raiseMessages: { since: AT, complete: true },
    });
    db.seed("person_messages", "pm_former000000000001", { tenantId: "ten_demo", personId: FORMER, direction: "out", channel: "email", subject: "", body: "", privacyLine: null, offered: null, drafted: false, edited: null, docId: null, n: null, source: "i_sent_it", at: AT, by: "uid_1" });
    db.seed("person_moves", "mv_1", { tenantId: "ten_demo", productUserId: "pu_1", personId: NEW, fromPersonId: FORMER as ContactPersonId, repoint: "pending", kind: "record.repointed", createdAt: new Date(T).toISOString() });
    db.seed("email_jobs", "pr_1", { tenantId: "ten_demo", type: "person_repoint", status: "processing", payload: { productUserId: "pu_1" } });
    return db;
  }

  beforeEach(() => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    [true, false],
    [true, true],
    [false, false],
    [false, true],
  ])("move to the person they are now and let the record left behind go (values %s, owes its sync %s)", async (values, owesSync) => {
    const db = await messagesWorld({ values, owesSync });
    const job = (await forTenant(ctx, db).emailJobs.getById("pr_1")) as EmailJob;
    await processPersonRepointJob(ctx, job, db, { now: () => T });
    expect(db.dump("person_messages").map((m) => m.personId)).toEqual([NEW]);
    expect(db.raw("contacts", FORMER)).toBeUndefined();
    expect((db.raw("contacts", NEW) as { raiseMessages?: unknown }).raiseMessages).toEqual({ since: AT, complete: true });
  });
});

describe("processPersonRepointJob and an investor's message history on a raising board", () => {
  const FORMER = personIdForAddress("ten_demo", "ada@old.example.com")!;
  const AT = "2026-11-20T09:00:00.000Z";
  const message = (personId: string) => ({ tenantId: "ten_demo", personId, direction: "out", channel: "email", subject: "", body: "", privacyLine: null, offered: null, drafted: false, edited: null, docId: null, n: null, source: "i_sent_it", at: AT, by: "uid_1" });
  const productUser = (db: FakeFirestore) => {
    db.seed("product_connections", "pcn_1", { tenantId: "ten_demo", kind: "custom", status: "active", catalog: { onboardingSteps: [], events: [], facts: [], entityKinds: [] }, consentPolicy: { marketingBases: ["consent"] } });
    db.seed("product_users", "pu_1", { tenantId: "ten_demo", connectionId: "pcn_1", status: "active", emailNormalized: "ada@new.example.com", email: "ada@new.example.com", firstSeenAt: AT });
    db.seed("person_moves", "mv_1", { tenantId: "ten_demo", productUserId: "pu_1", personId: NEW, fromPersonId: FORMER as ContactPersonId, repoint: "pending", kind: "record.repointed", createdAt: new Date(T).toISOString() });
    db.seed("email_jobs", "pr_1", { tenantId: "ten_demo", type: "person_repoint", status: "processing", payload: { productUserId: "pu_1" } });
  };
  const former = (owesSync: boolean, extra: Record<string, unknown>) => ({
    tenantId: "ten_demo",
    contactKey: "ada@old.example.com",
    consentStatus: "none",
    campaigns: [],
    memberOf: owesSync ? ["all", "product:any", "product:pcn_1"] : [],
    ...(owesSync ? { needsSync: true } : {}),
    ...extra,
  });
  const run = async (db: FakeFirestore) => processPersonRepointJob(ctx, (await forTenant(ctx, db).emailJobs.getById("pr_1")) as EmailJob, db, { now: () => T });
  const board = (db: FakeFirestore) => boardWorld(db, { ctx: { ...ctx, source: "idtoken", userId: "u_admin", role: "admin" } });

  beforeEach(() => reasonsOn());
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["out of Everyone", false, true],
    ["owing its sync", true, true],
    ["moving to a record not made yet", false, false],
  ])("keeps a whole history whole onto a new record with nothing on it (old record %s)", async (_how, owesSync, newExists) => {
    const db = new FakeFirestore();
    const w = await board(db);
    productUser(db);
    if (newExists) db.seed("contacts", NEW, { tenantId: "ten_demo", contactKey: "ada@new.example.com", email: "ada@new.example.com", consentStatus: "none", campaigns: [], memberOf: ["all", "product:any", "product:pcn_1"], fields: {} });
    // Their own first message set Stage and Last touch.
    db.seed("contacts", FORMER, former(owesSync, { fields: { [w.ids.stage]: w.stage("contacted"), [w.ids.lastTouch]: "2026-11-20" }, raiseMessages: { since: AT, complete: true } }));
    db.seed("person_messages", "pm_former000000000001", message(FORMER));
    await run(db);
    expect(db.dump("person_messages").map((m) => m.personId)).toEqual([NEW]);
    expect((db.raw("contacts", NEW) as { raiseMessages?: unknown }).raiseMessages).toEqual({ since: AT, complete: true });
  });

  it.each([
    ["out of Everyone", false],
    ["owing its sync", true],
  ])("makes a whole history not whole when the old record shows a deck went before (old record %s)", async (_how, owesSync) => {
    const db = new FakeFirestore();
    const w = await board(db);
    productUser(db);
    db.seed("contacts", NEW, { tenantId: "ten_demo", contactKey: "ada@new.example.com", email: "ada@new.example.com", consentStatus: "none", campaigns: [], memberOf: ["all", "product:any", "product:pcn_1"], fields: { [w.ids.stage]: w.stage("contacted"), [w.ids.lastTouch]: "2026-11-20" }, raiseMessages: { since: AT, complete: true } });
    db.seed("person_messages", "pm_new0000000000000001", message(NEW));
    db.seed("contacts", FORMER, former(owesSync, { fields: { [w.rf.byPreset["raise.deck_sent"]!.key]: "Acme seed deck v1" } }));
    await run(db);
    expect((db.raw("contacts", NEW) as { raiseMessages?: unknown }).raiseMessages).toEqual({ since: AT, complete: false });
  });

  it("waits, as values do, when the sync a record with no values owed fails, then moves its messages on the next try", async () => {
    const db = new FakeFirestore();
    productUser(db);
    db.seed("contacts", NEW, { tenantId: "ten_demo", contactKey: "ada@new.example.com", email: "ada@new.example.com", consentStatus: "none", campaigns: [], memberOf: ["all", "product:any", "product:pcn_1"], fields: {} });
    db.seed("contacts", FORMER, former(true, { fields: {}, raiseMessages: { since: AT, complete: true } }));
    db.seed("person_messages", "pm_former000000000001", message(FORMER));
    failingSync.key = "ada@old.example.com";
    try {
      expect(await run(db)).toBe("again");
      expect(db.raw("person_moves", "mv_1")).toMatchObject({ repoint: "pending" });
      expect(db.dump("person_messages").map((m) => m.personId)).toEqual([FORMER]);
    } finally {
      failingSync.key = null;
    }
    await run(db);
    expect(db.dump("person_messages").map((m) => m.personId)).toEqual([NEW]);
    expect(db.raw("contacts", FORMER)).toBeUndefined();
  });

  it("never waits on a failed sync of a record holding nothing, so its history still moves on the first run", async () => {
    const db = new FakeFirestore();
    productUser(db);
    db.seed("person_moves", "mv_1", { tenantId: "ten_demo", productUserId: "pu_1", personId: NEW, fromPersonId: OLD, repoint: "pending", kind: "record.merged", createdAt: new Date(T).toISOString() });
    db.seed("contacts", NEW, { tenantId: "ten_demo", contactKey: "ada@new.example.com", email: "ada@new.example.com", consentStatus: "none", campaigns: [], memberOf: ["all", "product:any", "product:pcn_1"], fields: {} });
    db.seed("contacts", OLD, { tenantId: "ten_demo", contactKey: "pu:pu_1", consentStatus: "none", campaigns: [], memberOf: ["all", "product:any", "product:pcn_1"], needsSync: true, fields: {} });
    await appendEvents(ctx, [fieldChangedEvent({ subject: { type: "person", id: OLD }, personId: OLD as ContactPersonId, fieldId: "fld_00000001", object: "person", before: null, after: 5, source: "editor", actor: { type: "member", id: "uid_1" }, at: AT, nonce: () => "set" })], { db });
    failingSync.key = "pu:pu_1";
    try {
      expect(await run(db)).toBe("drop");
    } finally {
      failingSync.key = null;
    }
    expect(db.dump("ontology_events").filter((e) => e.kind === "record.field_changed").map((e) => e.personId)).toEqual([NEW]);
  });

  it("makes the record of the person they are now when it isn't there yet, then moves the messages of a record with no values", async () => {
    const db = new FakeFirestore();
    productUser(db);
    db.seed("contacts", FORMER, former(false, { fields: {}, raiseMessages: { since: AT, complete: true } }));
    db.seed("person_messages", "pm_former000000000001", message(FORMER));
    await run(db);
    expect(db.raw("contacts", NEW)).toBeDefined();
    expect(db.dump("person_messages").map((m) => m.personId)).toEqual([NEW]);
    expect(db.raw("contacts", FORMER)).toBeUndefined();
  });

  it("waits when a record with no values owed its sync and the person they are now has no record yet, then makes it and moves the messages", async () => {
    const db = new FakeFirestore();
    productUser(db);
    db.seed("contacts", FORMER, former(true, { fields: {}, raiseMessages: { since: AT, complete: true } }));
    db.seed("person_messages", "pm_former000000000001", message(FORMER));
    expect(await run(db)).toBe("again");
    expect(db.raw("person_moves", "mv_1")).toMatchObject({ repoint: "pending" });
    await run(db);
    expect(db.raw("contacts", NEW)).toBeDefined();
    expect(db.dump("person_messages").map((m) => m.personId)).toEqual([NEW]);
    expect(db.raw("contacts", FORMER)).toBeUndefined();
  });

  it("waits while more messages are under a record than one try moves, then takes the rest and lets the record go", async () => {
    const db = new FakeFirestore();
    productUser(db);
    db.seed("contacts", NEW, { tenantId: "ten_demo", contactKey: "ada@new.example.com", email: "ada@new.example.com", consentStatus: "none", campaigns: [], memberOf: ["all", "product:any", "product:pcn_1"], fields: {} });
    db.seed("contacts", FORMER, former(false, { fields: {}, raiseMessages: { since: AT, complete: true } }));
    const oneTry = MESSAGES_MOVED_AT_ONCE * 3;
    for (let i = 0; i <= oneTry; i += 1) db.seed("person_messages", `pm_f${String(i).padStart(17, "0")}`, message(FORMER));
    expect(await run(db)).toBe("again");
    expect(db.raw("person_moves", "mv_1")).toMatchObject({ repoint: "pending" });
    expect(db.dump("person_messages").filter((m) => m.personId === FORMER)).toHaveLength(1);
    await run(db);
    expect(db.dump("person_messages").filter((m) => m.personId === FORMER)).toEqual([]);
    expect(db.raw("contacts", FORMER)).toBeUndefined();
    expect(db.raw("person_moves", "mv_1")).toMatchObject({ repoint: "done" });
  }, 60_000);

  it("takes the list entries of a record with no values that owed its sync along with its messages", async () => {
    const db = new FakeFirestore();
    productUser(db);
    db.seed("contacts", NEW, { tenantId: "ten_demo", contactKey: "ada@new.example.com", email: "ada@new.example.com", consentStatus: "none", campaigns: [], memberOf: ["all", "product:any", "product:pcn_1"], fields: {} });
    db.seed("contacts", FORMER, former(true, { fields: {}, raiseMessages: { since: AT, complete: true } }));
    db.seed("person_messages", "pm_former000000000001", message(FORMER));
    const LIST = "lst_000000000001";
    db.seed("list_entries", deterministicListEntryId("ten_demo", LIST, FORMER), { tenantId: "ten_demo", listId: LIST, object: "person", recordId: FORMER, personId: FORMER, companyId: null, stage: "opt_0000000a", stageAt: AT, values: {}, addedAt: AT, addedBy: { type: "member", id: "uid_1" }, how: "hand", updatedAt: AT });
    await run(db);
    expect(db.dump("person_messages").map((m) => m.personId)).toEqual([NEW]);
    expect(db.dump("list_entries").map((e) => e.personId)).toEqual([NEW]);
    expect(db.raw("contacts", FORMER)).toBeUndefined();
  });
});

describe("processPersonRepointJob and an investor's data room link", () => {
  const FORMER = personIdForAddress("ten_demo", "ada@old.example.com")!;
  const AT = "2026-11-20T09:00:00.000Z";
  const setUp = async (record: Record<string, unknown> | null, newExists = true) => {
    const db = new FakeFirestore();
    db.seed("product_connections", "pcn_1", { tenantId: "ten_demo", kind: "custom", status: "active", catalog: { onboardingSteps: [], events: [], facts: [], entityKinds: [] }, consentPolicy: { marketingBases: ["consent"] } });
    db.seed("product_users", "pu_1", { tenantId: "ten_demo", connectionId: "pcn_1", status: "active", emailNormalized: "ada@new.example.com", email: "ada@new.example.com", firstSeenAt: AT });
    db.seed("person_moves", "mv_1", { tenantId: "ten_demo", productUserId: "pu_1", personId: NEW, fromPersonId: FORMER as ContactPersonId, repoint: "pending", kind: "record.repointed", createdAt: new Date(T).toISOString() });
    db.seed("email_jobs", "pr_1", { tenantId: "ten_demo", type: "person_repoint", status: "processing", payload: { productUserId: "pu_1" } });
    if (newExists) db.seed("contacts", NEW, { tenantId: "ten_demo", contactKey: "ada@new.example.com", email: "ada@new.example.com", consentStatus: "none", campaigns: [], memberOf: ["all", "product:any", "product:pcn_1"], fields: {} });
    if (record) db.seed("contacts", FORMER, { tenantId: "ten_demo", contactKey: "ada@old.example.com", consentStatus: "none", campaigns: [], ...record });
    const made = await makeRoomLink(ctx, FORMER, { fresh: false }, { db });
    if (!made.ok) throw new Error(made.error);
    return { db, link: made.link };
  };
  const run = async (db: FakeFirestore) => processPersonRepointJob(ctx, (await forTenant(ctx, db).emailJobs.getById("pr_1")) as EmailJob, db, { now: () => T });
  const owing = { memberOf: ["all", "product:any", "product:pcn_1"], needsSync: true };

  beforeEach(() => reasonsOn());
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["a record left behind", { memberOf: [] }, true],
    ["a record already gone", null, true],
    ["a record that owes its sync", owing, true],
    ["the person they are now with no record yet", { memberOf: [] }, false],
    ["both at once", owing, false],
  ])("follows them on an address change: %s", async (_how, record, newExists) => {
    const { db, link } = await setUp(record, newExists);
    expect(await run(db)).toBe("drop");
    expect(db.raw("contacts", NEW)).toBeTruthy();
    expect(await readRoomLinks(ctx, db)).toEqual({ [NEW]: link });
    expect(await getRoomLink(roomTokenHash(link.token), db)).toMatchObject({ personId: NEW });
    expect(db.raw("person_moves", "mv_1")).toMatchObject({ repoint: "done" });
  });

  it("waits when the sync it owed fails, then moves on the next try", async () => {
    const { db, link } = await setUp(owing);
    failingSync.key = "ada@old.example.com";
    try {
      expect(await run(db)).toBe("again");
      expect(await readRoomLinks(ctx, db)).toEqual({ [FORMER]: link });
    } finally {
      failingSync.key = null;
    }
    expect(await run(db)).toBe("drop");
    expect(await readRoomLinks(ctx, db)).toEqual({ [NEW]: link });
  });

  /** The routing table can't be reached until the returned function is called. */
  const outage = (db: FakeFirestore) => {
    const real = db.collection.bind(db);
    const spy = vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "room_links") throw new Error("UNAVAILABLE");
      return real(name);
    });
    return () => spy.mockRestore();
  };
  const message = { tenantId: "ten_demo", personId: FORMER, direction: "out", channel: "email", subject: "", body: "", privacyLine: null, offered: null, drafted: false, edited: null, docId: null, n: null, source: "i_sent_it", at: AT, by: "uid_1" };

  it("keeps the old record while it can't move, so erasing the product user before the next try leaves nothing", async () => {
    const { eraseProductUser } = await import("@/lib/connect/erase");
    const { db } = await setUp({ memberOf: [], fields: {} });
    // Its messages moving would let the old record go.
    db.seed("person_messages", "pm_1", message);
    const over = outage(db);
    expect(await run(db)).toBe("again");
    over();
    expect(db.raw("contacts", FORMER)).toBeTruthy();
    await eraseProductUser(ctx, "pcn_1", "pu_1", db, T);
    const left = JSON.stringify([db.dump("raise_docs"), db.dump("room_links"), db.dump("contacts"), db.dump("person_messages")]);
    for (const id of [FORMER, NEW]) expect(left).not.toContain(id);
  });

  it("moves the rest without it on the last try, so nothing else is given up and an erase still finds it all", async () => {
    const { processContactEraseJob } = await import("@/lib/crm/eraseWorker");
    const { db, link } = await setUp({ memberOf: [], fields: {} });
    await saveRoomQuestion(ctx, { roomLinkId: roomLinkIdOf(link.token), personId: FORMER, question: "q", reply: "r", outcome: "handed_off", sources: [], trick: false }, { db });
    db.seed("person_messages", "pm_1", message);
    const over = outage(db);
    for (let i = 1; i < MAX_VALUE_TRIES; i += 1) {
      expect(await run(db)).toBe("again");
      expect(db.dump("person_messages").map((m) => m.personId)).toEqual([FORMER]);
    }
    expect(await run(db)).toBe("drop");
    over();
    expect(db.dump("person_messages").map((m) => m.personId)).toEqual([NEW]);
    expect(db.dump("room_questions").map((q) => q.personId)).toEqual([NEW]);
    await processContactEraseJob(ctx, { id: "erase_ada", payload: { contactId: NEW } } as unknown as EmailJob, db);
    const left = JSON.stringify([db.dump("raise_docs"), db.dump("room_links"), db.dump("room_questions"), db.dump("person_messages")]);
    for (const id of [FORMER, NEW]) expect(left).not.toContain(id);
  });

  it.each([
    ["owes its sync", owing, true],
    ["moves to a record not made yet", { memberOf: [] }, false],
    ["owes its sync, to a record not made yet", owing, false],
  ])("takes the product's consent along when the old record %s", async (_how, record, newExists) => {
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "true");
    vi.stubEnv("CONSENT_RECORD_ENABLED", "true");
    const { db } = await setUp(record, newExists);
    await recordConsent(ctx, { personId: FORMER, purpose: "product_email", scope: "product:pcn_1", state: "granted", basis: "consent", how: "your_app", source: "your_app", at: AT, refs: { connectionId: "pcn_1" }, productUserId: "pu_1" }, { db });
    await recordConsent(ctx, { personId: FORMER, stop: "topic:tips", how: "unsubscribed_topic", source: "one_click", at: AT, refs: { connectionId: "pcn_1" }, productUserId: "pu_1" }, { db });
    expect(await run(db)).toBe("drop");
    const moved = readRecord((db.raw("contacts", NEW) as { consents?: unknown }).consents);
    expect(moved.entries).toEqual([expect.objectContaining({ scope: "product:pcn_1", state: "granted" })]);
    expect(moved.stops).toEqual([expect.objectContaining({ stop: "topic:tips" })]);
  });

  it("erasing the person before their move has run takes the record it left behind, and its link", async () => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "true");
    const { processContactEraseJob } = await import("@/lib/crm/eraseWorker");
    const { db } = await setUp({ memberOf: [], fields: {} });
    await processContactEraseJob(ctx, { id: "erase_ada", payload: { contactId: NEW } } as unknown as EmailJob, db);
    expect(db.dump("contacts")).toEqual([]);
    expect(db.dump("room_links")).toEqual([]);
    expect(await readRoomLinks(ctx, db)).toEqual({});
    expect(db.dump("person_moves")).toEqual([]);
  });

  it("stays with a record that is still someone in People", async () => {
    const { db, link } = await setUp({ memberOf: ["all", "manual"], addedBy: { kind: "member", via: "manual" } });
    expect(await run(db)).toBe("drop");
    expect(await readRoomLinks(ctx, db)).toEqual({ [FORMER]: link });
  });
});
