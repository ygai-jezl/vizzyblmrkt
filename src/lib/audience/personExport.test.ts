import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendEvents, proposeAgentAction, recordConsent } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { fieldChangedEvent } from "@/lib/ontology/eventBuilders";
import { productUserPersonId } from "@/lib/ontology/erase";
import type { ContactPersonId } from "@/lib/ontology/person";
import { agentDedupeKey } from "@/lib/types/agentAction";
import { T0, TENANT_ID, ctx, seedUser, seedWorld } from "@/lib/lifecycle/testing/fixtures";
import { exportPerson, exportWholePerson, PERSON_EXPORT_FORMAT, WHOLE_PERSON_EXPORT_FORMAT } from "./personExport";
import { personIdOf, syncPerson } from "./personSync";
import { roomDocId } from "@/lib/raise/room/store";

/** A whole person's export, from made-up people at .test. */

describe("exportWholePerson", () => {
  it("holds their record, every sign-up (without its confirmation token), their launch emails and each product's export", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    db.seed("signups", "s_ada", {
      tenantId: TENANT_ID,
      campaignId: "camp1",
      email: "ada@customer.test",
      status: "unverified",
      verificationToken: "secret-token",
      amountReferred: 0,
      referralToken: "r",
      referralLink: "https://example.test/r",
      score: 0,
      createdAt: new Date(T0).toISOString(),
      voiceTokens: { minted: 2, lastAt: new Date(T0).toISOString() },
    });
    db.seed("email_events", "ev1", { tenantId: TENANT_ID, signupId: "s_ada", type: "open" });
    db.seed("invites", "inv_1", { tenantId: TENANT_ID, signupId: "s_ada", campaignId: "camp1" });
    db.seed("waitlist_enrolments", "enr_1", { tenantId: TENANT_ID, signupId: "s_ada", status: "active" });
    const ada = seedUser(db, "ada", { email: "ada@customer.test", emailNormalized: "ada@customer.test" });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: T0 });

    const r = await exportWholePerson(ctx, personIdOf(TENANT_ID, "ada@customer.test"), { db, nowMs: T0 });
    expect(r.found).toBe(true);
    const doc = (r as { document: Record<string, unknown> }).document;
    expect(doc).toMatchObject({ format: WHOLE_PERSON_EXPORT_FORMAT, complete: true, person: { email: "ada@customer.test" } });
    expect((doc.person as Record<string, unknown>).searchTokens).toBeUndefined();
    expect((doc.person as Record<string, unknown>).tenantId).toBeUndefined();
    const signups = doc.signups as Array<Record<string, unknown>>;
    expect(signups).toHaveLength(1);
    expect(signups[0]!.verificationToken).toBeUndefined();
    // How many voice chat tokens the sign-up was given goes out with it.
    expect(signups[0]!.voiceTokens).toEqual({ minted: 2, lastAt: new Date(T0).toISOString() });
    expect(doc.launchEmails).toHaveLength(1);
    expect(doc.invites).toHaveLength(1);
    expect(doc.waitlistJourneys).toHaveLength(1);
    expect(doc.products).toEqual([expect.objectContaining({ format: PERSON_EXPORT_FORMAT })]);
    expect(JSON.stringify(doc.products)).toContain(ada.id);
    // A product user with their address that the record doesn't link yet is theirs too.
    const other = seedUser(db, "ada-2", { connectionId: "pcn_other", email: "ada@customer.test", emailNormalized: "ada@customer.test" });
    const again = await exportWholePerson(ctx, personIdOf(TENANT_ID, "ada@customer.test"), { db, nowMs: T0 });
    expect(JSON.stringify((again as { document: Record<string, unknown> }).document.products)).toContain(other.id);
    expect((await exportWholePerson({ ...ctx, tenantId: "ten_other" }, personIdOf(TENANT_ID, "ada@customer.test"), { db })).found).toBe(false);
  });

  it("lists the voice chat themes that hold one of their sign-ups, whatever any switch says (ADR-0032)", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    db.seed("signups", "s_ada", { tenantId: TENANT_ID, campaignId: "camp1", email: "ada@customer.test", status: "verified_active", createdAt: new Date(T0).toISOString() });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: T0 });
    const person = personIdOf(TENANT_ID, "ada@customer.test");
    const none = ((await exportWholePerson(ctx, person, { db, nowMs: T0 })) as { document: Record<string, unknown> }).document;
    expect(none.voiceThemes).toBeUndefined();
    db.seed("voice_themes", "vt_camp1", {
      tenantId: TENANT_ID,
      campaignId: "camp1",
      themes: [
        { id: "th_aaaaaaaaaaaa", label: "Moving off spreadsheets", count: 2, signupIds: ["s_ada", "s_bob"] },
        { id: "th_bbbbbbbbbbbb", label: "Chasing late payments", count: 1, signupIds: ["s_bob"] },
      ],
    });
    const doc = ((await exportWholePerson(ctx, person, { db, nowMs: T0 })) as { document: Record<string, unknown> }).document;
    expect(doc.voiceThemes).toEqual([{ campaignId: "camp1", signupId: "s_ada", themes: ["Moving off spreadsheets"] }]);
  });
});

