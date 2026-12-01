import { describe, expect, it } from "vitest";
import { AGENT_NAMES } from "@/lib/types/agentAction";
import { EditTaskBodySchema, DecisionBodySchema } from "./inputs";
import {
  DecisionSchema,
  OriginSchema,
  PLAN_APPROVAL_OPTIONS,
  PLAN_APPROVAL_QUESTION,
  ProposedKindSchema,
  TypedLinkInputSchema,
  TypedLinkSchema,
  utf8Bytes,
  WORK_LIMITS,
  WorkPlanSchema,
  WorkTaskSchema,
} from "./types";
import { aTask } from "./testing/fixtures";

// The shapes K's Work slice widens (plan section 4): every widened field is optional, so stored
// rows read as before, and what Work sets on a plan is never read from a request.

const KEY = "wk_ninalaptopaaaaaaaaaa";
const PLAN_ID = "wp_aaaaaaaaaaaaaaaaaaaa";
const AT = "2026-11-26T09:58:00.000Z";
const agent = { kind: "coding_agent" as const, id: KEY };

describe("a plan link", () => {
  const kept = {
    kind: "plan",
    planId: PLAN_ID,
    title: "Export notes plan",
    version: "1",
    step: "plan",
    by: agent,
    at: AT,
  };

  it("is an outside page or a version kept in Work, never both or neither", () => {
    expect(
      TypedLinkSchema.safeParse({
        kind: "plan",
        url: "https://docs.lumen.example/p",
        title: "Page",
      }).success,
    ).toBe(true);
    expect(TypedLinkSchema.safeParse(kept).success).toBe(true);
    expect(
      TypedLinkSchema.safeParse({
        ...kept,
        url: "https://docs.lumen.example/p",
      }).success,
    ).toBe(false);
    expect(TypedLinkSchema.safeParse({ kind: "plan", title: "Nothing" }).success).toBe(false);
  });

  it("names a kept version's step, number, who saved it and when; only a plan with a step is asked", () => {
    expect(TypedLinkSchema.safeParse({ ...kept, step: undefined }).success).toBe(false);
    expect(TypedLinkSchema.safeParse({ ...kept, version: "v1" }).success).toBe(false);
    expect(TypedLinkSchema.safeParse({ ...kept, version: "21" }).success).toBe(false);
    expect(TypedLinkSchema.safeParse({ ...kept, at: undefined }).success).toBe(false);
    expect(TypedLinkSchema.safeParse({ ...kept, asked: { at: AT, by: agent } }).success).toBe(true);
    expect(
      TypedLinkSchema.safeParse({
        kind: "plan",
        url: "https://docs.lumen.example/p",
        title: "Page",
        asked: { at: AT, by: agent },
      }).success,
    ).toBe(false);
  });

  it("as a request sends it, carries none of what Work sets: a step, who, when or an ask", () => {
    const sent = TypedLinkInputSchema.parse({
      kind: "plan",
      url: "https://docs.lumen.example/p",
      title: "Page",
      step: "build",
      by: agent,
      at: AT,
      asked: { at: AT, by: agent },
    });
    expect(sent).toEqual({
      kind: "plan",
      url: "https://docs.lumen.example/p",
      title: "Page",
    });
    const edit = EditTaskBodySchema.parse({ typedLinks: [kept] });
    expect(edit.typedLinks).toEqual([
      {
        kind: "plan",
        planId: PLAN_ID,
        title: "Export notes plan",
        version: "1",
      },
    ]);
  });
});

describe("a task", () => {
  it("reads as before with no Agent can build, and keeps who ticked it", () => {
    const base = {
      ...aTask(),
      open: true,
      hasCheck: false,
      recent: [],
      createdAt: AT,
      updatedAt: AT,
    };
    expect(WorkTaskSchema.parse(base).agentCanBuild).toBeUndefined();
    expect(
      WorkTaskSchema.parse({
        ...base,
        agentCanBuild: { by: "uid_sam", at: AT },
      }).agentCanBuild,
    ).toEqual({ by: "uid_sam", at: AT });
    expect(
      WorkTaskSchema.safeParse({
        ...base,
        agentCanBuild: { by: "sam@lumen.example", at: AT },
      }).success,
    ).toBe(false);
  });

  it("comes from a coding agent's suggestion only with its key, and never straight from an agent", () => {
    const suggestion = {
      kind: "suggestion",
      agentActionId: `aa_${"1".repeat(40)}`,
      evidence: [],
      by: "uid_nina",
    };
    expect(OriginSchema.safeParse({ ...suggestion, agent: "vizzy" }).success).toBe(true);
    expect(
      OriginSchema.safeParse({
        ...suggestion,
        agent: "coding_agent",
        keyId: KEY,
      }).success,
    ).toBe(true);
    expect(OriginSchema.safeParse({ ...suggestion, agent: "coding_agent" }).success).toBe(false);
    expect(OriginSchema.safeParse({ ...suggestion, agent: "vizzy", keyId: KEY }).success).toBe(false);
    expect(
      ProposedKindSchema.safeParse({
        kind: "runs_better",
        reason: "It fails often.",
        by: "coding_agent",
      }).success,
    ).toBe(true);
    expect(AGENT_NAMES).toContain("coding_agent");
  });
});

