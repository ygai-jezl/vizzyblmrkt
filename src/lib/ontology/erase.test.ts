import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendEvents, eraseHistory, proposeAgentAction, transitionAgentAction } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { eraseProductUser } from "@/lib/connect/erase";
import { productUserDocId } from "@/lib/connect/profile";
import { deleteUser, patchUser } from "@/lib/connect/v2/users";
import { recordSignupContact } from "@/lib/crm/contactService";
import { personIdOf, syncPerson } from "@/lib/audience/personSync";
import { CONNECTION_ID, T0, TENANT_ID, ctx, seedWorld } from "@/lib/lifecycle/testing/fixtures";
import { agentDedupeKey } from "@/lib/types/agentAction";
import { roomLinkIdOf, saveRoomQuestion, setPersonChat } from "@/lib/raise/room/chat/store";
import { makeRoomLink, readRoomLinks } from "@/lib/raise/room/links";
import { RoomNamesErasedPerson, roomDocId } from "@/lib/raise/room/store";
import type { Campaign } from "@/lib/types/campaign";
import type { ProductConnection } from "@/lib/types/productConnection";
import type { Signup } from "@/lib/types/signup";
import { fieldChangedEvent } from "./eventBuilders";
import { forgetGonePersonHistory, productUserPersonId } from "./erase";
import type { ContactPersonId } from "./person";

/**
 * Erasing the event history and agent actions of people reached through a product user, with
 * every switch off unless a case says otherwise. Addresses are .test.
 */

const AT = "2026-09-21T08:00:00.000Z";
const MEMBER = { type: "member" as const, id: "usr_1" };
const OTHER: TenantContext = { tenantId: "ten_other", region: "eu", source: "system" };
const person = (key: string) => personIdOf(TENANT_ID, key) as ContactPersonId;

/** One field change and one open suggestion about a person; the change can name a product user. */
async function rowsAbout(db: FakeFirestore, c: TenantContext, personId: ContactPersonId, key: string, productUserId?: string) {
  await appendEvents(
    c,
    [
      fieldChangedEvent({
        subject: { type: "person", id: personId },
        personId,
        productUserId: productUserId ?? null,
        fieldId: "plan",
        object: "person",
        before: null,
        after: "pro",
        source: "editor",
        actor: MEMBER,
        at: AT,
        nonce: () => key,
      }),
    ],
    { db },
  );
  await proposeAgentAction(
    c,
    {
      dedupeKey: agentDedupeKey("person_fields.suggest", key),
      agent: "vizzy",
      action: "person_fields.suggest",
      target: { type: "person", id: personId },
      personId,
      proposal: { fields: { plan: "pro" } },
      basis: null,
      signals: [],
      review: null,
      requestedBy: MEMBER,
      expiresAt: "2026-10-21T08:00:00.000Z",
      at: AT,
    },
    { db },
  );
}

/** How many history rows (events and actions) a brand holds for a person. */
function held(db: FakeFirestore, tenantId: string, personId: string): number {
  const mine = (r: Record<string, unknown>) => r.tenantId === tenantId && r.personId === personId;
  return db.dump("ontology_events").filter(mine).length + db.dump("agent_actions").filter(mine).length;
}

const connectionOf = (db: FakeFirestore) => ({ id: CONNECTION_ID, ...(db.raw("product_connections", CONNECTION_ID) as object) }) as ProductConnection;

/** Every read or write of these collections throws from now on, as a store the database turns down. */
function turnDown(db: FakeFirestore, names: readonly string[]): void {
  const real = db.collection.bind(db);
  db.collection = ((name: string) => {
    if (names.includes(name)) throw new Error(`UNAVAILABLE: ${name} turned down`);
    return real(name);
  }) as typeof db.collection;
}

/** The brand's room, its items not a list of items at all, naming this person: it can't be written without them. */
const roomNaming = (personId: string) => ({ tenantId: TENANT_ID, kind: "room", kit: "not a kit", items: `a room naming ${personId}`, custom: [], updatedAt: AT });

