import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { copyRaiseDoc, createRaiseDoc, readRaiseDoc, saveRaiseVersion } from "@/lib/raise/docs/store";
import { preSeedSlides } from "@/lib/raise/docs/testing/fixtures";
import { boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { deckSentValue } from "./deckSent";
import { callLooks, callWords, lookResultsFor, looksForVizzy, panelLine, readLookResults, tallyLooks, type LookPerson, type LookTally } from "./lookResults";
import { reasonsOn } from "./testing/env";

/** Which looks land (RAISE_LOOK_RESULTS_ENABLED): counted per look from Deck sent and the board. Made-up funds and people at example.test. */

const ON = ["RAISE_DECK_LOOKS_ENABLED", "RAISE_LOOK_RESULTS_ENABLED"];
let db: FakeFirestore;
beforeEach(() => {
  db = new FakeFirestore();
  reasonsOn(ON);
});
afterEach(() => vi.unstubAllEnvs());

const tally = (key: string, sent: number, meetings: number): LookTally => ({ key, label: key[0]!.toUpperCase() + key.slice(1), sent, replied: meetings, meetings, passed: 0, reasons: [] });

describe("the claim rule (decision 4)", () => {
  it("says too few to tell below 10 sent, and how many more to send", () => {
    const rows = callLooks([tally("clean", 9, 8), tally("bold", 0, 0)]);
    expect(rows.map((r) => r.call)).toEqual([{ kind: "too_few", need: 1 }, { kind: "not_sent" }]);
    expect(rows[0]!.range).toBeNull();
    expect(callWords(rows[0]!.call)).toBe("Too few to tell: 1 more to send");
  });

  it("has nothing to compare with while only one look reached 10", () => {
    const rows = callLooks([tally("clean", 10, 9), tally("bold", 9, 0)]);
    expect(rows.map((r) => r.call.kind)).toEqual(["alone", "too_few"]);
  });

  it("calls one better only when its range sits wholly above the other's, both past 10", () => {
    const rows = callLooks([tally("clean", 30, 2), tally("bold", 30, 25)]);
    expect(rows.map((r) => r.call)).toEqual([{ kind: "behind", than: "bold" }, { kind: "better" }]);
    expect(rows[1]!.range![0]).toBeGreaterThan(rows[0]!.range![1]);
    expect(callWords(rows[0]!.call)).toBe("Behind Bold");
  });

  it("says no difference yet when the ranges overlap, however the plain rates look", () => {
    const rows = callLooks([tally("clean", 12, 3), tally("bold", 10, 6)]);
    expect(rows[1]!.rate).toBeGreaterThan(rows[0]!.rate!);
    expect(rows.map((r) => r.call.kind)).toEqual(["same", "same"]);
  });

  it("calls none better when the top look still overlaps a third, and the one wholly below behind", () => {
    const rows = callLooks([tally("clean", 30, 2), tally("bold", 30, 25), tally("dark", 12, 9)]);
    expect(rows.map((r) => r.call.kind)).toEqual(["behind", "same", "same"]);
  });
});

describe("counting per look", () => {
  const versions = new Map([
    ["rd_mainmainmain", new Map([[1, "clean"], [2, "bold"]])],
    ["rd_copycopycopy", new Map([[1, "dark"]])],
  ]);
  const reasons = [{ optionId: "o_crowded", label: "Crowded market", key: "crowded", area: "market" as const, archived: false }];
  const sent = (docId: string, n: number, label = "Clean") => deckSentValue({ title: "Acme seed deck", n, lookLabel: label, docId });
  const person = (deckSent: unknown, stagePreset: string | null, role: LookPerson["role"] = "active", reasonOptionId?: string): LookPerson => ({ deckSent, stagePreset, role, reasonOptionId });

  it("reads the look from the version Deck sent names, never its label, and a fund copy under its own look", () => {
    const { tallies, counted, handTyped, gone } = tallyLooks(
      [
        person(sent("rd_mainmainmain", 1), "contacted"),
        // The label says Clean, but version 2 was drawn in Bold.
        person(sent("rd_mainmainmain", 2, "Clean"), "first_meeting"),
        person(sent("rd_mainmainmain", 2), "replied"),
        person(sent("rd_copycopycopy", 1, "Clean"), "passed", "passed", "o_crowded"),
        // Typed by hand, and a version that is gone: neither counts.
        person("Acme seed deck, the new one", "replied"),
        person(sent("rd_mainmainmain", 7), "replied"),
        person(sent("rd_gonegonegone", 1), "replied"),
      ],
      versions,
      reasons,
    );
    const by = Object.fromEntries(tallies.map((t) => [t.key, t]));
    expect(by.clean).toMatchObject({ sent: 1, replied: 0, meetings: 0, passed: 0 });
    expect(by.bold).toMatchObject({ sent: 2, replied: 2, meetings: 1 });
    expect(by.dark).toMatchObject({ sent: 1, passed: 1, reasons: [{ reason: "crowded", label: "Crowded market", passes: 1 }] });
    expect(by.paper).toMatchObject({ sent: 0 });
    expect({ counted, handTyped, gone }).toEqual({ counted: 4, handTyped: 1, gone: 2 });
  });

  it("counts a team's own stage as sent only, and a loan board's decision and funds in", () => {
    const { tallies } = tallyLooks([person(sent("rd_mainmainmain", 1), null), person(sent("rd_mainmainmain", 1), "decision"), person(sent("rd_mainmainmain", 1), "funds_in", "won")], versions, []);
    expect(tallies.find((t) => t.key === "clean")).toMatchObject({ sent: 3, replied: 2, meetings: 1 });
  });

  it("writes each look's line for the Look panel", () => {
    const rows = callLooks([tally("clean", 14, 3), tally("bold", 0, 0)]);
    expect(panelLine(rows[0]!, "raising")).toBe("Sent 14 times · 3 first meetings · Nothing to compare with yet");
    expect(panelLine(rows[1]!, "raising")).toBe("Not sent yet");
    expect(panelLine(callLooks([tally("clean", 6, 1)])[0]!, "funding")).toBe("Sent 6 times · 1 funds in · Too few to tell: 4 more to send");
  });
});

async function seed(w: BoardWorld) {
  const made = await createRaiseDoc(w.ctx, { audience: "investor", stage: "seed", title: "Acme seed deck", slides: preSeedSlides(), sources: [], outline: "investor_seed", by: "vizzy", note: "First.", look: "clean" }, { db });
  if (!made.ok) throw new Error(made.error);
  const main = made.value.id;
  const doc = (await readRaiseDoc(w.ctx, main, { db }))!;
  const v2 = await saveRaiseVersion(w.ctx, main, { baseVersion: 1, slides: doc.current.slides, note: "Look changed to Bold.", by: "u_admin", keepAi: true, look: "bold" }, { db });
  if (!v2.ok) throw new Error(v2.error);
  const copy = await copyRaiseDoc(w.ctx, main, { fund: "Meadow Seed Fund", look: "dark", by: "u_admin" }, { db });
  if (!copy.ok) throw new Error(copy.error);
  const value = (docId: string, n: number) => deckSentValue({ title: "Acme seed deck", n, lookLabel: "Clean", docId });
  await w.add({ email: "ana@fund-a.example.test", first: "Ana", last: "Example", stage: "contacted", deckSent: value(main, 1) });
  await w.add({ email: "ben@fund-b.example.test", first: "Ben", last: "Example", stage: "first_meeting", deckSent: value(main, 2) });
  await w.add({ email: "cy@fund-c.example.test", first: "Cy", last: "Example", stage: "passed", reason: "crowded", deckSent: value(copy.value.id, 1) });
  await w.add({ email: "dee@fund-d.example.test", first: "Dee", last: "Example", stage: "replied", deckSent: "our seed deck" });
  return { main, copy: copy.value.id };
}

describe("readLookResults", () => {
  it("counts each look from the board and the decks, and names nobody", async () => {
    const w = await boardWorld(db);
    await seed(w);
    const r = (await readLookResults(w.ctx, { db }))!;
    expect(r).toMatchObject({ setUp: true, kind: "raising", counted: 3, handTyped: 1, gone: 0, unreadable: 0, capped: false, minSent: 10 });
    const by = Object.fromEntries(r.rows.map((row) => [row.key, row]));
    expect(by.clean).toMatchObject({ sent: 1, meetings: 0 });
    expect(by.bold).toMatchObject({ sent: 1, replied: 1, meetings: 1 });
    expect(by.dark).toMatchObject({ sent: 1, passed: 1 });
    const forVizzy = JSON.stringify(looksForVizzy(r));
    for (const s of ["Ana", "Ben", "Cy", "Dee", "example.test", "Meadow"]) expect(forVizzy).not.toContain(s);
    expect(looksForVizzy(r)!.looks.find((l) => l.look === "dark")).toMatchObject({ passed: 1, passReasons: [{ reason: "crowded", passes: 1 }], call: "too_few", needMore: 9 });
  });

  it("is null without a board", async () => {
    const w = await boardWorld(db);
    expect(await readLookResults({ ...w.ctx, tenantId: "ten_other" }, { db })).toBeNull();
  });
});

describe("lookResultsFor: the switch and the grant", () => {
  it("counts only with the switch on and the Raise kit", async () => {
    const w = await boardWorld(db);
    await seed(w);
    expect(await lookResultsFor(w.ctx, { db, granted: async () => true })).not.toBeNull();
    expect(await lookResultsFor(w.ctx, { db, granted: async () => false })).toBeNull();
    vi.stubEnv("RAISE_LOOK_RESULTS_ENABLED", "false");
    expect(await lookResultsFor(w.ctx, { db, granted: async () => true })).toBeNull();
    vi.stubEnv("RAISE_LOOK_RESULTS_ENABLED", "true");
    vi.stubEnv("RAISE_DECK_LOOKS_ENABLED", "false");
    expect(await lookResultsFor(w.ctx, { db, granted: async () => true })).toBeNull();
  });

  it("leaves another brand's people out", async () => {
    const w = await boardWorld(db);
    await seed(w);
    const other = await boardWorld(db, { ctx: { ...w.ctx, tenantId: "ten_other" } });
    const r = (await readLookResults(other.ctx, { db }))!;
    expect(r.counted).toBe(0);
  });
});
