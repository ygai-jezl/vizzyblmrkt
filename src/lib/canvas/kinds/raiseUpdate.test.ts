import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { ACME, ACME_MEMBER, FERNHILL, NOW, block } from "@/lib/raise/docs/testing/fixtures";
import { agentRaiseUpdates } from "@/lib/raise/updates/agentApi";
import { createUpdate, markSent, readUpdate, saveUpdate } from "@/lib/raise/updates/store";
import type { Tenant } from "@/lib/types/tenant";
import { authorRaiseUpdate, type RaiseUpdateDeps } from "./raiseUpdate";
import { capReadersOnlyWords, capWordsWithoutTakeOut } from "@/lib/raise/capTableMatch";
import { CAP_ADMINS_ONLY, CAP_MATCH_WORDS, CAP_NOTICE, CAP_READ, capTable } from "@/lib/raise/testing/capTable";

// Vizzy and investor updates (VIZZY_RAISE_ENABLED with RAISE_UPDATES_ENABLED): drafts and word
// changes only, never a send; terms refused; another brand's update simply not found.

let db: FakeFirestore;
const tenant = { id: "ten_acme", tenantName: "Acme" } as unknown as Tenant;
const generate = vi.fn(async () => JSON.stringify({ title: "Acme, November 2026", intro: "Sharing shipped.", wins: ["Shipped sharing."], hard: [], help: ["Intros to agencies."] }));
const deps = (over: Partial<RaiseUpdateDeps> = {}): RaiseUpdateDeps => ({
  db,
  now: () => new Date("2026-12-04T00:00:00Z"),
  granted: async () => true,
  limited: async () => false,
  draft: { loadTenant: async () => tenant, generate, metrics: { weekly: async () => [], launches: async () => [], catalog: async () => [] } as never },
  ...over,
});
const args = (input: Record<string, unknown>, ctx = ACME, brief = "") => ({ ctx, input, brief, made: { unstamped: "loops_off" } as never });

beforeEach(() => {
  db = new FakeFirestore();
  generate.mockClear();
  for (const n of ["RAISE_KIT_ENABLED", "VIZZY_RAISE_ENABLED", "RAISE_UPDATES_ENABLED"]) vi.stubEnv(n, "true");
});
afterEach(() => vi.unstubAllEnvs());

