import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { LOOP_DAYS } from "@/lib/tenant/loops";
import { forTenant } from "@/lib/tenant";
import { setTenantEmailStyle } from "@/lib/tenant/control";
import { suppressEmailCategory } from "@/lib/email/suppression";
import type { ProductContext } from "@/lib/connect/protocol";
import type { AiDraft } from "@/lib/types/lifecycle";
import { enrolUser, enrolmentDocId } from "./enrol";
import { processEnrolment, runEnrolmentNow } from "./runner";
import { prepareDueDrafts } from "./prepare";
import { countWaitingApprovals, decideApproval, listApprovals, type ApprovalView } from "./approvals";
import { AI_LINE_MARKER, draftDocId } from "./drafts";
import { STEPS, T0, TENANT_ID, contextStub, ctx, productContext, publishOnboarding, seedUser, seedWorld, sendStub, setJourneyStyle, system } from "./testing/fixtures";

const MIN = 60_000;
const HOUR = 3600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const LINE = "That's a strong start — the prompts you monitor next will show where to focus.";

beforeEach(() => {
  process.env.EMAIL_LINK_ORIGIN = "https://mk.test";
  process.env.LIFECYCLE_MODE_CEILING = "live";
  process.env.LIFECYCLE_AI_DRAFTS_ENABLED = "true";
});
afterEach(() => {
  delete process.env.EMAIL_LINK_ORIGIN;
  delete process.env.LIFECYCLE_MODE_CEILING;
  delete process.env.LIFECYCLE_AI_DRAFTS_ENABLED;
});

async function world(opts: { source?: "trigger" | "backfill"; users?: string[] } = {}) {
  const db = new FakeFirestore();
  seedWorld(db);
  // Alex, and anyone else asked for, all in the journey's test list.
  const ids = opts.users ?? ["alex"];
  const users = ids.map((id) => seedUser(db, id));
  const user = users[0]!;
  const { journey, version } = await publishOnboarding(db, { mode: "test", testUserIds: ids });
  for (const u of users) await enrolUser(system, { journey, version, user: u, source: opts.source ?? "trigger", anchorAt: iso(T0) }, { db, nowMs: T0 });
  const enrolmentId = enrolmentDocId(journey.id, user.id);

  let now = T0;
  let context: ProductContext | null = productContext();
  let onFetch: (() => void) | null = null;
  const ctxStub = contextStub(() => {
    onFetch?.();
    return context;
  });
  const sends = sendStub();
  const prompts: string[] = [];
  let answer: string | null = JSON.stringify({ line: LINE, subject: "" });
  const generate = async (prompt: string) => {
    prompts.push(prompt);
    return answer;
  };
  const deps = { db, now: () => now, send: sends.send, fetchContext: ctxStub.fetchContext, generate };
  const drafts = () => forTenant(system, db).lifecycleDrafts.find();
  const draft = async (itemId = "r1", poolId = "reminders") =>
    (await forTenant(system, db).lifecycleDrafts.getById(draftDocId(enrolmentId, poolId, itemId)))!;
  const enrolment = async () => (await forTenant(system, db).lifecycleEnrolments.getById(enrolmentId))!;
  return {
    db,
    journey,
    user,
    enrolmentId,
    sent: sends.sent,
    prompts,
    deps,
    drafts,
    draft,
    enrolment,
    setContext: (c: ProductContext | null) => (context = c),
    setAnswer: (a: string | null) => (answer = a),
    onFetch: (f: (() => void) | null) => (onFetch = f),
    run: (at: number) => {
      now = at;
      return processEnrolment(system, enrolmentId, deps);
    },
    /** Runs every person's enrolment at `at`. */
    runAll: async (at: number) => {
      now = at;
      for (const u of users) await processEnrolment(system, enrolmentDocId(journey.id, u.id), deps);
    },
    prepare: (at: number, extra: { draftsPerDay?: number } = {}) => {
      now = at;
      return prepareDueDrafts(system, { ...deps, ...extra });
    },
  };
}

