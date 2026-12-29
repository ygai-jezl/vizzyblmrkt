import { expect, it } from "vitest";
import type { QueryLike } from "../types";
import { FakeFirestore } from "./fakeFirestore";
import { indexCheckingFirestore, withNoIndex, type QueryRun } from "./queryIndex";

/** The queries Firestore would refuse, among these. */
async function refused(ask: (signups: QueryLike) => Promise<unknown>): Promise<string[]> {
  const runs: QueryRun[] = [];
  await ask(indexCheckingFirestore(new FakeFirestore(), runs).collection("signups").where("tenantId", "==", "ten_kiln"));
  expect(runs).toHaveLength(1);
  return withNoIndex(runs);
}

it("needs no index for equality alone, or for one field alone", async () => {
  expect(await refused((q) => q.where("campaignId", "==", "a").where("email", "in", ["b"]).get())).toEqual([]);
  const runs: QueryRun[] = [];
  await indexCheckingFirestore(new FakeFirestore(), runs).collection("signups").where("createdAt", ">=", "2026").orderBy("createdAt", "desc").get();
  expect([runs.length, withNoIndex(runs)]).toEqual([1, []]);
});

it("finds the index a range or an order needs, and says which query has none", async () => {
  expect(await refused((q) => q.where("createdAt", ">=", "2026").where("createdAt", "<", "2027").count().get())).toEqual([]);
  expect(await refused((q) => q.where("status", "==", "deleted").where("createdAt", ">=", "2026").count().get())).toEqual(["count of signups: tenantId ==, status ==, createdAt >="]);
  expect(await refused((q) => q.orderBy("email").get())).toEqual(["get of signups: tenantId ==, email ASCENDING"]);
});

it("goes by the way round too: a range with no order goes up", async () => {
  const launch = (q: QueryLike) => q.where("campaignId", "==", "a").where("createdAt", ">=", "2026");
  expect(await refused((q) => launch(q).count().get())).toHaveLength(1);
  expect(await refused((q) => launch(q).orderBy("createdAt", "desc").count().get())).toEqual([]);
  expect(await refused((q) => launch(q).orderBy("createdAt", "asc").get())).toHaveLength(1);
});
