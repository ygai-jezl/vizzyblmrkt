import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { readFieldList, saveFieldListChange } from "@/lib/audience/fieldList";
import { setFieldValues } from "@/lib/audience/fields";
import { agentRaiseDocs, deckForAgent } from "@/lib/raise/docs/agentApi";
import { createRaiseDoc, deleteRaiseDoc, readRaiseDoc, saveRaiseVersion } from "@/lib/raise/docs/store";
import { preSeedSlides, weeksOf, NOW } from "@/lib/raise/docs/testing/fixtures";
import { agentRaisePipeline } from "@/lib/raise/pipeline/agentApi";
import { boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { carryLookResults } from "@/components/admin/raise-deck/lookCarry";
import { exportWholePerson } from "@/lib/audience/personExport";
import type { DeckView } from "@/lib/raise/docs/adminApi";
import { deckSentValue } from "./deckSent";
import { callLooks, readLookResults } from "./lookResults";
import { sentRequest } from "./sent";
import { reasonsOn } from "./testing/env";

/** Which looks land, the review's fixes: first sends, what isn't counted, the calls and the reads. Made-up people at example.test. */

const ON = ["RAISE_DECK_LOOKS_ENABLED", "RAISE_LOOK_RESULTS_ENABLED", "VIZZY_RAISE_ENABLED"];
const metrics = { now: () => NOW, weekly: async () => weeksOf(Array(12).fill(2)), launches: async () => null };
let db: FakeFirestore;
let w: BoardWorld;
let main: string;

beforeEach(async () => {
  db = new FakeFirestore();
  reasonsOn(ON);
  w = await boardWorld(db);
  const made = await createRaiseDoc(w.ctx, { audience: "investor", stage: "seed", title: "Acme seed deck", slides: preSeedSlides(), sources: [], outline: "investor_seed", by: "vizzy", note: "First.", look: "clean" }, { db });
  if (!made.ok) throw new Error(made.error);
  main = made.value.id;
  const doc = (await readRaiseDoc(w.ctx, main, { db }))!;
  const v2 = await saveRaiseVersion(w.ctx, main, { baseVersion: 1, slides: doc.current.slides, note: "Look changed to Bold.", by: "u_admin", keepAi: true, look: "bold" }, { db });
  if (!v2.ok) throw new Error(v2.error);
});
afterEach(() => vi.unstubAllEnvs());

const by = (r: { rows: Array<{ key: string; sent: number; meetings: number }> }) => Object.fromEntries(r.rows.map((row) => [row.key, row]));

describe("each investor counts under the deck that opened the door", () => {
  it("keeps the first send when a later version goes to people already at a first meeting", async () => {
    const deps = { db, now: () => NOW, loadTenant: async () => null };
    const people: string[] = [];
    for (let i = 0; i < 8; i += 1) people.push(await w.add({ email: `p${i}@fund.example.test` }));
    for (const id of people) expect((await sentRequest(w.ctx, { personId: id, docId: main, n: 1 }, deps)).status).toBe(200);
    for (const id of people) await setFieldValues(w.ctx, { object: "person", recordId: id, changes: { [w.ids.stage]: w.stage("first_meeting") }, by: { type: "member", id: "u_admin" }, source: "editor" }, { db });
    // The updated Bold version, sent to the same eight as a follow up.
    for (const id of people) expect((await sentRequest(w.ctx, { personId: id, docId: main, n: 2 }, deps)).status).toBe(200);
    const r = (await readLookResults(w.ctx, { db }))!;
    expect(by(r).clean).toMatchObject({ sent: 8, meetings: 8 });
    expect(by(r).bold).toMatchObject({ sent: 0, meetings: 0 });
    expect(r.beforeFirstSent).toBe(0);
  });

  it("counts someone sent before first sends were kept under their Deck sent, and says how many", async () => {
    await w.add({ email: "old@fund.example.test", stage: "replied", deckSent: deckSentValue({ title: "Acme seed deck", n: 2, lookLabel: "Bold", docId: main }) });
    const r = (await readLookResults(w.ctx, { db }))!;
    expect(by(r).bold).toMatchObject({ sent: 1 });
    expect(r.beforeFirstSent).toBe(1);
  });
});

describe("I sent it keeps the first send", () => {
  it("writes it once while the switch is on, and never with it off", async () => {
    const deps = { db, now: () => NOW, loadTenant: async () => null };
    const on = await w.add({ email: "on@fund.example.test" });
    await sentRequest(w.ctx, { personId: on, docId: main, n: 1 }, deps);
    await sentRequest(w.ctx, { personId: on, docId: main, n: 2 }, deps);
    expect(db.raw("contacts", on)!.raiseFirstSent).toMatchObject({ docId: main, n: 1 });
    vi.stubEnv("RAISE_LOOK_RESULTS_ENABLED", "false");
    const off = await w.add({ email: "off@fund.example.test" });
    expect((await sentRequest(w.ctx, { personId: off, docId: main, n: 1 }, deps)).status).toBe(200);
    expect(db.raw("contacts", off)!.raiseFirstSent).toBeUndefined();
  });

  it("is in the person's data export, as personal data about them", async () => {
    const deps = { db, now: () => NOW, loadTenant: async () => null };
    const id = await w.add({ email: "export@fund.example.test" });
    await sentRequest(w.ctx, { personId: id, docId: main, n: 1 }, deps);
    const r = await exportWholePerson(w.ctx, id, { db });
    expect(r.found && (r.document.person as Record<string, unknown>).raiseFirstSent).toEqual({ docId: main, n: 1, at: NOW.toISOString() });
  });
});

describe("what isn't counted is said", () => {
  it("counts a Deck sent typed by hand, one naming a deleted deck, and a deck that couldn't be read apart", async () => {
    const gone = await createRaiseDoc(w.ctx, { audience: "investor", stage: "seed", title: "Old deck", slides: preSeedSlides(), sources: [], outline: "investor_seed", by: "vizzy", note: "First.", look: "clean" }, { db });
    if (!gone.ok) throw new Error(gone.error);
    await w.add({ email: "a@fund.example.test", stage: "contacted", deckSent: "our seed deck, the new one" });
    await w.add({ email: "b@fund.example.test", stage: "contacted", deckSent: deckSentValue({ title: "Old deck", n: 1, lookLabel: "Clean", docId: gone.value.id }) });
    await w.add({ email: "c@fund.example.test", stage: "contacted", deckSent: deckSentValue({ title: "Acme seed deck", n: 1, lookLabel: "Clean", docId: main }) });
    expect(await deleteRaiseDoc(w.ctx, gone.value.id, { db })).toBe(true);
    const r = (await readLookResults(w.ctx, { db }))!;
    expect({ counted: r.counted, handTyped: r.handTyped, gone: r.gone, unreadable: r.unreadable }).toEqual({ counted: 1, handTyped: 1, gone: 1, unreadable: 0 });
    const failing = (await readLookResults(w.ctx, { db, readDeck: async () => Promise.reject(new Error("down")) }))!;
    expect({ counted: failing.counted, unreadable: failing.unreadable }).toEqual({ counted: 0, unreadable: 1 });
  });

  it("says Set up for raising is needed when the board has no Deck sent", async () => {
    const list = await readFieldList(w.ctx, "person", db);
    const deckSent = list.items.find((f) => (f as { preset?: string }).preset === "raise.deck_sent")!;
    expect((await saveFieldListChange(w.ctx, "person", { baseRev: list.rev, change: { op: "archive", key: deckSent.key }, by: { type: "member", id: "u_admin" } }, db)).ok).toBe(true);
    expect(await readLookResults(w.ctx, { db })).toMatchObject({ setUp: false, rows: [] });
  });

  it("calls a stage of exactly the cap not capped, and one more capped", async () => {
    for (let i = 0; i < 2; i += 1) await w.add({ email: `q${i}@fund.example.test`, stage: "contacted", deckSent: deckSentValue({ title: "Acme seed deck", n: 1, lookLabel: "Clean", docId: main }) });
    expect((await readLookResults(w.ctx, { db }, { cap: 2 }))!.capped).toBe(false);
    await w.add({ email: "q2@fund.example.test", stage: "contacted" });
    expect((await readLookResults(w.ctx, { db }, { cap: 2 }))!.capped).toBe(true);
  });
});

describe("the calls", () => {
  const t = (key: string, sent: number, meetings: number) => ({ key, label: key[0]!.toUpperCase() + key.slice(1), sent, replied: meetings, meetings, passed: 0, reasons: [] });

  it("calls a look whose range is wholly below another's behind it, even when no look beats all", () => {
    const rows = callLooks([t("clean", 30, 2), t("bold", 30, 25), t("dark", 12, 9)]);
    expect(rows.map((r) => r.call)).toEqual([{ kind: "behind", than: "bold" }, { kind: "same" }, { kind: "same" }]);
  });
});

describe("reads", () => {
  it("counts for get_raise_doc only, never when another path shows the deck", async () => {
    const doc = (await readRaiseDoc(w.ctx, main, { db }))!;
    expect((await deckForAgent(w.ctx, doc, { db, metrics })).doc).not.toHaveProperty("lookResults");
    expect(((await agentRaiseDocs(w.ctx, main, { db, metrics })).body as { doc: Record<string, unknown> }).doc).toHaveProperty("lookResults");
  });

  it("reuses the board read for the board's looks block: no second field list or extra people reads", async () => {
    await w.add({ email: "c@fund.example.test", stage: "contacted", deckSent: deckSentValue({ title: "Acme seed deck", n: 1, lookLabel: "Clean", docId: main }) });
    const loadTenant = async () => ({ id: w.ctx.tenantId, timeZone: "Europe/London" }) as never;
    const ask = async () => {
      const lists = db.collectionCalls("record_field_lists");
      const people = db.collectionCalls("contacts");
      const body = (await agentRaisePipeline(w.ctx, { db, loadTenant, now: () => NOW })).body as { looks?: unknown };
      return { body, lists: db.collectionCalls("record_field_lists") - lists, people: db.collectionCalls("contacts") - people };
    };
    const on = await ask();
    vi.stubEnv("RAISE_LOOK_RESULTS_ENABLED", "false");
    const off = await ask();
    expect(on.body).toHaveProperty("looks");
    expect(on.lists).toBe(off.lists);
    expect(on.people).toBe(off.people);
  });
});

describe("the Look panel keeps its lines after a save", () => {
  it("carries each look's line over by key when the next view has none", () => {
    const look = (result?: string) => ({ key: "clean", label: "Clean", defaultKey: "clean", choices: [{ key: "clean", label: "Clean", line: "White slides.", offered: true, ...(result ? { result } : {}) }] });
    const prev = { look: look("Sent 3 times") } as unknown as DeckView;
    const next = { look: look() } as unknown as DeckView;
    expect(carryLookResults(prev, next).look!.choices[0]!.result).toBe("Sent 3 times");
    const fresh = { look: look("Sent 4 times") } as unknown as DeckView;
    expect(carryLookResults(prev, fresh).look!.choices[0]!.result).toBe("Sent 4 times");
    expect(carryLookResults(prev, { look: null } as unknown as DeckView).look).toBeNull();
  });
});