describe("person moves in an export", () => {
  function moves(db: FakeFirestore, productUserId: string, to: string, from: string) {
    const row = (over: Record<string, unknown>) => ({
      tenantId: TENANT_ID,
      kind: "record.repointed",
      productUserId,
      connectionId: "pcn_life",
      repoint: "done",
      at: new Date(T0).toISOString(),
      createdAt: new Date(T0).toISOString(),
      ...over,
    });
    db.seed("person_moves", "mv_to", row({ personId: to, fromPersonId: from }));
    db.seed("person_moves", "mv_from", row({ personId: from, fromPersonId: to }));
    db.seed("person_moves", "mv_other", row({ productUserId: "pu_someone_else", personId: "ct_x", fromPersonId: "ct_y" }));
    db.seed("person_moves", "mv_theirs", row({ tenantId: "ten_other", personId: to, fromPersonId: from }));
  }

  it("a product user's export has their moves", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const ada = seedUser(db, "ada", { email: "ada@customer.test", emailNormalized: "ada@customer.test" });
    const person = personIdOf(TENANT_ID, "ada@customer.test");
    moves(db, ada.id, person, personIdOf(TENANT_ID, "old@customer.test"));
    const r = await exportPerson(ctx, ada.id, { db, nowMs: T0 });
    const doc = (r as { document: Record<string, unknown> }).document;
    expect((doc.moves as Array<Record<string, unknown>>).map((m) => m.id).sort()).toEqual(["mv_from", "mv_to"]);
    expect(doc.complete).toBe(true);
    // A section that comes back full says so.
    const capped = await exportPerson(ctx, ada.id, { db, nowMs: T0, limits: { moves: 1 } });
    expect((capped as { document: Record<string, unknown> }).document).toMatchObject({ complete: false, truncated: { moves: expect.any(String) } });
  });

  it("a whole person's export has the moves to and from them", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedUser(db, "ada", { email: "ada@customer.test", emailNormalized: "ada@customer.test" });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: T0 });
    const person = personIdOf(TENANT_ID, "ada@customer.test");
    moves(db, "pu_gone", person, personIdOf(TENANT_ID, "old@customer.test"));
    const r = await exportWholePerson(ctx, person, { db, nowMs: T0 });
    const doc = (r as { document: Record<string, unknown> }).document;
    expect((doc.moves as Array<Record<string, unknown>>).map((m) => m.id).sort()).toEqual(["mv_from", "mv_to"]);
    expect(JSON.stringify(doc.moves)).not.toContain("ten_other");
  });
});

