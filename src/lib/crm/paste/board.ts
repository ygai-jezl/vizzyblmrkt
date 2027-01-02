import { z } from "zod";
import { FIELD_LIMITS, OPTION_ID, type RecordField } from "@/lib/types/recordField";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { FUNDING_ONLY } from "@/lib/raise/pipeline/presets";
import { fillable } from "./columns";

/**
 * Put them on the board (RAISE_REASONS_ENABLED, with the board and keep-all paste): a pasted card can
 * name one Stage option that everyone on it starts at, so a pasted investor list lands on the
 * Investors (or Funding) board with an Intro panel each. The firm's name on a person's row fills
 * their Firm too, as the board, the Intro panel and a fund's deck read the fund from Firm.
 *
 * Only ever fills what is empty: a Stage or Firm column on the row wins, and someone already here
 * keeps the Stage and Firm they have, so a stage never moves back. Found by the fields' presets,
 * never by label, like the board. Pure and client safe.
 */

export const PasteBoardTarget = z.object({ stage: z.string().regex(OPTION_ID) }).strict();
export type PasteBoardTargetInput = z.infer<typeof PasteBoardTarget>;

export interface BoardFill {
  /** The Stage field's key and the option everyone starts at. */
  stageKey: string;
  stage: string;
  stageLabel: string;
  /** The Firm field's key, when the brand has a live text Firm field. */
  firmKey: string | null;
}

/** What the board choice fills on People, or null when that Stage option isn't in use. */
export function boardFillOf(personItems: readonly RecordField[], stage: string): BoardFill | null {
  const rf = raiseFieldsOf(personItems);
  if (!rf.stage || !fillable(rf.stage.field)) return null;
  const option = rf.stage.options.find((o) => o.optionId === stage && !o.archived);
  if (!option) return null;
  const firm = rf.byPreset["raise.firm"];
  return { stageKey: rf.stage.field.key, stage: option.optionId, stageLabel: option.label, firmKey: firm && firm.type === "text" && fillable(firm) ? firm.key : null };
}

/** Whether a stage is a loan's or a grant's own, so a list that starts there is of no investors. */
export function isFundingStage(personItems: readonly RecordField[], stage: string): boolean {
  const preset = raiseFieldsOf(personItems).stage?.options.find((o) => o.optionId === stage)?.preset;
  return !!preset && FUNDING_ONLY.has(preset);
}

/** A firm's name as a Firm value: one line, trimmed, at most a text field's length; null when empty. */
export function firmValue(name: string | null | undefined): string | null {
  const v = (name ?? "").replace(/\s+/g, " ").trim();
  return v ? v.slice(0, FIELD_LIMITS.textChars) : null;
}

/**
 * The values the board choice adds to one person row's: Stage, and Firm from the firm's name, each
 * only when the row's own columns left it empty. `held`: what their record has, for someone already
 * here, so only their empty ones count.
 */
export function boardValues(fill: BoardFill, row: { firmName?: string | null }, values: Readonly<Record<string, unknown>>, held?: Readonly<Record<string, unknown>> | null): Record<string, string> {
  const out: Record<string, string> = {};
  const empty = (key: string) => values[key] === undefined && held?.[key] === undefined;
  if (empty(fill.stageKey)) out[fill.stageKey] = fill.stage;
  const firm = firmValue(row.firmName);
  if (fill.firmKey && firm && empty(fill.firmKey)) out[fill.firmKey] = firm;
  return out;
}

/** The choices the paste box offers: the board's live stages, and the one it starts at from the board. */
export interface BoardChoice {
  stages: Array<{ optionId: string; label: string }>;
  /** The board's first open stage (Research, or Plan for funding): the start when pasting from the board. */
  first: string | null;
}

/** The box's board choice for a brand's People fields, or null when there is no board. */
export function boardChoiceOf(personItems: readonly RecordField[]): BoardChoice | null {
  const rf = raiseFieldsOf(personItems);
  if (!rf.stage || !fillable(rf.stage.field)) return null;
  const live = rf.stage.options.filter((o) => !o.archived);
  if (!live.length) return null;
  const open = live.filter((o) => o.role === "open");
  // Raising first when the field holds both kits, as the board is named for it then.
  const first = open.find((o) => o.preset === "research") ?? open[0] ?? null;
  return { stages: live.map((o) => ({ optionId: o.optionId, label: o.label })), first: first?.optionId ?? null };
}