function stubSwitches(links: "true" | "false", oneView: "true" | "false") {
  vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", links);
  vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", oneView);
  vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "false");
}

afterEach(() => vi.unstubAllEnvs());

describe("productUserPersonId", () => {
  it("is the id of the product user's own pu: person", () => {
    expect(productUserPersonId(TENANT_ID, "pu_1")).toBe(personIdOf(TENANT_ID, "pu:pu_1"));
    expect(productUserPersonId(TENANT_ID, "pu_1")).toMatch(/^ct_[0-9a-f]{40}$/);
  });
});

describe("forgetGonePersonHistory", () => {
  beforeEach(() => stubSwitches("false", "false"));

  it("erases both stores for a person whose record is gone, and nothing for one still there or no key", async () => {
    const db = new FakeFirestore();
    const gone = person("gone@customer.test");
    const kept = person("kept@customer.test");
    await rowsAbout(db, ctx, gone, "g1");
    await rowsAbout(db, ctx, kept, "k1");
    db.seed("contacts", kept, { tenantId: TENANT_ID, email: "kept@customer.test" });
    await rowsAbout(db, OTHER, gone, "o1");

    expect(await forgetGonePersonHistory(ctx, "gone@customer.test", { db })).toEqual({ events: 2, agentActions: 1 });
    expect(held(db, TENANT_ID, gone)).toBe(0);
    expect(await forgetGonePersonHistory(ctx, "kept@customer.test", { db })).toEqual({ events: 0, agentActions: 0 });
    expect(held(db, TENANT_ID, kept)).toBe(3);
    expect(await forgetGonePersonHistory(ctx, null, { db })).toBeNull();
    expect(held(db, "ten_other", gone)).toBe(3);
  });

  it("takes the messages the team recorded to a person whose record is gone, and leaves another's and another brand's", async () => {
    const db = new FakeFirestore();
    const gone = person("gone@customer.test");
    const kept = person("kept@customer.test");
    db.seed("contacts", kept, { tenantId: TENANT_ID, email: "kept@customer.test" });
    const message = (tenantId: string, personId: string) => ({ tenantId, personId, direction: "out", channel: "email", subject: "", body: "", privacyLine: null, offered: null, drafted: false, edited: null, docId: null, n: null, source: "i_sent_it", at: AT, by: "usr_1" });
    db.seed("person_messages", "pm_gone1", message(TENANT_ID, gone));
    db.seed("person_messages", "pm_kept1", message(TENANT_ID, kept));
    db.seed("person_messages", "pm_other1", message("ten_other", gone));

    await forgetGonePersonHistory(ctx, "gone@customer.test", { db });
    await forgetGonePersonHistory(ctx, "kept@customer.test", { db });
    expect(db.dump("person_messages").map((m) => `${m.tenantId}:${m.personId === gone ? "gone" : "kept"}`).sort()).toEqual([`${TENANT_ID}:kept`, "ten_other:gone"]);
  });

  it("takes the gone person's id off each data room item's Papermark check, whatever any switch says, and keeps one still there", async () => {
    const db = new FakeFirestore();
    const gone = person("gone@customer.test");
    const kept = person("kept@customer.test");
    db.seed("contacts", kept, { tenantId: TENANT_ID, email: "kept@customer.test" });
    const LINK = "https://papermark.com/view/lnk_deck";
    const views = { at: AT, link: LINK, state: "ok", views: 3, viewers: 2, seconds: null, people: [gone, kept].map((p) => ({ person: p, at: AT, seconds: null })), others: 0, withPeople: true };
    const room = { tenantId: TENANT_ID, kind: "room", kit: "investor", items: { s_key_numbers: { link: LINK, where: "papermark", at: AT, views } }, custom: [], updatedAt: AT };
    db.seed("raise_docs", roomDocId(TENANT_ID), room);
    db.seed("raise_docs", roomDocId("ten_other"), { ...room, tenantId: "ten_other" });
    await forgetGonePersonHistory(ctx, "gone@customer.test", { db });
    await forgetGonePersonHistory(ctx, "kept@customer.test", { db });
    const after = JSON.stringify(db.raw("raise_docs", roomDocId(TENANT_ID)));
    expect(after).not.toContain(gone);
    expect(after).toContain(kept);
    expect(JSON.stringify(db.raw("raise_docs", roomDocId("ten_other")))).toContain(gone);
  });

  it("takes the gone person's data room link, questions and place on the off list, whatever any switch says, and leaves another's and another brand's", async () => {
    const db = new FakeFirestore();
    const gone = person("gone@customer.test");
    const kept = person("kept@customer.test");
    db.seed("contacts", kept, { tenantId: TENANT_ID, email: "kept@customer.test" });
    for (const [c, id] of [[ctx, gone], [ctx, kept], [OTHER, gone]] as const) {
      const made = await makeRoomLink(c, id, { fresh: false }, { db });
      if (!made.ok) throw new Error(made.error);
      await setPersonChat(c, id, false, { db });
      await saveRoomQuestion(c, { roomLinkId: roomLinkIdOf(made.link.token), personId: id, question: "q", reply: "r", outcome: "handed_off", sources: [], trick: false }, { db });
    }
    await forgetGonePersonHistory(ctx, "gone@customer.test", { db });
    await forgetGonePersonHistory(ctx, "kept@customer.test", { db });
    const left = JSON.stringify([db.raw("raise_docs", roomDocId(TENANT_ID)), db.dump("room_links").filter((r) => r.tenantId === TENANT_ID), db.dump("room_questions").filter((r) => r.tenantId === TENANT_ID)]);
    expect(left).not.toContain(gone);
    expect(Object.keys(await readRoomLinks(ctx, db))).toEqual([kept]);
    expect(Object.keys(await readRoomLinks(OTHER, db))).toEqual([gone]);
    expect(db.dump("room_questions").map((q) => `${q.tenantId}:${q.personId === gone ? "gone" : "kept"}`).sort()).toEqual([`${TENANT_ID}:kept`, "ten_other:gone"].sort());
  });

  it("tries their data room link once more when it fails, since a retry can't find someone left behind", async () => {
    const db = new FakeFirestore();
    const gone = person("gone@customer.test");
    const made = await makeRoomLink(ctx, gone, { fresh: false }, { db });
    if (!made.ok) throw new Error(made.error);
    const real = db.collection.bind(db);
    let failed = false;
    db.collection = ((name: string) => {
      if (name === "room_links" && !failed) {
        failed = true;
        throw new Error("UNAVAILABLE");
      }
      return real(name);
    }) as typeof db.collection;
    await forgetGonePersonHistory(ctx, "gone@customer.test", { db });
    expect(failed).toBe(true);
    expect(db.dump("room_links")).toEqual([]);
    expect(await readRoomLinks(ctx, db)).toEqual({});
  });

  it("runs every step when one throws, then throws the first error: the room's checks after a history step fails, the history after the list entries fail", async () => {
    const LINK = "https://papermark.com/view/lnk_deck";
    const seeded = async () => {
      const db = new FakeFirestore();
      const gone = person("gone@customer.test");
      await rowsAbout(db, ctx, gone, "g1");
      const views = { at: AT, link: LINK, state: "ok", views: 3, viewers: 2, seconds: null, people: [{ person: gone, at: AT, seconds: null }], others: 0, withPeople: true };
      db.seed("raise_docs", roomDocId(TENANT_ID), { tenantId: TENANT_ID, kind: "room", kit: "investor", items: { s_key_numbers: { link: LINK, where: "papermark", at: AT, views } }, custom: [], updatedAt: AT });
      return { db, gone };
    };
    // The history step fails: the room's checks still lose them, and the error still comes out.
    const a = await seeded();
    turnDown(a.db, ["ontology_events"]);
    await expect(forgetGonePersonHistory(ctx, "gone@customer.test", { db: a.db })).rejects.toThrow("UNAVAILABLE: ontology_events");
    expect(JSON.stringify(a.db.raw("raise_docs", roomDocId(TENANT_ID)))).not.toContain(a.gone);
    // The list entries fail: their history and the room's checks still go, and the first error comes out.
    const b = await seeded();
    turnDown(b.db, ["list_entries"]);
    await expect(forgetGonePersonHistory(ctx, "gone@customer.test", { db: b.db })).rejects.toThrow("UNAVAILABLE: list_entries");
    expect(held(b.db, TENANT_ID, b.gone)).toBe(0);
    expect(JSON.stringify(b.db.raw("raise_docs", roomDocId(TENANT_ID)))).not.toContain(b.gone);
  });

  it("keeps the history of someone added by hand when their last product user goes", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const added = person("sam@customer.test");
    const productOnly = person("bea@customer.test");
    const record = (key: string, extra: Record<string, unknown> = {}) => ({
      tenantId: TENANT_ID,
      contactKey: key,
      email: key,
      status: "active",
      consentStatus: "none",
      campaigns: [],
      campaignIds: [],
      enrichment: { status: "none" },
      products: [],
      memberOf: ["all"],
      ...extra,
    });
    db.seed("contacts", added, record("sam@customer.test", { addedBy: { kind: "member", id: "usr_1", at: AT, via: "form" }, memberOf: ["added:hand", "all"] }));
    db.seed("contacts", productOnly, record("bea@customer.test"));
    await rowsAbout(db, ctx, added, "s1");
    await rowsAbout(db, ctx, productOnly, "b1");

    // Neither has a product user any more: only being added by hand keeps Sam a person.
    expect(await forgetGonePersonHistory(ctx, "sam@customer.test", { db })).toEqual({ events: 0, agentActions: 0 });
    expect(held(db, TENANT_ID, added)).toBe(3);
    expect(await forgetGonePersonHistory(ctx, "bea@customer.test", { db })).toEqual({ events: 2, agentActions: 1 });
    expect(held(db, TENANT_ID, productOnly)).toBe(0);
  });
});

