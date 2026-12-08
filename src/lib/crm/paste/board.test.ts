import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { readFieldList, saveFieldListChange } from "@/lib/audience/fieldList";
import { personIdOf } from "@/lib/audience/personSync";
import { ctx, seedWorld, T0, TENANT_ID } from "@/lib/lifecycle/testing/fixtures";
import { boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { reasonsOn } from "@/lib/raise/said/testing/env";
import type { Contact } from "@/lib/types/contact";
import { getAgentAction } from "@/lib/ontology/agentActions";
import { addPasteBatch } from "./apply";
import { readPaste } from "./batch";
import { boardChoiceOf, boardFillOf, boardValues, firmValue } from "./board";
import { ALL_PASTE_STRINGS, boardAddedLine, keepAddedLines, PASTE_MESSAGES } from "./words";

/** Put them on the board (RAISE_REASONS_ENABLED). Made-up people and funds at .test only. */

const LIST = ["First Name,Last Name,Email,Firm", "Ada,Check,ada@fund-a.example.test,Fund A Capital", "Ben,Check,ben@fund-b.example.test,Fund B Partners"].join("\n");

const person = (db: FakeFirestore, email: string) => db.raw("contacts", personIdOf(TENANT_ID, email)) as unknown as (Contact & { fields?: Record<string, unknown> }) | undefined;
const deps = (db: FakeFirestore, extra: Record<string, unknown> = {}) => ({ db, nowMs: T0, fields: true, keepAll: true, meaning: false as const, ...extra });

let db: FakeFirestore;
let w: BoardWorld;

beforeEach(async () => {
  reasonsOn(["RAISE_PASTE_ENABLED", "AUDIENCE_ADD_PERSON_ENABLED"]);
  db = new FakeFirestore();
  seedWorld(db);
  w = await boardWorld(db, { ctx });
});
afterEach(() => vi.unstubAllEnvs());

async function read(text: string, board: { stage: string } | null) {
  const r = await readPaste(ctx, { text, source: "A test list", from: "box", board }, deps(db));
  if (!r.ok || r.outcome !== "ready") throw new Error(JSON.stringify(r));
  return r;
}
const add = (r: Awaited<ReturnType<typeof read>>) => addPasteBatch(ctx, r.batch.id, r.batch.rev, deps(db, { nowMs: T0 + 60_000 }));

describe("the board choice, pure", () => {
  it("fills Stage and Firm only where the row and the record have none", async () => {
    const fill = boardFillOf((await readFieldList(ctx, "person", db)).items, w.stage("research"))!;
    expect(fill).toMatchObject({ stageKey: w.ids.stage, stage: w.stage("research"), stageLabel: "Research", firmKey: w.ids.firm });
    expect(boardValues(fill, { firmName: " Fund  A " }, {})).toEqual({ [w.ids.stage]: w.stage("research"), [w.ids.firm]: "Fund A" });
    expect(boardValues(fill, { firmName: "Fund A" }, { [w.ids.stage]: w.stage("contacted") })).toEqual({ [w.ids.firm]: "Fund A" });
    expect(boardValues(fill, { firmName: "Fund A" }, {}, { [w.ids.stage]: w.stage("contacted"), [w.ids.firm]: "Theirs" })).toEqual({});
    expect(boardValues(fill, {}, {})).toEqual({ [w.ids.stage]: w.stage("research") });
    expect(firmValue("   ")).toBeNull();
  });

  it("offers the board's live stages, starting at Research, and nothing for an option out of use", async () => {
    const items = (await readFieldList(ctx, "person", db)).items;
    const choice = boardChoiceOf(items)!;
    expect(choice.first).toBe(w.stage("research"));
    expect(choice.stages.map((s) => s.label)).toContain("Contacted");
    expect(boardFillOf(items, "opt_zzzzzzzz")).toBeNull();
  });

  it("has no choice for a brand with no board", async () => {
    const plain = new FakeFirestore();
    seedWorld(plain);
    expect(boardChoiceOf((await readFieldList(ctx, "person", plain)).items)).toBeNull();
  });
});

describe("Paste a list onto the board", () => {
  it("puts new people at the stage picked, with their firm's name in Firm, from a list with no web addresses", async () => {
    const r = await read(LIST, { stage: w.stage("research") });
    expect(r.batch.board).toEqual({ stage: w.stage("research"), stageName: "Research" });
    const done = await add(r);
    expect(done).toMatchObject({ ok: true, added: { people: 2 }, keep: { board: { added: 2, stage: "Research" } } });
    const ada = person(db, "ada@fund-a.example.test")!;
    expect(ada.fields?.[w.ids.stage]).toBe(w.stage("research"));
    expect(ada.fields?.[w.ids.firm]).toBe("Fund A Capital");
    expect(person(db, "ben@fund-b.example.test")!.fields?.[w.ids.firm]).toBe("Fund B Partners");
  });

  it("fills only what someone already here has none of, and never moves a stage", async () => {
    await w.add({ email: "ben@fund-b.example.test", first: "Ben", last: "Check", stage: "contacted" });
    await w.add({ email: "ada@fund-a.example.test", first: "Ada", last: "Check" });
    // Both are here with nothing new from the columns: the board choice is what they gain.
    const r = await read(LIST, { stage: w.stage("research") });
    const done = await add(r);
    expect(done).toMatchObject({ ok: true, added: { people: 0 }, keep: { board: { added: 1 } } });
    const ben = person(db, "ben@fund-b.example.test")!;
    expect(ben.fields?.[w.ids.stage]).toBe(w.stage("contacted"));
    expect(ben.fields?.[w.ids.firm]).toBe("Fund B Partners");
    expect(person(db, "ada@fund-a.example.test")!.fields?.[w.ids.stage]).toBe(w.stage("research"));
  });

  it("leaves someone already on the board with a Firm out as nothing new", async () => {
    await w.add({ email: "ada@fund-a.example.test", first: "Ada", last: "Check", stage: "contacted", firm: "Fund A Capital" });
    await w.add({ email: "ben@fund-b.example.test", first: "Ben", last: "Check", stage: "contacted", firm: "Fund B Partners" });
    const r = await readPaste(ctx, { text: LIST, source: "A test list", from: "box", board: { stage: w.stage("research") } }, deps(db));
    expect(r).toMatchObject({ ok: true, outcome: "nothing_to_add" });
  });

  it("lets the row's own Stage column win", async () => {
    const text = ["Email,Firm,Stage", "ada@fund-a.example.test,Fund A Capital,Contacted"].join("\n");
    await add(await read(text, { stage: w.stage("research") }));
    expect(person(db, "ada@fund-a.example.test")!.fields?.[w.ids.stage]).toBe(w.stage("contacted"));
  });

  it("keeps the firm's name on the card only when the board is picked", async () => {
    const withBoard = await read(LIST, { stage: w.stage("research") });
    const without = await read(LIST, null);
    const rows = async (id: string) => (await getAgentAction(ctx, id as `aa_${string}`, { db }))!.proposal as unknown as { rows: Array<{ firmName?: string }>; board?: unknown };
    expect((await rows(withBoard.batch.id)).rows.map((x) => x.firmName)).toEqual(["Fund A Capital", "Fund B Partners"]);
    expect((await rows(without.batch.id)).rows.every((x) => x.firmName === undefined)).toBe(true);
    expect((await rows(without.batch.id)).board).toBeUndefined();
    expect(without.batch.board).toBeUndefined();
  });

  it("answers board_stage_gone for a stage not on the board, and saves nothing", async () => {
    const r = await readPaste(ctx, { text: LIST, source: "A test list", from: "box", board: { stage: "opt_zzzzzzzz" } }, deps(db));
    expect(r).toEqual({ ok: false, error: "board_stage_gone" });
    expect(db.dump("agent_actions")).toHaveLength(0);
  });

  it("still adds everyone, to no stage, when the stage was taken out of use before Add", async () => {
    const r = await read(LIST, { stage: w.stage("research") });
    const list = await readFieldList(ctx, "person", db);
    const ch = await saveFieldListChange(ctx, "person", { baseRev: list.rev, change: { op: "archive_option", key: w.ids.stage, optionId: w.stage("research") }, by: { type: "member", id: "usr_1" } }, db);
    expect(ch.ok).toBe(true);
    const done = await add(r);
    expect(done).toMatchObject({ ok: true, added: { people: 2 } });
    expect(done.ok && done.keep?.board).toBeUndefined();
    expect(person(db, "ada@fund-a.example.test")!.fields?.[w.ids.stage]).toBeUndefined();
  });

  it("ignores the choice with What investors said off, as before", async () => {
    vi.stubEnv("RAISE_REASONS_ENABLED", "false");
    const r = await read(LIST, { stage: w.stage("research") });
    expect(r.batch.board).toBeUndefined();
    await add(r);
    expect(person(db, "ada@fund-a.example.test")!.fields?.[w.ids.stage]).toBeUndefined();
    expect(person(db, "ada@fund-a.example.test")!.fields?.[w.ids.firm]).toBeUndefined();
  });

  it("leaves another brand's people alone", async () => {
    const r = await read(LIST, { stage: w.stage("research") });
    await add(r);
    expect(db.dump("contacts").every((c) => (c as { tenantId?: string }).tenantId === TENANT_ID)).toBe(true);
  });
});

describe("the board choice's words", () => {
  it("are in house style and say what happened", () => {
    expect(PASTE_MESSAGES.board_stage_gone).toContain("Pick another");
    expect(keepAddedLines({ fieldsMade: 0, optionsAdded: 0, filled: { values: 0 }, joined: 0, board: { added: 2, stage: "Research" } })[0]).toBe(boardAddedLine(2, "Research"));
    expect(keepAddedLines({ fieldsMade: 0, optionsAdded: 0, filled: { values: 0 }, joined: 0, board: { added: 0, stage: "Research" } })).toEqual([]);
    const dashes = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]| - `);
    for (const s of ALL_PASTE_STRINGS) expect(s).not.toMatch(dashes);
  });
});
