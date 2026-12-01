import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MirrorTarget } from "./bigquery";
import {
  ANON_MARK,
  EMAIL_EVENT_KEEP,
  REFERRED_MARK,
  SIGNUP_KEEP,
  SWEEP,
  SWEEP_EVENT,
  anonymisedJson,
  batchDocuments,
  errorKind,
  errorCode,
  keepEmailEventFields,
  keepSignupFields,
  mergeSql,
  newToken,
  planDocuments,
  referrerHost,
  runBqAnonymiseLane,
  selectSql,
  sweepRegion,
  sweepSlotAt,
  type ChangelogRow,
  type MirrorQuery,
  type SweepLogEntry,
} from "./anonymise";

// --- A fake changelog that answers the sweep's SELECT and MERGE the way BigQuery would ----------

interface FakeRow {
  ts: bigint;
  event_id: string;
  document_name: string;
  operation: string;
  data: string | null;
  old_data: string | null;
  document_id: string | null;
}

const PROJECT = "proj-test";
const target = (dataset = "waitlist_us"): MirrorTarget => ({ region: "us", project: PROJECT, dataset, location: "US" });
const micros = (ms: number) => BigInt(ms) * BigInt(1000);
const HOUR = 3_600_000;

class FakeMirror {
  tables = new Map<string, FakeRow[]>();
  calls: Array<{ kind: "select" | "merge"; sql: string; params: Record<string, unknown>; types?: Record<string, unknown> }> = [];
  failSelect: unknown = null;
  failMerge: unknown = null;

  table(name: string, dataset = "waitlist_us"): FakeRow[] {
    const key = `${PROJECT}.${dataset}.${name}`;
    if (!this.tables.has(key)) this.tables.set(key, []);
    return this.tables.get(key)!;
  }

