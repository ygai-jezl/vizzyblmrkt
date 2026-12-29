import { AggregateField } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import { FakeFirestore } from "./fakeFirestore";

it("the fake database lists a collection's documents, and the deleted ones that still have something under them", async () => {
  const db = new FakeFirestore();
  db.seed("ideas", "a", { tenantId: "t" });
  db.seed("ideas", "b", { tenantId: "t" });
  db.seed("ideas/b/pages", "p1", { tenantId: "t" });
  db.seed("ideas/gone/pages", "p1", { tenantId: "t" });
  db.seed("ideas/empty/pages", "p1", { tenantId: "t" });
  db.seed("ideas_of_others", "x", { tenantId: "t" });
  await db.collection("ideas/empty/pages").doc("p1").delete();
  expect((await db.collection("ideas").listDocuments!()).map((d) => d.id).sort()).toEqual(["a", "b", "gone"]);
});

it("the fake database turns a write down before any of it goes in, a transaction as one", async () => {
  const db = new FakeFirestore();
  db.seed("ideas", "a", { n: 1 });
  let asked = 0;
  let failAt = 0;
  db.writeFails = () => ++asked === failAt;
  const ideas = db.collection("ideas");
  const both = () =>
    db.runTransaction(async (tx) => {
      const n = (await tx.get(ideas.doc("a"))).data()!.n as number;
      tx.update(ideas.doc("a"), { n: n + 1 });
      tx.set(ideas.doc("b"), { n });
    });
  // One question for the two writes, and neither goes in.
  failAt = 1;
  await expect(both()).rejects.toMatchObject({ code: 14 });
  expect(db.dump("ideas")).toEqual([{ n: 1 }]);
  await both();
  expect([asked, db.dump("ideas")]).toEqual([2, [{ n: 2 }, { n: 1 }]]);
  // Each plain write is asked about. One that only reads isn't.
  await db.runTransaction(async (tx) => void (await tx.get(ideas.doc("a"))));
  const plain = [() => ideas.doc("c").create!({ n: 3 }), () => ideas.doc("a").set({ n: 9 }), () => ideas.doc("a").update({ n: 9 }), () => ideas.doc("a").delete()];
  for (const write of plain) {
    failAt = asked + 1;
    await expect(write()).rejects.toMatchObject({ code: 14, message: expect.stringContaining("turned down") });
  }
  expect([asked, db.dump("ideas")]).toEqual([6, [{ n: 2 }, { n: 1 }]]);
});

it("the fake database runs a transaction again when what it read twice changed in between", async () => {
  const db = new FakeFirestore();
  db.seed("ideas", "a", { n: 1 });
  const a = db.collection("ideas").doc("a");
  let runs = 0;
  await db.runTransaction(async (tx) => {
    runs += 1;
    const first = (await tx.get(a)).data()!.n as number;
    if (runs === 1) await a.update({ n: 5 });
    await tx.get(a);
    tx.update(a, { n: first + 1 });
  });
  expect([runs, db.raw("ideas", "a")]).toEqual([2, { n: 6 }]);
});

// The fake's aggregate() reads the field firebase-admin's AggregateField was given. These use the
// real class, so a firebase-admin release that keeps the field some other way fails here first.
describe("the fake database's aggregate()", () => {
  it("sums, averages and counts with firebase-admin's AggregateField, over the numbers only", async () => {
    const db = new FakeFirestore();
    db.seed("things", "a", { org: "o1", t: { bytes: 10 } });
    db.seed("things", "b", { org: "o1", t: { bytes: 32 } });
    db.seed("things", "c", { org: "o1", t: { bytes: "not a number" } });
    db.seed("things", "d", { org: "o2", t: { bytes: 1000 } });
    const q = db.collection("things").where("org", "==", "o1");
    const snap = await q.aggregate!({ total: AggregateField.sum("t.bytes"), mean: AggregateField.average("t.bytes"), n: AggregateField.count() }).get();
    expect(snap.data()).toEqual({ total: 42, mean: 21, n: 3 });
  });

  it("answers a sum of nothing with 0 and an average of nothing with null", async () => {
    const q = new FakeFirestore().collection("things").where("org", "==", "none");
    expect((await q.aggregate!({ total: AggregateField.sum("t.bytes"), mean: AggregateField.average("t.bytes") }).get()).data()).toEqual({ total: 0, mean: null });
  });
});
