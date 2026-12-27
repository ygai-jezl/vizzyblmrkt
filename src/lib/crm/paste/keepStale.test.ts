import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { recordHandConsent } from "@/lib/audience/addPerson";
import { linkedinKey, linkedinProfile } from "@/lib/audience/linkedin";
import { personIdOf } from "@/lib/audience/personSync";
import { ctx, seedWorld, T0, TENANT_ID } from "@/lib/lifecycle/testing/fixtures";
import { forTenant } from "@/lib/tenant";
import type { Contact } from "@/lib/types/contact";
import { addedLines, choicesToSend, initialChoices } from "@/components/admin/crm/pasteApi";
import { addPasteBatch } from "./apply";
import { readPaste } from "./batch";
import { keepAddedLines } from "./words";

// The external audience is out of scope for the erase below.
vi.mock("@/lib/mailchimp", () => ({ removeSignupFromAudience: vi.fn(async () => ({ ok: true })) }));

/**
 * Cards read before something changed, added after it (the final verify on the rebase): one
 * LinkedIn profile stays on one record, whatever order cards are added in, and the words after
 * Add say who was kept apart and what was left out. Made-up people at example.com only.
 */

const ON = { AUDIENCE_PERSON_LINKS_ENABLED: "true", AUDIENCE_ONE_VIEW_ENABLED: "true", ONTOLOGY_PERSON_IDS_ENABLED: "true", AUDIENCE_FIELDS_ENABLED: "true" };
const URL = "https://www.linkedin.com/in/kim-sample";
const kimLi = () => personIdOf(TENANT_ID, linkedinKey(linkedinProfile(URL)!));
const kimEmail = () => personIdOf(TENANT_ID, "kim@example.com");
const holders = (db: FakeFirestore) =>
  (db.dump("contacts") as unknown as Contact[])
    .filter((c) => c.linkedin === URL)
    .map((c) => c.contactKey)
    .sort();

beforeEach(() => {
  for (const [k, v] of Object.entries(ON)) vi.stubEnv(k, v);
});
afterEach(() => vi.unstubAllEnvs());

async function read(db: FakeFirestore, text: string, at: number) {
  const r = await readPaste(ctx, { text, source: "A test list", from: "box" }, { db, nowMs: at, fields: true, keepAll: true, meaning: false });
  if (!r.ok || r.outcome !== "ready") throw new Error(JSON.stringify(r));
  return r;
}
async function add(db: FakeFirestore, r: Awaited<ReturnType<typeof read>>, at: number) {
  const choices = choicesToSend(r.batch.keep!, initialChoices(r.batch.keep!));
  return addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: at, fields: true, choices });
}
/** Kim, kept by LinkedIn only. */
async function world() {
  const db = new FakeFirestore();
  seedWorld(db);
  if (!(await add(db, await read(db, `Name,LinkedIn\nKim Sample,${URL}`, T0), T0 + 1000)).ok) throw new Error("setup");
  return db;
}
const titleOf = async (db: FakeFirestore, personId: string) => {
  const fields = (await forTenant(ctx, db).contacts.getById(personId))?.fields ?? {};
  return Object.values(fields);
};

describe("a LinkedIn only row on a card read before a join", () => {
  it("fills the person the profile is on now, and never makes the LinkedIn only person again", async () => {
    const db = await world();
    const stale = await read(db, `Name,LinkedIn,Title\nKim Sample,${URL},Partner`, T0 + 2000);
    const join = await read(db, `Email,Name,LinkedIn\nkim@example.com,Kim Sample,${URL}`, T0 + 3000);
    expect(await add(db, join, T0 + 4000)).toMatchObject({ ok: true, keep: { joined: 1 } });

    const r = await add(db, stale, T0 + 5000);
    expect(r).toMatchObject({ ok: true, added: { people: 0 }, already: { people: 1 } });
    expect(holders(db)).toEqual(["kim@example.com"]);
    expect(await forTenant(ctx, db).contacts.getById(kimLi())).toBeNull();
    expect(await titleOf(db, kimEmail())).toContain("Partner");
  });

  it("still fills the LinkedIn only person while they are there", async () => {
    const db = await world();
    const r = await add(db, await read(db, `Name,LinkedIn,Title\nKim Sample,${URL},Partner`, T0 + 2000), T0 + 3000);
    expect(r).toMatchObject({ ok: true, added: { people: 0 } });
    expect(holders(db)).toEqual(["li:kim-sample"]);
    expect(await titleOf(db, kimLi())).toContain("Partner");
  });
});