  query: MirrorQuery = async <T,>(_t: MirrorTarget, sql: string, params: Record<string, unknown>, types?: Record<string, unknown>) => {
    const isMerge = /^\s*MERGE\b/.test(sql);
    this.calls.push({ kind: isMerge ? "merge" : "select", sql, params, types });
    const name = sql.match(/`([^`]+)`/)?.[1] ?? "";
    const rows = this.tables.get(name);
    if (!rows) throw Object.assign(new Error(`Not found: Table ${name} was not found in location US`), { code: 404, errors: [{ reason: "notFound" }] });
    if (isMerge) {
      if (this.failMerge) throw this.failMerge;
      this.merge(rows, params.rows as Array<Record<string, string>>);
      return [] as T[];
    }
    if (this.failSelect) throw this.failSelect;
    return this.select(rows, sql, params) as T[];
  };

  private select(rows: FakeRow[], sql: string, params: Record<string, unknown>): Record<string, unknown>[] {
    const fields = [...sql.matchAll(/JSON_QUERY\(keyed\.data, '\$\.(\w+)'\) AS d_(\d+)/g)].map((m) => m[1] ?? "");
    const cutoff = BigInt(String(params.cutoff_micros));
    const max = Number(sql.match(/LIMIT (\d+)/)?.[1]);
    const keyOf = (r: FakeRow) => r.document_id ?? r.document_name.split("/").pop() ?? "";
    const anon = (r: FakeRow) => (r.data ? JSON.parse(r.data)[ANON_MARK] === true : false);
    const cuts = new Map<string, bigint>();
    for (const r of rows) {
      if (r.operation !== "DELETE" || r.ts > cutoff) continue;
      const k = keyOf(r);
      if (!cuts.has(k) || r.ts > cuts.get(k)!) cuts.set(k, r.ts);
    }
    const pending = [...cuts.entries()].filter(([k, cut]) => rows.some((r) => keyOf(r) === k && r.ts <= cut && !anon(r)));
    pending.sort((a, b) => (a[1] === b[1] ? (a[0] < b[0] ? -1 : 1) : a[1] < b[1] ? -1 : 1));
    const picked = new Set(pending.slice(0, max).map(([k]) => k));
    const project = (json: string | null, f: string) => {
      if (json === null) return null;
      const obj = JSON.parse(json) as Record<string, unknown>;
      return f in obj ? JSON.stringify(obj[f]) : null;
    };
    return rows
      .filter((r) => picked.has(keyOf(r)))
      .sort((a, b) => (keyOf(a) === keyOf(b) ? (a.ts < b.ts ? -1 : 1) : keyOf(a) < keyOf(b) ? -1 : 1))
      .map((r) => ({
        doc_key: keyOf(r),
        event_id: r.event_id,
        document_name: r.document_name,
        operation: r.operation,
        ts_micros: r.ts.toString(),
        anon: anon(r),
        data_null: r.data === null,
        old_null: r.old_data === null,
        pending_docs: pending.length,
        ...Object.fromEntries(fields.map((f, i) => [`d_${i}`, project(r.data, f)])),
        ...Object.fromEntries(fields.map((f, i) => [`o_${i}`, project(r.old_data, f)])),
      }));
  }

  private merge(rows: FakeRow[], source: Array<Record<string, string>>): void {
    const matches = rows.map((t) =>
      source.filter((s) => t.document_name === s.document_name && t.event_id === s.event_id && t.operation === s.operation && t.ts === BigInt(String(s.ts_micros))),
    );
    if (matches.some((m) => m.length > 1)) throw new Error("UPDATE/MERGE must match at most one source row for each target row");
    rows.forEach((t, i) => {
      const s = matches[i]?.[0];
      if (!s) return;
      t.document_name = String(s.new_document_name);
      t.document_id = String(s.new_document_id);
      t.data = String(s.new_data);
      t.old_data = s.new_old_data === "" ? null : String(s.new_old_data);
    });
  }

  /** The extension's latest view: per document name, the newest row, unless it is a DELETE. */
  live(name: string, dataset = "waitlist_us"): FakeRow[] {
    const newest = new Map<string, FakeRow>();
    for (const r of this.table(name, dataset)) {
      const seen = newest.get(r.document_name);
      if (!seen || r.ts > seen.ts) newest.set(r.document_name, r);
    }
    return [...newest.values()].filter((r) => r.operation !== "DELETE");
  }
}

// --- Made-up people ----------------------------------------------------------------------------

const NOW = Date.UTC(2026, 10, 30, 3, 0, 30); // 03:00:30 UTC: the US sign-ups slot
const nameOf = (id: string, db = "(default)") => `projects/${PROJECT}/databases/${db}/documents/signups/${id}`;
const eventNameOf = (id: string) => `projects/${PROJECT}/databases/(default)/documents/email_events/${id}`;

function signup(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    tenantId: "ten_demo",
    campaignId: "cmp_launch",
    firstName: "Avery",
    lastName: "Quill",
    email: `${id}@example.com`,
    phone: "+15550100",
    verified: true,
    captchaValid: true,
    isSpam: false,
    status: "verified_active",
    amountReferred: 2,
    referralToken: "REFTOKEN_SECRET",
    referralLink: "https://join.example.test/r/REFTOKEN_SECRET",
    referredBySignupToken: "PARENTTOKEN_SECRET",
    verificationToken: "VERIFY_SECRET",
    score: 10,
    siteSource: "pricing-page-avery",
    metadata: { plan: "pro", crmId: "crm_avery" },
    answers: [{ question_value: "Role?", optional: false, answer_value: "Founder of Quill Labs" }],
    aiConversation: {
      completed: true,
      transcript: [{ role: "user", text: "I am Avery and I live at 1 Quill Street" }],
      capturedAt: "2026-11-01T10:00:00Z",
      bonusApplied: true,
      insight: { summary: "Avery wants exports", topics: ["exports"], model: "m", promptVersion: 1, at: "2026-11-01T10:00:00Z", state: "done", tries: 1 },
    },
    utm: { source: "newsletter", medium: "email", campaign: "nov", content: "hero", term: "growth", extra: "avery-uid" },
    referrerUrl: "https://news.example.org/item?id=42&ref=avery@example.com#top",
    locale: "en",
    createdAt: "2026-11-01T09:00:00Z",
    brandNewField: "avery's new field",
    ...over,
  };
}

const IDENTIFYING = [
  "Avery",
  "Quill",
  "@example.com",
  "+15550100",
  "REFTOKEN_SECRET",
  "PARENTTOKEN_SECRET",
  "VERIFY_SECRET",
  "pricing-page-avery",
  "crm_avery",
  "Founder of Quill Labs",
  "1 Quill Street",
  "Avery wants exports",
  "avery-uid",
  "item?id=42",
  "brandNewField",
];

let mirror: FakeMirror;
let logs: SweepLogEntry[];
const deps = () => ({ now: () => NOW, target: () => target(), query: mirror.query, log: (e: SweepLogEntry) => logs.push(e) });

/** Event ids are the export function's own, never derived from the document. */
let eventSeq = 0;
const nextEventId = () => `0f3c9a${String(++eventSeq).padStart(6, "0")}`;

/** A sign-up's life in the changelog: joined, updated, then deleted `deletedAgoMs` before now. */
function seedSignupLife(id: string, deletedAgoMs: number, db = "(default)") {
  const rows = mirror.table("signups_raw_changelog");
  const v1 = JSON.stringify(signup(id, { amountReferred: 1 }));
  const v2 = JSON.stringify(signup(id));
  const del = NOW - deletedAgoMs;
  rows.push(
    { ts: micros(del - 2 * HOUR), event_id: nextEventId(), document_name: nameOf(id, db), operation: "CREATE", data: v1, old_data: null, document_id: id },
    { ts: micros(del - HOUR), event_id: nextEventId(), document_name: nameOf(id, db), operation: "UPDATE", data: v2, old_data: v1, document_id: id },
    { ts: micros(del), event_id: nextEventId(), document_name: nameOf(id, db), operation: "DELETE", data: null, old_data: v2, document_id: id },
  );
}

beforeEach(() => {
  mirror = new FakeMirror();
  logs = [];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// --- The keep-lists ----------------------------------------------------------------------------

describe("the keep-lists", () => {
  it("keep only the listed sign-up fields and drop every identifying one", () => {
    const kept = keepSignupFields(signup("sig_a"));
    expect(Object.keys(kept).sort()).toEqual(
      ["amountReferred", "campaignId", "createdAt", "referredBySignupToken", "referrerUrl", "status", "tenantId", "utm"].sort(),
    );
    expect(kept).toEqual({
      tenantId: "ten_demo",
      campaignId: "cmp_launch",
      status: "verified_active",
      createdAt: "2026-11-01T09:00:00Z",
      amountReferred: 2,
      utm: { source: "newsletter", medium: "email", campaign: "nov", content: "hero", term: "growth" },
      referrerUrl: "news.example.org",
      referredBySignupToken: REFERRED_MARK,
    });
    const text = JSON.stringify(kept);
    for (const s of IDENTIFYING) expect(text, s).not.toContain(s);
    for (const k of Object.keys(kept)) expect(SIGNUP_KEEP).toContain(k);
  });

  it("keep updated and verified times, and a serialised Firestore timestamp, but no other object in a time field", () => {
    expect(keepSignupFields({ updatedAt: "2026-11-02T00:00:00Z", verifiedAt: { _seconds: 1, _nanoseconds: 2 } })).toEqual({
      updatedAt: "2026-11-02T00:00:00Z",
      verifiedAt: { _seconds: 1, _nanoseconds: 2 },
    });
    expect(keepSignupFields({ createdAt: { email: "a@example.com" }, status: { x: 1 }, amountReferred: "7" })).toEqual({});
  });

  it("mark a referred sign-up with a constant, and leave out a sign-up nobody referred", () => {
    expect(keepSignupFields({ referredBySignupToken: "tok_1" }).referredBySignupToken).toBe(REFERRED_MARK);
    expect(keepSignupFields({ referredBySignupToken: null })).toEqual({});
    expect(keepSignupFields({ referredBySignupToken: "" })).toEqual({});
  });

  it("keep a referrer's host only", () => {
    expect(referrerHost("https://News.Example.org:8443/a/b?q=1#x")).toBe("news.example.org");
    expect(referrerHost("https://user:secret@site.example.test/p")).toBe("site.example.test");
    expect(referrerHost("example.org/some/path")).toBe("example.org");
    expect(referrerHost("mailto:person@example.com")).toBeUndefined();
    expect(referrerHost("person:secret@example.com")).toBeUndefined();
    expect(referrerHost("not a url at all")).toBeUndefined();
    expect(referrerHost(42)).toBeUndefined();
  });

  it("keep only the listed email event fields, with the person ids replaced by the token", () => {
    const event = {
      id: "evt:j1:n1:sig_a:control:click",
      tenantId: "ten_demo",
      campaignId: "cmp_launch",
      recipientKind: "signup",
      connectionId: "conn_1",
      enrolmentId: "enr_avery",
      journeyId: "j1",
      nodeId: "n1",
      signupId: "sig_a",
      variantId: "control",
      type: "click",
      mandrillMessageId: "msg_avery",
      ts: "2026-11-02T10:00:00Z",
      url: "https://example.com/welcome?email=avery@example.com",
      personId: "ct_avery",
      createdAt: "2026-11-02T10:00:01Z",
    };
    const kept = keepEmailEventFields(event, "anon_tok");
    expect(kept).toEqual({
      tenantId: "ten_demo",
      campaignId: "cmp_launch",
      journeyId: "j1",
      nodeId: "n1",
      variantId: "control",
      type: "click",
      ts: "2026-11-02T10:00:00Z",
      signupId: "anon_tok",
      personId: "anon_tok",
    });
    for (const k of Object.keys(kept)) expect([...EMAIL_EVENT_KEEP, "signupId", "personId"]).toContain(k);
    const text = JSON.stringify(kept);
    for (const s of ["sig_a", "ct_avery", "msg_avery", "enr_avery", "conn_1", "avery@example.com", "welcome"]) expect(text).not.toContain(s);
    expect(keepEmailEventFields({ ...event, personId: undefined }, "anon_tok")).not.toHaveProperty("personId");
  });

  it("add the mark to every version written back, including a DELETE row's empty data", () => {
    expect(JSON.parse(anonymisedJson("signups", signup("sig_a"), "t"))[ANON_MARK]).toBe(true);
    expect(anonymisedJson("signups", null, "t")).toBe(`{"${ANON_MARK}":true}`);
    expect(anonymisedJson("email_events", "not an object", "t")).toBe(`{"${ANON_MARK}":true}`);
  });
});

// --- The random token ----------------------------------------------------------------------------

describe("the random token", () => {
  it("is crypto random, never derived from the document", () => {
    const a = newToken();
    const b = newToken();
    expect(a).toMatch(/^anon_[0-9a-f]{32}$/);
    expect(a).not.toBe(b);
  });

  it("is the same within a document and different across documents", async () => {
    seedSignupLife("sig_a", 5 * HOUR);
    seedSignupLife("sig_b", 5 * HOUR);
    await sweepRegion("us", { deadlineMs: NOW + 60_000, collections: ["signups"] }, deps());
    const rows = mirror.table("signups_raw_changelog");
    const ids = new Set(rows.map((r) => r.document_id));
    expect(ids.size).toBe(2);
    for (const id of ids) {
      expect(id).toMatch(/^anon_[0-9a-f]{32}$/);
      const mine = rows.filter((r) => r.document_id === id);
      expect(mine).toHaveLength(3);
      expect(new Set(mine.map((r) => r.document_name))).toEqual(new Set([nameOf(id!)]));
    }
  });
});

// --- The sweep, end to end over the fake mirror --------------------------------------------------

describe("the sweep", () => {
  it("anonymises every version of a deleted sign-up and leaves the typed view's counts alone", async () => {
    seedSignupLife("sig_gone", 5 * HOUR);
    const kept = signup("sig_kept");
    mirror.table("signups_raw_changelog").push({ ts: micros(NOW - 9 * HOUR), event_id: "k1", document_name: nameOf("sig_kept"), operation: "CREATE", data: JSON.stringify(kept), old_data: null, document_id: "sig_kept" });
    const before = mirror.live("signups_raw_changelog").map((r) => r.document_id);

    const result = await sweepRegion("us", { deadlineMs: NOW + 60_000, collections: ["signups"] }, deps());

    expect(result).toMatchObject({ configured: true, docs: 1, rows: 3, left: 0, tables: [{ collection: "signups", state: "done" }] });
    const rows = mirror.table("signups_raw_changelog");
    const text = JSON.stringify(rows.filter((r) => r.document_id !== "sig_kept").map((r) => ({ ...r, ts: String(r.ts) })));
    for (const s of [...IDENTIFYING, "sig_gone"]) expect(text, s).not.toContain(s);
    for (const r of rows.filter((x) => x.document_id !== "sig_kept")) {
      expect(JSON.parse(r.data!)[ANON_MARK]).toBe(true);
      if (r.old_data !== null) expect(JSON.parse(r.old_data)[ANON_MARK]).toBe(true);
    }
    // The CREATE row keeps no old_data; the DELETE row's data is the mark alone.
    const ops = Object.fromEntries(rows.filter((r) => r.document_id !== "sig_kept").map((r) => [r.operation, r]));
    expect(ops.CREATE?.old_data).toBeNull();
    expect(JSON.parse(ops.DELETE?.data ?? "")).toEqual({ [ANON_MARK]: true });
    expect(JSON.parse(ops.DELETE?.old_data ?? "")).toMatchObject({ tenantId: "ten_demo", status: "verified_active", referredBySignupToken: REFERRED_MARK });
    // The kept sign-up is untouched, and the latest view still sees the same live documents.
    expect(rows.find((r) => r.document_id === "sig_kept")?.data).toBe(JSON.stringify(kept));
    expect(mirror.live("signups_raw_changelog").map((r) => r.document_id)).toEqual(before);
  });

  it("changes only rows at or before the latest old enough DELETE, so a re-join's later rows stay", async () => {
    seedSignupLife("sig_back", 30 * HOUR);
    const rejoin = JSON.stringify(signup("sig_back", { createdAt: "2026-11-29T00:00:00Z" }));
    mirror.table("signups_raw_changelog").push({ ts: micros(NOW - 20 * HOUR), event_id: "r1", document_name: nameOf("sig_back"), operation: "CREATE", data: rejoin, old_data: null, document_id: "sig_back" });

    await sweepRegion("us", { deadlineMs: NOW + 60_000, collections: ["signups"] }, deps());

    const rows = mirror.table("signups_raw_changelog");
    const later = rows.find((r) => r.event_id === "r1")!;
    expect(later).toMatchObject({ document_id: "sig_back", document_name: nameOf("sig_back"), data: rejoin });
    expect(rows.filter((r) => r.event_id !== "r1").every((r) => r.document_id?.startsWith("anon_"))).toBe(true);
    // The person who came back is still live in the view; their first spell is a deleted document.
    expect(mirror.live("signups_raw_changelog").map((r) => r.document_id)).toEqual(["sig_back"]);
  });

  it("leaves a DELETE younger than 3 hours for a later run", async () => {
    seedSignupLife("sig_recent", 2 * HOUR);
    seedSignupLife("sig_old", 4 * HOUR);

    const result = await sweepRegion("us", { deadlineMs: NOW + 60_000, collections: ["signups"] }, deps());

    expect(result.docs).toBe(1);
    const select = mirror.calls.find((c) => c.kind === "select")!;
    expect(select.params.cutoff_micros).toBe(micros(NOW - SWEEP.BUFFER_MS).toString());
    expect(select.sql).toContain("timestamp <= TIMESTAMP_MICROS(CAST(@cutoff_micros AS INT64))");
    const rows = mirror.table("signups_raw_changelog");
    expect(rows.filter((r) => r.document_id === "sig_recent")).toHaveLength(3);
    expect(rows.some((r) => r.document_id === "sig_old")).toBe(false);
  });

  it("only takes the latest DELETE past the buffer when a newer one is still inside it", () => {
    const row = (op: string, agoH: number, i: number): ChangelogRow => ({
      docKey: "sig_x",
      eventId: `e${i}`,
      documentName: nameOf("sig_x"),
      operation: op,
      tsMicros: micros(NOW - agoH * HOUR),
      anon: false,
      data: op === "DELETE" ? null : { tenantId: "ten_demo" },
      oldData: null,
    });
    const rows = [row("CREATE", 30, 1), row("DELETE", 20, 2), row("CREATE", 10, 3), row("DELETE", 1, 4)];
    const [doc] = planDocuments("signups", rows, micros(NOW - SWEEP.BUFFER_MS), () => "anon_t");
    expect(doc?.rows.map((r) => r.event_id)).toEqual(["e1", "e2"]);
  });

  it("skips rows already anonymised, so a second run writes nothing", async () => {
    seedSignupLife("sig_a", 5 * HOUR);
    await sweepRegion("us", { deadlineMs: NOW + 60_000, collections: ["signups"] }, deps());
    const after = JSON.stringify(mirror.table("signups_raw_changelog").map((r) => ({ ...r, ts: String(r.ts) })));
    mirror.calls = [];

    const again = await sweepRegion("us", { deadlineMs: NOW + 60_000, collections: ["signups"] }, deps());

    expect(again).toMatchObject({ docs: 0, rows: 0, left: 0 });
    expect(mirror.calls.filter((c) => c.kind === "merge")).toHaveLength(0);
    expect(JSON.stringify(mirror.table("signups_raw_changelog").map((r) => ({ ...r, ts: String(r.ts) })))).toBe(after);
    // And the planner alone leaves anonymised rows out.
    const anonRow: ChangelogRow = { docKey: "k", eventId: "e", documentName: "n/k", operation: "DELETE", tsMicros: BigInt(1), anon: true, data: null, oldData: null };
    expect(planDocuments("signups", [anonRow], BigInt(10), () => "t")).toEqual([]);
  });

  it("gives imported rows named in the (default) database the same deleted document as the live rows", async () => {
    seedSignupLife("sig_eu", 5 * HOUR, "signups-eu");
    const imported = JSON.stringify(signup("sig_eu"));
    mirror.table("signups_raw_changelog").push({ ts: micros(NOW - 100 * HOUR), event_id: "", document_name: nameOf("sig_eu"), operation: "IMPORT", data: imported, old_data: null, document_id: "sig_eu" });
    expect(mirror.live("signups_raw_changelog")).toHaveLength(1); // the import looks live today

    await sweepRegion("us", { deadlineMs: NOW + 60_000, collections: ["signups"] }, deps());

    const rows = mirror.table("signups_raw_changelog");
    expect(new Set(rows.map((r) => r.document_name)).size).toBe(1);
    expect(rows[0]?.document_name).toContain("/databases/signups-eu/documents/signups/anon_");
    expect(mirror.live("signups_raw_changelog")).toEqual([]);
  });

  it("rewrites every copy of a row the extension delivered twice", async () => {
    seedSignupLife("sig_dup", 5 * HOUR);
    const rows = mirror.table("signups_raw_changelog");
    rows.push({ ...rows[1]! });
    await sweepRegion("us", { deadlineMs: NOW + 60_000, collections: ["signups"] }, deps());
    expect(rows.every((r) => r.document_id?.startsWith("anon_"))).toBe(true);
    const merge = mirror.calls.find((c) => c.kind === "merge")!;
    expect((merge.params.rows as unknown[]).length).toBe(3);
  });

  it("anonymises a deleted email event, with its person ids replaced by its own token", async () => {
    const id = "evt:j1:n1:sig_a:control:open";
    const event = { id, tenantId: "ten_demo", campaignId: "cmp_launch", journeyId: "j1", nodeId: "n1", signupId: "sig_a", variantId: "control", type: "open", ts: "2026-11-02T10:00:00Z", personId: "ct_avery", mandrillMessageId: "msg_1", createdAt: "x" };
    const rows = mirror.table("email_events_raw_changelog");
    rows.push(
      { ts: micros(NOW - 50 * HOUR), event_id: "v1", document_name: eventNameOf(id), operation: "CREATE", data: JSON.stringify(event), old_data: null, document_id: id },
      { ts: micros(NOW - 4 * HOUR), event_id: "v2", document_name: eventNameOf(id), operation: "DELETE", data: null, old_data: JSON.stringify(event), document_id: id },
    );

    await sweepRegion("us", { deadlineMs: NOW + 60_000, collections: ["email_events"] }, deps());

    const token = rows[0]?.document_id ?? "";
    expect(token).toMatch(/^anon_/);
    expect(JSON.parse(rows[0]?.data ?? "")).toEqual({ tenantId: "ten_demo", campaignId: "cmp_launch", journeyId: "j1", nodeId: "n1", variantId: "control", type: "open", ts: "2026-11-02T10:00:00Z", signupId: token, personId: token, [ANON_MARK]: true });
    expect(rows[1]?.document_id).toBe(token);
    expect(JSON.stringify(rows.map((r) => ({ ...r, ts: String(r.ts) })))).not.toMatch(/sig_a|ct_avery|msg_1/);
  });

  it("counts a missing dataset or table as nothing to do", async () => {
    const result = await sweepRegion("us", { deadlineMs: NOW + 60_000 }, deps());
    expect(result.tables).toEqual([
      { collection: "signups", state: "missing", docs: 0, rows: 0, left: 0 },
      { collection: "email_events", state: "missing", docs: 0, rows: 0, left: 0 },
    ]);
    expect(await sweepRegion("us", { deadlineMs: NOW + 60_000 }, { ...deps(), target: () => null })).toMatchObject({ configured: false, tables: [] });
  });

  it("leaves rows for the next run on a streaming buffer clash, and a real error stops the table with its reason only", async () => {
    seedSignupLife("sig_a", 5 * HOUR);
    mirror.failMerge = Object.assign(new Error("UPDATE or DELETE statement over table proj-test.waitlist_us.signups_raw_changelog would affect rows in the streaming buffer, which is not supported"), {
      code: 400,
      errors: [{ reason: "invalidQuery" }],
    });
    let result = await sweepRegion("us", { deadlineMs: NOW + 60_000, collections: ["signups"] }, deps());
    expect(result.tables[0]).toEqual({ collection: "signups", state: "deferred", docs: 0, rows: 0, left: 1 });
    expect(mirror.table("signups_raw_changelog").every((r) => r.document_id === "sig_a")).toBe(true);

    mirror.failMerge = Object.assign(new Error("Access Denied: Table proj-test:waitlist_us.signups_raw_changelog: avery@example.com"), { code: 403, errors: [{ reason: "accessDenied" }] });
    result = await sweepRegion("us", { deadlineMs: NOW + 60_000, collections: ["signups"] }, deps());
    expect(result.tables[0]).toEqual({ collection: "signups", state: "failed", docs: 0, rows: 0, left: 1, error: "accessDenied" });

    mirror.failMerge = null;
    result = await sweepRegion("us", { deadlineMs: NOW + 60_000, collections: ["signups"] }, deps());
    expect(result.tables[0]).toMatchObject({ state: "done", docs: 1 });
  });

  it("holds the per-run cap, keeping whole documents in each MERGE, and counts what is left", async () => {
    for (const id of ["sig_1", "sig_2", "sig_3"]) seedSignupLife(id, 5 * HOUR);

    const result = await sweepRegion("us", { deadlineMs: NOW + 60_000, collections: ["signups"] }, { ...deps(), maxDocs: 2 });

    expect(result.tables[0]).toEqual({ collection: "signups", state: "capped", docs: 2, rows: 6, left: 1 });
    expect(mirror.calls.find((c) => c.kind === "select")!.sql).toMatch(/LIMIT 2\s/);
    expect(SWEEP.MAX_DOCS).toBeGreaterThan(2);
    const next = await sweepRegion("us", { deadlineMs: NOW + 60_000, collections: ["signups"] }, { ...deps(), maxDocs: 2 });
    expect(next.tables[0]).toMatchObject({ state: "done", docs: 1, left: 0 });
  });

  it("starts no MERGE with too little time left", async () => {
    seedSignupLife("sig_a", 5 * HOUR);
    const result = await sweepRegion("us", { deadlineMs: NOW + SWEEP.MIN_LEFT_MS - 1, collections: ["signups"] }, deps());
    expect(result.tables[0]).toEqual({ collection: "signups", state: "capped", docs: 0, rows: 0, left: 1 });
    expect(mirror.calls.filter((c) => c.kind === "merge")).toHaveLength(0);
  });
});

describe("batches and SQL", () => {
  it("never splits a document across MERGEs", () => {
    const planned = (n: number) => ({ rows: Array.from({ length: n }, () => ({}) as never) });
    const batches = batchDocuments([planned(3), planned(3), planned(5), planned(1)], 6);
    expect(batches.map((b) => b.map((d) => d.rows.length))).toEqual([[3, 3], [5, 1]]);
    expect(batchDocuments([planned(9)], 6).map((b) => b.length)).toEqual([1]);
  });

  it("projects only the keep-list's fields, and matches rows on name, event id, operation and time", () => {
    const sql = selectSql("`p.d.signups_raw_changelog`", SIGNUP_KEEP);
    const projected = [...sql.matchAll(/JSON_QUERY\(keyed\.data, '\$\.(\w+)'\)/g)].map((m) => m[1]);
    expect(projected).toEqual([...SIGNUP_KEEP]);
    expect(sql).not.toMatch(/aiConversation|email|firstName/);
    expect(() => selectSql("`p.d.t`", ["bad field"])).toThrow();
    expect(() => selectSql("`p.d.t`", SIGNUP_KEEP, 0)).toThrow();
    expect(() => selectSql("`p.d.t`", SIGNUP_KEEP, 1.5)).toThrow();
    expect(sql).toContain(`LIMIT ${SWEEP.MAX_DOCS}`);
    const merge = mergeSql("`p.d.signups_raw_changelog`");
    expect(merge).toContain("T.timestamp = TIMESTAMP_MICROS(CAST(S.ts_micros AS INT64))");
    expect(merge).toContain("old_data = NULLIF(S.new_old_data, '')");
  });

  it("tells a missing table and a streaming buffer clash from other errors, and logs a reason, never a message", () => {
    expect(errorKind({ code: 404, message: "Not found: Dataset proj-test:waitlist_eu" })).toBe("missing");
    expect(errorKind({ errors: [{ reason: "notFound" }] })).toBe("missing");
    expect(errorKind(new Error("would affect rows in the streaming buffer, which is not supported"))).toBe("streaming");
    expect(errorKind(new Error("boom"))).toBe("failed");
    expect(errorCode({ errors: [{ reason: "accessDenied", message: "avery@example.com" }] })).toBe("accessDenied");
    expect(errorCode({ code: 500, message: "avery@example.com" })).toBe("500");
    expect(errorCode(new Error("avery@example.com"))).toBe("error");
  });
});

// --- The lane ------------------------------------------------------------------------------------

describe("the daily lane", () => {
  it("does nothing with the switch off", async () => {
    seedSignupLife("sig_a", 5 * HOUR);
    const query = vi.fn(mirror.query);
    expect(await runBqAnonymiseLane({ deadlineMs: NOW + 60_000 }, { ...deps(), query: query as unknown as MirrorQuery })).toBeNull();
    expect(query).not.toHaveBeenCalled();
    expect(logs).toEqual([]);
  });

  it("runs once a day per region and table, each in its own 2 minute slot", () => {
    const at = (h: number, m: number) => sweepSlotAt(Date.UTC(2026, 10, 30, h, m, 30));
    expect(at(3, 0)).toEqual({ region: "us", collection: "signups" });
    expect(at(3, 2)).toEqual({ region: "us", collection: "email_events" });
    expect(at(3, 4)).toBeNull();
    expect(at(3, 10)).toEqual({ region: "eu", collection: "signups" });
    expect(at(3, 12)).toEqual({ region: "eu", collection: "email_events" });
    expect(at(3, 20)).toEqual({ region: "asia", collection: "signups" });
    expect(at(3, 22)).toEqual({ region: "asia", collection: "email_events" });
    let slots = 0;
    for (let t = Date.UTC(2026, 10, 30); t < Date.UTC(2026, 11, 1); t += SWEEP.TICK_MS) if (sweepSlotAt(t)) slots += 1;
    expect(slots).toBe(6);
  });

  it("sweeps the slot's table with the switch on, outside its slot does nothing, and logs counts but no value", async () => {
    vi.stubEnv("BQ_ANONYMISE_DELETED_ENABLED", "true");
    seedSignupLife("sig_avery", 5 * HOUR);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const off = await runBqAnonymiseLane({ deadlineMs: NOW + 60_000 }, { ...deps(), now: () => NOW + 6 * 60_000 });
    expect(off).toBeNull();
    expect(mirror.calls).toEqual([]);

    const result = await runBqAnonymiseLane({ deadlineMs: NOW + 60_000 }, { ...deps(), token: () => "anon_tokenvalue" });
    expect(result).toMatchObject({ region: "us", docs: 1, rows: 3, left: 0, tables: [{ collection: "signups", state: "done" }] });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ severity: "INFO", event: SWEEP_EVENT, region: "us", docs: 1, rows: 3, left: 0 });
    const logged = JSON.stringify(logs) + JSON.stringify([...info.mock.calls, ...warn.mock.calls]);
    for (const s of [...IDENTIFYING, "sig_avery", "anon_tokenvalue", PROJECT, "0f3c9a"]) expect(logged, s).not.toContain(s);
  });

  it("writes its log line to the console when no logger is given", async () => {
    vi.stubEnv("BQ_ANONYMISE_DELETED_ENABLED", "true");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await runBqAnonymiseLane({ deadlineMs: NOW + 60_000 }, { now: () => NOW, target: () => null, query: mirror.query });
    expect(info).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(info.mock.calls[0]?.[0]))).toMatchObject({ event: SWEEP_EVENT, configured: false });
  });
});
