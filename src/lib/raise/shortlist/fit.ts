import { z } from "zod";
import { readFieldList } from "@/lib/audience/fieldList";
import { fieldTag } from "@/lib/audience/fieldTags";
import { buildTest, CompanyConditionSchema, vizzyCompanyFields } from "@/lib/audience/agentCompanies";
import { describe, words } from "@/lib/audience/agentFields";
import { isVizzyCompanyTextEnabled } from "@/lib/audience/peopleFlags";
import { decidedBrandMap } from "@/lib/brandMap/store";
import { listRaiseDocs } from "@/lib/raise/docs/store";
import type { DeckStage } from "@/lib/raise/docs/types";
import { boardKind, raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Company } from "@/lib/types/company";
import type { FieldValue, RecordField } from "@/lib/types/recordField";
import { ROUND_WORDS } from "./words";

/**
 * Investors that fit (RAISE_SHORTLIST_ENABLED): what Raise Ops reads to shortlist firms. The firms
 * of the people on the board, each with its values of the Companies fields Vizzy may read (whatever
 * the brand called them), how many of its people sit at each kind of stage, and how many people are
 * linked to it; with the brand's category and statement from its saved brand map, and the round its
 * investor decks are for.
 *
 * Never a person: the board is read as each person's firm id only, by the indexes the board already
 * uses (tenantId, memberOf CONTAINS). A text field shows only whether it is set, as the company
 * filter does: Vizzy reads one firm (fund_read) for its text, scrubbed. Read only.
 */

export const FIT_LIMITS = {
  /** People read from one Stage option, for their firm ids. */
  peoplePerStage: 500,
  /** Firms read in one call, those with the most people still to contact first. */
  firms: 200,
  /** Firms one answer holds, at most (`limit`, default 100). */
  answer: 100,
  conditions: 10,
} as const;

export const FitQuerySchema = z
  .object({
    where: z.array(CompanyConditionSchema).max(FIT_LIMITS.conditions).optional(),
    limit: z.number().int().min(1).max(FIT_LIMITS.answer).optional(),
  })
  .strict();
export type FitQuery = z.infer<typeof FitQuerySchema>;

export interface FitFirm {
  companyId: string;
  name: string | null;
  domain: string;
  /** Everyone linked to the firm. */
  people: number;
  /** Its people on the board by the kind of stage they are at. */
  board: { toContact: number; inPlay: number; won: number; passed: number };
  /** Its values of the fields Vizzy may read, by the field's name: in words, null when unset, true or false for text. */
  values: Record<string, string | boolean | null>;
}

export type FitRead =
  | { ok: true; setUp: false }
  | {
      ok: true;
      setUp: true;
      board: "Investors" | "Funding";
      brand: { name: string | null; category: string | null; statement: string | null };
      /** The round the brand's investor decks are for, when they agree; null when unknown. */
      round: string | null;
      decks: Array<{ stage: DeckStage; round: string }>;
      fields: ReturnType<typeof describe>[];
      firms: FitFirm[];
      /** Firms matching, of the board's firms read. */
      total: number;
      /** Firms the board's people belong to. */
      boardFirms: number;
      /** People on the board with no firm linked: they can't be shortlisted by firm. */
      noFirm: number;
      /** False when the board had more people or firms than one read takes. */
      complete: boolean;
    }
  | { ok: false; status: number; error: string; field?: string };

const ROLE_KEY = { open: "toContact", active: "inPlay", won: "won", passed: "passed" } as const;

const isSet = (v: unknown) => v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0) && v !== "";

/** A firm's value as the fit read shows it: words for the seven types, set or not for text. */
function valueOf(f: RecordField, v: FieldValue | undefined): string | boolean | null {
  if (f.type === "text") return isSet(v);
  return v === undefined || v === null ? null : words(f, v);
}

/** The round the brand's own investor decks are for (a fund's copy follows its main deck), or null when they differ or there are none. */
function roundOf(decks: Array<{ stage: DeckStage }>): string | null {
  const stages = [...new Set(decks.map((d) => d.stage))];
  return stages.length === 1 ? ROUND_WORDS[stages[0]!] : null;
}