describe("a join card read before the LinkedIn only person changed", () => {
  it("consent recorded since: kept apart, the profile stays on their record only, and the words say so", async () => {
    const db = await world();
    const join = await read(db, `Email,Name,LinkedIn\nkim@example.com,Kim Sample,${URL}`, T0 + 2000);
    await recordHandConsent(ctx, kimLi(), { how: "in_person", note: "Yes" }, { db, nowIso: new Date(T0 + 2500).toISOString() });
    const r = await add(db, join, T0 + 3000);
    expect(r).toMatchObject({ ok: true, added: { people: 1 }, keep: { joined: 0, keptApart: 1 } });
    expect(holders(db)).toEqual(["li:kim-sample"]);
    expect((await forTenant(ctx, db).contacts.getById(kimEmail()))?.linkedin ?? null).toBeNull();
    if (!r.ok) return;
    expect(addedLines(r)).toContain(keepAddedLines({ fieldsMade: 0, optionsAdded: 0, filled: { values: 0 }, joined: 0, keptApart: 1 })[0]);
  });

  it("erased since: nobody to join, so the row's profile goes on the person with the email", async () => {
    const db = await world();
    const join = await read(db, `Email,Name,LinkedIn\nkim@example.com,Kim Sample,${URL}`, T0 + 2000);
    const { processContactEraseJob } = await import("@/lib/crm/eraseWorker");
    await processContactEraseJob(ctx, { id: "erase_1", payload: { contactId: kimLi() } } as never, db);
    const r = await add(db, join, T0 + 3000);
    expect(r).toMatchObject({ ok: true, added: { people: 1 }, keep: { joined: 0, keptApart: 0 } });
    expect(holders(db)).toEqual(["kim@example.com"]);
  });
});

describe("a page by LinkedIn's own member id, which used to be kept in lower case", () => {
  const PAGE = "https://www.linkedin.com/in/ACoAABcDeFgHiJkLmNoPqRsTuVwXyZ012345678";
  const has = (db: FakeFirestore) => (db.dump("contacts") as unknown as Contact[]).filter((c) => c.linkedin?.toLowerCase() === PAGE.toLowerCase()).map((c) => c.contactKey);
  /** Someone holds it as it was kept before. */
  const holds = async (db: FakeFirestore, email: string, at: number) => {
    await add(db, await read(db, `Email\n${email}`, at), at + 100);
    await forTenant(ctx, db).contacts.update(personIdOf(TENANT_ID, email), { linkedin: PAGE.toLowerCase() });
  };

  it("finds them as a card is read", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    await holds(db, "kim@example.com", T0);
    const r = await read(db, `Email,LinkedIn\nlee@example.com,${PAGE}`, T0 + 1000);
    expect(r.batch.keep!.notes).toEqual([{ row: 2, note: "linkedin_elsewhere" }]);
  });

  it("finds them at Add, when they took it after the card was read", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const stale = await read(db, `Name,LinkedIn,Title\nKim Sample,${PAGE},Partner`, T0);
    await holds(db, "kim@example.com", T0 + 1000);
    expect(await add(db, stale, T0 + 2000)).toMatchObject({ ok: true, added: { people: 0 }, already: { people: 1 } });
    expect(has(db)).toEqual(["kim@example.com"]);
  });

  it("isn't given to a second person once the LinkedIn only person has gone", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    await add(db, await read(db, `Name,LinkedIn\nKim Sample,${PAGE}`, T0), T0 + 100);
    const join = await read(db, `Email,LinkedIn\nkim@example.com,${PAGE}`, T0 + 1000);
    await forTenant(ctx, db).contacts.delete(personIdOf(TENANT_ID, linkedinKey(linkedinProfile(PAGE)!)));
    await holds(db, "lee@example.com", T0 + 2000);
    await add(db, join, T0 + 3000);
    expect(has(db)).toEqual(["lee@example.com"]);
  });

  describe("written without its capitals", () => {
    const LOWER = PAGE.toLowerCase();
    const keys = (db: FakeFirestore) => (db.dump("contacts") as unknown as Contact[]).map((c) => c.contactKey).sort();
    const list = async (db: FakeFirestore, text: string, at: number) => add(db, await read(db, text, at), at + 100);

    it("is one person's on two rows of one list, and never on two records", async () => {
      const db = new FakeFirestore();
      seedWorld(db);
      const before = keys(db);
      await list(db, `Name,Email,LinkedIn\nKim Sample,kim@example.com,${PAGE}\nKim Sample,,${LOWER}`, T0);
      expect(keys(db)).toEqual([...before, "kim@example.com"].sort());
      await list(db, `Name,Email,LinkedIn\nLee Sample,lee@example.com,${PAGE}\nAna Sample,ana@example.com,${LOWER}`, T0 + 5000);
      expect(has(db)).toEqual(["kim@example.com"]);
    });

    it("finds who holds it with them, as a card is read and at Add", async () => {
      const db = new FakeFirestore();
      seedWorld(db);
      const stale = await read(db, `Name,LinkedIn,Title\nKim Sample,${LOWER},Partner`, T0);
      await list(db, `Name,Email,LinkedIn\nKim Sample,kim@example.com,${PAGE}`, T0 + 1000);
      const had = keys(db);
      expect(await add(db, stale, T0 + 3000)).toMatchObject({ ok: true, added: { people: 0 }, already: { people: 1 } });
      expect(keys(db)).toEqual(had);
      const again = await readPaste(ctx, { text: `Name,LinkedIn\nKim Sample,${LOWER}`, source: "A test list", from: "box" }, { db, nowMs: T0 + 5000, fields: true, keepAll: true, meaning: false });
      expect(again).toMatchObject({ ok: true, outcome: "nothing_to_add", skipped: [{ row: 2, reason: "in_people" }] });
      expect((await read(db, `Email,LinkedIn\nlee@example.com,${LOWER}`, T0 + 9000)).batch.keep!.notes).toEqual([{ row: 2, note: "linkedin_elsewhere" }]);
    });
  });
});