/** Welcome sent; the slot-1 reminder (R1, an AI-line email) booked. Returns its send time. */
async function booked(w: Awaited<ReturnType<typeof world>>): Promise<number> {
  await w.run(T0);
  expect(await w.run(T0 + 15 * MIN)).toBe("sent");
  return Date.parse((await w.enrolment()).nextRunAt!);
}

describe("AI lines: booking, preparing, approving, sending", () => {
  it("books a draft for the predicted AI-line email, 12 h before it sends", async () => {
    const w = await world();
    const sendAt = await booked(w);
    const d = await w.draft();
    expect(d).toMatchObject({
      status: "pending",
      itemId: "r1",
      sendAt: iso(sendAt),
      prepareAt: iso(sendAt - 12 * HOUR),
      approvalDeadline: iso(sendAt - 15 * MIN),
    });
  });

  it("prepares the line from the product's insight — with no personal data in the prompt", async () => {
    const w = await world();
    const sendAt = await booked(w);
    expect(await w.prepare(sendAt - 12 * HOUR)).toEqual({ prepared: 1, fallback: 0, superseded: 0 });
    const d = await w.draft();
    expect(d).toMatchObject({ status: "awaiting_approval", aiLine: LINE, insightId: "i_sov", validationIssues: [] });
    expect(d.allowedTerms).toEqual(expect.arrayContaining(["Sandbox", "ChatGPT", "Share of voice"]));
    expect(d.previewHtml).toContain(AI_LINE_MARKER);
    expect(w.prompts).toHaveLength(1);
    expect(w.prompts[0]).toContain("ChatGPT mentioned you in 3 of 10 answers.");
    expect(w.prompts[0]).not.toContain("alex@customer.test");
    expect(w.prompts[0]).not.toMatch(/\bAlex\b/);
    expect(await countWaitingApprovals(system, w.db, sendAt - 12 * HOUR)).toBe(1);
    expect(await countWaitingApprovals(system, w.db, sendAt)).toBe(0); // the window has closed
  });

  it("counts the line made once it is saved, and nothing for a draft that moved on during the call (LOOPS_ENABLED)", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    try {
      // The AI line's counts, every week and shard added up.
      const lines = (db: FakeFirestore) => {
        const all = db.dump(LOOP_DAYS).map((d) => d.d as { c?: Record<string, unknown>; t?: Record<string, unknown> });
        return { made: all.map((d) => d.c?.lifecycle_lines).filter(Boolean), type: all.map((d) => d.t?.ai_line).filter(Boolean) };
      };
      const w = await world();
      const sendAt = await booked(w);
      expect(await w.prepare(sendAt - 12 * HOUR)).toEqual({ prepared: 1, fallback: 0, superseded: 0 });
      expect((await w.draft()).made).toMatchObject({ kind: "lifecycle_lines" });
      expect(lines(w.db)).toEqual({ made: [{ lifecycle_lines: { v0: { none: { made: 1 } } } }], type: [{ made: 1 }] });

      const other = await world();
      const due = await booked(other);
      const id = (await other.draft()).id;
      // Meanwhile the person takes another path, and the open draft is retired.
      const generate = async () => {
        await forTenant(system, other.db).lifecycleDrafts.claim(id, (cur) => ({ status: "superseded", fallbackReason: "superseded", draftVersion: cur.draftVersion + 1 }));
        return JSON.stringify({ line: LINE, subject: "" });
      };
      await prepareDueDrafts(system, { ...other.deps, now: () => due - 12 * HOUR, generate });
      const d = await other.draft();
      expect(d.status).toBe("superseded");
      expect(d).not.toHaveProperty("made");
      expect(lines(other.db)).toEqual({ made: [], type: [] });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("an approved line goes out in the email, and the draft is consumed", async () => {
    const w = await world();
    const sendAt = await booked(w);
    await w.prepare(sendAt - 12 * HOUR);
    const listed = await listApprovals(ctx, { view: "waiting" }, w.db, sendAt - 11 * HOUR);
    const [card] = (listed.body as { drafts: ApprovalView[] }).drafts;
    expect(card).toMatchObject({ itemLabel: "R1 · Next step", user: { email: "alex@customer.test" }, closed: false });
    expect(card!.previewHtml).toContain("strong start");
    const r = await decideApproval(ctx, card!.id, { action: "approve", draftVersion: card!.draftVersion }, w.db, sendAt - 11 * HOUR);
    expect(r.status).toBe(200);

    expect(await w.run(sendAt)).toBe("sent");
    const m = w.sent[1]!;
    expect(m.subject).toBe("Your next step: Add your brand");
    expect(m.html).toContain("ChatGPT mentioned you in 3 of 10 answers. That&#39;s a strong start");
    const e = await w.enrolment();
    expect(e.sentItems[1]).toMatchObject({ itemId: "r1", status: "sent", version: "ai" });
    expect(e.usedInsightIds).toEqual(["i_sov"]);
    expect(await w.draft()).toMatchObject({ status: "used", usedVersion: "ai" });
  });

  it("Run now prepares a waiting draft first, then sends the approved line", async () => {
    const w = await world();
    const sendAt = await booked(w);
    const early = sendAt - 30 * HOUR; // long before its usual prepare time
    expect(await runEnrolmentNow(ctx, w.enrolmentId, { ...w.deps, now: () => early })).toEqual({ ok: true, outcome: "draft_prepared" });
    const d = await w.draft();
    expect(d).toMatchObject({ status: "awaiting_approval", aiLine: LINE });
    expect(w.sent).toHaveLength(1); // nothing sent by the first press

    expect((await decideApproval(ctx, d.id, { action: "approve", draftVersion: d.draftVersion }, w.db, early)).status).toBe(200);
    expect(await runEnrolmentNow(ctx, w.enrolmentId, { ...w.deps, now: () => early })).toEqual({ ok: true, outcome: "sent" });
    expect(w.sent[1]!.html).toContain("strong start");
    expect((await w.enrolment()).sentItems[1]).toMatchObject({ itemId: "r1", version: "ai" });
  });

  it("without a decision the standard version sends (no_decision)", async () => {
    const w = await world();
    const sendAt = await booked(w);
    await w.prepare(sendAt - 12 * HOUR);
    await w.run(sendAt);
    expect(w.sent[1]!.html).not.toContain("strong start");
    expect((await w.enrolment()).sentItems[1]).toMatchObject({ itemId: "r1", version: "fallback", reason: "no_decision" });
    expect(await w.draft()).toMatchObject({ status: "used", usedVersion: "fallback", fallbackReason: "no_decision" });
  });

  it("falls back if the insight disappeared from the product by send time", async () => {
    const w = await world();
    const sendAt = await booked(w);
    await w.prepare(sendAt - 12 * HOUR);
    const d = await w.draft();
    expect(await decideApproval(ctx, d.id, { action: "approve", draftVersion: d.draftVersion }, w.db, sendAt - 11 * HOUR)).toMatchObject({ status: 200 });
    w.setContext(productContext({ insights: [] }));
    await w.run(sendAt);
    expect((await w.enrolment()).sentItems[1]).toMatchObject({ version: "fallback", reason: "insight_stale" });
  });

  it("staff can skip an email: it never goes out, and the journey carries on", async () => {
    const w = await world();
    const sendAt = await booked(w);
    await w.prepare(sendAt - 12 * HOUR);
    const d = await w.draft();
    expect(await decideApproval(ctx, d.id, { action: "skip", draftVersion: d.draftVersion }, w.db, sendAt - HOUR)).toMatchObject({ status: 200 });
    expect(await w.run(sendAt)).toBe("waiting");
    expect(w.sent).toHaveLength(1);
    const e = await w.enrolment();
    expect(e.sentItems[1]).toMatchObject({ itemId: "r1", status: "skipped", reason: "staff_skipped" });
    expect(e.cursor).toEqual({ nodeId: "cond_2" });
    // Slot 2's reminder is the NEXT one (R2): R1 is never offered again.
    expect((await w.drafts()).map((x) => x.itemId).sort()).toEqual(["r1", "r2"]);
  });

  it("rejects an edit that invents a number (422), a stale version and a late decision (409)", async () => {
    const w = await world();
    const sendAt = await booked(w);
    await w.prepare(sendAt - 12 * HOUR);
    const d = await w.draft();
    const bad = await decideApproval(ctx, d.id, { action: "approve", draftVersion: d.draftVersion, aiLine: "You're 40% ahead of rivals." }, w.db, sendAt - HOUR);
    expect(bad).toMatchObject({ status: 422, body: { error: "invalid_line" } });
    expect(await decideApproval(ctx, d.id, { action: "approve", draftVersion: d.draftVersion - 1 }, w.db, sendAt - HOUR)).toMatchObject({
      status: 409,
      body: { error: "stale" },
    });
    expect(await decideApproval(ctx, d.id, { action: "approve", draftVersion: d.draftVersion }, w.db, sendAt - 10 * MIN)).toMatchObject({
      status: 409,
      body: { error: "closed" },
    });
    // An attested name makes an otherwise-unknown name acceptable.
    const attested = await decideApproval(
      ctx,
      d.id,
      { action: "approve", draftVersion: d.draftVersion, aiLine: "Perplexity is worth a look next.", attestedTerms: ["Perplexity"] },
      w.db,
      sendAt - HOUR,
    );
    expect(attested).toMatchObject({ status: 200, body: { draft: { status: "approved", aiLine: "Perplexity is worth a look next." } } });
  });

  it("a model failure or an invalid line lands on the standard version", async () => {
    const w = await world();
    const sendAt = await booked(w);
    w.setAnswer(null);
    expect(await w.prepare(sendAt - 12 * HOUR)).toMatchObject({ fallback: 1 });
    expect(await w.draft()).toMatchObject({ status: "use_fallback", fallbackReason: "generation_failed" });

    const v = await world();
    const at = await booked(v);
    v.setAnswer(JSON.stringify({ line: "You're 3x ahead of Perplexity already.", subject: "" }));
    await v.prepare(at - 12 * HOUR);
    const d = await v.draft();
    expect(d).toMatchObject({ status: "use_fallback", fallbackReason: "validation_failed" });
    expect(d.validationIssues.length).toBeGreaterThan(0);
    await v.run(at);
    expect((await v.enrolment()).sentItems[1]).toMatchObject({ version: "fallback", reason: "validation_failed" });
  });

  it("counts each AI line that passes once, in one write for the brand's run, and none that fell back (AI credits)", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      const { meterMonth, usageMeterId } = await import("@/lib/plans/meter");
      const actions = async (db: FakeFirestore) => (await forTenant(system, db).usageMeters.getById(usageMeterId(TENANT_ID, meterMonth(new Date()))))?.actions;
      // Three people's AI-line emails booked for the same tick: three lines, one write.
      const w = await world({ users: ["alex", "blake", "casey"] });
      await w.runAll(T0);
      await w.runAll(T0 + 15 * MIN);
      const booked3 = await w.drafts();
      expect(booked3).toHaveLength(3);
      // Each person's send time differs a little: the tick comes once all three are due.
      const tick = Math.max(...booked3.map((d) => Date.parse(d.prepareAt)));
      const writes = vi.spyOn(w.db, "collection");
      expect(await w.prepare(tick)).toMatchObject({ prepared: 3 });
      expect(writes.mock.calls.filter(([name]) => name === "usage_meters")).toHaveLength(1);
      expect(await actions(w.db)).toEqual({ ai_line: 3 });

      const failed = await world();
      const at = await booked(failed);
      failed.setAnswer(null);
      expect(await failed.prepare(at - 12 * HOUR)).toMatchObject({ fallback: 1 });
      expect(await actions(failed.db)).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    }
  });

  it("uses the standard line for a brand whose plan leaves AI lines out, only with AI credits on (decision 34)", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "lifecycle_ai_lines");
    try {
      // Off: every brand keeps its AI lines, whatever is held back.
      const off = await world();
      const at = await booked(off);
      expect(await off.prepare(at - 12 * HOUR)).toMatchObject({ prepared: 1 });
      vi.stubEnv("AI_CREDITS_ENABLED", "true");
      vi.spyOn(console, "info").mockImplementation(() => undefined);
      const w = await world();
      const sendAt = await booked(w);
      expect(await w.prepare(sendAt - 12 * HOUR)).toMatchObject({ fallback: 1 });
      expect(await w.draft()).toMatchObject({ status: "use_fallback", fallbackReason: "ai_off" });
      expect(w.prompts).toHaveLength(0);
    } finally {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    }
  });

  it("re-predicts at prepare time: finishing onboarding overnight swaps the reminder for education", async () => {
    const w = await world();
    const sendAt = await booked(w);
    w.setContext(productContext({ done: STEPS.map((s) => s.id) }));
    expect(await w.prepare(sendAt - 12 * HOUR)).toMatchObject({ superseded: 1 });
    expect(await w.draft()).toMatchObject({ status: "superseded" });
    const e1 = await w.draft("e1", "education");
    expect(e1).toMatchObject({ status: "pending", sendAt: iso(sendAt) });
    expect(await w.prepare(sendAt - 12 * HOUR + MIN)).toMatchObject({ prepared: 1 });
  });

  it("respects the daily AI-draft cap", async () => {
    const w = await world();
    const sendAt = await booked(w);
    expect(await w.prepare(sendAt - 12 * HOUR, { draftsPerDay: 0 })).toMatchObject({ fallback: 1 });
    expect(await w.draft()).toMatchObject({ status: "use_fallback", fallbackReason: "draft_cap" });
    expect(w.prompts).toHaveLength(0);
  });

  it("backfilled people are skipped unless staff approved", async () => {
    const w = await world({ source: "backfill" });
    const sendAt = await booked(w);
    await w.prepare(sendAt - 12 * HOUR);
    expect(await w.run(sendAt)).toBe("waiting");
    expect(w.sent).toHaveLength(1); // the welcome (a service email) still went out
    expect((await w.enrolment()).sentItems[1]).toMatchObject({ itemId: "r1", status: "skipped", reason: "approval_required" });
  });

  it("a decision racing the send can't slip in: the send transaction sees it", async () => {
    const w = await world();
    const sendAt = await booked(w);
    await w.prepare(sendAt - 12 * HOUR);
    let d = await w.draft();
    await decideApproval(ctx, d.id, { action: "approve", draftVersion: d.draftVersion }, w.db, sendAt - HOUR);
    d = await w.draft();
    // Staff edit the line at the very moment the runner sends.
    w.onFetch(() => {
      w.onFetch(null);
      w.db.onBeforeCommit = async () => {
        await forTenant(system, w.db).lifecycleDrafts.update(d.id, { aiLine: "Edited at the last second.", draftVersion: d.draftVersion + 1 });
      };
    });
    await w.run(sendAt);
    expect(w.sent[1]!.html).not.toContain("Edited at the last second");
    expect((await w.enrolment()).sentItems[1]).toMatchObject({ version: "fallback", reason: "changed_during_send" });
  });

  it("leaving the journey retires open drafts", async () => {
    const w = await world();
    const sendAt = await booked(w);
    await w.prepare(sendAt - 12 * HOUR);
    await suppressEmailCategory(system, { email: "alex@customer.test", category: "onboarding", source: "test" }, w.db);
    expect(await w.run(sendAt)).toBe("exited");
    expect(await w.draft()).toMatchObject({ status: "superseded" });
    expect(await countWaitingApprovals(system, w.db, sendAt - 12 * HOUR)).toBe(0);
  });
});