describe("event history and agent actions in an export, with every switch off", () => {
  const AT = "2026-09-21T08:00:00.000Z";
  const MEMBER = { type: "member" as const, id: "usr_1" };
  beforeEach(() => {
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "false");
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "false");
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "false");
  });
  afterEach(() => vi.unstubAllEnvs());

  /** One field change about a person (naming a product user when given); returns its key. */
  async function change(db: FakeFirestore, personId: string, key: string, productUserId?: string): Promise<string> {
    const e = fieldChangedEvent({
      subject: { type: "person", id: personId },
      personId: personId as ContactPersonId,
      productUserId: productUserId ?? null,
      fieldId: "plan",
      object: "person",
      before: null,
      after: "pro",
      source: "editor",
      actor: MEMBER,
      at: AT,
      nonce: () => key,
    });
    await appendEvents(ctx, [e], { db });
    return e.key;
  }
  async function suggestion(db: FakeFirestore, personId: string, key: string): Promise<string> {
    const { action } = await proposeAgentAction(
      ctx,
      {
        dedupeKey: agentDedupeKey("person_fields.suggest", key),
        agent: "vizzy",
        action: "person_fields.suggest",
        target: { type: "person", id: personId },
        personId: personId as ContactPersonId,
        proposal: null,
        basis: null,
        signals: [],
        review: null,
        requestedBy: MEMBER,
        expiresAt: "2026-10-21T08:00:00.000Z",
        at: AT,
      },
      { db },
    );
    return action.id;
  }
  const keys = (rows: unknown) => (rows as Array<Record<string, unknown>>).map((r) => String(r.key ?? r.id)).sort();

  it("a whole person's export has their rows, each once: one already in a product's section is not repeated", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const ada = seedUser(db, "ada", { email: "ada@customer.test", emailNormalized: "ada@customer.test" });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: T0 });
    const person = personIdOf(TENANT_ID, "ada@customer.test");
    const own = await change(db, person, "own");
    const viaProduct = await change(db, person, "via_product", ada.id);
    const action = await suggestion(db, person, "s1");
    await change(db, personIdOf(TENANT_ID, "bo@customer.test"), "someone_else");

    const doc = ((await exportWholePerson(ctx, person, { db, nowMs: T0 })) as { document: Record<string, unknown> }).document;
    expect(keys(doc.events)).toEqual([`agent|${action}|1`, own].sort());
    expect(keys(doc.agentActions)).toEqual([action]);
    const product = (doc.products as Array<Record<string, unknown>>)[0]!;
    expect(keys(product.events)).toEqual([viaProduct]);
    expect(doc.complete).toBe(true);
    expect(JSON.stringify(doc.events)).not.toContain("tenantId");
  });

  it("after a pu: merge, the whole person's export shows the pu: rows in that product's section", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const anon = seedUser(db, "anon", { email: null, emailNormalized: null });
    const puPerson = productUserPersonId(TENANT_ID, anon.id);
    const before = await change(db, puPerson, "before_address");
    // They give an address: the sync moves them to the address's person, and the pu: record goes.
    db.seed("product_users", anon.id, { ...db.raw("product_users", anon.id), email: "cal@customer.test", emailNormalized: "cal@customer.test" });
    await syncPerson(ctx, "cal@customer.test", { db, nowMs: T0 });
    const doc = ((await exportWholePerson(ctx, personIdOf(TENANT_ID, "cal@customer.test"), { db, nowMs: T0 })) as { document: Record<string, unknown> }).document;
    const product = (doc.products as Array<Record<string, unknown>>)[0]!;
    expect(keys(product.events)).toEqual([before]);
    expect(doc.events).toEqual([]);
  });

  it("a product user's export has their rows, their pu: person's, and a removed product-only person's", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const bea = seedUser(db, "bea", { email: "bea@customer.test", emailNormalized: "bea@customer.test" });
    const beaPerson = personIdOf(TENANT_ID, "bea@customer.test");
    const named = await change(db, beaPerson, "named", bea.id);
    const pu = await change(db, productUserPersonId(TENANT_ID, bea.id), "pu");
    const person = await change(db, beaPerson, "person");
    const action = await suggestion(db, productUserPersonId(TENANT_ID, bea.id), "pu_suggestion");

    // No person record for her address: a sync removed it (her product was revoked), so her person's rows are hers too.
    const gone = ((await exportPerson(ctx, bea.id, { db, nowMs: T0 })) as { document: Record<string, unknown> }).document;
    expect(keys(gone.events)).toEqual([named, pu, person, `agent|${action}|1`].sort());
    expect(keys(gone.agentActions)).toEqual([action]);

    // With the record there, the person's own rows belong to the person's export instead.
    await syncPerson(ctx, "bea@customer.test", { db, nowMs: T0 });
    const kept = ((await exportPerson(ctx, bea.id, { db, nowMs: T0 })) as { document: Record<string, unknown> }).document;
    expect(keys(kept.events)).toEqual([named, pu, `agent|${action}|1`].sort());
  });

  it("says when a history section reached its limit", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const ada = seedUser(db, "ada", { email: "ada@customer.test", emailNormalized: "ada@customer.test" });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: T0 });
    const person = personIdOf(TENANT_ID, "ada@customer.test");
    await change(db, person, "one", ada.id);
    await change(db, person, "two");
    await suggestion(db, person, "s1");
    const product = ((await exportPerson(ctx, ada.id, { db, nowMs: T0, limits: { events: 1 } })) as { document: Record<string, unknown> }).document;
    expect(product).toMatchObject({ complete: false, truncated: { events: expect.any(String) } });
    const whole = ((await exportWholePerson(ctx, person, { db, nowMs: T0, limits: { events: 1, agentActions: 1 } })) as { document: Record<string, unknown> }).document;
    expect(whole).toMatchObject({ complete: false, truncated: { events: expect.any(String), agentActions: expect.any(String) } });
  });
});