export async function readInvestorFit(ctx: TenantContext, query: FitQuery = {}, db?: FirestoreLike): Promise<FitRead> {
  const personFields = await readFieldList(ctx, "person", db);
  const rf = raiseFieldsOf(personFields.items);
  if (!rf.setUp || !rf.stage) return { ok: true, setUp: false };
  const repo = forTenant(ctx, db);

  // The board, as firm ids only, by the kind of stage each person is at.
  const live = rf.stage.options.filter((o) => !o.archived);
  const read = await Promise.all(
    live.map((o) => repo.contacts.findFields(["companyId"] as const, { where: [["memberOf", "array-contains", fieldTag(rf.stage!.field.key, o.optionId)]], limit: FIT_LIMITS.peoplePerStage + 1 })),
  );
  let complete = true;
  let noFirm = 0;
  const byFirm = new Map<string, FitFirm["board"]>();
  live.forEach((o, i) => {
    const rows = read[i]!;
    if (rows.length > FIT_LIMITS.peoplePerStage) complete = false;
    for (const r of rows.slice(0, FIT_LIMITS.peoplePerStage)) {
      const id = (r as { companyId?: unknown }).companyId;
      if (typeof id !== "string" || !id) {
        noFirm += 1;
        continue;
      }
      const tally = byFirm.get(id) ?? { toContact: 0, inPlay: 0, won: 0, passed: 0 };
      tally[ROLE_KEY[o.role]] += 1;
      byFirm.set(id, tally);
    }
  });

  // The firms with the most people still to contact first, then the most in play.
  const ranked = [...byFirm.entries()].sort((a, b) => b[1].toContact - a[1].toContact || b[1].inPlay - a[1].inPlay || a[0].localeCompare(b[0]));
  if (ranked.length > FIT_LIMITS.firms) complete = false;
  const chosen = ranked.slice(0, FIT_LIMITS.firms);

  const [companyFields, companies, map, decks] = await Promise.all([
    readFieldList(ctx, "company", db),
    Promise.all(chosen.map(([id]) => repo.companies.getById(id).catch(() => null))),
    decidedBrandMap(ctx, db).catch(() => null),
    listRaiseDocs(ctx, { db }).catch(() => []),
  ]);
  const fields = vizzyCompanyFields(companyFields.items, isVizzyCompanyTextEnabled());
  const tests: Array<(v: Record<string, FieldValue>) => boolean> = [];
  for (const c of query.where ?? []) {
    const t = buildTest(c, fields);
    if (!t.ok) return { ok: false, status: 400, error: t.error, field: t.field };
    tests.push((values) => t.test(values[t.field.key]));
  }

  const firms: FitFirm[] = [];
  chosen.forEach(([, board], i) => {
    const co = companies[i] as Company | null;
    if (!co) return;
    const values = (co.fields ?? {}) as Record<string, FieldValue>;
    if (!tests.every((t) => t(values))) return;
    firms.push({
      companyId: co.id,
      name: co.name ?? null,
      domain: co.domain,
      people: co.contactCount ?? 0,
      board,
      values: Object.fromEntries(fields.map((f) => [f.label, valueOf(f, values[f.key])])),
    });
  });

  const investorDecks = decks.filter((d) => d.audience === "investor" && !d.fund);
  const identity = map?.identity;
  return {
    ok: true,
    setUp: true,
    board: boardKind(rf.kinds) === "funding" ? "Funding" : "Investors",
    brand: { name: identity?.name || null, category: identity?.category || null, statement: identity?.statement || null },
    round: roundOf(investorDecks),
    decks: investorDecks.map((d) => ({ stage: d.stage, round: ROUND_WORDS[d.stage] })),
    fields: fields.map((f) => describe(f)),
    firms: firms.slice(0, query.limit ?? FIT_LIMITS.answer),
    total: firms.length,
    boardFirms: byFirm.size,
    noFirm,
    complete,
  };
}