describe("eraseHistory by record", () => {
  it("removes the actions about a company, their agent rows and the company's events, and nothing else", async () => {
    const db = new FakeFirestore();
    const company = { type: "company" as const, id: "co_1" };
    const companyEvent = fieldChangedEvent({ subject: company, personId: null, fieldId: "size", object: "company", before: 1, after: 2, source: "editor", actor: MEMBER, at: AT, nonce: () => "c1" });
    const otherCompany = fieldChangedEvent({ subject: { type: "company", id: "co_2" }, personId: null, fieldId: "size", object: "company", before: 1, after: 2, source: "editor", actor: MEMBER, at: AT, nonce: () => "c2" });
    await appendEvents(ctx, [companyEvent, otherCompany], { db });
    const { action } = await proposeAgentAction(
      ctx,
      {
        dedupeKey: agentDedupeKey("company_fields.suggest", "co_1"),
        agent: "vizzy",
        action: "company_fields.suggest",
        target: company,
        personId: null,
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
    await transitionAgentAction(ctx, action.id, { to: "declined", reason: "dismissed", by: MEMBER, at: "2026-09-22T08:00:00.000Z" }, { db });
    const ada = person("ada@customer.test");
    await rowsAbout(db, ctx, ada, "a1");

    expect(await eraseHistory(ctx, { recordKey: "company:co_1" }, { db })).toEqual({ events: 3, agentActions: 1 });
    expect(db.raw("agent_actions", action.id)).toBeUndefined();
    expect(db.dump("ontology_events").filter((r) => r.agentActionId === action.id || r.subjectKey === "company:co_1")).toEqual([]);
    expect(db.dump("ontology_events").filter((r) => r.subjectKey === "company:co_2")).toHaveLength(1);
    expect(held(db, TENANT_ID, ada)).toBe(3);
  });
});

describe("eraseProductUser", () => {
  it("with every switch off: removes rows naming the product user and its pu: person, and keeps the person's own", async () => {
    stubSwitches("false", "false");
    const db = new FakeFirestore();
    seedWorld(db);
    await patchUser(ctx, connectionOf(db), "ada", { email: "ada@customer.test" }, { db, nowMs: T0 });
    const puId = productUserDocId(CONNECTION_ID, "ada");
    const ada = person("ada@customer.test");
    // Ada is a person through a waitlist sign-up, so her record stays after the product erase.
    db.seed("contacts", ada, { tenantId: TENANT_ID, email: "ada@customer.test", campaigns: [{ campaignId: "camp1", signupId: "sig_1" }] });
    await rowsAbout(db, ctx, ada, "about_her_product", puId);
    await rowsAbout(db, ctx, ada, "about_her", undefined);
    await rowsAbout(db, ctx, productUserPersonId(TENANT_ID, puId), "before_her_address");
    await rowsAbout(db, OTHER, productUserPersonId(TENANT_ID, puId), "theirs", puId);

    expect(await eraseProductUser(ctx, CONNECTION_ID, puId, db, T0 + 1000)).toBe(true);
    expect(db.dump("ontology_events").filter((r) => r.tenantId === TENANT_ID && r.productUserId === puId)).toEqual([]);
    expect(held(db, TENANT_ID, productUserPersonId(TENANT_ID, puId))).toBe(0);
    // Her own rows stay with her: both suggestions with their rows, and the change that named no product.
    expect(held(db, TENANT_ID, ada)).toBe(5);
    expect(held(db, "ten_other", productUserPersonId(TENANT_ID, puId))).toBe(3);
  });

  it("removes the person's rows when their record went with their last product user", async () => {
    stubSwitches("true", "false");
    const db = new FakeFirestore();
    seedWorld(db);
    await patchUser(ctx, connectionOf(db), "bea", { email: "bea@customer.test" }, { db, nowMs: T0 });
    const bea = person("bea@customer.test");
    expect(db.raw("contacts", bea)).toBeDefined();
    await rowsAbout(db, ctx, bea, "b1");
    expect(await eraseProductUser(ctx, CONNECTION_ID, productUserDocId(CONNECTION_ID, "bea"), db, T0 + 1000)).toBe(true);
    expect(db.raw("contacts", bea)).toBeUndefined();
    expect(held(db, TENANT_ID, bea)).toBe(0);
  });

  it("removes the person's rows when the sync fails at the erase and their record only goes at the sweep", async () => {
    stubSwitches("true", "false");
    const db = new FakeFirestore();
    seedWorld(db);
    await patchUser(ctx, connectionOf(db), "bea", { email: "bea@customer.test" }, { db, nowMs: T0 });
    const bea = person("bea@customer.test");
    await rowsAbout(db, ctx, bea, "b1");
    const open = db.collection.bind(db);
    let outage = true;
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "signups" && outage) {
        outage = false;
        throw new Error("unavailable");
      }
      return open(name);
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await eraseProductUser(ctx, CONNECTION_ID, productUserDocId(CONNECTION_ID, "bea"), db, T0 + 1000)).toBe(true);
    // The sync failed, so the record waits for the sweep; their history is gone already.
    expect(db.raw("contacts", bea)).toMatchObject({ needsSync: true });
    expect(held(db, TENANT_ID, bea)).toBe(0);
    expect((await syncPerson(ctx, "bea@customer.test", { db, nowMs: T0 + 2000 })).outcome).toBe("deleted");
    expect(held(db, TENANT_ID, bea)).toBe(0);
  });

  it("removes the person's rows when person links are off at the erase and the record goes later", async () => {
    stubSwitches("true", "false");
    const db = new FakeFirestore();
    seedWorld(db);
    await patchUser(ctx, connectionOf(db), "bea", { email: "bea@customer.test" }, { db, nowMs: T0 });
    const bea = person("bea@customer.test");
    await rowsAbout(db, ctx, bea, "b1");
    stubSwitches("false", "false");
    expect(await eraseProductUser(ctx, CONNECTION_ID, productUserDocId(CONNECTION_ID, "bea"), db, T0 + 1000)).toBe(true);
    expect(db.raw("contacts", bea)).toBeDefined();
    expect(held(db, TENANT_ID, bea)).toBe(0);
    stubSwitches("true", "false");
    expect((await syncPerson(ctx, "bea@customer.test", { db, nowMs: T0 + 2000 })).outcome).toBe("deleted");
    expect(held(db, TENANT_ID, bea)).toBe(0);
  });

  it("keeps the person's rows while another product user still has the address, with or without a record", async () => {
    stubSwitches("false", "false");
    const db = new FakeFirestore();
    seedWorld(db);
    await patchUser(ctx, connectionOf(db), "bea", { email: "bea@customer.test" }, { db, nowMs: T0 });
    await patchUser(ctx, connectionOf(db), "bea_work", { email: "bea@customer.test" }, { db, nowMs: T0 });
    const bea = person("bea@customer.test");
    expect(db.raw("contacts", bea)).toBeUndefined();
    await rowsAbout(db, ctx, bea, "b1");
    expect(await eraseProductUser(ctx, CONNECTION_ID, productUserDocId(CONNECTION_ID, "bea"), db, T0 + 1000)).toBe(true);
    expect(held(db, TENANT_ID, bea)).toBe(3);
  });

  it("after a merge with ONTOLOGY_PERSON_IDS_ENABLED off: reaches the pu: person's rows from the product user", async () => {
    stubSwitches("true", "true");
    const db = new FakeFirestore();
    seedWorld(db);
    const signup = { tenantId: TENANT_ID, campaignId: "camp1", email: "cal@customer.test", status: "verified_active", verified: true, createdAt: AT } as unknown as Signup;
    db.seed("signups", "sig_cal", signup);
    await recordSignupContact(ctx, {} as Campaign, { ...signup, id: "sig_cal" }, db);
    await patchUser(ctx, connectionOf(db), "anon", {}, { db, nowMs: T0 });
    const puId = productUserDocId(CONNECTION_ID, "anon");
    const puPerson = productUserPersonId(TENANT_ID, puId);
    expect(db.raw("contacts", puPerson)).toBeDefined();
    // Rows about the pu: person carry only its person id, no product user.
    await rowsAbout(db, ctx, puPerson, "pu_rows");
    await patchUser(ctx, connectionOf(db), "anon", { email: "cal@customer.test" }, { db, nowMs: T0 + 1000 });
    expect(db.raw("contacts", puPerson)).toBeUndefined();
    expect(held(db, TENANT_ID, puPerson)).toBe(3);

    expect(await eraseProductUser(ctx, CONNECTION_ID, puId, db, T0 + 2000)).toBe(true);
    expect(held(db, TENANT_ID, puPerson)).toBe(0);
  });
});

