import { minorToAmount, optionLabel, type FieldValue, type RecordField } from "@/lib/types/recordField";
import type { ListDefinition, ListStage } from "@/lib/types/list";
import { LIST_WORDS } from "./words";

/**
 * How lists show a value, a day and time in a stage (piece E). Pure and client safe: the table, the
 * board, In lists and the history read the same words.
 */

const DAY_MS = 86_400_000;

/** A day stored as YYYY-MM-DD or an instant, as "3 Sep 2026", whatever the viewer's time zone. */
export function dayText(v: string): string {
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T12:00:00.000Z` : v);
  return Number.isFinite(ms) ? new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : v;
}

/** Whole days since an instant, at least 0. */
export function daysSince(iso: string, nowMs: number = Date.now()): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.max(0, Math.floor((nowMs - ms) / DAY_MS)) : 0;
}

/** A list value in words, or null for none: option labels, Yes or No, an amount with its currency, a day, a team member's name. */
export function listValueText(field: RecordField, value: FieldValue | undefined | null, team: ReadonlyArray<{ id: string; name: string }> = []): string | null {
  if (value === undefined || value === null || (Array.isArray(value) && !value.length)) return null;
  switch (field.type) {
    case "select":
    case "status":
      return optionLabel(field, String(value)) ?? "An option no longer in use";
    case "multi_select":
      return (Array.isArray(value) ? value : [value]).map((id) => optionLabel(field, String(id)) ?? "An option no longer in use").join(", ");
    case "checkbox":
      return value ? "Yes" : "No";
    case "currency":
      return typeof value === "number" ? `${minorToAmount(value, field.currency)} ${field.currency ?? ""}`.trim() : String(value);
    case "date":
      return dayText(String(value));
    case "team_member":
      return team.find((m) => m.id === value)?.name ?? "Former team member";
    default:
      return String(value);
  }
}

/** A stage's name, or the words for one no longer on the list. */
export function stageName(list: Pick<ListDefinition, "stage">, id: string): string {
  return list.stage.options.find((s) => s.id === id)?.label ?? "A stage no longer in use";
}

/** "In play" style hint for a stage, its role in words. */
export function stageOf(list: Pick<ListDefinition, "stage">, id: string): ListStage | null {
  return list.stage.options.find((s) => s.id === id) ?? null;
}

/** "41 days" in a stage. */
export function inStageText(stageAt: string, nowMs?: number): string {
  return LIST_WORDS.days(daysSince(stageAt, nowMs));
}