describe("field values in an export, with every switch off", () => {
  it("lists each value with its field's label, archived ones marked, beside their field changes", async () => {
    const { saveFieldListChange } = await import("./fieldList");
    const { setRecordFieldValues } = await import("@/lib/tenant");
    const db = new FakeFirestore();
    seedWorld(db);
    seedUser(db, "ada", { email: "ada@customer.test", emailNormalized: "ada@customer.test" });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: T0 });
    const id = personIdOf(TENANT_ID, "ada@customer.test");
    const by = { type: "member", id: "u_admin" } as const;
    const at = new Date(T0).toISOString();
    await saveFieldListChange(ctx, "person", { baseRev: 0, change: { op: "add", label: "Plan", type: "select", options: ["Pro"] }, by, nowIso: at, newFieldId: () => "fld_000000000001", newOptionId: () => "opt_00000001" }, db);
    await saveFieldListChange(ctx, "person", { baseRev: 1, change: { op: "add", label: "Old segment", type: "text" }, by, nowIso: at, newFieldId: () => "fld_000000000002" }, db);
    await setRecordFieldValues(ctx, { object: "person", recordId: id, changes: { fld_000000000001: "opt_00000001", fld_000000000002: "B2B" }, by, source: "editor", nowIso: at }, { db });
    await saveFieldListChange(ctx, "person", { baseRev: 2, change: { op: "archive", key: "fld_000000000002" }, by, nowIso: at }, db);

    const r = await exportWholePerson(ctx, id, { db, nowMs: T0 });
    const doc = (r as { document: Record<string, unknown> }).document;
    expect(doc.fields).toEqual([
      { fieldId: "fld_000000000001", label: "Plan", type: "select", typeLabel: "select", archived: false, value: "opt_00000001", text: "Pro" },
      { fieldId: "fld_000000000002", label: "Old segment", type: "text", typeLabel: "text", archived: true, value: "B2B", text: "B2B" },
    ]);
    expect((doc.events as Array<{ kind: string }>).filter((e) => e.kind === "record.field_changed")).toHaveLength(2);
  });

  it("has no field values for someone without any", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    seedUser(db, "ada", { email: "ada@customer.test", emailNormalized: "ada@customer.test" });
    await syncPerson(ctx, "ada@customer.test", { db, nowMs: T0 });
    const r = await exportWholePerson(ctx, personIdOf(TENANT_ID, "ada@customer.test"), { db, nowMs: T0 });
    expect((r as { document: Record<string, unknown> }).document.fields).toEqual([]);
  });
});

