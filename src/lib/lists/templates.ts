import type { FieldType, RecordField, RecordFieldObject } from "@/lib/types/recordField";
import { newListFieldId, newStageId, type ListDefinition, type ListStage, type ListTemplateKey } from "@/lib/types/list";
import type { StageRole } from "./stages";

/**
 * New list's five starting points (piece E, decision 12), each with a fixed key that stays on the
 * list it makes (for counts). Blank starts with New, In progress and Done; the others start with
 * stages and fields a team usually wants, which it changes in List settings. Investors is not one of
 * them: it opens Set up for raising, so there is never a second investor board.
 *
 * The same starting stages for every brand (the `list_templates` line in the learning registry):
 * a starting point, never a choice YouGrow keeps making. Pure.
 */

interface TemplateField {
  label: string;
  type: FieldType;
  options?: readonly string[];
}

export interface ListTemplate {
  key: ListTemplateKey;
  /** Its name on New list. */
  label: string;
  /** People or companies; null: the person making it picks (Blank). */
  object: RecordFieldObject | null;
  stages: ReadonlyArray<{ label: string; role: StageRole }>;
  fields: readonly TemplateField[];
}

export const LIST_TEMPLATES: readonly ListTemplate[] = [
  {
    key: "blank",
    label: "Blank",
    object: null,
    stages: [
      { label: "New", role: "open" },
      { label: "In progress", role: "active" },
      { label: "Done", role: "won" },
    ],
    fields: [],
  },
  {
    key: "beta_testers",
    label: "Beta testers",
    object: "person",
    stages: [
      { label: "Invited", role: "open" },
      { label: "Accepted", role: "active" },
      { label: "Active", role: "active" },
      { label: "Gave feedback", role: "active" },
      { label: "Done", role: "won" },
    ],
    fields: [
      { label: "Device", type: "select", options: ["Desktop", "Phone", "Tablet"] },
      { label: "Feedback", type: "text" },
      { label: "Joined on", type: "date" },
    ],
  },
  {
    key: "conference_contacts",
    label: "Conference contacts",
    object: "person",
    stages: [
      { label: "Met", role: "open" },
      { label: "Follow up", role: "active" },
      { label: "Meeting booked", role: "won" },
      { label: "Not now", role: "passed" },
    ],
    fields: [
      { label: "Where we met", type: "text" },
      { label: "Interest", type: "select", options: ["High", "Medium", "Low"] },
      { label: "Next step date", type: "date" },
    ],
  },
  {
    key: "wholesale_accounts",
    label: "Wholesale accounts",
    object: "company",
    stages: [
      { label: "Lead", role: "open" },
      { label: "Tasting booked", role: "active" },
      { label: "Trial order", role: "active" },
      { label: "Regular", role: "won" },
      { label: "Paused", role: "passed" },
    ],
    fields: [
      { label: "Weekly order", type: "currency" },
      { label: "Delivery day", type: "select", options: ["Mon", "Tue", "Wed", "Thu", "Fri"] },
      { label: "Breads", type: "multi_select", options: ["Sourdough", "Rye", "Focaccia", "Pastries"] },
      { label: "Account owner", type: "team_member" },
    ],
  },
  {
    key: "event_partners",
    label: "Event partners",
    object: "company",
    stages: [
      { label: "Idea", role: "open" },
      { label: "Talking", role: "active" },
      { label: "Confirmed", role: "active" },
      { label: "Done", role: "won" },
      { label: "Not this time", role: "passed" },
    ],
    fields: [
      { label: "Event date", type: "date" },
      { label: "Fee", type: "currency" },
      { label: "Contact role", type: "text" },
    ],
  },
];

export function listTemplate(key: ListTemplateKey): ListTemplate {
  return LIST_TEMPLATES.find((t) => t.key === key)!;
}

export interface FromTemplateInput {
  template: ListTemplateKey;
  /** The list's name; the template's own when none is given. */
  label?: string | null;
  description?: string | null;
  /** People or companies: the template's own when it has one, else this (Blank), else people. */
  object?: RecordFieldObject | null;
  /** A currency field's currency (ISO 4217): the brand's, from its time zone. */
  currency: string;
  key: string;
  nowIso: string;
  by: string | null;
  /** Ids for tests; random otherwise. */
  newStageId?: () => string;
  newFieldId?: () => string;
}

/** A new list from a starting point, its stage and field ids made now. Pure but for the random ids. */
export function listFromTemplate(input: FromTemplateInput): ListDefinition {
  const t = listTemplate(input.template);
  const object = t.object ?? input.object ?? "person";
  const stageId = input.newStageId ?? newStageId;
  const fieldId = input.newFieldId ?? newListFieldId;
  const stages: ListStage[] = t.stages.map((s) => ({ id: stageId(), label: s.label, role: s.role, archivedAt: null }));
  const fields: RecordField[] = t.fields.map((f) => ({
    key: fieldId(),
    label: f.label,
    type: f.type,
    object,
    ...(f.options ? { options: f.options.map((label) => ({ id: stageId(), label })) } : {}),
    ...(f.type === "currency" ? { currency: input.currency } : {}),
    archivedAt: null,
    createdAt: input.nowIso,
    createdBy: input.by,
  }));
  return {
    key: input.key,
    label: (input.label ?? "").trim() || t.label,
    object,
    description: input.description?.trim() ? input.description.trim() : null,
    stage: { options: stages },
    fields,
    template: t.key,
    version: 1,
    createdAt: input.nowIso,
    createdBy: input.by,
    changedAt: input.nowIso,
    changedBy: input.by,
    archivedAt: null,
    archivedBy: null,
  };
}
