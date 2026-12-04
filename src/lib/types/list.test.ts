import { describe, expect, it } from "vitest";
import { jsonBytes } from "@/lib/ontology/events";
import type { RecordField } from "./recordField";
import {
  firstStage,
  isListEntryId,
  isListId,
  isRecordIdFor,
  LIST_LIMITS,
  ListDefinitionSchema,
  listProblems,
  listsProblems,
  liveListFields,
  liveStages,
  newListFieldId,
  newListId,
  newStageId,
  stageById,
  type ListDefinition,
} from "./list";

const at = "2026-12-01T09:00:00.000Z";

function list(over: Partial<ListDefinition> = {}): ListDefinition {
  return {
    key: "lst_wholesale001",
    label: "Wholesale accounts",
    object: "company",
    description: "Cafes we supply each week",
    stage: {
      options: [
        { id: "opt_lead0001", label: "Lead", role: "open", archivedAt: null },
        { id: "opt_regu0001", label: "Regular", role: "won", archivedAt: null },
      ],
    },
    fields: [
      { key: "fld_weeklyorder1", label: "Weekly order", type: "currency", currency: "GBP", object: "company", archivedAt: null, createdAt: at, createdBy: "u_admin" },
    ],
    template: "wholesale_accounts",
    version: 1,
    createdAt: at,
    createdBy: "u_admin",
    changedAt: at,
    changedBy: "u_admin",
    archivedAt: null,
    archivedBy: null,
    ...over,
  };
}

const field = (i: number, over: Partial<RecordField> = {}): RecordField =>
  ({ key: `fld_${String(i).padStart(12, "0")}`, label: `Field ${i}`, type: "text", object: "company", archivedAt: null, createdAt: at, createdBy: null, ...over }) as RecordField;

describe("a list's shape", () => {
  it("parses a list made from a starting point", () => {
    expect(ListDefinitionSchema.safeParse(list()).success).toBe(true);
    expect(listProblems(list())).toEqual([]);
  });

  it("makes ids of the right shape", () => {
    expect(isListId(newListId())).toBe(true);
    expect(newStageId()).toMatch(/^opt_[a-z0-9]{8}$/);
    expect(newListFieldId()).toMatch(/^fld_[a-z0-9]{12}$/);
    expect(isListId("lst_short")).toBe(false);
    expect(isListEntryId(`le_${"a".repeat(40)}`)).toBe(true);
    expect(isListEntryId("le_x")).toBe(false);
  });

  it("needs a stage in use, and keeps the stage and field caps", () => {
    const allArchived = list({ stage: { options: [{ id: "opt_lead0001", label: "Lead", role: "open", archivedAt: at }] } });
    expect(listProblems(allArchived)).toContain("no_live_stage");
    const stages = Array.from({ length: LIST_LIMITS.liveStages + 1 }, (_, i) => ({ id: `opt_${String(i).padStart(8, "0")}`, label: `S${i}`, role: "active" as const, archivedAt: null }));
    expect(listProblems(list({ stage: { options: stages } }))).toContain("too_many_live_stages");
    const fields = Array.from({ length: LIST_LIMITS.liveFields + 1 }, (_, i) => field(i));
    expect(listProblems(list({ fields }))).toContain("too_many_live_fields");
    const archived = Array.from({ length: LIST_LIMITS.totalFields + 1 }, (_, i) => field(i, { archivedAt: at }));
    expect(listProblems(list({ fields: archived }))).toContain("too_many_fields");
  });

  it("refuses a field on the other object, the same id twice, and a raise preset", () => {
    expect(listProblems(list({ fields: [field(1, { object: "person" })] }))).toContain("wrong_object");
    expect(listProblems(list({ fields: [field(1), field(1)] }))).toContain("field_id_twice");
    expect(listProblems(list({ fields: [field(1, { preset: "raise.stage" })] }))).toContain("field_not_allowed");
    const twice = list({ stage: { options: [{ id: "opt_lead0001", label: "A", role: "open" }, { id: "opt_lead0001", label: "B", role: "won" }] } });
    expect(listProblems(twice)).toContain("stage_id_twice");
  });

  it("keeps one list under its byte budget", () => {
    const wordy = Array.from({ length: 20 }, (_, i) => field(i, { label: "x".repeat(60), type: "select", options: Array.from({ length: 30 }, (_, j) => ({ id: `opt_${String(j).padStart(8, "0")}`, label: "y".repeat(60) })) }));
    const big = list({ fields: wordy });
    expect(jsonBytes(big)).toBeGreaterThan(LIST_LIMITS.oneListBytes);
    expect(listProblems(big)).toContain("list_too_large");
  });

  it("keeps the whole setting to 50 in use, 200 in all, and one key each", () => {
    const many = (k: number, archived: boolean) => Array.from({ length: k }, (_, i) => list({ key: `lst_${String(i).padStart(12, "0")}`, archivedAt: archived ? at : null }));
    expect(listsProblems(many(LIST_LIMITS.inUse, false))).toEqual([]);
    expect(listsProblems(many(LIST_LIMITS.inUse + 1, false))).toContain("too_many_in_use");
    expect(listsProblems([...many(LIST_LIMITS.inUse, false), list({ key: "lst_archived0001", archivedAt: at })])).toEqual([]);
    expect(listsProblems(many(LIST_LIMITS.total + 1, true))).toContain("too_many");
    expect(listsProblems([list(), list()])).toContain("key_twice");
  });

  it("reads stages and fields in use, and the first stage", () => {
    const l = list({ stage: { options: [{ id: "opt_gone0001", label: "Gone", role: "open", archivedAt: at }, { id: "opt_lead0001", label: "Lead", role: "open" }] } });
    expect(liveStages(l).map((s) => s.label)).toEqual(["Lead"]);
    expect(firstStage(l)?.id).toBe("opt_lead0001");
    expect(stageById(l, "opt_gone0001")?.label).toBe("Gone");
    expect(stageById(l, "opt_none0001")).toBeNull();
    expect(liveListFields(list({ fields: [field(1), field(2, { archivedAt: at })] })).map((f) => f.key)).toEqual(["fld_000000000001"]);
  });

  it("knows a person's record id from a company's", () => {
    expect(isRecordIdFor("person", `ct_${"a".repeat(40)}`)).toBe(true);
    expect(isRecordIdFor("company", `ct_${"a".repeat(40)}`)).toBe(false);
    expect(isRecordIdFor("company", `co_${"b".repeat(40)}`)).toBe(true);
  });
});
