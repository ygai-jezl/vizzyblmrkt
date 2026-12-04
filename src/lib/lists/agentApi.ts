import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { meaningsOf, numberKeys } from "@/lib/metrics/meanings";
import { identityScrubber } from "@/lib/audience/identityScrubber";
import { isVizzyFieldsEnabled, isVizzyTextFieldsEnabled } from "@/lib/audience/peopleFlags";
import { isContactPersonId } from "@/lib/ontology/person";
import { forTenant, isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { cutText, FIELD_TYPE_LABEL, liveOptions, VIZZY_TEXT_CHARS, vizzyReadsField, type FieldValue, type RecordField } from "@/lib/types/recordField";
import { isListId, liveListFields, type ListDefinition } from "@/lib/types/list";
import { readableLists } from "./definitions";
import { isListsEnabled } from "./flags";
import { countsForLists, entriesOfRecord, type ListCounts } from "./read";
import { daysSince } from "./display";
import { STAGE_ROLE_LABEL, STALE_DAYS } from "./stages";
import { HOLDS, LIST_AGENT } from "./words";

/**
 * For Vizzy's get_lists (/api/agent/lists, LISTS_ENABLED): the brand's lists as counts only. Each list
 * with what it holds, what it is for, each stage with its role, how many are in it and how many have
 * sat there 14 days or more, and its fields' names and types. With `personId` (the person in view)
 * and AUDIENCE_VIZZY_FIELDS_ENABLED on, that person's own entries: each list, stage, days in stage,
 * and only the values Vizzy may read (vizzyReadsField). Never a name, an address or a company name;
 * list, stage and field names are the team's own words, read as data. Read only. The brand comes
 * from the signed canvas token. 6 a minute and 60 an hour per brand.
 */

export type ApiResult = { status: number; body: unknown };

export const AGENT_LIMIT: RateLimitConfig = { prefix: "lists_agent", burstLimit: 6, hourlyLimit: 60 };

export async function listsAgentGate(req: Request, db?: FirestoreLike): Promise<{ ok: true; ctx: TenantContext } | { ok: false; result: ApiResult }> {
  if (!isListsEnabled()) return { ok: false, result: { status: 503, body: { error: "unavailable", message: LIST_AGENT.off } } };
  if (!isCanvasAuthConfigured()) return { ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: { status: 401, body: { error: "unauthorized", reason: verified.error } } };
  const ctx = tenantContextFromCanvasToken(verified.claims);
  if (await isRateLimited(`tenant:${ctx.tenantId}`, AGENT_LIMIT, { db })) return { ok: false, result: { status: 429, body: { error: "rate_limited" } } };
  return { ok: true, ctx };
}

/** A list as Vizzy reads it: counts and the team's own words for its stages and fields, nobody in it. */
function listForAgent(l: ListDefinition, c: ListCounts) {
  return {
    listId: l.key,
    name: l.label,
    holds: HOLDS[l.object].toLowerCase(),
    purpose: l.description,
    listEntries: c.total,
    stages: [
      ...c.stages.map((s) => ({ stageId: s.id, name: s.label, role: STAGE_ROLE_LABEL[s.role], listStageEntries: s.count, ...(s.stale !== null ? { listStageStale: s.stale } : {}) })),
      // Entries in a stage archived since: one row, so every entry is counted somewhere.
      ...(c.archivedStages ? [{ stageId: null, name: "No longer in use", role: null, listStageEntries: c.archivedStages }] : []),
    ],
    fields: liveListFields(l).map((f) => ({ fieldId: f.key, name: f.label, type: FIELD_TYPE_LABEL[f.type], ...(f.options ? { options: liveOptions(f).map((o) => o.label) } : {}) })),
  };
}

/** A value Vizzy may read, in words: option labels, a box, a number, an amount, a day, or text it may read (scrubbed and cut). */
function valueForAgent(f: RecordField, v: FieldValue, scrub: (s: string) => string): unknown {
  if (f.type === "select" || f.type === "status") return f.options?.find((o) => o.id === v)?.label ?? null;
  if (f.type === "multi_select") return (Array.isArray(v) ? v : [v]).map((id) => f.options?.find((o) => o.id === id)?.label).filter(Boolean);
  if (f.type === "text" && typeof v === "string") return cutText(scrub(v), VIZZY_TEXT_CHARS).text;
  if (f.type === "currency") return { minorUnits: v, currency: f.currency ?? null };
  return v;
}

export interface AgentListsDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

/** get_lists: every list in use (or one, by `listId`), and the person in view's own entries when Vizzy may read them. */
export async function agentLists(ctx: TenantContext, query: { listId?: string | null; personId?: string | null }, deps: AgentListsDeps = {}): Promise<ApiResult> {
  const all = await readableLists(ctx, {}, deps.db);
  const lists = query.listId ? all.filter((l) => l.key === query.listId) : all;
  if (query.listId && (!isListId(query.listId) || !lists.length)) return { status: 404, body: { status: "error", error: "list_not_found" } };
  const counts = await countsForLists(ctx, lists, { now: deps.now?.(), db: deps.db });
  const shown = lists.map((l, i) => listForAgent(l, counts[i]!));
  let person: unknown = undefined;
  if (query.personId) {
    if (!isVizzyFieldsEnabled()) person = { note: LIST_AGENT.personOff };
    else if (isContactPersonId(query.personId)) {
      const textFields = isVizzyTextFieldsEnabled();
      const rows = await entriesOfRecord(ctx, { personId: query.personId }, all, deps.db);
      const needsScrub = rows.some((r) => r.list.fields.some((f) => f.type === "text" && vizzyReadsField(f, textFields)));
      const contact = needsScrub ? await forTenant(ctx, deps.db).contacts.getById(query.personId) : null;
      const scrub = contact ? identityScrubber({ name: [contact.firstName, contact.lastName].filter(Boolean).join(" "), email: contact.email ?? null }) : null;
      const nowMs = (deps.now?.() ?? new Date()).getTime();
      person = {
        entries: rows.map(({ entry, list }) => ({
          listId: list.key,
          list: list.label,
          stage: list.stage.options.find((s) => s.id === entry.stage)?.label ?? null,
          daysInStage: daysSince(entry.stageAt, nowMs),
          values: Object.fromEntries(
            liveListFields(list)
              .filter((f) => vizzyReadsField(f, textFields) && entry.values?.[f.key] !== undefined)
              .map((f) => [f.label, valueForAgent(f, entry.values[f.key] as FieldValue, (t) => (scrub ? scrub(t) : t))]),
          ),
        })),
        note: LIST_AGENT.personNote,
      };
    }
  }
  const numbers = { lists: shown };
  return {
    status: 200,
    body: {
      status: "success",
      ...numbers,
      ...(person !== undefined ? { person } : {}),
      staleAfterDays: STALE_DAYS,
      meanings: meaningsOf(numberKeys(numbers)),
      note: LIST_AGENT.note,
    },
  };
}
