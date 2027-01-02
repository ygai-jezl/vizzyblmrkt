import { z } from "zod";
import { readFieldList } from "@/lib/audience/fieldList";
import { fieldTag } from "@/lib/audience/fieldTags";
import { buildTest, COMPANY_SCAN, CompanyConditionSchema, vizzyCompanyFields } from "@/lib/audience/agentCompanies";
import { describe, words } from "@/lib/audience/agentFields";
import { isVizzyCompanyTextEnabled } from "@/lib/audience/peopleFlags";
import { decidedBrandMap } from "@/lib/brandMap/store";
import { countryName } from "@/lib/raise/brief/countries";
import { isRaiseBriefEnabled } from "@/lib/raise/brief/flags";
import { ROUND_LABEL } from "@/lib/raise/brief/labels";
import { savedLine } from "@/lib/raise/brief/words";
import { listRaiseDocs } from "@/lib/raise/docs/store";
import type { DeckStage } from "@/lib/raise/docs/types";
import { boardKind, raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { forTenant, getTenantById, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Company } from "@/lib/types/company";
import type { FieldValue, RecordField } from "@/lib/types/recordField";
import { ROUND_WORDS } from "./words";

/**
 * Investors that fit (RAISE_SHORTLIST_ENABLED): what Raise Ops reads to shortlist firms. The firms
 * of the people on the board, each with its values of the Companies fields Vizzy may read (whatever
 * the brand called them), how many of its people sit at each kind of stage, and how many people are
 * linked to it; with the brand's category and statement from its saved brand map, and the round its
 * investor decks are for, or what it saved that it is raising (RAISE_BRIEF_ENABLED).
 *
 * Read in full, not sampled: everyone on the board's live stages, as their firm id only (by the
 * indexes the board already uses: tenantId, memberOf CONTAINS), up to BOARD_SCAN people; then every
 * firm they belong to, up to the company filter's COMPANY_SCAN. Conditions (`where`) apply to every
 * firm read, before anything is ranked or cut: an answer holds the first `limit`, those with the
 * most people still to contact first, and `total` counts them all. `complete` is false only when
 * people or firms past those caps weren't read, and says how many.
 *
 * Never a person. A text field shows only whether it is set, as the company filter does: Vizzy reads
 * one firm (fund_read) for its text, scrubbed. Read only.
 */

export const FIT_LIMITS = {
  /** People on the board read, across its live stages. */
  boardPeople: 5000,
  /** Firms read, as many as the company filter reads. */
  firms: COMPANY_SCAN,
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

type Tally = { toContact: number; inPlay: number; won: number; passed: number };

export interface FitFirm {
  companyId: string;
  name: string | null;
  domain: string;
  /** Everyone linked to the firm. */
  people: number;
  /** Its people on the board by the kind of stage they are at. */
  board: Tally;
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
      /** The round the brand saved that it is raising, else the one its investor decks are for, when they agree; null when unknown. */
      round: string | null;
      /** What it saved that it is raising, on one line (RAISE_BRIEF_ENABLED, never for a board of loans and grants). */
      raising?: string;
      decks: Array<{ stage: DeckStage; round: string }>;
      fields: ReturnType<typeof describe>[];
      /** The first `limit` firms that match, the most people still to contact first. */
      firms: FitFirm[];
      /** Every firm read that matches. */
      total: number;
      /** Everyone on the board, once: at a firm read, with no firm (or one that's gone), or not read. */
      people: { onBoard: number; atFirms: number; noFirm: number; notRead: number };
      /** Firms on the board past FIT_LIMITS.firms, not read. */
      firmsNotRead: number;
      /** False when people or firms past the caps weren't read. */
      complete: boolean;
    }
  | { ok: false; status: number; error: string; field?: string };

const ROLE_KEY = { open: "toContact", active: "inPlay", won: "won", passed: "passed" } as const;
const empty = (): Tally => ({ toContact: 0, inPlay: 0, won: 0, passed: 0 });
const sum = (t: Tally) => t.toContact + t.inPlay + t.won + t.passed;

const isSet = (v: unknown) => v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0) && v !== "";

/** A firm's value as the fit read shows it: words for the seven types, set or not for text. */
function valueOf(f: RecordField, v: FieldValue | undefined): string | boolean | null {
  if (f.type === "text") return isSet(v);
  return v === undefined || v === null ? null : words(f, v);
}

/** The round the brand's own investor decks are for (a fund's copy follows its main deck), or null when they differ or there are none. */
export function roundOf(decks: ReadonlyArray<{ stage: DeckStage }>): string | null {
  const stages = [...new Set(decks.map((d) => d.stage))];
  return stages.length === 1 ? ROUND_WORDS[stages[0]!] : null;
}

export async function readInvestorFit(ctx: TenantContext, query: FitQuery = {}, db?: FirestoreLike): Promise<FitRead> {
  const personFields = await readFieldList(ctx, "person", db);
  const rf = raiseFieldsOf(personFields.items);
  if (!rf.setUp || !rf.stage) return { ok: true, setUp: false };
  const repo = forTenant(ctx, db);
  const stageKey = rf.stage.field.key;
  const live = rf.stage.options.filter((o) => !o.archived);
  const tag = (optionId: string) => fieldTag(stageKey, optionId);

  // Everyone on the board, counted exactly, then read as firm ids, stage by stage, up to the cap.
  const counts = await Promise.all(live.map((o) => repo.contacts.count([["memberOf", "array-contains", tag(o.optionId)]])));
  const onBoard = counts.reduce((n, c) => n + c, 0);
  const byFirm = new Map<string, Tally>();
  let read = 0;
  let noFirmRead = 0;
  for (const [i, o] of live.entries()) {
    const room = FIT_LIMITS.boardPeople - read;
    if (room <= 0 || !counts[i]) continue;
    const rows = await repo.contacts.findFields(["companyId"] as const, { where: [["memberOf", "array-contains", tag(o.optionId)]], limit: room });
    read += rows.length;
    for (const r of rows) {
      const id = (r as { companyId?: unknown }).companyId;
      if (typeof id !== "string" || !id) {
        noFirmRead += 1;
        continue;
      }
      const t = byFirm.get(id) ?? empty();
      t[ROLE_KEY[o.role]] += 1;
      byFirm.set(id, t);
    }
  }

  // Every firm they belong to, up to the cap, in a fixed order that ranks nothing.
  const ids = [...byFirm.keys()].sort();
  const toRead = ids.slice(0, FIT_LIMITS.firms);
  const firmsNotRead = ids.length - toRead.length;
  const kind = boardKind(rf.kinds);
  const [companyFields, companies, map, decks, tenant] = await Promise.all([
    readFieldList(ctx, "company", db),
    Promise.all(toRead.map((id) => repo.companies.getById(id).catch(() => null))),
    decidedBrandMap(ctx, db).catch(() => null),
    listRaiseDocs(ctx, { db }).catch(() => []),
    kind !== "funding" && isRaiseBriefEnabled() ? getTenantById(ctx.tenantId, db).catch(() => null) : null,
  ]);
  const fields = vizzyCompanyFields(companyFields.items, isVizzyCompanyTextEnabled());
  const tests: Array<(v: Record<string, FieldValue>) => boolean> = [];
  for (const c of query.where ?? []) {
    const t = buildTest(c, fields);
    if (!t.ok) return { ok: false, status: 400, error: t.error, field: t.field };
    tests.push((values) => t.test(values[t.field.key]));
  }

  // Each person once: a firm that's gone counts its people with no firm, a firm past the cap as not read.
  let atFirms = 0;
  let goneFirms = 0;
  const firms: FitFirm[] = [];
  toRead.forEach((id, i) => {
    const board = byFirm.get(id)!;
    const co = companies[i] as Company | null;
    if (!co) {
      goneFirms += sum(board);
      return;
    }
    atFirms += sum(board);
    const values = (co.fields ?? {}) as Record<string, FieldValue>;
    if (!tests.every((t) => t(values))) return;
    firms.push({
      companyId: co.id,
      name: co.name || null,
      domain: co.domain,
      people: co.contactCount ?? 0,
      board,
      values: Object.fromEntries(fields.map((f) => [f.label, valueOf(f, values[f.key])])),
    });
  });
  firms.sort((a, b) => b.board.toContact - a.board.toContact || b.board.inPlay - a.board.inPlay || (a.name ?? a.domain).localeCompare(b.name ?? b.domain));
  const noFirm = noFirmRead + goneFirms;
  const notRead = onBoard - atFirms - noFirm;

  const investorDecks = decks.filter((d) => d.audience === "investor" && !d.fund);
  const identity = map?.identity;
  const saved = tenant?.raiseBrief;
  return {
    ok: true,
    setUp: true,
    board: kind === "funding" ? "Funding" : "Investors",
    brand: { name: identity?.name || null, category: identity?.category || null, statement: identity?.statement || null },
    round: saved ? ROUND_LABEL[saved.round] : roundOf(investorDecks),
    ...(saved ? { raising: savedLine(saved, countryName(saved.country) ?? saved.country) } : {}),
    decks: investorDecks.map((d) => ({ stage: d.stage, round: ROUND_WORDS[d.stage] })),
    fields: fields.map((f) => describe(f)),
    firms: firms.slice(0, query.limit ?? FIT_LIMITS.answer),
    total: firms.length,
    people: { onBoard, atFirms, noFirm, notRead },
    firmsNotRead,
    complete: notRead === 0 && firmsNotRead === 0,
  };
}