describe("someone added by hand in an export, with every switch off", () => {
  it("holds who added them, how they agreed and both events, and no address in the events", async () => {
    const { addPerson } = await import("./addPerson");
    const { parseNewPerson } = await import("./newPerson");
    const db = new FakeFirestore();
    seedWorld(db);
    const sam = parseNewPerson({ email: "sam@labs.test", firstName: "Sam", agreed: { how: "signed_form" } });
    if (!sam.ok) throw new Error(sam.error);
    const at = new Date(T0).toISOString();
    await addPerson(ctx, sam.value, { db, nowIso: at });
    const r = await exportWholePerson(ctx, personIdOf(TENANT_ID, "sam@labs.test"), { db, nowMs: T0 });
    const doc = (r as { document: Record<string, unknown> }).document;
    expect(doc.person).toMatchObject({
      email: "sam@labs.test",
      addedBy: { kind: "member", id: "usr_1", at, via: "form" },
      consent: { marketing_email: { state: "granted", how: "signed_form", recordedBy: "usr_1", at } },
    });
    const kinds = (doc.events as Array<{ kind: string }>).map((e) => e.kind).sort();
    expect(kinds).toEqual(["consent.recorded", "record.created"]);
    expect(JSON.stringify(doc.events)).not.toContain("sam@labs.test");
  });

  it("holds a withdrawal: the record says withdrawn, and both consent events are there", async () => {
    const { addPerson, withdrawHandConsent } = await import("./addPerson");
    const { parseNewPerson } = await import("./newPerson");
    const db = new FakeFirestore();
    seedWorld(db);
    const sam = parseNewPerson({ email: "sam@labs.test", agreed: { how: "in_person" } });
    if (!sam.ok) throw new Error(sam.error);
    await addPerson(ctx, sam.value, { db, nowIso: new Date(T0).toISOString() });
    const id = personIdOf(TENANT_ID, "sam@labs.test");
    const later = new Date(T0 + 60_000).toISOString();
    await withdrawHandConsent(ctx, id, { note: "Asked us to stop" }, { db, nowIso: later });
    const r = await exportWholePerson(ctx, id, { db, nowMs: T0 + 60_000 });
    const doc = (r as { document: Record<string, unknown> }).document;
    expect(doc.person).toMatchObject({ consent: { marketing_email: { state: "withdrawn", note: "Asked us to stop", recordedBy: "usr_1", at: later } } });
    const states = (doc.events as Array<{ kind: string; properties: { state?: string } }>).filter((e) => e.kind === "consent.recorded").map((e) => e.properties.state).sort();
    expect(states).toEqual(["granted", "withdrawn"]);
  });
});