describe("people a product user left behind, kept for their field values", () => {
  /** Person links, the one view and the person ids on, as fields need. */
  function fieldsOn() {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "true");
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "true");
  }
  const withValue = (db: FakeFirestore, id: string) => db.seed("contacts", id, { ...db.raw("contacts", id), fields: { fld_000000000001: "opt_00000001" } });

  it("go with their history when the product user is erased: their pu: person after a merge", async () => {
    fieldsOn();
    const db = new FakeFirestore();
    seedWorld(db);
    await patchUser(ctx, connectionOf(db), "anon", {}, { db, nowMs: T0 });
    const puId = productUserDocId(CONNECTION_ID, "anon");
    const puPerson = productUserPersonId(TENANT_ID, puId);
    withValue(db, puPerson);
    await patchUser(ctx, connectionOf(db), "anon", { email: "dee@customer.test" }, { db, nowMs: T0 + 1000 });
    // Kept for the value the team set, out of Everyone.
    expect(db.raw("contacts", puPerson)).toMatchObject({ status: "deleted", memberOf: [] });
    expect(await eraseProductUser(ctx, CONNECTION_ID, puId, db, T0 + 2000)).toBe(true);
    expect(db.raw("contacts", puPerson)).toBeUndefined();
    expect(db.raw("contacts", person("dee@customer.test"))).toBeUndefined();
  });

  it("go when the product's own erase arrives: the person for an address they had before", async () => {
    fieldsOn();
    const db = new FakeFirestore();
    seedWorld(db);
    await patchUser(ctx, connectionOf(db), "eve", { email: "eve@customer.test" }, { db, nowMs: T0 });
    const before = person("eve@customer.test");
    withValue(db, before);
    await rowsAbout(db, ctx, before, "about_eve");
    await patchUser(ctx, connectionOf(db), "eve", { email: "eve.new@customer.test" }, { db, nowMs: T0 + 1000 });
    expect(db.raw("contacts", before)).toMatchObject({ status: "deleted", memberOf: [] });
    expect(db.dump("person_moves").filter((m) => m.fromPersonId === before)).toHaveLength(1);
    await deleteUser(ctx, connectionOf(db), "eve", { db, nowMs: T0 + 2000 });
    expect(db.raw("contacts", before)).toBeUndefined();
    expect(held(db, TENANT_ID, before)).toBe(0);
  });

  it("still go when the erase of the product user's own person throws, on both routes, and the error still comes out", async () => {
    fieldsOn();
    // The product's own erase: Eve's person now can't come off the room, the one she had before still goes.
    const db = new FakeFirestore();
    seedWorld(db);
    await patchUser(ctx, connectionOf(db), "eve", { email: "eve@customer.test" }, { db, nowMs: T0 });
    const before = person("eve@customer.test");
    withValue(db, before);
    await rowsAbout(db, ctx, before, "about_eve");
    await patchUser(ctx, connectionOf(db), "eve", { email: "eve.new@customer.test" }, { db, nowMs: T0 + 1000 });
    db.seed("raise_docs", roomDocId(TENANT_ID), roomNaming(person("eve.new@customer.test")));
    await expect(deleteUser(ctx, connectionOf(db), "eve", { db, nowMs: T0 + 2000 })).rejects.toBeInstanceOf(RoomNamesErasedPerson);
    expect(db.raw("contacts", before)).toBeUndefined();
    expect(held(db, TENANT_ID, before)).toBe(0);
    // The operator's erase: Dee's person can't come off the room, the pu: person left behind still goes.
    const db2 = new FakeFirestore();
    seedWorld(db2);
    await patchUser(ctx, connectionOf(db2), "anon", {}, { db: db2, nowMs: T0 });
    const puId = productUserDocId(CONNECTION_ID, "anon");
    const puPerson = productUserPersonId(TENANT_ID, puId);
    withValue(db2, puPerson);
    await patchUser(ctx, connectionOf(db2), "anon", { email: "dee@customer.test" }, { db: db2, nowMs: T0 + 1000 });
    expect(db2.raw("contacts", puPerson)).toMatchObject({ status: "deleted" });
    db2.seed("raise_docs", roomDocId(TENANT_ID), roomNaming(person("dee@customer.test")));
    await expect(eraseProductUser(ctx, CONNECTION_ID, puId, db2, T0 + 2000)).rejects.toBeInstanceOf(RoomNamesErasedPerson);
    expect(db2.raw("contacts", puPerson)).toBeUndefined();
  });

  it("stay while something else keeps them: an earlier address with its own sign-up", async () => {
    fieldsOn();
    const db = new FakeFirestore();
    seedWorld(db);
    const signup = { tenantId: TENANT_ID, campaignId: "camp1", email: "fay@customer.test", status: "verified_active", verified: true, createdAt: AT } as unknown as Signup;
    db.seed("signups", "sig_fay", signup);
    await recordSignupContact(ctx, {} as Campaign, { ...signup, id: "sig_fay" }, db);
    await patchUser(ctx, connectionOf(db), "fay", { email: "fay@customer.test" }, { db, nowMs: T0 });
    const before = person("fay@customer.test");
    withValue(db, before);
    await patchUser(ctx, connectionOf(db), "fay", { email: "fay.new@customer.test" }, { db, nowMs: T0 + 1000 });
    expect(await eraseProductUser(ctx, CONNECTION_ID, productUserDocId(CONNECTION_ID, "fay"), db, T0 + 2000)).toBe(true);
    expect(db.raw("contacts", before)).toMatchObject({ memberOf: expect.arrayContaining(["all"]), fields: { fld_000000000001: "opt_00000001" } });
  });
});