describe("the words after Add", () => {
  it("say who was kept apart and how many values were left out", () => {
    const lines = keepAddedLines({ fieldsMade: 0, optionsAdded: 0, filled: { values: 0 }, joined: 0, keptApart: 2, notKept: 3 });
    expect(lines).toEqual([
      "Kept 2 LinkedIn only people apart from the person with their email, as consent is recorded on them. Their LinkedIn stays on their own record.",
      "Left out 3 values: two columns disagreed, a value didn't fit its field, or a field had 50 options.",
    ]);
    const keep = { fieldsMade: 0, optionsAdded: 0, filled: { people: 0, companies: 0, values: 0 }, joined: 0, keptApart: 0, notKept: 3 };
    expect(addedLines({ added: { people: 1, companies: 0 }, already: { people: 0, companies: 0 }, fieldsNotSaved: 0, keep })).toContain(lines[1]);
  });
});

describe("messages the team recorded to the LinkedIn only person", () => {
  const AT = "2026-11-03T18:00:00.000Z";
  const message = (personId: string, at: string) => ({ tenantId: TENANT_ID, personId, direction: "out", channel: "linkedin", subject: "", body: "Hi Kim, a short note.", privacyLine: null, offered: null, drafted: false, edited: true, docId: null, n: null, source: "i_sent_it", at, by: "u_admin" });

  it("follow the join, stay whole when the email person was new with nothing on record, and go with that person's erase", async () => {
    const db = await world();
    db.seed("contacts", kimLi(), { ...(db.raw("contacts", kimLi()) as object), raiseMessages: { since: AT, complete: true } });
    db.seed("person_messages", "pm_kimli00000000000001", message(kimLi(), AT));
    expect(await add(db, await read(db, `Email,Name,LinkedIn\nkim@example.com,Kim Sample,${URL}`, T0 + 3000), T0 + 4000)).toMatchObject({ ok: true, keep: { joined: 1 } });
    expect(db.dump("person_messages").map((m) => m.personId)).toEqual([kimEmail()]);
    expect((await forTenant(ctx, db).contacts.getById(kimEmail()))?.raiseMessages).toEqual({ since: AT, complete: true });
    const { exportWholePerson } = await import("@/lib/audience/personExport");
    const out = await exportWholePerson(ctx, kimEmail(), { db });
    expect(out.found && (out.document.messages as unknown[]).length).toBe(1);
    const { processContactEraseJob } = await import("@/lib/crm/eraseWorker");
    await processContactEraseJob(ctx, { id: "erase_1", payload: { contactId: kimEmail() } } as never, db);
    expect(db.dump("person_messages")).toEqual([]);
  });

  it("make the email person's history not whole when the LinkedIn only person had an intro kept the old way, which comes along", async () => {
    const db = await world();
    const OLD = { channel: "linkedin", subject: "", body: "Hi Kim, an older note.", privacyLine: null, offered: null, drafted: false, edited: true, docId: null, n: null, at: "2026-10-01T09:00:00.000Z", by: "u_admin" };
    db.seed("contacts", kimLi(), { ...(db.raw("contacts", kimLi()) as object), raiseIntro: { draft: null, sent: [OLD] } });
    if (!(await add(db, await read(db, "Email,Name\nkim@example.com,Kim Sample", T0 + 2000), T0 + 2500)).ok) throw new Error("setup");
    db.seed("contacts", kimEmail(), { ...(db.raw("contacts", kimEmail()) as object), raiseMessages: { since: AT, complete: true } });
    db.seed("person_messages", "pm_kimem00000000000001", message(kimEmail(), AT));
    expect(await add(db, await read(db, `Email,Name,LinkedIn\nkim@example.com,Kim Sample,${URL}`, T0 + 3000), T0 + 4000)).toMatchObject({ ok: true, keep: { joined: 1 } });
    const kim = await forTenant(ctx, db).contacts.getById(kimEmail());
    expect(kim?.raiseMessages).toEqual({ since: AT, complete: false });
    expect(kim?.raiseIntro?.sent?.map((s) => s.body)).toEqual([OLD.body]);
  });

  it("are moved by the join itself, so an erase straight after leaves none behind", async () => {
    const db = await world();
    db.seed("contacts", kimLi(), { ...(db.raw("contacts", kimLi()) as object), raiseMessages: { since: AT, complete: true } });
    db.seed("person_messages", "pm_kimli00000000000001", message(kimLi(), AT));
    if (!(await add(db, await read(db, "Email,Name\nkim@example.com,Kim Sample", T0 + 2000), T0 + 2500)).ok) throw new Error("setup");
    const { joinIntoContact } = await import("@/lib/tenant");
    expect(await joinIntoContact(ctx, { from: kimLi(), to: kimEmail() }, { db })).toMatchObject({ outcome: "joined" });
    expect(db.dump("person_messages").map((m) => m.personId)).toEqual([kimEmail()]);
    const { processContactEraseJob } = await import("@/lib/crm/eraseWorker");
    await processContactEraseJob(ctx, { id: "erase_1", payload: { contactId: kimEmail() } } as never, db);
    expect(db.dump("person_messages")).toEqual([]);
  });

  it("all follow the join when there are more than the join and one sweep move", async () => {
    const db = await world();
    db.seed("contacts", kimLi(), { ...(db.raw("contacts", kimLi()) as object), raiseMessages: { since: AT, complete: true } });
    const { MESSAGES_MOVED_AT_ONCE } = await import("@/lib/tenant/personMessages");
    const many = MESSAGES_MOVED_AT_ONCE * 4 + 1;
    for (let i = 0; i < many; i += 1) db.seed("person_messages", `pm_kimli${String(i).padStart(13, "0")}`, message(kimLi(), AT));
    expect(await add(db, await read(db, `Email,Name,LinkedIn\nkim@example.com,Kim Sample,${URL}`, T0 + 3000), T0 + 4000)).toMatchObject({ ok: true, keep: { joined: 1 } });
    expect(db.dump("person_messages").filter((m) => m.personId !== kimEmail())).toEqual([]);
    expect(db.dump("person_messages")).toHaveLength(many);
  }, 60_000);

  it("keep a whole history whole only when both people's were, from the earlier start", async () => {
    const db = await world();
    const EARLIER = "2026-11-01T09:00:00.000Z";
    db.seed("contacts", kimLi(), { ...(db.raw("contacts", kimLi()) as object), raiseMessages: { since: EARLIER, complete: true } });
    db.seed("person_messages", "pm_kimli00000000000001", message(kimLi(), EARLIER));
    // Kim by email already, with a whole history of their own.
    if (!(await add(db, await read(db, "Email,Name\nkim@example.com,Kim Sample", T0 + 2000), T0 + 2500)).ok) throw new Error("setup");
    db.seed("contacts", kimEmail(), { ...(db.raw("contacts", kimEmail()) as object), raiseMessages: { since: AT, complete: true } });
    db.seed("person_messages", "pm_kimem00000000000001", message(kimEmail(), AT));
    expect(await add(db, await read(db, `Email,Name,LinkedIn\nkim@example.com,Kim Sample,${URL}`, T0 + 3000), T0 + 4000)).toMatchObject({ ok: true, keep: { joined: 1 } });
    expect(db.dump("person_messages").map((m) => m.personId)).toEqual([kimEmail(), kimEmail()]);
    expect((await forTenant(ctx, db).contacts.getById(kimEmail()))?.raiseMessages).toEqual({ since: EARLIER, complete: true });
  });
});