describe("a plan approval", () => {
  const approval = (plan: unknown) => ({
    question: PLAN_APPROVAL_QUESTION,
    options: PLAN_APPROVAL_OPTIONS.map((o) => ({ id: o.id, label: o.label })),
    recommended: null,
    chosen: { option: "a", by: "uid_nina" },
    agreed: null,
    why: null,
    replaces: null,
    plan,
  });

  it("names a kept version by its id and version, or an outside page by its url, never both", () => {
    expect(DecisionSchema.safeParse(approval({ planId: PLAN_ID, version: "1" })).success).toBe(true);
    expect(DecisionSchema.safeParse(approval({ url: "https://docs.lumen.example/p", version: "v2" })).success).toBe(true);
    expect(DecisionSchema.safeParse(approval({ planId: PLAN_ID })).success).toBe(false);
    expect(
      DecisionSchema.safeParse(
        approval({
          planId: PLAN_ID,
          url: "https://docs.lumen.example/p",
          version: "1",
        }),
      ).success,
    ).toBe(false);
    expect(
      DecisionBodySchema.safeParse({
        ref: 76,
        plan: { planId: PLAN_ID },
        chosen: "a",
      }).success,
    ).toBe(true);
    expect(
      DecisionBodySchema.safeParse({
        ref: 76,
        plan: { planId: PLAN_ID, url: "https://docs.lumen.example/p" },
        chosen: "a",
      }).success,
    ).toBe(false);
  });
});

describe("a plan version", () => {
  const version = {
    id: PLAN_ID,
    organisationId: "org_ten_lumen",
    brandId: "ten_lumen",
    region: "us",
    taskId: "wt_aaaaaaaaaaaaaaaaaaab",
    step: "plan",
    n: 1,
    title: "Export notes plan",
    text: "# Export notes",
    hash: "0".repeat(64),
    lines: 1,
    by: agent,
    app: "claude_code",
    session: null,
    replaces: null,
    at: AT,
    removed: null,
  };

  it("has its text until removed, and none after", () => {
    expect(WorkPlanSchema.safeParse(version).success).toBe(true);
    expect(WorkPlanSchema.safeParse({ ...version, text: "" }).success).toBe(false);
    expect(
      WorkPlanSchema.safeParse({
        ...version,
        text: "",
        removed: { by: "uid_nina", at: AT },
      }).success,
    ).toBe(true);
    expect(
      WorkPlanSchema.safeParse({
        ...version,
        removed: { by: "uid_nina", at: AT },
      }).success,
    ).toBe(false);
  });

  it("is at most 100,000 characters and 200 KB, numbered 1 to 20, each after the first replacing the one before", () => {
    expect(
      WorkPlanSchema.safeParse({
        ...version,
        text: "x".repeat(WORK_LIMITS.planText + 1),
      }).success,
    ).toBe(false);
    const wide = "€".repeat(70_000);
    expect(utf8Bytes(wide)).toBeGreaterThan(WORK_LIMITS.planBytes);
    expect(WorkPlanSchema.safeParse({ ...version, text: wide }).success).toBe(false);
    expect(WorkPlanSchema.safeParse({ ...version, n: 21 }).success).toBe(false);
    expect(WorkPlanSchema.safeParse({ ...version, n: 2 }).success).toBe(false);
    expect(
      WorkPlanSchema.safeParse({
        ...version,
        n: 2,
        replaces: "wp_bbbbbbbbbbbbbbbbbbbb",
      }).success,
    ).toBe(true);
  });

  it("names a coding agent's app, and only a coding agent's", () => {
    expect(WorkPlanSchema.safeParse({ ...version, app: null }).success).toBe(false);
    expect(
      WorkPlanSchema.safeParse({
        ...version,
        by: { kind: "person", id: "uid_nina" },
      }).success,
    ).toBe(false);
    expect(
      WorkPlanSchema.safeParse({
        ...version,
        by: { kind: "person", id: "uid_nina" },
        app: null,
      }).success,
    ).toBe(true);
  });
});
