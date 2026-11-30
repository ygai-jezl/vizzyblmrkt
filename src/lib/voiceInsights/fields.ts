import { quoteKey } from "@/lib/agents/grounding";
import { readFieldList } from "@/lib/audience/fieldList";
import { suggestFieldChanges, vizzyValueFits, type SuggestError, type SuggestResult } from "@/lib/audience/fieldSuggestions";
import { isVizzyFieldsEnabled, isVizzyTextFieldsEnabled } from "@/lib/audience/peopleFlags";
import type { EventActor } from "@/lib/ontology/events";
import { personIdForSignup } from "@/lib/ontology/personRef";
import type { TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { checkFieldValue, isCalendarDay, liveOptions, vizzyReadsField, type FieldValue, type RecordField } from "@/lib/types/recordField";
import type { Signup } from "@/lib/types/signup";
import type { FieldCandidate, InsightField } from "./read";

/**
 * Fields suggested from a sign-up voice chat (VOICE_INSIGHTS_ENABLED with
 * AUDIENCE_VIZZY_FIELDS_ENABLED, ADR-0032, decision 20). The read is offered only the fields Vizzy
 * may read; each value it found, resting on the person's own words, becomes Vizzy's suggestion
 * through suggestFieldChanges on the server, with a `voice_chat` signal naming the sign-up. Someone
 * on the team confirms it on the person's page or in Review. No words enter Vizzy's chat.
 *
 * The suggestion never quotes the person: everyone on the team reads suggestions, and only admins
 * read the chat and its summary (decision 41). The quotes ground each value in ./read.ts and stop
 * there; the page and Review name the launch it came from instead (./source.ts).
 */

/** The types a spoken value can be read into. An amount's minor units can't be heard safely, so currency is left out. */
const SPOKEN_TYPES = new Set(["select", "status", "multi_select", "checkbox", "number", "date", "text"]);

/** The brand's person fields the read may give values for: Vizzy may read them and a value can be spoken. */
export function insightFieldsOf(items: readonly RecordField[], textFields: boolean): InsightField[] {
  return items
    .filter((f) => vizzyReadsField(f, textFields) && SPOKEN_TYPES.has(f.type))
    .map((f) => ({ key: f.key, label: f.label, type: f.type, ...(f.options ? { options: liveOptions(f).map((o) => o.label) } : {}) }));
}

/** The person fields the read is offered, or none while Vizzy's field suggestions are off. */
export async function insightFieldsFor(ctx: TenantContext, db?: FirestoreLike): Promise<{ offered: InsightField[]; items: RecordField[] }> {
  if (!isVizzyFieldsEnabled()) return { offered: [], items: [] };
  const list = await readFieldList(ctx, "person", db).catch(() => null);
  const items = (list?.items ?? []).filter((f) => !f.archivedAt);
  return { offered: insightFieldsOf(items, isVizzyTextFieldsEnabled()), items };
}

/** One option by its label (or id), as spoken: case, spacing and punctuation aside. */
function optionId(field: RecordField, said: string): string | null {
  const key = quoteKey(said);
  return liveOptions(field).find((o) => quoteKey(o.label) === key || o.id === said)?.id ?? null;
}

const YES = new Set(["yes", "true", "y", "1"]);
/**
 * A number as the prompt asks for it: digits, with "." before any decimals. A comma is never read,
 * since "3,5" and "3,500" mean different numbers in different languages; such a value is skipped.
 */
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;
const NO = new Set(["no", "false", "n", "0"]);

/** A spoken value as the field stores it, or undefined when it can't be one. Pure. */
export function spokenValue(field: RecordField, said: string): FieldValue | undefined {
  const v = said.trim();
  if (!v) return undefined;
  switch (field.type) {
    case "select":
    case "status":
      return optionId(field, v) ?? undefined;
    case "multi_select": {
      const ids = v.split(/[,;]| and /).map((p) => optionId(field, p)).filter((id): id is string => !!id);
      return ids.length ? [...new Set(ids)] : undefined;
    }
    case "checkbox": {
      const k = quoteKey(v);
      return YES.has(k) ? true : NO.has(k) ? false : undefined;
    }
    case "number": {
      if (!PLAIN_NUMBER.test(v)) return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    }
    case "date":
      return isCalendarDay(v) ? v : undefined;
    case "text":
      return v;
    default:
      return undefined;
  }
}

/** A refusal naming one field, which the suggestion can go on without. */
const ONE_FIELD: ReadonlySet<SuggestError> = new Set(["invalid_value", "field_not_allowed", "archived_field", "unknown_field"]);

/**
 * Suggest the values the chat gave for this sign-up's person, as one suggestion, with no reason of
 * its own: the `voice_chat` signal says where it came from. Null when there is nothing to suggest
 * or no person to suggest it for. A value the field can't take is left out before the suggestion is
 * made, and one refused for a reason only the save sees (such as a text value Vizzy read cut) is
 * dropped on its own, so the other values still go.
 */
export async function suggestFromChat(
  ctx: TenantContext,
  input: { signup: Pick<Signup, "id" | "email" | "phone">; candidates: readonly FieldCandidate[]; items: readonly RecordField[]; by: EventActor },
  deps: { db?: FirestoreLike; nowMs?: number } = {},
): Promise<SuggestResult | null> {
  const personId = personIdForSignup(ctx.tenantId, input.signup);
  if (!personId || !input.candidates.length) return null;
  const byKey = new Map(input.items.map((f) => [f.key, f]));
  const changes: Record<string, FieldValue> = {};
  for (const c of input.candidates) {
    const field = byKey.get(c.fieldId);
    const value = field ? spokenValue(field, c.value) : undefined;
    if (!field || value === undefined) continue;
    const check = checkFieldValue(field, value);
    if (!check.ok || check.value === null || !vizzyValueFits(field, check.value)) continue;
    changes[c.fieldId] = check.value;
  }
  // Each round drops the one field the save refused, so this ends within one round a field.
  for (;;) {
    if (!Object.keys(changes).length) return null;
    const r = await suggestFieldChanges(
      ctx,
      { personId, changes, why: null },
      { db: deps.db, nowMs: deps.nowMs, requestedBy: input.by, signals: [{ kind: "voice_chat", ref: input.signup.id }] },
    );
    if (r.ok || !r.fieldId || !ONE_FIELD.has(r.error) || !(r.fieldId in changes)) return r;
    delete changes[r.fieldId];
  }
}
