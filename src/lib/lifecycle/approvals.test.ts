import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { loopWeekOf } from "@/lib/loops/count";
import { pickHash, readPicks } from "@/lib/loops/picks/keep";
import { keptPickDocs } from "@/lib/loops/picks/testing/kept";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import type { LoopStamp } from "@/lib/types/loopStamp";
import { decideApproval } from "./approvals";

/**
 * A decision on an AI line counts against the line's stamp (learning loops step 5, 4.4): approved
 * as written is kept, approved with the line changed is edited, the standard version or a skip is
 * declined, and only the first decision counts.
 */

const ctx: TenantContext = { tenantId: "ten_lumen", region: "us", source: "idtoken", userId: "uid_priya", email: "priya@example.com", role: "admin" };
const NOW = Date.parse("2027-01-15T10:00:00.000Z");
const SEND = "2027-01-16T10:00:00.000Z";
const LINE = "You set up your first project this week.";
const stamp: LoopStamp = { made: "m1.lifecycle_lines.0.n", kind: "lifecycle_lines", scope: "lifecycle_lines", v: 0, arm: "none", items: [], prompt: null, tokens: { rules: 0, examples: 0 }, at: "2027-01-15T08:00:00.000Z" };

function seedDraft(db: FakeFirestore, id: string, over: Record<string, unknown> = {}) {
  db.seed("lifecycle_drafts", id, {
    tenantId: ctx.tenantId,
    enrolmentId: "enr_1",
    journeyId: "lj_1",
    versionId: "v1",
    connectionId: "pc_1",
    productUserId: "pu_maya",
    externalUserId: "maya",
    nodeId: "n1",
    poolId: "p1",
    itemId: id,
    itemLabel: "Week one",
    status: "awaiting_approval",
    requireApproval: true,
    sendAt: SEND,
    prepareAt: "2027-01-15T08:00:00.000Z",
    approvalDeadline: "2027-01-16T09:45:00.000Z",
    insightId: "ins_1",
    insightSentence: "Set up a first project.",
    aiLine: LINE,
    subjectVariant: null,
    standardSubject: "Your first week",
    factsSnapshot: [],
    allowedTerms: [],
    attestedTerms: [],
    validationIssues: [],
    made: stamp,
    draftVersion: 1,
    createdAt: "2027-01-15T08:00:00.000Z",
    updatedAt: "2027-01-15T08:00:00.000Z",
    ...over,
  });
}

const cell = (db: FakeFirestore) =>
  (sumWeek(db, ctx.tenantId, loopWeekOf(new Date())) as { c?: Record<string, Record<string, unknown>> }).c?.lifecycle_lines?.lifecycle_lines;

beforeEach(() => vi.stubEnv("LOOPS_ENABLED", "true"));
afterEach(() => vi.unstubAllEnvs());

describe("deciding an AI line counts it once", () => {
  it("as kept, edited or declined", async () => {
    const db = new FakeFirestore();
    for (const id of ["a", "b", "c", "d"]) seedDraft(db, id);
    expect((await decideApproval(ctx, "a", { action: "approve", draftVersion: 1 }, db, NOW)).status).toBe(200);
    expect((await decideApproval(ctx, "b", { action: "approve", draftVersion: 1, aiLine: "You set up your first project." }, db, NOW)).status).toBe(200);
    expect((await decideApproval(ctx, "c", { action: "fallback", draftVersion: 1 }, db, NOW)).status).toBe(200);
    expect((await decideApproval(ctx, "d", { action: "skip", draftVersion: 1 }, db, NOW)).status).toBe(200);
    expect(cell(db)).toEqual({ v0: { none: { kept: 1, edited: 1, declined: 2 } } });
    // A change of mind, and a stale or refused decision, count nothing more.
    expect((await decideApproval(ctx, "a", { action: "skip", draftVersion: 2 }, db, NOW)).status).toBe(200);
    expect((await decideApproval(ctx, "b", { action: "skip", draftVersion: 1 }, db, NOW)).status).toBe(409);
    expect(cell(db)).toEqual({ v0: { none: { kept: 1, edited: 1, declined: 2 } } });
  });

  it("keeps each of the four answers once for that email, with nothing that leads to a person (Work task 54)", async () => {
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    const db = new FakeFirestore();
    // Four people's lines for the same email, then one for another email.
    for (const id of ["a", "b", "c", "d"]) seedDraft(db, id, { itemId: "i_week_one", productUserId: `pu_${id}`, enrolmentId: `enr_${id}` });
    seedDraft(db, "e", { itemId: "i_week_two", made: { unstamped: "loops_off" } });
    await decideApproval(ctx, "a", { action: "approve", draftVersion: 1 }, db, NOW);
    await decideApproval(ctx, "b", { action: "approve", draftVersion: 1, aiLine: "You set up your first project." }, db, NOW);
    await decideApproval(ctx, "c", { action: "fallback", draftVersion: 1 }, db, NOW);
    await decideApproval(ctx, "d", { action: "skip", draftVersion: 1 }, db, NOW);
    await decideApproval(ctx, "e", { action: "skip", draftVersion: 1 }, db, NOW);
    // A change of mind keeps nothing more, and leaves the first answer's mark.
    await decideApproval(ctx, "b", { action: "approve", draftVersion: 2 }, db, NOW);
    const [one, two] = await readPicks(ctx, "lifecycle_lines", [pickHash("lj_1", "i_week_one"), pickHash("lj_1", "i_week_two")], db);
    expect(one).toEqual(["kept", "edited", "swapped", "skipped"].map((picked) => ({ picked, on: "2027-01-15" })));
    expect(two).toEqual([{ picked: "skipped", on: "2027-01-15" }]);
    const stored = await keptPickDocs(db);
    expect(stored).toHaveLength(2);
    expect(JSON.stringify(stored)).not.toMatch(/pu_|enr_|maya|priya|lj_1|i_week|project|Week one/);
    expect(db.raw("lifecycle_drafts", "a")).toMatchObject({ edited: false });
    expect(db.raw("lifecycle_drafts", "b")).toMatchObject({ edited: true });
    expect(db.raw("lifecycle_drafts", "c")).not.toHaveProperty("edited");
  });

  it("keeps none of it with PICKS_KEPT_ENABLED off, and none for a refused or late decision", async () => {
    const db = new FakeFirestore();
    seedDraft(db, "a");
    await decideApproval(ctx, "a", { action: "approve", draftVersion: 1 }, db, NOW);
    expect(db.raw("lifecycle_drafts", "a")).not.toHaveProperty("edited");
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    seedDraft(db, "b");
    expect((await decideApproval(ctx, "b", { action: "skip", draftVersion: 9 }, db, NOW)).status).toBe(409);
    expect((await decideApproval(ctx, "b", { action: "skip", draftVersion: 1 }, db, Date.parse(SEND))).status).toBe(409);
    expect(await keptPickDocs(db)).toEqual([]);
  });

  it("counts nothing for a line with no stamp, or with LOOPS_ENABLED off", async () => {
    const db = new FakeFirestore();
    seedDraft(db, "a", { made: { unstamped: "loops_off" } });
    seedDraft(db, "b");
    await decideApproval(ctx, "a", { action: "skip", draftVersion: 1 }, db, NOW);
    vi.stubEnv("LOOPS_ENABLED", "");
    await decideApproval(ctx, "b", { action: "skip", draftVersion: 1 }, db, NOW);
    expect(db.dump("loop_days")).toEqual([]);
  });
});
