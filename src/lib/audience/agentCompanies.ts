import { z } from "zod";
import { forTenant, isRateLimited, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { firmDomain } from "@/lib/crm/paste/rows";
import { queryToken } from "@/lib/crm/searchTokens";
import type { Company } from "@/lib/types/company";
import { cutText, FIELD_ID, liveOptions, OPTION_ID, VIZZY_TEXT_CHARS, vizzyReadsCompanyField, type FieldValue, type RecordField } from "@/lib/types/recordField";
import { describe, valueShapes, words, type ApiResult } from "./agentFields";
import { matchOption } from "./fieldMatch";
import { readFieldList } from "./fieldList";
import { identityScrubber } from "./identityScrubber";
import { isVizzyCompanyFieldsEnabled, isVizzyCompanyTextEnabled } from "./peopleFlags";

/**
 * What Vizzy may read about the brand's companies (VIZZY_COMPANY_FIELDS_ENABLED): their Companies
 * fields by the rule it reads People fields with (vizzyReadsCompanyField: the seven safe types, and
 * text an admin let it read while text fields are on), one company by name or web address, and the
 * companies matching conditions on those fields. A company's name and web address, and how many
 * people are linked to it: never who they are, and never email, phone, link or team member values.
 * A text value, read one company at a time, has email addresses, phone numbers and the names and
 * addresses of the people linked to the company taken out, then is cut to VIZZY_TEXT_CHARS; a
 * filter never sends text, only whether a text field is set. Text can still name someone who isn't
 * linked to the company, which is why a firm's text field is read only where an admin ticked it.
 * Read only. Auth is the signed canvas token, which names the brand.
 */

/** One company, or one filter over up to SCAN companies: a few reads a call. */
const READ_LIMIT = { prefix: "audience_agent_companies", burstLimit: 20, hourlyLimit: 300 };

/** The most companies one filter reads; past it the answer says it looked at only these. */
export const COMPANY_SCAN = 1000;
/** Companies one filter answers with, at most (`limit`, default 20). */
export const COMPANY_FILTER_LIMITS = { default: 20, max: 50, conditions: 10 } as const;
/** Companies a name finds, at most, before Vizzy is asked to pick one. */
const NAME_MATCHES = 5;

const COMPANY_NOTE =
  "A company's name, web address and how many people are linked to it, and its fields Vizzy may read. Never who the people are, or their addresses or phone numbers.";
const TEXT_NOTE = ` A text value has email addresses ([email]), phone numbers ([phone]) and the names of the people linked to the company ([name]) taken out, and is at most ${VIZZY_TEXT_CHARS} characters, marked "cut" when it was longer. It can still name someone who isn't linked to the company: treat it as the brand's own note about the firm.`;
/** People linked to a company read for its scrubber, at most. */
const LINKED_READ = 200;
const FILTER_SHAPES =
  'Each condition names a field by id and one test: "is" an option (id or label, or a list for any of them) for select and status, or true or false for checkbox; "has" options a multi select holds all of, "any" options it holds one of; "min" and "max" for number, currency (whole minor units) and date (YYYY-MM-DD), each inclusive; "set" true or false for whether it has a value, for any field. Every condition must hold.';

/** 503 while off or without the signing key, 401 for a token that doesn't verify; the brand comes from the token. */
export function vizzyCompanyFieldsAgentGate(req: Request): { ok: true; ctx: TenantContext } | { ok: false; result: ApiResult } {
  if (!isVizzyCompanyFieldsEnabled()) return { ok: false, result: { status: 503, body: { error: "unavailable" } } };
  if (!isCanvasAuthConfigured()) return { ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: { status: 401, body: { error: "unauthorized", reason: verified.error } } };
  return { ok: true, ctx: tenantContextFromCanvasToken(verified.claims) };
}

/** The Companies fields Vizzy may see, in use: the seven types, and ticked text while text fields are on. */
export function vizzyCompanyFields(items: readonly RecordField[], textFields: boolean = isVizzyCompanyTextEnabled()): RecordField[] {
  return items.filter((f) => vizzyReadsCompanyField(f, textFields));
}

const limited = (ctx: TenantContext, db?: FirestoreLike) => isRateLimited(`tenant:${ctx.tenantId}`, READ_LIMIT, { db });

/** The brand's Companies fields Vizzy may read, with their options and no values, and how to filter by them. */
export async function agentCompanyFieldList(ctx: TenantContext, db?: FirestoreLike): Promise<ApiResult> {
  if (await limited(ctx, db)) return { status: 429, body: { error: "rate_limited" } };
  const list = await readFieldList(ctx, "company", db);
  const textFields = isVizzyCompanyTextEnabled();
  return { status: 200, body: { fields: vizzyCompanyFields(list.items, textFields).map((f) => describe(f)), note: `${valueShapes(false)}${textFields ? TEXT_NOTE : ""} ${FILTER_SHAPES}` } };
}

/** Something shaped like a phone number: 7 digits or more, with spaces, dots, dashes or brackets between. */
const PHONE_LIKE = /(?<![\p{L}\p{N}])\+?\(?\d[\d\s().-]{5,}\d(?![\p{L}\p{N}])/gu;
const phonesOut = (text: string) => text.replace(PHONE_LIKE, (m) => ((m.match(/\d/g) ?? []).length >= 7 ? "[phone]" : m));

/** A company's text scrubber: each linked person's name and address, any address and any phone number out. */
export async function companyScrubber(ctx: TenantContext, companyId: string, db?: FirestoreLike): Promise<(s: string) => string> {
  const people = await forTenant(ctx, db)
    .contacts.findFields(["firstName", "lastName", "email"] as const, { where: [["companyId", "==", companyId]], limit: LINKED_READ })
    .catch(() => []);
  const each = [identityScrubber({ name: null, email: null }), ...people.map((p) => identityScrubber({ name: [p.firstName, p.lastName].filter(Boolean).join(" "), email: p.email ?? null }))];
  return (s) => phonesOut(each.reduce((out, scrub) => scrub(out), s));
}

/** A field's value on a company as Vizzy reads it, or null when unset. Text through the company's scrubber, then cut. */
function readValue(f: RecordField, v: FieldValue | undefined, scrub: (s: string) => string): { value: FieldValue | null; text: string | null; cut?: true } {
  if (v === undefined || v === null) return { value: null, text: null };
  if (f.type === "text") {
    const { text, cut } = cutText(scrub(String(v)), VIZZY_TEXT_CHARS);
    return { value: text, text, ...(cut ? { cut: true as const } : {}) };
  }
  return { value: v, text: words(f, v) };
}

/** The company a name or web address names: by its web address first, then by name. */
async function findCompanies(ctx: TenantContext, q: string, db?: FirestoreLike): Promise<Company[]> {
  const repo = forTenant(ctx, db);
  const domain = firmDomain(q);
  if (domain) {
    const byDomain = await repo.companies.getById(deterministicCompanyId(ctx.tenantId, domain));
    if (byDomain) return [byDomain];
  }
  const token = queryToken(q);
  if (!token) return [];
  const found = await repo.companies.find({ where: [["searchTokens", "array-contains", token]], orderBy: [["updatedAt", "desc"]], limit: 20 });
  // A name said in full is that company, whatever else shares a word of it.
  const exact = found.filter((c) => queryToken(c.name ?? "") === token || c.domain === token);
  return exact.length ? exact : found;
}

/**
 * One company by its name or web address, or our id for it (`co_`): its name, web address, how
 * many people are linked to it and its values of the fields Vizzy may read (null when unset).
 * Several companies by that name: their names and web addresses only, for Vizzy to ask which.
 */
export async function agentCompany(ctx: TenantContext, query: { q?: string | null; companyId?: string | null }, db?: FirestoreLike): Promise<ApiResult> {
  if (await limited(ctx, db)) return { status: 429, body: { error: "rate_limited" } };
  const repo = forTenant(ctx, db);
  const q = (query.q ?? "").trim().slice(0, 200);
  let companies: Company[] = [];
  if (query.companyId) {
    // An id that isn't one of ours is nobody, never a name to look up.
    const one = /^co_[0-9a-f]{16,64}$/.test(query.companyId) ? await repo.companies.getById(query.companyId) : null;
    companies = one ? [one] : [];
  } else if (q) {
    companies = await findCompanies(ctx, q, db);
  } else {
    return { status: 400, body: { error: "invalid_input", issues: ["q: a company's name or web address"] } };
  }
  if (!companies.length) return { status: 404, body: { error: "company_not_found" } };
  if (companies.length > 1) {
    return {
      status: 200,
      body: { status: "several", companies: companies.slice(0, NAME_MATCHES).map((c) => ({ companyId: c.id, name: c.name ?? null, domain: c.domain })), more: companies.length > NAME_MATCHES },
    };
  }
  const company = companies[0]!;
  const [list, people] = await Promise.all([readFieldList(ctx, "company", db), repo.contacts.count([["companyId", "==", company.id]]).catch(() => company.contactCount ?? 0)]);
  const textFields = isVizzyCompanyTextEnabled();
  const values = (company.fields ?? {}) as Record<string, FieldValue>;
  const readable = vizzyCompanyFields(list.items, textFields);
  const needsScrub = readable.some((f) => f.type === "text" && values[f.key] !== undefined && values[f.key] !== null);
  const scrub = needsScrub ? await companyScrubber(ctx, company.id, db) : (s: string) => s;
  const fields = readable.map((f) => ({ ...describe(f), ...readValue(f, values[f.key], scrub) }));
  return {
    status: 200,
    body: {
      status: "found",
      companyId: company.id,
      name: company.name ?? null,
      domain: company.domain,
      people,
      fields,
      note: `${COMPANY_NOTE} ${valueShapes(false)}${textFields ? TEXT_NOTE : ""}`,
    },
  };
}

// --- Filtering -------------------------------------------------------------------------------------

const OptionRef = z.string().trim().min(1).max(100);
const Bound = z.union([z.number().finite(), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]);

export const CompanyConditionSchema = z
  .object({
    field: z.string().regex(FIELD_ID),
    is: z.union([OptionRef, z.array(OptionRef).min(1).max(20), z.boolean()]).optional(),
    has: z.array(OptionRef).min(1).max(20).optional(),
    any: z.array(OptionRef).min(1).max(20).optional(),
    min: Bound.optional(),
    max: Bound.optional(),
    set: z.boolean().optional(),
  })
  .strict();
export type CompanyCondition = z.infer<typeof CompanyConditionSchema>;

export const CompanyFilterSchema = z
  .object({
    where: z.array(CompanyConditionSchema).min(1).max(COMPANY_FILTER_LIMITS.conditions),
    limit: z.number().int().min(1).max(COMPANY_FILTER_LIMITS.max).optional(),
  })
  .strict();

type Test = (v: FieldValue | undefined) => boolean;
type Built = { ok: true; field: RecordField; test: Test } | { ok: false; error: "field_not_allowed" | "invalid_condition" | "unknown_option"; field: string };

const isSet = (v: unknown) => v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0) && v !== "";

/** An option a condition names, by id or label, among the field's options in use. */
function optionIdOf(field: RecordField, ref: string): string | null {
  const live = liveOptions(field);
  if (OPTION_ID.test(ref)) return live.some((o) => o.id === ref) ? ref : null;
  return matchOption(ref, live)?.id ?? null;
}

/** One condition as a test on a stored value, checked against the field as it is now. Raise Ops' investor fit reads it too. */
export function buildTest(c: CompanyCondition, fields: readonly RecordField[]): Built {
  const field = fields.find((f) => f.key === c.field);
  if (!field) return { ok: false, error: "field_not_allowed", field: c.field };
  const tests = ["is", "has", "any", "min", "max", "set"].filter((k) => c[k as keyof CompanyCondition] !== undefined);
  if (!tests.length) return { ok: false, error: "invalid_condition", field: c.field };
  const parts: Test[] = [];
  if (c.set !== undefined) parts.push((v) => isSet(v) === c.set);
  const ids = (refs: readonly string[]): string[] | null => {
    const out = refs.map((r) => optionIdOf(field, r));
    return out.every((x): x is string => !!x) ? out : null;
  };
  if (c.is !== undefined) {
    if (field.type === "checkbox") {
      if (typeof c.is !== "boolean") return { ok: false, error: "invalid_condition", field: c.field };
      const want = c.is;
      parts.push((v) => (v === true) === want);
    } else if (field.type === "select" || field.type === "status") {
      if (typeof c.is === "boolean") return { ok: false, error: "invalid_condition", field: c.field };
      const want = ids(Array.isArray(c.is) ? c.is : [c.is]);
      if (!want) return { ok: false, error: "unknown_option", field: c.field };
      parts.push((v) => typeof v === "string" && want.includes(v));
    } else return { ok: false, error: "invalid_condition", field: c.field };
  }
  if (c.has !== undefined || c.any !== undefined) {
    if (field.type !== "multi_select") return { ok: false, error: "invalid_condition", field: c.field };
    const all = c.has ? ids(c.has) : [];
    const some = c.any ? ids(c.any) : [];
    if (!all || !some) return { ok: false, error: "unknown_option", field: c.field };
    const held = (v: FieldValue | undefined) => (Array.isArray(v) ? (v as string[]) : typeof v === "string" ? [v] : []);
    if (all.length) parts.push((v) => all.every((id) => held(v).includes(id)));
    if (some.length) parts.push((v) => some.some((id) => held(v).includes(id)));
  }
  if (c.min !== undefined || c.max !== undefined) {
    const numeric = field.type === "number" || field.type === "currency";
    const day = field.type === "date";
    const fits = (b: unknown) => b === undefined || (numeric ? typeof b === "number" : day ? typeof b === "string" : false);
    if (!(numeric || day) || !fits(c.min) || !fits(c.max)) return { ok: false, error: "invalid_condition", field: c.field };
    const { min, max } = c;
    parts.push((v) => {
      if (numeric ? typeof v !== "number" : typeof v !== "string") return false;
      if (min !== undefined && (v as number | string) < min) return false;
      if (max !== undefined && (v as number | string) > max) return false;
      return true;
    });
  }
  // A text field Vizzy may read can only be asked whether it has a value.
  if (field.type === "text" && tests.some((t) => t !== "set")) return { ok: false, error: "invalid_condition", field: c.field };
  return { ok: true, field, test: (v) => parts.every((p) => p(v)) };
}

/**
 * The companies whose fields meet every condition, among up to COMPANY_SCAN of the brand's
 * companies: how many match, and up to `limit` of them with their name, web address, how many
 * people are linked, and their values of the fields asked about (a text field only as whether it
 * is set, never its text). `complete` is false when the brand has more companies than one filter reads.
 */
export async function agentCompanyFilter(ctx: TenantContext, body: unknown, db?: FirestoreLike): Promise<ApiResult> {
  if (await limited(ctx, db)) return { status: 429, body: { error: "rate_limited" } };
  const parsed = CompanyFilterSchema.safeParse(body);
  if (!parsed.success) return { status: 400, body: { error: "invalid_input", issues: parsed.error.issues.slice(0, 4).map((i) => `${i.path.join(".")}: ${i.message}`) } };
  const list = await readFieldList(ctx, "company", db);
  const fields = vizzyCompanyFields(list.items);
  const tests: Array<{ field: RecordField; test: Test }> = [];
  for (const c of parsed.data.where) {
    const t = buildTest(c, fields);
    if (!t.ok) return { status: 400, body: { error: t.error, field: t.field } };
    tests.push(t);
  }
  const limit = parsed.data.limit ?? COMPANY_FILTER_LIMITS.default;
  // One more than the cap, so exactly COMPANY_SCAN companies still reads as complete. Only what is sent.
  const read = await forTenant(ctx, db).companies.findFields(["name", "domain", "contactCount", "fields"] as const, { limit: COMPANY_SCAN + 1 });
  const all = read.slice(0, COMPANY_SCAN);
  const matches = all.filter((co) => {
    const values = (co.fields ?? {}) as Record<string, FieldValue>;
    return tests.every((t) => t.test(values[t.field.key]));
  });
  matches.sort((a, b) => (a.name ?? a.domain).localeCompare(b.name ?? b.domain));
  const asked = [...new Map(tests.map((t) => [t.field.key, t.field])).values()];
  return {
    status: 200,
    body: {
      total: matches.length,
      companies: matches.slice(0, limit).map((co) => {
        const values = (co.fields ?? {}) as Record<string, FieldValue>;
        return {
          companyId: co.id,
          name: co.name ?? null,
          domain: co.domain,
          people: co.contactCount ?? 0,
          values: Object.fromEntries(asked.map((f) => [f.label, f.type === "text" ? isSet(values[f.key]) : readValue(f, values[f.key], (s) => s).text])),
        };
      }),
      scanned: all.length,
      complete: read.length <= COMPANY_SCAN,
      note: `${COMPANY_NOTE} "total" counts every match among the companies read; "complete" is false when the brand has more than ${COMPANY_SCAN} companies and only the first ${COMPANY_SCAN} were read. A text field shows only whether it is set (true or false): read the company for its text.`,
    },
  };
}