async function draft(ctx = ACME) {
  const r = await createUpdate(ctx, { month: "2026-11", title: "Acme, November 2026", intro: "Hi.", wins: [], hard: [], help: [], numbers: [{ block: block() }], by: "usr_admin" }, { db, now: () => NOW });
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

describe("the raise_update canvas", () => {
  it("is off without its switches, and fails closed on a token without a role", async () => {
    vi.stubEnv("RAISE_UPDATES_ENABLED", "false");
    expect(await authorRaiseUpdate(args({ mode: "draft" }), deps())).toEqual({ ok: false, status: 503, error: "unavailable" });
    vi.stubEnv("RAISE_UPDATES_ENABLED", "true");
    vi.stubEnv("VIZZY_RAISE_ENABLED", "false");
    expect(await authorRaiseUpdate(args({ mode: "draft" }), deps())).toMatchObject({ status: 503 });
    vi.stubEnv("VIZZY_RAISE_ENABLED", "true");
    expect(await authorRaiseUpdate(args({ mode: "draft" }, { ...ACME, role: undefined } as never), deps())).toMatchObject({ status: 403, error: "forbidden" });
  });

  it("drafts for any member with the Raise kit, never sending", async () => {
    expect(await authorRaiseUpdate(args({ mode: "draft" }), deps({ granted: async () => false }))).toMatchObject({ status: 403, error: "not_included" });
    const out = await authorRaiseUpdate(args({ mode: "draft" }, ACME_MEMBER, "We shipped sharing."), deps());
    expect(out).toMatchObject({ ok: true, status: "draft", saved: "none", card: { kind: "raise_update", cta: "Open the update" } });
    expect((out as { card: { stats: unknown[] } }).card.stats).toContainEqual({ label: "version", value: 1, labelFirst: true });
    expect((out as { summary: string }).summary).toContain("an admin checks it and sends it");
    expect(db.dump("email_jobs")).toEqual([]);
  });

  it("changes only the words, from the version read, and refuses terms or a sent update", async () => {
    const u = await draft();
    expect(await authorRaiseUpdate(args({ mode: "revise" }), deps())).toMatchObject({ status: 400 });
    expect(await authorRaiseUpdate(args({ mode: "revise", baseVersion: 1, intro: "We're closing at a $10m cap." }), deps())).toMatchObject({ status: 422, error: "terms", issues: ["We're closing at a $10m cap."] });
    const ok = await authorRaiseUpdate(args({ mode: "revise", baseVersion: 1, scope: { updateId: u.id }, intro: "A better opening." }), deps());
    expect(ok).toMatchObject({ ok: true, saved: "rewritten" });
    const stored = (await readUpdate(ACME, u.id, { db }))!;
    expect(stored).toMatchObject({ intro: "A better opening.", version: 2, updatedBy: "vizzy" });
    expect(stored.numbers).toEqual(u.numbers);
    expect(await authorRaiseUpdate(args({ mode: "revise", baseVersion: 1, intro: "Stale." }), deps())).toMatchObject({ status: 409, error: "stale_version" });
    await markSent(ACME, u.id, 2, { at: NOW.toISOString(), by: "usr_admin", recipients: 1, queued: 1, subject: "s", html: "h", text: "t", from: "f" }, { db });
    expect(await authorRaiseUpdate(args({ mode: "revise", baseVersion: 2, scope: { updateId: u.id }, intro: "Late." }), deps())).toMatchObject({ status: 409, error: "already_sent" });
  });

  it("refuses a new figure in the words, but keeps one a person wrote", async () => {
    const u = await draft();
    expect(await authorRaiseUpdate(args({ mode: "revise", baseVersion: 1, scope: { updateId: u.id }, intro: "We grew to 41 customers." }), deps())).toMatchObject({ status: 422, error: "figures", issues: ["We grew to 41 customers."] });
    await saveUpdate(ACME, u.id, { baseVersion: 1, text: { title: u.title, intro: "Hi.", wins: ["9 teams use it."], hard: [], help: [] }, by: "usr_admin" }, { db });
    expect(await authorRaiseUpdate(args({ mode: "revise", baseVersion: 2, scope: { updateId: u.id }, intro: "A shorter opening." }), deps())).toMatchObject({ ok: true, saved: "rewritten" });
  });

  it("refuses one of the brand's own cap table figures, even in words, unless it was there before", async () => {
    const u = await draft();
    const capped = await authorRaiseUpdate(args({ mode: "revise", baseVersion: 1, scope: { updateId: u.id }, wins: ["Revenue passed twenty million dollars."] }), deps({ capTable: capTable() }));
    expect(capped).toMatchObject({ status: 422, error: "cap_table", issues: [`wins.1: ${CAP_MATCH_WORDS}`] });
    await saveUpdate(ACME, u.id, { baseVersion: 1, text: { title: u.title, intro: "Hi.", wins: ["Revenue passed twenty million dollars."], hard: [], help: [] }, by: "usr_admin" }, { db });
    expect(await authorRaiseUpdate(args({ mode: "revise", baseVersion: 2, scope: { updateId: u.id }, intro: "A shorter opening." }), deps({ capTable: capTable() }))).toMatchObject({ ok: true, saved: "rewritten" });
    // A draft the chat asks for leaves the line out, as it leaves out a line with a figure of its own.
    generate.mockResolvedValueOnce(JSON.stringify({ title: "Acme, November 2026", intro: "Sharing shipped.", wins: ["Shipped sharing.", "Revenue passed twenty million dollars."], hard: [], help: [] }));
    const drafted = await authorRaiseUpdate(args({ mode: "draft" }, ACME, "notes"), deps({ draft: { ...deps().draft, capTable: capTable() } }));
    expect(drafted.ok).toBe(true);
    if (!drafted.ok) return;
    expect((await readUpdate(ACME, drafted.id, { db }))!.wins).toEqual(["Shipped sharing."]);
    // And Vizzy's reply says how many lines went and why, never the figure.
    expect(drafted.summary).toContain("One line was left out. It had a number that matches a figure in your cap table");
    expect(drafted.summary).not.toMatch(/twenty|19|85/);
  });

  it("says its numbers went unchecked when Carta couldn't be read in part, on a draft and a revise, and nothing when read whole", async () => {
    // Carta failed the stream with the post money, so money in words goes through unchecked.
    const postFailed = capTable({ read: async () => ({ reads: [CAP_READ.reads[1]!], failed: [{ connectionId: "dcn_cap", connectorId: "carta", code: "provider_error", stream: "round_values" }] }) });
    const line = "Revenue passed thirty million dollars.";
    generate.mockResolvedValueOnce(JSON.stringify({ title: "Acme, November 2026", intro: "Sharing shipped.", wins: ["Shipped sharing.", line], hard: [], help: [] }));
    const drafted = await authorRaiseUpdate(args({ mode: "draft" }, ACME, "notes"), deps({ draft: { ...deps().draft, capTable: postFailed } }));
    if (!drafted.ok) throw new Error(drafted.error);
    expect((await readUpdate(ACME, drafted.id, { db }))!.wins).toEqual(["Shipped sharing.", line]);
    expect(drafted).toMatchObject({ capNotice: CAP_NOTICE, warnings: [CAP_NOTICE], card: { unchecked: CAP_NOTICE } });
    expect(drafted.summary.endsWith(CAP_NOTICE)).toBe(true);
    const u = await draft();
    const revised = await authorRaiseUpdate(args({ mode: "revise", baseVersion: 1, scope: { updateId: u.id }, hard: [line] }), deps({ capTable: postFailed }));
    if (!revised.ok) throw new Error(revised.error);
    expect(revised).toMatchObject({ saved: "rewritten", capNotice: CAP_NOTICE, warnings: [CAP_NOTICE], card: { unchecked: CAP_NOTICE } });
    expect(revised.summary.endsWith(CAP_NOTICE)).toBe(true);
    // Read whole: saved, and no notice.
    generate.mockResolvedValueOnce(JSON.stringify({ title: "Acme, November 2026", intro: "Sharing shipped.", wins: ["Shipped sharing.", line], hard: [], help: [] }));
    const whole = await authorRaiseUpdate(args({ mode: "draft" }, ACME, "notes"), deps({ draft: { ...deps().draft, capTable: capTable() } }));
    const wholeRevise = await authorRaiseUpdate(args({ mode: "revise", baseVersion: 1, scope: { updateId: (await draft()).id }, hard: [line] }), deps({ capTable: capTable() }));
    for (const r of [whole, wholeRevise]) {
      if (!r.ok) throw new Error(r.error);
      expect(r.capNotice).toBeUndefined();
      expect(r.warnings).toEqual([]);
      expect(r.card.unchecked).toBeUndefined();
      expect(r.summary).not.toContain("unchecked");
    }
  });

  it("says so when every line the model wrote was left out, rather than reading as a failure", async () => {
    generate.mockResolvedValueOnce(JSON.stringify({ title: "Acme in November", intro: "Revenue passed twenty million dollars.", wins: ["Signed 3 agencies.", "Revenue is nineteen point nine million dollars."], hard: [], help: [] }));
    const drafted = await authorRaiseUpdate(args({ mode: "draft" }, ACME, "notes"), deps({ draft: { ...deps().draft, capTable: capTable() } }));
    expect(drafted.ok).toBe(true);
    if (!drafted.ok) return;
    expect(drafted.summary).toContain("Every line Vizzy wrote was left out, so add the words on its page.");
    expect(drafted.summary).toContain("One line was left out. It wrote a figure of its own or offered terms");
    expect(drafted.summary).toContain("2 lines were left out. Each had a number that matches a figure in your cap table");
  });

  it("says the title was replaced, never counting it as a line left out", async () => {
    generate.mockResolvedValueOnce(JSON.stringify({ title: "Valued at nineteen point nine million dollars", intro: "Sharing shipped.", wins: ["Shipped sharing."], hard: [], help: [] }));
    const drafted = await authorRaiseUpdate(args({ mode: "draft" }, ACME, "notes"), deps({ draft: { ...deps().draft, capTable: capTable() } }));
    expect(drafted.ok).toBe(true);
    if (!drafted.ok) return;
    expect(drafted.summary).toContain("The title was replaced with the brand's name and month. It had a number that matches a figure in your cap table, and cap table figures stay out of updates.");
    expect(drafted.summary).not.toMatch(/lines? (?:was|were) left out/);
    const saved = (await readUpdate(ACME, drafted.id, { db }))!;
    expect(saved.title).not.toMatch(/nineteen/);
    expect(saved.wins).toEqual(["Shipped sharing."]);
  });

  it("leaves out each line with a number that could match for a member who can't read the cap table, with nothing read, and refuses such a line in a revise by its place", async () => {
    const read = vi.fn(async () => CAP_READ);
    const hidden = capTable({ ...CAP_ADMINS_ONLY, read });
    generate.mockResolvedValueOnce(JSON.stringify({ title: "Acme, November 2026", intro: "Sharing shipped.", wins: ["Shipped sharing.", "Revenue is nineteen point nine million dollars.", "We have twelve thousand five hundred users."], hard: [], help: [] }));
    const drafted = await authorRaiseUpdate(args({ mode: "draft" }, ACME_MEMBER, "notes"), deps({ draft: { ...deps().draft, capTable: hidden } }));
    expect(drafted.ok).toBe(true);
    if (!drafted.ok) return;
    expect((await readUpdate(ACME, drafted.id, { db }))!.wins).toEqual(["Shipped sharing."]);
    // The lines are already out, so the words keep only the step that is the member's (round 12 m-5).
    expect(drafted.summary).toContain(`2 lines were left out. ${capWordsWithoutTakeOut(capReadersOnlyWords("Carta"))}`);
    expect(drafted.summary).not.toContain("Take the number out");
    const revised = await authorRaiseUpdate(args({ mode: "revise", baseVersion: 1, scope: { updateId: drafted.id }, hard: ["Revenue is twenty million dollars."] }, ACME_MEMBER), deps({ capTable: hidden }));
    expect(revised).toMatchObject({ status: 422, error: "cap_readers_only", issues: [`hard.1: ${capReadersOnlyWords("Carta")}`] });
    expect(read).not.toHaveBeenCalled();
  });

  it("never finds another brand's update", async () => {
    const u = await draft();
    expect(await authorRaiseUpdate(args({ mode: "revise", baseVersion: 1, scope: { updateId: u.id }, intro: "Taken." }, FERNHILL), deps())).toMatchObject({ status: 404 });
    expect(await agentRaiseUpdates(FERNHILL, u.id, { db })).toEqual({ status: 404, body: { error: "update_not_found" } });
  });
});

describe("get_raise_update", () => {
  it("gives the newest draft with each number's figure, change and source, or says there are none", async () => {
    expect((await agentRaiseUpdates(ACME, null, { db })).body).toMatchObject({ updates: [], note: expect.stringContaining("draft_raise_update") });
    const u = await draft();
    const r = await agentRaiseUpdates(ACME, null, { db });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ update: { id: u.id, version: 1, numbers: [{ name: "Sign-ups to your launches", figure: "4,310", change: null }] }, note: expect.stringContaining("never write a figure") });
    expect(await agentRaiseUpdates(ACME, "rd_notanupdate", { db })).toEqual({ status: 400, body: { error: "invalid_input" } });
  });
});

describe("the agent read route's gate", () => {
  it("is off without its switches, and refuses a request without the signed token", async () => {
    const { updatesAgentGate } = await import("@/lib/raise/updates/agentApi");
    const req = () => new Request("http://localhost/api/agent/raise/updates", { headers: { "x-canvas-context": "not-a-token" } });
    vi.stubEnv("RAISE_UPDATES_ENABLED", "false");
    expect(await updatesAgentGate(req())).toEqual({ ok: false, result: { status: 503, body: { error: "unavailable" } } });
    vi.stubEnv("RAISE_UPDATES_ENABLED", "true");
    vi.stubEnv("CANVAS_CONTEXT_SECRET", "a-test-secret-that-is-long-enough-to-sign-with-0123456789");
    const r = await updatesAgentGate(req(), { limited: async () => false });
    expect(r.ok).toBe(false);
    expect((r as { result: { status: number } }).result.status).toBeGreaterThanOrEqual(401);
  });
});