describe("timeline moves in an export, with the timeline switched off again", () => {
  it("are in the export: a product's in that product's part, with its product user", async () => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "true");
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_TIMELINE_ENABLED", "true");
    try {
      const db = new FakeFirestore();
      seedWorld(db);
      seedUser(db, "ada", { email: "ada@customer.test", emailNormalized: "ada@customer.test" });
      await syncPerson(ctx, "ada@customer.test", { db, nowMs: T0 });
      vi.unstubAllEnvs();
      const r = await exportWholePerson(ctx, personIdOf(TENANT_ID, "ada@customer.test"), { db, nowMs: T0 });
      const doc = (r as unknown as { document: { events: Array<{ fieldId: string | null }>; products: Array<{ events: Array<{ fieldId: string | null }> }> } }).document;
      const inProducts = doc.products.flatMap((x) => x.events).map((e) => e.fieldId);
      expect(inProducts.filter((f) => f?.startsWith("sys.")).sort()).toEqual(["sys.product.pcn_life", "sys.stage.pcn_life"]);
      expect(doc.events.filter((e) => e.fieldId?.startsWith("sys."))).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("Vizzy's field suggestions in an export, with its switch off", () => {
  it("holds each suggestion about them with its values, and its trail", async () => {
    vi.stubEnv("AUDIENCE_VIZZY_FIELDS_ENABLED", "false");
    try {
      const { saveFieldListChange } = await import("./fieldList");
      const { decideFieldSuggestion, suggestFieldChanges } = await import("./fieldSuggestions");
      const db = new FakeFirestore();
      seedWorld(db);
      seedUser(db, "ada", { email: "ada@customer.test", emailNormalized: "ada@customer.test" });
      await syncPerson(ctx, "ada@customer.test", { db, nowMs: T0 });
      const id = personIdOf(TENANT_ID, "ada@customer.test");
      const admin = { ...ctx, userId: "usr_1", role: "admin" as const };
      await saveFieldListChange(admin, "person", { baseRev: 0, change: { op: "add", label: "Seats", type: "number" }, by: { type: "member", id: "usr_1" }, newFieldId: () => "fld_000000000001" }, db);
      const s = await suggestFieldChanges({ ...admin, source: "agent" }, { personId: id, changes: { fld_000000000001: 9 }, why: "Nine people use it." }, { db, nowMs: T0 });
      if (!s.ok) throw new Error(s.error);
      expect(await decideFieldSuggestion(admin, id, { id: s.action.id, rev: s.action.rev, decision: "confirm" }, { db, nowMs: T0 + 1000 })).toMatchObject({ ok: true });

      const doc = ((await exportWholePerson(ctx, id, { db, nowMs: T0 + 2000 })) as { document: Record<string, unknown> }).document;
      expect(doc.agentActions).toEqual([
        expect.objectContaining({ id: s.action.id, action: "person_fields.suggest", state: "acted", result: { fields: { fld_000000000001: 9 } }, undo: { before: { fld_000000000001: null } } }),
      ]);
      const kinds = (doc.events as Array<{ kind: string }>).map((e) => e.kind).filter((k) => k.startsWith("agent.") || k === "record.field_changed").sort();
      expect(kinds).toEqual(["agent.acted", "agent.approved", "agent.proposed", "record.field_changed"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("the Raise kit's first send in an export", () => {
  it("carries the deck and version they were first sent on the person", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const id = personIdOf(TENANT_ID, "jo@fund.example.test");
    const firstSent = { docId: "rd_abcdefghijkl", n: 2, at: new Date(T0).toISOString() };
    db.seed("contacts", id, { tenantId: TENANT_ID, email: "jo@fund.example.test", contactKey: "jo@fund.example.test", memberOf: ["all"], firstSeenAt: new Date(T0).toISOString(), createdAt: new Date(T0).toISOString(), updatedAt: new Date(T0).toISOString(), raiseFirstSent: firstSent });
    const r = await exportWholePerson(ctx, id, { db, nowMs: T0 });
    expect(r.found && (r.document.person as Record<string, unknown>).raiseFirstSent).toEqual(firstSent);
  });

  it("leaves out which of the brand's skills an intro followed, on the draft and on each one sent", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const id = personIdOf(TENANT_ID, "jo@fund.example.test");
    const at = new Date(T0).toISOString();
    const words = { channel: "email", subject: "Acme", body: "Hi Jo", privacyLine: null, offered: null, drafted: true, at, by: null };
    const skills = [{ skillId: "bs_1", version: 1 }];
    db.seed("contacts", id, { tenantId: TENANT_ID, email: "jo@fund.example.test", contactKey: "jo@fund.example.test", memberOf: ["all"], firstSeenAt: at, createdAt: at, updatedAt: at, raiseIntro: { draft: { ...words, id: "ind_1", rev: 1, skills: { used: skills } }, sent: [{ ...words, edited: false, docId: null, n: null, skills }, { ...words, edited: true, docId: null, n: null }] } });
    const r = await exportWholePerson(ctx, id, { db, nowMs: T0 });
    const { raiseIntro } = (r.found ? r.document.person : {}) as { raiseIntro: { draft: object; sent: object[] } };
    expect(JSON.stringify(raiseIntro)).not.toMatch(/skill|bs_1/);
    expect(raiseIntro.draft).toMatchObject({ body: "Hi Jo" });
    expect(raiseIntro.sent).toHaveLength(2);
  });

  it("lists the data room items whose Papermark check names them, hidden ones too, whatever any switch says", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const id = personIdOf(TENANT_ID, "jo@fund.example.test");
    const other = personIdOf(TENANT_ID, "kim@fund.example.test");
    db.seed("contacts", id, { tenantId: TENANT_ID, email: "jo@fund.example.test", contactKey: "jo@fund.example.test", memberOf: ["all"], firstSeenAt: new Date(T0).toISOString(), createdAt: new Date(T0).toISOString(), updatedAt: new Date(T0).toISOString() });
    const at = new Date(T0).toISOString();
    const later = new Date(T0 + 60_000).toISOString();
    const item = (link: string, people: Array<{ person: string; at: string; seconds: number | null }>, extra: Record<string, unknown> = {}) => ({
      link,
      where: "papermark",
      at,
      ...extra,
      views: { at, link, state: "ok", views: 3, viewers: 2, seconds: null, people, others: 0, withPeople: true },
    });
    db.seed("raise_docs", roomDocId(TENANT_ID), {
      tenantId: TENANT_ID,
      kind: "room",
      kit: "investor",
      items: {
        s_key_numbers: item("https://papermark.com/view/lnk_deck", [{ person: id, at, seconds: 240 }]),
        s_cap_table: item("https://papermark.com/view/lnk_cap", [{ person: id, at: later, seconds: null }], { hidden: true }),
        s_forecast: item("https://papermark.com/view/lnk_model", [{ person: other, at, seconds: 30 }]),
      },
      custom: [],
      updatedAt: at,
    });
    const r = await exportWholePerson(ctx, id, { db, nowMs: T0 });
    const opened = r.found ? (r.document.roomOpened as Array<{ item: string; at: string; seconds: number | null }>) : [];
    expect(opened.map((o) => [o.at, o.seconds])).toEqual([
      [later, null],
      [at, 240],
    ]);
    expect(opened.every((o) => typeof o.item === "string" && o.item.length > 0)).toBe(true);
    expect(JSON.stringify(opened)).not.toContain(other);
    // Someone the room doesn't name has no such section.
    db.seed("contacts", other, { tenantId: TENANT_ID, email: "kim@fund.example.test", contactKey: "kim@fund.example.test", memberOf: ["all"], firstSeenAt: at, createdAt: at, updatedAt: at });
    db.seed("raise_docs", roomDocId(TENANT_ID), { tenantId: TENANT_ID, kind: "room", kit: "investor", items: {}, custom: [], updatedAt: at });
    const none = await exportWholePerson(ctx, other, { db, nowMs: T0 });
    expect(none.found && "roomOpened" in none.document).toBe(false);
  });

  it("lists them from the room as it is kept: a room that doesn't read, a hidden link to a document in a data room, an item on no list, an old check", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const id = personIdOf(TENANT_ID, "jo@fund.example.test");
    const at = new Date(T0).toISOString();
    const later = new Date(T0 + 60_000).toISOString();
    db.seed("contacts", id, { tenantId: TENANT_ID, email: "jo@fund.example.test", contactKey: "jo@fund.example.test", memberOf: ["all"], firstSeenAt: at, createdAt: at, updatedAt: at });
    const views = (link: string, seconds: number | null, when = at) => ({ at: when, link, state: "ok", views: 3, viewers: 2, seconds: null, people: [{ person: id, at: when, seconds }], others: 0, withPeople: true });
    const DOC_IN_ROOM = "https://papermark.com/view/lnk_room/d/doc_model";
    db.seed("raise_docs", roomDocId(TENANT_ID), {
      tenantId: TENANT_ID,
      kind: "room",
      // A room that doesn't read: readRoom gives nothing at all.
      kit: "not a kit",
      items: {
        // A hidden link to one document inside a data room, with a check kept before it was one.
        s_forecast: { link: DOC_IN_ROOM, where: "papermark", at, hidden: true, views: views(DOC_IN_ROOM, 30) },
        // A check that doesn't read (a count that isn't whole), about a link the item no longer has.
        s_cap_table: { link: "https://papermark.com/view/lnk_new", where: "papermark", at, views: { ...views("https://papermark.com/view/lnk_old", null, later), views: 1.5 } },
        // The brand's own item, by its name, and one on no list at all, by its id.
        ri_abcd2345: { link: "https://papermark.com/view/lnk_own", where: "papermark", at, views: views("https://papermark.com/view/lnk_own", 12) },
        ri_zzzz9999: { link: "https://papermark.com/view/lnk_lost", where: "papermark", at, views: views("https://papermark.com/view/lnk_lost", null) },
      },
      custom: [{ id: "ri_abcd2345", name: "Customer references", group: "customers", at }],
      updatedAt: at,
    });
    const r = await exportWholePerson(ctx, id, { db, nowMs: T0 });
    expect(r.found).toBe(true);
    if (!r.found) return;
    const opened = r.document.roomOpened as Array<{ item: string; at: string; seconds: number | null }>;
    expect(opened[0]).toEqual({ item: "Cap table", at: later, seconds: null });
    expect(opened.slice(1).sort((a, b) => a.item.localeCompare(b.item))).toEqual([
      { item: "Customer references", at, seconds: 12 },
      { item: "Forecast or model", at, seconds: 30 },
      { item: "ri_zzzz9999", at, seconds: null },
    ]);
    // Only each entry's own time and seconds: nothing else from the check.
    for (const o of opened) expect(Object.keys(o).sort()).toEqual(["at", "item", "seconds"]);
    expect("truncated" in r.document && (r.document.truncated as Record<string, unknown>).roomOpened).toBeFalsy();
  });

  it("says the export isn't complete when the room names them where no entry can be read", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const id = personIdOf(TENANT_ID, "jo@fund.example.test");
    const other = personIdOf(TENANT_ID, "kim@fund.example.test");
    const at = new Date(T0).toISOString();
    for (const [pid, email] of [[id, "jo@fund.example.test"], [other, "kim@fund.example.test"]] as const) {
      db.seed("contacts", pid, { tenantId: TENANT_ID, email, contactKey: email, memberOf: ["all"], firstSeenAt: at, createdAt: at, updatedAt: at });
    }
    const before = await exportWholePerson(ctx, id, { db, nowMs: T0 });
    expect(before.found && before.document.complete).toBe(true);
    // Its items aren't a list of items at all, and name Jo.
    db.seed("raise_docs", roomDocId(TENANT_ID), { tenantId: TENANT_ID, kind: "room", kit: "investor", items: `a room naming ${id}`, custom: [], updatedAt: at });
    const r = await exportWholePerson(ctx, id, { db, nowMs: T0 });
    expect(r.found && r.document.complete).toBe(false);
    expect(r.found && (r.document.truncated as Record<string, string>).roomOpened).toMatch(/couldn't be read/);
    expect(r.found && "roomOpened" in r.document).toBe(false);
    // Kim, whom it doesn't name, is complete.
    const kim = await exportWholePerson(ctx, other, { db, nowMs: T0 });
    expect(kim.found && kim.document.complete).toBe(true);
    // A check that names Jo without an entry that has a time is not complete either.
    const LINK = "https://papermark.com/view/lnk_deck";
    db.seed("raise_docs", roomDocId(TENANT_ID), {
      tenantId: TENANT_ID,
      kind: "room",
      kit: "investor",
      items: { s_key_numbers: { link: LINK, where: "papermark", at, views: { at, link: LINK, state: "ok", views: 3, viewers: 2, seconds: null, people: { [id]: true }, others: 0 } } },
      custom: [],
      updatedAt: at,
    });
    const odd = await exportWholePerson(ctx, id, { db, nowMs: T0 });
    expect(odd.found && odd.document.complete).toBe(false);
  });
});

describe("the consent record in an export (piece F), with every switch off", () => {
  it("carries the record on the person and every consent change in their events, with no address", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    db.seed("signups", "s_kim", { tenantId: TENANT_ID, campaignId: "camp1", email: "kim@customer.test", status: "verified_active", amountReferred: 0, referralToken: "r", referralLink: "https://example.test/r", score: 0, createdAt: new Date(T0).toISOString() });
    await syncPerson(ctx, "kim@customer.test", { db, nowMs: T0 });
    const kim = personIdOf(TENANT_ID, "kim@customer.test");
    const at = new Date(T0).toISOString();
    await recordConsent(ctx, { personId: kim, purpose: "marketing_email", scope: "idea:camp1", state: "granted", basis: "consent", how: "confirmed_by_email", source: "confirm_link", at, refs: { signupId: "s_kim" } }, { db });
    await recordConsent(ctx, { personId: kim, stop: "brand", how: "unsubscribed", source: "one_click", at: new Date(T0 + 60_000).toISOString() }, { db });
    const r = await exportWholePerson(ctx, kim, { db, nowMs: T0 });
    const doc = (r as unknown as { document: { person: { consents?: Record<string, unknown> }; events: Array<{ kind: string; properties: Record<string, unknown> }> } }).document;
    expect(Object.keys(doc.person.consents ?? {}).sort()).toEqual(["marketing_email|idea:camp1", "stop|brand"]);
    const rows = doc.events.filter((e) => e.kind === "consent.recorded");
    expect(rows.map((e) => e.properties.source).sort()).toEqual(["confirm_link", "one_click"]);
    expect(JSON.stringify(rows)).not.toContain("kim@customer.test");
  });
});
