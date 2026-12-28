import { describe, expect, it, vi } from "vitest";
import { TenantIsolationError, TenantValidationError } from "./errors";
import { FakeFirestore } from "./testing/fakeFirestore";
import type { TenantContext } from "./types";
import { changeWorkRule, listWorkRules, WORK_RULES } from "./workRules";
import { sameWords, workRuleId } from "@/lib/work/rules/ids";
import type { WorkRule } from "@/lib/work/rules/types";

/** `work_rules` (Work task 68): one document a rule, each brand's own. Made-up brands. */

const A: TenantContext = { tenantId: "ten_lumen", region: "us", source: "idtoken", userId: "uid_nina", role: "admin" };
const B: TenantContext = { tenantId: "ten_fernhill", region: "us", source: "idtoken", userId: "uid_priya", role: "admin" };
const AT = "2026-12-27T09:00:00.000Z";
const WORDS = "A plan that adds a screen comes with a mockup.";

const rule = (over: Partial<WorkRule> = {}): Omit<WorkRule, "id" | "tenantId"> => ({
  words: WORDS,
  acts: false,
  saidActs: false,
  state: "suggested",
  from: "agent",
  keyId: null,
  sessions: [],
  seen: null,
  again: null,
  offeredAt: AT,
  edited: null,
  kept: null,
  dropped: null,
  repo: null,
  updatedAt: AT,
  ...over,
});
const put = (ctx: TenantContext, words: string, db: FakeFirestore, over: Partial<WorkRule> = {}) =>
  changeWorkRule(ctx, workRuleId(ctx.tenantId, words), () => ({ result: null, rule: rule({ words, ...over }) }), db);

describe("a rule's id", () => {
  it("is the same for the same words, whatever their capitals, spacing, quotes and closing stop", () => {
    const id = workRuleId(A.tenantId, WORDS);
    expect(id).toMatch(/^wr_[a-z2-7]{20}$/);
    for (const w of ["a plan that adds a screen comes with a mockup", "  A plan that adds a  screen comes with a mockup!", "“A plan that adds a screen comes with a mockup.”"]) expect(workRuleId(A.tenantId, w), w).toBe(id);
  });

  it("is another for other words, and for another brand", () => {
    expect(workRuleId(A.tenantId, "Use C# for scripts.")).not.toBe(workRuleId(A.tenantId, "Use C for scripts."));
    expect(workRuleId(B.tenantId, WORDS)).not.toBe(workRuleId(A.tenantId, WORDS));
    expect(sameWords("Don’t rename a column.")).toBe(sameWords("don't rename a column"));
  });
});

describe("the store", () => {
  it("lists one brand's rules in one state, oldest offered first, and never another's", async () => {
    const db = new FakeFirestore();
    await put(A, "Second.", db, { offeredAt: "2026-12-27T10:00:00.000Z" });
    await put(A, "First.", db);
    await put(A, "Kept.", db, { state: "kept", kept: { by: "uid_nina", at: AT } });
    await put(B, "Theirs.", db);
    expect((await listWorkRules(A, "suggested", db)).map((r) => r.words)).toEqual(["First.", "Second."]);
    expect((await listWorkRules(A, "kept", db)).map((r) => r.words)).toEqual(["Kept."]);
    expect((await listWorkRules(B, "suggested", db)).map((r) => r.words)).toEqual(["Theirs."]);
  });

  it("reads another brand's rule as missing, and never writes over it", async () => {
    const db = new FakeFirestore();
    const id = workRuleId(B.tenantId, WORDS);
    await put(B, WORDS, db);
    expect(await changeWorkRule(A, id, (r) => ({ result: r }), db)).toBeNull();
    await expect(changeWorkRule(A, id, () => ({ result: null, rule: rule({ words: "Mine now." }) }), db)).rejects.toThrow(TenantIsolationError);
    expect(db.raw(WORK_RULES, id)).toMatchObject({ tenantId: B.tenantId, words: WORDS });
  });

  it("keeps the brand and the id from the server, whatever the rule it is given says", async () => {
    const db = new FakeFirestore();
    const id = workRuleId(A.tenantId, WORDS);
    await changeWorkRule(A, id, () => ({ result: null, rule: { ...rule(), tenantId: B.tenantId, id: "wr_other" } as never }), db);
    expect(db.raw(WORK_RULES, id)).toMatchObject({ tenantId: A.tenantId });
    expect(db.raw(WORK_RULES, id)).not.toHaveProperty("id");
  });

  it("refuses a rule that doesn't fit its shape, and an id it never made", async () => {
    const db = new FakeFirestore();
    await expect(put(A, "Two\nlines", db)).rejects.toThrow(TenantValidationError);
    await expect(put(A, "x".repeat(201), db)).rejects.toThrow(TenantValidationError);
    await expect(changeWorkRule(A, "wr_NOPE", () => ({ result: null }), db)).rejects.toThrow(TenantValidationError);
    expect(db.dump(WORK_RULES)).toEqual([]);
  });

  it("leaves out a stored rule it can't read, and says which", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = new FakeFirestore();
    await put(A, "Reads fine.", db);
    db.seed(WORK_RULES, workRuleId(A.tenantId, "Odd."), { tenantId: A.tenantId, state: "suggested", words: 7 });
    expect((await listWorkRules(A, "suggested", db)).map((r) => r.words)).toEqual(["Reads fine."]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