describe("approvals preview with an Email style", () => {
  const STYLE = {
    logo: { id: "logo_1", filename: "0f8fad5b-d9cb-469f-a165-70867728950e.png", width: 120, height: 40 },
    companyName: null,
    headerColor: "#0b1f3a",
    accentColor: "#1d4ed8",
  };
  beforeEach(() => {
    vi.stubEnv("EMAIL_STYLE_ENABLED", "true");
    vi.stubEnv("BRAND_KIT_LOGOS_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("a branded email's preview has the band, as the send will", async () => {
    const w = await world();
    await setTenantEmailStyle(TENANT_ID, STYLE, w.db);
    const sendAt = await booked(w);
    // Onboarding finished overnight: the branded education email (E1) is prepared instead of R1.
    w.setContext(productContext({ done: STEPS.map((s) => s.id) }));
    await w.prepare(sendAt - 12 * HOUR);
    expect(await w.prepare(sendAt - 12 * HOUR + MIN)).toMatchObject({ prepared: 1 });
    const e1 = await w.draft("e1", "education");
    expect(e1.previewHtml).toContain('bgcolor="#0b1f3a"');
    expect(e1.previewHtml).toContain(`/api/brand-logo/${TENANT_ID}/`);
    expect(e1.previewHtml).toContain(AI_LINE_MARKER);
  });

  // Pinned byte-for-byte: themes and journey styles are coming behind flags, and with them off
  // the approvals preview of a branded email must stay exactly this.
  it("pins today's branded preview", async () => {
    const w = await world();
    await setTenantEmailStyle(TENANT_ID, STYLE, w.db);
    const sendAt = await booked(w);
    w.setContext(productContext({ done: STEPS.map((s) => s.id) }));
    await w.prepare(sendAt - 12 * HOUR);
    expect(await w.prepare(sendAt - 12 * HOUR + MIN)).toMatchObject({ prepared: 1 });
    // The line's marker is invisible, so it's shown by name.
    expect((await w.draft("e1", "education")).previewHtml?.replaceAll(AI_LINE_MARKER, "[AI_LINE_MARKER]")).toMatchInlineSnapshot(`
      "<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"></head><body style="margin:0;background:#f6f6f6">
        <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#ffffff">What the numbers mean, and what to do next</div><!--[if mso]><table role="presentation" width="608" align="center" cellpadding="0" cellspacing="0"><tr><td><![endif]--><table role="presentation" width="100%" align="center" cellpadding="0" cellspacing="0" bgcolor="#0b1f3a" style="width:100%;max-width:608px;margin:0 auto;background-color:#0b1f3a"><tr><td bgcolor="#0b1f3a" align="left" style="padding:16px 24px;background-color:#0b1f3a"><img src="https://mk.test/api/brand-logo/ten_life/0f8fad5b-d9cb-469f-a165-70867728950e.png" width="120" height="40" alt="Jez at Sandbox" style="display:block;width:120px;height:40px;border:0;outline:none;text-decoration:none;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:18px;line-height:1.3;font-weight:700;color:#ffffff" /></td></tr></table><!--[if mso]></td></tr></table><![endif]-->
        <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111;background:#fff">
          
          <p>Hi Alex,</p>
      <p>You're set up — here's how to read what you're seeing.</p>
      <div style="margin:8px 0 16px;padding:12px 14px;border-left:3px solid #1d4ed8;background:#f6f6f6;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.6;color:#111">ChatGPT mentioned you in 3 of 10 answers. [AI_LINE_MARKER]</div><div data-vzb-footer="1" style="text-align:center;margin:28px 0 0;padding-top:20px;border-top:1px solid #ededed;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:12px;line-height:1.7;color:#999999">This email was sent by Jez at Sandbox.<br />1 High Street, London<br /><a href="#" mc:disable-tracking target="_blank" rel="noopener noreferrer" style="color:#999999;text-decoration:underline">Manage preferences</a> &nbsp;|&nbsp; <a href="#" mc:disable-tracking target="_blank" rel="noopener noreferrer" style="color:#999999;text-decoration:underline">Unsubscribe</a> &nbsp;|&nbsp; <a href="#" mc:disable-tracking target="_blank" rel="noopener noreferrer" style="color:#999999;text-decoration:underline">Privacy Policy</a></div>
        </div>
      </body></html>"
    `);
  });

  it("a letter's preview stays plain", async () => {
    const w = await world();
    await setTenantEmailStyle(TENANT_ID, STYLE, w.db);
    const sendAt = await booked(w);
    await w.prepare(sendAt - 12 * HOUR);
    const r1 = await w.draft();
    expect(r1.previewHtml).toContain(AI_LINE_MARKER);
    expect(r1.previewHtml).not.toContain("#0b1f3a");
    expect(r1.previewHtml).not.toContain("color-scheme");
  });

  describe("with a journey style (EMAIL_JOURNEY_STYLE_ENABLED)", () => {
    const CUSTOM = { headerColor: "#14532d", accentColor: "#c2410c" };
    beforeEach(() => vi.stubEnv("EMAIL_JOURNEY_STYLE_ENABLED", "true"));

    /** A styled tenant's world, with Custom in the journey's draft (published unless told not to). */
    async function styled(custom?: { publish?: boolean }) {
      const w = await world();
      await setTenantEmailStyle(TENANT_ID, STYLE, w.db);
      if (custom) await setJourneyStyle(w.db, w.journey.id, CUSTOM, { publish: custom.publish, nowMs: T0 });
      return w;
    }
    /** The branded education email's (E1's) approvals preview, as the pin above prepares it. */
    async function e1Preview(w: Awaited<ReturnType<typeof world>>): Promise<string> {
      const sendAt = await booked(w);
      w.setContext(productContext({ done: STEPS.map((s) => s.id) }));
      await w.prepare(sendAt - 12 * HOUR);
      expect(await w.prepare(sendAt - 12 * HOUR + MIN)).toMatchObject({ prepared: 1 });
      return (await w.draft("e1", "education")).previewHtml!;
    }

    it("a published Custom style is in the preview, as the send will", async () => {
      const html = await e1Preview(await styled({}));
      expect(html).toContain(`<td bgcolor="${CUSTOM.headerColor}" align="left"`);
      expect(html).toContain(`border-left:3px solid ${CUSTOM.accentColor}`);
      expect(html).toContain(`/api/brand-logo/${TENANT_ID}/`);
      expect(html).not.toContain("#0b1f3a");
      expect(html).toContain(AI_LINE_MARKER);
    });

    it("a Custom style in the draft only keeps the brand's preview", async () => {
      const html = await e1Preview(await styled({ publish: false }));
      expect(html).toBe(await e1Preview(await styled()));
    });

    it("a letter's preview stays plain", async () => {
      const w = await styled({});
      const sendAt = await booked(w);
      await w.prepare(sendAt - 12 * HOUR);
      const r1 = await w.draft();
      expect(r1.previewHtml).toContain(AI_LINE_MARKER);
      expect(r1.previewHtml).not.toContain(CUSTOM.headerColor);
      expect(r1.previewHtml).not.toContain("color-scheme");
    });

    it("with the flag off and a journey style stored, the preview is the pinned one", async () => {
      const w = await styled({});
      vi.stubEnv("EMAIL_JOURNEY_STYLE_ENABLED", "false");
      expect(await e1Preview(w)).toBe(await e1Preview(await styled()));
    });
  });
});

describe("approvals list", () => {
  it("shows decided drafts separately, newest first", async () => {
    const w = await world();
    const sendAt = await booked(w);
    await w.prepare(sendAt - 12 * HOUR);
    const d: AiDraft = await w.draft();
    await decideApproval(ctx, d.id, { action: "fallback", draftVersion: d.draftVersion }, w.db, sendAt - HOUR);
    const waiting = await listApprovals(ctx, { view: "waiting" }, w.db, sendAt - HOUR);
    const decided = await listApprovals(ctx, { view: "decided" }, w.db, sendAt - HOUR);
    expect((waiting.body as { drafts: unknown[] }).drafts).toHaveLength(0);
    expect((decided.body as { drafts: ApprovalView[] }).drafts[0]).toMatchObject({ status: "use_fallback", fallbackReason: "staff_choice", decidedBy: "jez@sandbox.test" });
  });
});
