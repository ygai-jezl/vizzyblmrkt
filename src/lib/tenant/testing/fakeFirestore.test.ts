import { AggregateField } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import { FakeFirestore } from "./fakeFirestore";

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
