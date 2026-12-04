import { describe, expect, it } from "vitest";
import type { AgentActionId } from "@/lib/types/agentAction";
import { clearRetroHome, LOOP_LANE, readRetroLane, setRetroHome, updateRetroLane } from "./loopLane";
import { FakeFirestore } from "./testing/fakeFirestore";

/**
 * The weekly retro's document in `loop_lane` (learning loops step 6): where it writes, and what a
 * home carries, which never passes from one home to the next. Made up: Acme and Lumen.
 */

const AT = "2027-05-11T08:04:00.000Z";
const acme = { organisationId: "org_ten_acme", brandId: "ten_acme", setBy: "uid_nina", setAt: "2027-03-01T09:00:00.000Z" };
const lumen = { organisationId: "org_ten_lumen", brandId: "ten_lumen", setBy: "uid_nina", setAt: "2027-05-04T09:00:00.000Z" };
const ACTION: AgentActionId = `aa_${"1".repeat(40)}`;

/** A document mid run: picks in flight, a week written, Run it now and tries. */
async function busy(db: FakeFirestore) {
  await setRetroHome(acme, db);
  await updateRetroLane(
    (d) => ({
      ...d,
      branch: "main",
      lastWeek: "2027-W17",
      lastRunAt: AT,
      due: { at: AT },
      pending: { organisationId: acme.organisationId, week: "2027-W18", picks: [{ signal: "read_worse", key: "read_worse:wt_aaaaaaaaaaaaaaaaaaab", actionId: ACTION }] },
      tries: { day: "2027-05-11", count: 2, nextAt: "2027-05-11T10:00:00.000Z" },
      failedDays: 2,
      lastFailure: { reason: "error", at: AT },
    }),
    db,
  );
}

describe("the retro's document", () => {
  it("reads as no home when there is none, or what is kept can't be read", async () => {
    const db = new FakeFirestore();
    expect(await readRetroLane(db)).toEqual({ failedDays: 0 });
    db.seed(LOOP_LANE, "retro", { d: { home: { organisationId: "not an id" } } });
    expect(await readRetroLane(db)).toEqual({ failedDays: 0 });
  });

  it("keeps everything under d, with one user id and no address, words or counts", async () => {
    const db = new FakeFirestore();
    await busy(db);
    const raw = db.raw(LOOP_LANE, "retro") as { d: Record<string, unknown> };
    expect(Object.keys(raw)).toEqual(["d"]);
    expect(JSON.stringify(raw)).not.toMatch(/@/);
    expect((await readRetroLane(db)).home).toEqual(acme);
  });

  it("changing the home clears the picks, the last week, Run it now and the tries, and keeps the branch", async () => {
    const db = new FakeFirestore();
    await busy(db);
    const doc = await setRetroHome(lumen, db);
    expect(doc).toEqual({ home: lumen, branch: "main", failedDays: 0 });
    expect(await readRetroLane(db)).toEqual(doc);
  });

  it("losing the home clears what it carried and keeps why, and a home picked meanwhile stays", async () => {
    const db = new FakeFirestore();
    await busy(db);
    expect(await clearRetroHome("not_owner", AT, db, { setAt: "2027-01-01T00:00:00.000Z" })).toBe(false);
    expect((await readRetroLane(db)).home).toEqual(acme);
    expect(await clearRetroHome("brand_moved", AT, db, { organisationId: lumen.organisationId })).toBe(false);
    expect(await clearRetroHome("not_owner", AT, db, { setAt: acme.setAt })).toBe(true);
    // It keeps whose home it was, by id, so Settings › Loops can say so.
    expect(await readRetroLane(db)).toEqual({ homeLost: { reason: "not_owner", at: AT, organisationId: acme.organisationId, setBy: acme.setBy }, branch: "main", failedDays: 0 });
    // Picking a home again forgets why the last was lost.
    expect(await setRetroHome(acme, db)).toEqual({ home: acme, branch: "main", failedDays: 0 });
  });
});
