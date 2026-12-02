import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MirrorScriptResult, MirrorTarget } from "./bigquery";
import {
  ALERT,
  ALERT_EVENT,
  ANON_MARK,
  JOB_LABEL,
  REFERRED_MARK,
  SWEEP,
  SWEEP_EVENT,
  UTM_MAX,
  __resetSweepState,
  errorCode,
  errorKind,
  keptFields,
  runBqAnonymiseLane,
  sweepScript,
  sweepTable,
  versionSql,
  windowAt,
  type ScriptRunner,
  type SweepLogEntry,
} from "./anonymise";

const TABLE = "`proj-test.waitlist_us.signups_raw_changelog`";
const target = (region: MirrorTarget["region"] = "us"): MirrorTarget => ({ region, project: "proj-test", dataset: `waitlist_${region}`, location: "US" });

/** Every single-quoted literal in a script (raw strings included). */
function literals(sql: string): string[] {
  return [...sql.matchAll(/r?'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1] ?? "");
}

/** The literals a sweep script may hold: JSON paths of kept fields, regexes and constants. */
function allowedLiterals(collection: "signups" | "email_events"): Set<string> {
  const paths = keptFields(collection).flatMap((k) => (k === "utm" ? ["source", "medium", "campaign"].map((t) => `$.utm.${t}`) : [`$.${k}`]));
  return new Set([...paths, `$.${ANON_MARK}`, "[^/]+$", "[^/]*$", "", "DELETE", "true", "anon_", "-", REFERRED_MARK]);
}

describe("the sweep script", () => {
  it("holds no value: only constants, kept field paths and the table, and no query parameter", () => {
    for (const collection of ["signups", "email_events"] as const) {
      for (const apply of [true, false]) {
        const sql = sweepScript(TABLE, collection, { apply });
        for (const lit of literals(sql)) expect(allowedLiterals(collection).has(lit), `${collection}: '${lit}'`).toBe(true);
        // No @param: only BigQuery's own @@row_count and @@error.
        expect(sql.match(/@\w+/g)?.filter((p) => !p.startsWith("@@") && !/^@(row_count|error)$/.test(p)) ?? []).toEqual([]);
        expect([...sql.matchAll(/@@(\w+)/g)].map((m) => m[1]).every((v) => v === "row_count" || v === "error")).toBe(true);
        // Only the configured table is named.
        expect([...sql.matchAll(/`([^`]+)`/g)].map((m) => m[1])).toEqual(expect.arrayContaining(["proj-test.waitlist_us.signups_raw_changelog"]));
        expect(new Set([...sql.matchAll(/`([^`]+)`/g)].map((m) => m[1]))).toEqual(new Set(["proj-test.waitlist_us.signups_raw_changelog"]));
      }
    }
  });

  it("rebuilds data and old_data from the keep-lists only, so any other field is dropped", () => {
    const signup = versionSql("signups", "T.data", "C.token");
    const paths = [...signup.matchAll(/'\$\.([\w.]+)'/g)].map((m) => m[1]);
    expect(new Set(paths)).toEqual(
      new Set(["tenantId", "campaignId", "status", "createdAt", "updatedAt", "verifiedAt", "amountReferred", "utm.source", "utm.medium", "utm.campaign", "referrerUrl", "referredBySignupToken"]),
    );
    for (const gone of ["email", "firstName", "lastName", "phone", "referralToken", "referralLink", "verificationToken", "siteSource", "metadata", "answers", "aiConversation", "transcript", "insight", "locale", "utm.content", "utm.term"]) {
      expect(signup).not.toContain(`'$.${gone}'`);
    }
    expect(signup).toContain(`NET.REG_DOMAIN(JSON_VALUE(T.data, '$.referrerUrl')) AS referrerUrl`);
    expect(signup).toContain(`LEFT(JSON_VALUE(T.data, '$.utm.source'), ${UTM_MAX}) AS source`);
    expect(signup).toContain(`IF(IFNULL(JSON_VALUE(T.data, '$.referredBySignupToken'), '') = '', NULL, '${REFERRED_MARK}') AS referredBySignupToken`);
    expect(signup).toContain(`SAFE_CAST(JSON_VALUE(T.data, '$.amountReferred') AS INT64) AS amountReferred`);
    expect(signup).toMatch(new RegExp(`TRUE AS ${ANON_MARK}\\)\\)$`));

    const event = versionSql("email_events", "T.old_data", "C.token");
    const eventPaths = [...event.matchAll(/'\$\.([\w.]+)'/g)].map((m) => m[1]);
    expect(new Set(eventPaths)).toEqual(new Set(["tenantId", "campaignId", "journeyId", "nodeId", "variantId", "type", "ts", "signupId", "personId"]));
    for (const gone of ["url", "mandrillMessageId", "enrolmentId", "connectionId", "recipientKind", "createdAt", "id"]) expect(event).not.toContain(`'$.${gone}'`);
    expect(event).toContain("IF(JSON_VALUE(T.old_data, '$.signupId') IS NULL, NULL, C.token) AS signupId");
    expect(event).toContain("IF(JSON_VALUE(T.old_data, '$.personId') IS NULL, NULL, C.token) AS personId");
  });

  it("rewrites in one UPDATE: names and ids from the token, event_id cleared, rows up to the cut and unmarked only", () => {
    const sql = sweepScript(TABLE, "email_events", { apply: true });
    expect(sql.match(/\bUPDATE\b/g)).toHaveLength(1);
    expect(sql).not.toMatch(/\bMERGE\b|\bINSERT\b|\bDELETE FROM\b/);
    expect(sql).toContain("document_name = CONCAT(C.name_prefix, C.token)");
    expect(sql).toContain("document_id = C.token");
    expect(sql).toContain("event_id = ''");
    expect(sql).toContain(`data = IF(T.data IS NULL, TO_JSON_STRING(STRUCT(TRUE AS ${ANON_MARK}))`);
    expect(sql).toContain("old_data = IF(T.old_data IS NULL, NULL,");
    expect(sql).toContain(
      `WHERE COALESCE(NULLIF(T.document_id, ''), REGEXP_EXTRACT(T.document_name, r'[^/]+$')) = C.doc_key AND T.timestamp <= C.cut_ts AND NOT IFNULL(JSON_VALUE(T.data, '$.${ANON_MARK}') = 'true', FALSE)`,
    );
    expect(sql).toContain("CONCAT('anon_', REPLACE(GENERATE_UUID(), '-', '')) AS token");
  });

  it("finds due documents from DELETE rows' id, name, operation and time only, never reading data", () => {
    const sql = sweepScript(TABLE, "signups", { apply: true });
    const dueList = sql.slice(sql.indexOf("CREATE TEMP TABLE"), sql.indexOf("BEGIN"));
    expect(dueList).not.toMatch(/\bdata\b|old_data/);
    expect(dueList).toContain("AND NOT STARTS_WITH(COALESCE(NULLIF(document_id, ''), REGEXP_EXTRACT(document_name, r'[^/]+$')), 'anon_')");
    // The UPDATE runs only when something is due, and still checks the mark.
    expect(sql).toMatch(/IF docs_done > 0 THEN\s+UPDATE /);
    expect(sql.indexOf("SET (docs_done, docs_left)")).toBeLessThan(sql.indexOf("IF docs_done > 0 THEN"));
    expect(sweepScript(TABLE, "signups", { apply: false })).toMatch(/IF docs_done > 0 THEN\s+SET rows_changed = \(SELECT COUNT\(\*\)/);
  });

  it("makes the temp table before the error handler, so a missing table fails with BigQuery's own error", () => {
    const sql = sweepScript(TABLE, "signups", { apply: true });
    expect(sql.indexOf("CREATE TEMP TABLE anon_docs AS")).toBeLessThan(sql.indexOf("BEGIN"));
    const handler = sql.slice(sql.indexOf("EXCEPTION WHEN ERROR THEN"), sql.indexOf("END;"));
    expect(handler.replace(/\s+/g, " ").trim()).toBe("EXCEPTION WHEN ERROR THEN DROP TABLE anon_docs; RAISE;");
    expect(sql).not.toContain("IF EXISTS");
  });

  it("waits 25 hours after the latest DELETE, caps the documents with a checked number, and drops its temp table before the counts", () => {
    const sql = sweepScript(TABLE, "signups", { apply: true });
    expect(SWEEP.WAIT_MINUTES).toBe(1500);
    expect(sql).toContain("WHERE operation = 'DELETE'\n    AND timestamp <= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1500 MINUTE)");
    expect(sql).toContain(`LIMIT ${SWEEP.MAX_DOCS};`);
    expect(sweepScript(TABLE, "signups", { apply: true, maxDocs: 2 })).toContain("LIMIT 2;");
    for (const bad of [0, 1.5, -1, 100_001, Number.NaN]) expect(() => sweepScript(TABLE, "signups", { apply: true, maxDocs: bad })).toThrow();
    expect(() => sweepScript(TABLE, "signups", { apply: true, waitMinutes: 0 })).toThrow();
    expect(() => sweepScript("`p.d.t`; DROP TABLE x", "signups", { apply: true })).toThrow();
    // The temp table goes before the only result, and also when a statement in the block fails.
    const drop = sql.indexOf("DROP TABLE anon_docs;");
    const handler = sql.indexOf("EXCEPTION WHEN ERROR THEN");
    expect(drop).toBeGreaterThan(sql.indexOf("END IF;"));
    expect(handler).toBeGreaterThan(drop);
    expect(sql.slice(handler)).toContain("DROP TABLE anon_docs;");
    expect(sql.trim().split("\n").at(-1)).toBe("SELECT docs_done AS docs, rows_changed AS rows_changed, docs_left AS docs_left;");
  });

  it("counts what would change in a dry run, and changes nothing", () => {
    const sql = sweepScript(TABLE, "signups", { apply: false });
    expect(sql).not.toMatch(/\bUPDATE\b/);
    expect(sql).toContain("SET rows_changed = (SELECT COUNT(*) FROM");
    expect(sql).toContain("CREATE TEMP TABLE anon_docs AS");
  });
});

// --- One table ------------------------------------------------------------------------------------

describe("one table's try", () => {
  const finished = (row: Record<string, unknown>): ScriptRunner => async () => ({ finished: true, rows: [row] });

  it("submits the script with no parameters and reads three counts", async () => {
    const run = vi.fn<ScriptRunner>(async () => ({ finished: true, rows: [{ docs: 3, rows_changed: 9, docs_left: 0 }] }));
    const r = await sweepTable(target(), "signups", { apply: true, waitUntilMs: 123 }, run);
    expect(r).toEqual({ region: "us", collection: "signups", state: "done", docs: 3, rows: 9, left: 0 });
    expect(run).toHaveBeenCalledTimes(1);
    const [t, script, opts] = run.mock.calls[0]!;
    expect(t).toEqual(target());
    expect(opts).toEqual({ waitUntilMs: 123, label: JOB_LABEL });
    expect(script).toContain("`proj-test.waitlist_us.signups_raw_changelog`");
  });

  it("says capped when documents are left past the cap, and pending when the job outlived the wait", async () => {
    expect(await sweepTable(target(), "signups", { apply: true, waitUntilMs: 0 }, finished({ docs: 5000, rows_changed: 12000, docs_left: 40 }))).toMatchObject({ state: "capped", left: 40 });
    const later: ScriptRunner = async (): Promise<MirrorScriptResult> => ({ finished: false });
    expect(await sweepTable(target(), "signups", { apply: true, waitUntilMs: 0 }, later)).toEqual({ region: "us", collection: "signups", state: "pending", docs: 0, rows: 0, left: 0 });
  });

  it("tells each error apart, and keeps BigQuery's reason, never its message", async () => {
    const failing = (err: unknown): ScriptRunner => async () => {
      throw err;
    };
    /** An error as the Node client gives a failed job: HTTP code, BigQuery's reason, and its message. */
    const apiError = (code: number, reason: string, message: string) => Object.assign(new Error(message), { code, errors: [{ reason, message }] });
    const cases: Array<[unknown, string, string | undefined]> = [
      [apiError(404, "notFound", "Not found: Dataset proj-test:waitlist_eu was not found in location EU"), "missing", undefined],
      [apiError(404, "notFound", "Not found: Table proj-test:waitlist_us.email_events_raw_changelog was not found in location US"), "no_table", undefined],
      [{ errors: [{ reason: "notFound" }] }, "missing", undefined],
      [{ code: 404 }, "missing", undefined],
      [new Error("UPDATE or DELETE statement over table x would affect rows in the streaming buffer, which is not supported"), "deferred", undefined],
      [new Error("Could not serialize access to table x due to concurrent update"), "busy", undefined],
      [Object.assign(new Error("Access Denied: Table x: Permission bigquery.tables.updateData denied"), { code: 403, errors: [{ reason: "accessDenied" }] }), "denied", "accessDenied"],
      [Object.assign(new Error("boom avery@example.com"), { code: 500 }), "failed", "500"],
    ];
    for (const [err, state, error] of cases) {
      const r = await sweepTable(target(), "signups", { apply: true, waitUntilMs: 0 }, failing(err));
      expect(r.state, String((err as Error).message)).toBe(state);
      expect(r.error).toBe(error);
      expect(JSON.stringify(r)).not.toContain("avery");
    }
    expect(errorKind({ errors: [{ reason: "notFound" }] })).toBe("missing");
    expect(errorCode(new Error("avery@example.com"))).toBe("error");
  });
});

// --- The windows and the lane -----------------------------------------------------------------------

const at = (h: number, m: number, s = 5) => Date.UTC(2026, 11, 1, h, m, s);

describe("the windows", () => {
  it("are 03:00 to 05:00 and 15:00 to 17:00 UTC, judged by the tick's start, 60 ticks each", () => {
    expect(windowAt(at(2, 59, 59))).toBeNull();
    expect(windowAt(at(3, 0))).toEqual({ id: "2026-12-01T03", closing: false });
    expect(windowAt(at(4, 57, 59))).toEqual({ id: "2026-12-01T03", closing: false });
    expect(windowAt(at(4, 58))).toEqual({ id: "2026-12-01T03", closing: true });
    expect(windowAt(at(5, 0))).toBeNull();
    expect(windowAt(at(15, 0))).toEqual({ id: "2026-12-01T15", closing: false });
    expect(windowAt(at(16, 59))).toEqual({ id: "2026-12-01T15", closing: true });
    expect(windowAt(at(17, 0))).toBeNull();
    let ticks = 0;
    let closing = 0;
    for (let t = Date.UTC(2026, 11, 1); t < Date.UTC(2026, 11, 2); t += SWEEP.TICK_MS) {
      const w = windowAt(t);
      if (w) ticks += 1;
      if (w?.closing) closing += 1;
    }
    expect(ticks).toBe(120);
    expect(closing).toBe(2);
  });
});

describe("the lane", () => {
  let logs: SweepLogEntry[];
  const counts = (docs: number, left = 0): MirrorScriptResult => ({ finished: true, rows: [{ docs, rows_changed: docs * 3, docs_left: left }] });

  beforeEach(() => {
    __resetSweepState();
    logs = [];
    vi.stubEnv("BQ_ANONYMISE_DELETED_ENABLED", "true");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const deps = (run: ScriptRunner, target: (r: MirrorTarget["region"]) => MirrorTarget | null = (r) => ({ ...targetFor(r) })) => ({
    run,
    target,
    log: (e: SweepLogEntry) => logs.push(e),
    now: () => at(3, 0, 10),
  });
  const targetFor = (r: MirrorTarget["region"]): MirrorTarget => ({ region: r, project: "proj-test", dataset: `waitlist_${r}`, location: r === "eu" ? "EU" : "US" });

  it("does nothing with the switch off, or outside the windows", async () => {
    const run = vi.fn<ScriptRunner>(async () => counts(0));
    vi.stubEnv("BQ_ANONYMISE_DELETED_ENABLED", "false");
    expect(await runBqAnonymiseLane({ startedMs: at(3, 0), deadlineMs: at(3, 1, 45) }, deps(run))).toBeNull();
    vi.stubEnv("BQ_ANONYMISE_DELETED_ENABLED", "true");
    expect(await runBqAnonymiseLane({ startedMs: at(6, 0), deadlineMs: at(6, 1, 45) }, deps(run))).toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(logs).toEqual([]);
  });

  it("judges the window by the tick's start, not by when the lane runs", async () => {
    const run = vi.fn<ScriptRunner>(async () => counts(0));
    const late = { ...deps(run), now: () => at(5, 0, 30) };
    expect(await runBqAnonymiseLane({ startedMs: at(4, 59, 50), deadlineMs: at(5, 1, 30) }, late)).not.toBeNull();
    expect(await runBqAnonymiseLane({ startedMs: at(5, 0, 2), deadlineMs: at(5, 1, 30) }, { ...deps(run), now: () => at(5, 0, 3) })).toBeNull();
  });

  it("tries every region and table side by side, waiting until the deadline, then only those with work left", async () => {
    const run = vi.fn<ScriptRunner>(async (t) => (t.region === "us" ? counts(4, 0) : t.region === "eu" ? counts(5000, 12) : counts(0)));
    const deadlineMs = at(3, 1, 45);
    const first = await runBqAnonymiseLane({ startedMs: at(3, 0), deadlineMs }, deps(run));
    expect(run).toHaveBeenCalledTimes(6);
    for (const [, , opts] of run.mock.calls) expect(opts.waitUntilMs).toBe(deadlineMs);
    expect(first).toMatchObject({ window: "2026-12-01T03", closing: false, docs: 2 * 4 + 2 * 5000, left: 24 });
    // The next tick: only the EU tables still have work.
    run.mockClear();
    await runBqAnonymiseLane({ startedMs: at(3, 2), deadlineMs: at(3, 3, 45) }, deps(run));
    expect(run.mock.calls.map(([t]) => t.region)).toEqual(["eu", "eu"]);
    // The window's last tick tries them all again, to confirm.
    run.mockClear();
    await runBqAnonymiseLane({ startedMs: at(4, 58), deadlineMs: at(4, 59, 45) }, deps(run));
    expect(run).toHaveBeenCalledTimes(6);
    // A new window starts afresh.
    run.mockClear();
    await runBqAnonymiseLane({ startedMs: at(15, 0), deadlineMs: at(15, 1, 45) }, deps(run));
    expect(run).toHaveBeenCalledTimes(6);
  });

  it("keeps trying a table that clashed or failed, and holds one whose job outlived its wait for 5 ticks", async () => {
    const run = vi.fn<ScriptRunner>(async (t) => {
      if (t.region === "us") return { finished: false };
      if (t.region === "eu") throw new Error("Could not serialize access to table x due to concurrent update");
      throw new Error("would affect rows in the streaming buffer");
    });
    await runBqAnonymiseLane({ startedMs: at(3, 0), deadlineMs: at(3, 1, 45) }, deps(run));
    run.mockClear();
    run.mockImplementation(async () => counts(0));
    // Ticks 1 to 4 after it: the US tables are held, the others tried again.
    for (const minute of [2, 4, 6, 8]) {
      await runBqAnonymiseLane({ startedMs: at(3, minute), deadlineMs: at(3, minute + 1, 45) }, deps(run));
    }
    expect(run.mock.calls.map(([t]) => t.region).filter((r) => r === "us")).toEqual([]);
    expect(run.mock.calls.map(([t]) => t.region).filter((r) => r !== "us")).toEqual(["eu", "eu", "asia", "asia"]);
    // Five ticks on, the hold ends and the US tables are tried again.
    run.mockClear();
    await runBqAnonymiseLane({ startedMs: at(3, 10), deadlineMs: at(3, 11, 45) }, deps(run));
    expect(run.mock.calls.map(([t]) => t.region)).toEqual(["us", "us"]);
  });

  it("on the window's last tick, a held table or a clash with this instance's own slow job raises no alert", async () => {
    // An EU job outlives its wait at 04:40; its hold ends at 04:50, and later tries collide with it.
    const busy = new Error("Could not serialize access to table x due to concurrent update");
    await runBqAnonymiseLane(
      { startedMs: at(4, 40), deadlineMs: at(4, 41, 45) },
      deps(async (t) => {
        if (t.region === "eu") return { finished: false };
        if (t.region === "us") throw busy;
        return counts(0);
      }),
    );
    // A US job outlives its wait at 04:54: held through the last tick.
    await runBqAnonymiseLane(
      { startedMs: at(4, 54), deadlineMs: at(4, 55, 45) },
      deps(async (t) => {
        if (t.region === "us") return { finished: false };
        if (t.region === "eu") throw busy;
        return counts(0);
      }),
    );
    logs = [];
    const run = vi.fn<ScriptRunner>(async (t) => {
      if (t.region === "eu") throw new Error("Could not serialize access to table x due to concurrent update");
      return counts(0);
    });
    await runBqAnonymiseLane({ startedMs: at(4, 58), deadlineMs: at(4, 59, 45) }, deps(run));
    expect(run.mock.calls.map(([t]) => t.region).sort()).toEqual(["asia", "asia", "eu", "eu"]);
    expect(logs.filter((l) => l.event === ALERT_EVENT)).toEqual([]);
    const states = (logs[0]?.tables as Array<{ region: string; state: string }>).map((t) => `${t.region} ${t.state}`).sort();
    expect(states).toEqual(["asia done", "asia done", "eu busy", "eu busy", "us held", "us held"]);
    // A clash with no job of this instance's own is a failed last try.
    __resetSweepState();
    logs = [];
    await runBqAnonymiseLane({ startedMs: at(4, 58), deadlineMs: at(4, 59, 45) }, deps(run));
    expect(logs.filter((l) => l.code === ALERT.WINDOW_FAILED).map((l) => l.region)).toEqual(["eu", "eu"]);
  });

  it("logs counts only, at INFO when all is well, with no project, dataset, id or value", async () => {
    await runBqAnonymiseLane({ startedMs: at(3, 0), deadlineMs: at(3, 1, 45) }, deps(async () => counts(2)));
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ severity: "INFO", event: SWEEP_EVENT, window: "2026-12-01T03", docs: 12, rows: 36, left: 0 });
    expect(JSON.stringify(logs)).not.toMatch(/proj-test|waitlist_|anon_|sig_|@/);
  });

  it("warns with a stable code for a configured dataset that isn't there, and for no permission", async () => {
    const run: ScriptRunner = async (t) => {
      if (t.region === "eu") throw Object.assign(new Error("Not found: Dataset proj-test:waitlist_eu"), { code: 404 });
      if (t.region === "asia") throw Object.assign(new Error("Access Denied: Table x"), { code: 403, errors: [{ reason: "accessDenied" }] });
      return counts(0);
    };
    await runBqAnonymiseLane({ startedMs: at(3, 0), deadlineMs: at(3, 1, 45) }, deps(run));
    expect(logs[0]?.severity).toBe("WARNING");
    const codes = logs.filter((l) => l.event === ALERT_EVENT).map((l) => `${l.code} ${l.region}`);
    expect(codes.sort()).toEqual([`${ALERT.DENIED} asia`, `${ALERT.DENIED} asia`, `${ALERT.MISSING} eu`, `${ALERT.MISSING} eu`]);
    // Settled for the window: the next tick tries neither again.
    logs = [];
    expect(await runBqAnonymiseLane({ startedMs: at(3, 2), deadlineMs: at(3, 3, 45) }, deps(run))).toBeNull();
    expect(logs).toEqual([]);
  });

  it("an unconfigured region, or a dataset with no changelog table, is nothing to do, at INFO, even on the last tick", async () => {
    const run: ScriptRunner = async (t) => {
      if (t.region === "eu") throw new Error("Not found: Table proj-test:waitlist_eu.signups_raw_changelog was not found in location EU");
      return counts(0);
    };
    await runBqAnonymiseLane({ startedMs: at(4, 58), deadlineMs: at(4, 59, 45) }, deps(run, (r) => (r === "asia" ? null : targetFor(r))));
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ severity: "INFO" });
    const states = (logs[0]?.tables as Array<{ state: string }>).map((t) => t.state);
    expect(states.filter((s) => s === "unconfigured")).toHaveLength(2);
    expect(states.filter((s) => s === "no_table")).toHaveLength(2);
  });

  it("on the window's last tick, warns when documents are left or the try didn't finish", async () => {
    const run: ScriptRunner = async (t) => {
      if (t.region === "us") return counts(5000, 7);
      if (t.region === "eu") return { finished: false };
      throw new Error("boom");
    };
    await runBqAnonymiseLane({ startedMs: at(16, 58), deadlineMs: at(16, 59, 45) }, deps(run));
    const alerts = logs.filter((l) => l.event === ALERT_EVENT);
    expect(alerts.every((a) => a.severity === "WARNING")).toBe(true);
    expect(alerts.map((a) => `${a.code} ${a.region}`).sort()).toEqual([
      `${ALERT.WINDOW_FAILED} asia`,
      `${ALERT.WINDOW_FAILED} asia`,
      `${ALERT.WINDOW_FAILED} eu`,
      `${ALERT.WINDOW_FAILED} eu`,
      `${ALERT.WINDOW_LEFT} us`,
      `${ALERT.WINDOW_LEFT} us`,
    ]);
    expect(alerts.find((a) => a.code === ALERT.WINDOW_LEFT)).toMatchObject({ left: 7 });
    // A tick before the last one raises neither.
    __resetSweepState();
    logs = [];
    await runBqAnonymiseLane({ startedMs: at(16, 0), deadlineMs: at(16, 1, 45) }, deps(run));
    expect(logs.filter((l) => l.code === ALERT.WINDOW_LEFT || l.code === ALERT.WINDOW_FAILED)).toEqual([]);
  });

  it("submits nothing with too little time left", async () => {
    const run = vi.fn<ScriptRunner>(async () => counts(0));
    expect(await runBqAnonymiseLane({ startedMs: at(3, 0), deadlineMs: at(3, 0, 12) }, deps(run))).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it("writes its lines to the console when no logger is given", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await runBqAnonymiseLane({ startedMs: at(3, 0), deadlineMs: at(3, 1, 45) }, { run: async () => counts(0), target: (r) => targetFor(r), now: () => at(3, 0, 10) });
    expect(info).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(info.mock.calls[0]?.[0]))).toMatchObject({ event: SWEEP_EVENT });
  });
});
