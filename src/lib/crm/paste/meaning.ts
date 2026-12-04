import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { comparableFields, typeFits } from "@/lib/audience/fieldMatch";
import { aiUsage } from "@/lib/plans/meter";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { RecordField } from "@/lib/types/recordField";
import type { PlanItem, PlanLists } from "./keep";

/**
 * Vizzy's meaning check for Paste keeps everything (PASTE_KEEP_ALL_ENABLED): one small model call
 * per pasted list, for the columns the look-alike rules found nothing for. Advice only: a match
 * becomes a question on the sheet ("Use Portfolio size, or create Investments made?"), never an
 * answer. It sees column names, types and up to 5 sample values with no address, phone number or
 * link in them (and none at all for a column about a person), and the brand's own field names and
 * types: never who anyone is. Free under the credit rule (FREE_PURPOSES.paste_fields), counted on
 * the meter. Fails soft: no model, a slow or odd answer, nothing matched.
 */

export const FIELD_MEANING_PROMPT = "paste.field_meaning";
const TIMEOUT_MS = 8_000;
const SAMPLES = 5;
const SAMPLE_CHARS = 60;
/** The most columns and fields sent at once. */
const MAX_COLUMNS = 40;
const MAX_FIELDS = 100;

const SCHEMA = {
  type: "object",
  properties: {
    matches: {
      type: "array",
      items: { type: "object", properties: { column: { type: "string" }, field: { type: "string" } }, required: ["column", "field"] },
    },
  },
  required: ["matches"],
} as const;

/** A sample that says nothing about who someone is: no address, phone number or link. */
export function safeSample(v: string): string | null {
  const t = v.replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (t.includes("@")) return null;
  if (/https?:\/\/|www\.|\.(com|net|org|io|co|ai|app|test)\b|linkedin/i.test(t)) return null;
  if ((t.match(/\d/g) ?? []).length >= 7) return null;
  return t.slice(0, SAMPLE_CHARS);
}

/** One line per column: its id, name, type and safe samples (none for a column about a person). */
export function columnsForPrompt(items: readonly PlanItem[], samples: ReadonlyMap<string, readonly string[]>): string {
  return items
    .map((it) => {
      const s = it.object === "person" ? [] : (samples.get(it.id) ?? []).map(safeSample).filter((x): x is string => !!x).slice(0, SAMPLES);
      const name = it.headers.join(" / ").replace(/[<>\n]/g, " ").slice(0, 120);
      return `- id ${it.id} | ${it.object === "person" ? "about a person" : "about a firm"} | name: ${name} | type: ${it.type}${s.length ? ` | e.g. ${s.join("; ")}` : ""}`;
    })
    .join("\n");
}

/** One line per field the brand has: its key, name, type and record. */
export function fieldsForPrompt(fields: readonly RecordField[]): string {
  return fields.map((f) => `- key ${f.key} | ${f.object === "person" ? "a person's" : "a firm's"} | name: ${f.label.replace(/[<>\n]/g, " ")} | type: ${f.type}`).join("\n");
}

export interface MeaningDeps {
  db?: FirestoreLike;
  generate?: typeof generateJsonWithSchema;
}

/**
 * The matches Vizzy suggests for the new columns: each a column id and a field key of a field the
 * brand has on that column's list, never a board field, of a type that can hold the column.
 */
export async function meaningCheck(
  ctx: TenantContext,
  input: { items: readonly PlanItem[]; samples: ReadonlyMap<string, readonly string[]>; lists: PlanLists },
  deps: MeaningDeps = {},
): Promise<Array<{ item: string; fieldKey: string }>> {
  const items = input.items.filter((it) => it.kind === "new").slice(0, MAX_COLUMNS);
  const fields = [...comparableFields(input.lists.person, "person"), ...comparableFields(input.lists.company, "company")].filter((f) => !f.preset).slice(0, MAX_FIELDS);
  if (!items.length || !fields.length) return [];
  const prompt = renderPrompt(FIELD_MEANING_PROMPT, { columns: columnsForPrompt(items, input.samples), fields: fieldsForPrompt(fields) });
  const text = await (deps.generate ?? generateJsonWithSchema)(prompt, {
    schema: SCHEMA as unknown as Record<string, unknown>,
    timeoutMs: TIMEOUT_MS,
    temperature: 0,
    thinkingBudget: 0,
    usage: aiUsage(ctx, "paste_fields", { db: deps.db }),
    region: ctx.region,
  }).catch(() => null);
  if (!text) return [];
  const answer = parseFirstJson(text) as { matches?: unknown } | null;
  const list = Array.isArray(answer?.matches) ? answer!.matches : [];
  const out: Array<{ item: string; fieldKey: string }> = [];
  const used = new Set<string>();
  for (const m of list) {
    const col = typeof (m as { column?: unknown })?.column === "string" ? (m as { column: string }).column : null;
    const key = typeof (m as { field?: unknown })?.field === "string" ? (m as { field: string }).field : null;
    const it = items.find((x) => x.id === col);
    const f = fields.find((x) => x.key === key);
    if (!it || !f || f.object !== it.object || !typeFits(it.type, f.type) || used.has(it.id)) continue;
    used.add(it.id);
    out.push({ item: it.id, fieldKey: f.key });
  }
  // Counted made (learning loops): the questions it raised go on the paste's card, whose Add or
  // Dismiss the paste's own stamp counts. Nothing learns from it (LOOPS.paste_fields is none).
  if (out.length) {
    const { stamp } = await learnedFor(ctx, "paste_fields", { promptId: FIELD_MEANING_PROMPT }).catch(() => ({ stamp: null }));
    if (stamp) await countMade(ctx, "paste_fields", stamp, { type: "agent_action", db: deps.db }).catch(() => undefined);
  }
  return out;
}
