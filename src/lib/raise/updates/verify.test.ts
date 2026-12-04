import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { suppressionDocId } from "@/lib/email/suppression";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Tenant } from "@/lib/types/tenant";
import { ACME, NOW, block } from "@/lib/raise/docs/testing/fixtures";
import { viewOf } from "./adminApi";
import { figuresIn, updateNumbersIn } from "./checks";
import { wordsFromAnswer } from "./draft";
import { listPeople, setUpList } from "./list";
import { refusalOf } from "./refusal";
import { previewHash, sendUpdate } from "./send";
import { createUpdate, markSent, readUpdate, removeFromSentUpdates, type NewUpdate } from "./store";
import type { RaiseUpdate, Sent } from "./types";

// The verify pass on S4's fixes: suffixed figures, edits kept and no write on opening, the
// frozen email exactly as viewed, erasure of sent recipients, opted out people, and views that
// never carry who an update went to.

let db: FakeFirestore;
const tenant = { id: "ten_acme", tenantName: "Acme", emailSenderConfig: { privacyPolicyUrl: "https://acme.example/privacy" } } as unknown as Tenant;
const deps = () => ({ db, loadTenant: async () => tenant, limited: async () => false });

beforeEach(() => {
  db = new FakeFirestore();
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("RAISE_UPDATES_ENABLED", "true");
  vi.stubEnv("EMAIL_DEFAULT_PRIVACY_URL", "");
});
afterEach(() => vi.unstubAllEnvs());

const base = (over: Partial<NewUpdate> = {}): NewUpdate => ({ month: "2026-11", title: "Acme, November 2026", intro: "Hi.", wins: [], hard: [], help: [], numbers: [{ block: block() }], by: "usr_admin", ...over });
const sentRecord = (over: Partial<Sent> = {}): Sent => ({ at: NOW.toISOString(), by: "usr_admin", recipients: 2, queued: 2, to: ["su_ann", "su_bo"], subject: "s", html: "<p>h</p>", text: "t", from: "Acme <x@acme.example>", ...over });
async function made(over: Partial<NewUpdate> = {}): Promise<RaiseUpdate> {
  const r = await createUpdate(ACME, base(over), { db });
  if (!r.ok) throw new Error(r.error);
  return r.value;
}
function person(id: string, campaignId: string, over: Record<string, unknown> = {}) {
  db.seed("signups", id, { tenantId: "ten_acme", campaignId, status: "verified_active", email: `${id}@example.com`, createdAt: "2026-11-01T00:00:00.000Z", ...over });
}

describe("A. figures with a suffix", () => {
  it.each(["MRR hit $50k.", "Revenue grew 3x.", "12k users signed up", "$80K a month", "We raised 2.5m", "a 1bn market"])("finds the figure in %s", (line) => {
    expect(updateNumbersIn(line).length).toBeGreaterThan(0);
    expect(figuresIn({ title: "", intro: line, wins: [], hard: [], help: [] })).toEqual([line]);
  });

  it("leaves words alone, and the model's suffixed figures are dropped", () => {
    for (const line of ["Shipped the 2nd release in Q3", "Moved to a k8s cluster", "Hired a CMO"]) expect(updateNumbersIn(line)).toEqual([]);
    const w = wordsFromAnswer({ title: "Acme, Nov", intro: "MRR hit $50k.", wins: ["Shipped sharing.", "Revenue grew 3x."], hard: ["12k users churned"], help: [] }, "F");
    expect(w!.text).toMatchObject({ intro: "", wins: ["Shipped sharing."], hard: [] });
  });
});

describe("B. a refused save keeps the person's edits, and opening never writes", () => {
  it("says the update changed elsewhere and never reads it again by itself", () => {
    for (const code of ["stale_version", "comparisons_changed", "changed_since_viewed"]) {
      const r = refusalOf(code);
      expect(r.banner).toBeTruthy();
      expect(r.readAgain).toBe(false);
      expect(r.error).toBeNull();
    }
    expect(refusalOf("cant_send")).toMatchObject({ banner: null, error: "Fix the checks above before you send." });
  });

  it("opens a draft without saving anything", async () => {
    const u = await made();
    const before = JSON.stringify(db.raw("raise_docs", u.id));
    await viewOf(ACME, u, deps());
    expect(JSON.stringify(db.raw("raise_docs", u.id))).toBe(before);
  });
});

describe("E. Send freezes exactly what the page showed", () => {
  it("refuses when the email would differ from the one viewed, such as a new privacy link", async () => {
    const { list } = await setUpList(ACME, "Acme", { db, now: NOW });
    person("su_ann", list.id);
    const u = await made();
    const viewed = (await viewOf(ACME, u, deps())).sendHash!;
    expect(viewed).toMatch(/^[a-f0-9]{64}$/);
    expect(await previewHash(ACME, u, deps())).toBe(viewed);
    const changed = { ...tenant, emailSenderConfig: { privacyPolicyUrl: "https://acme.example/new-privacy" } } as unknown as Tenant;
    expect(await sendUpdate(ACME, u.id, { baseVersion: 1, by: "usr_admin", hash: viewed }, { ...deps(), loadTenant: async () => changed })).toEqual({ ok: false, status: 409, error: "changed_since_viewed" });
    expect(await sendUpdate(ACME, u.id, { baseVersion: 1, by: "usr_admin" }, deps())).toEqual({ ok: false, status: 400, error: "invalid_input" });
    expect(db.dump("email_jobs")).toEqual([]);
    expect((await sendUpdate(ACME, u.id, { baseVersion: 1, by: "usr_admin", hash: viewed }, deps())).ok).toBe(true);
  });
});

describe("C. joining the updates never lifts an unsubscribe from all the brand's emails", () => {
  it("counts such a person apart, and no update goes to them", async () => {
    const { list } = await setUpList(ACME, "Acme", { db, now: NOW });
    person("su_ann", list.id);
    person("su_ed", list.id);
    db.seed("email_suppressions", suppressionDocId("ten_acme", "su_ed@example.com"), { tenantId: "ten_acme", email: "su_ed@example.com", reason: "unsubscribe" });
    const p = await listPeople(ACME, list.id, db);
    expect(p.confirmed.map((s) => s.id)).toEqual(["su_ann"]);
    expect(p.optedOut).toBe(1);
  });
});

describe("D. a person's erase takes them off sent updates", () => {
  it("removes their sign-up id from every sent update's recipients, keeping how many it went to", async () => {
    const a = await made();
    await markSent(ACME, a.id, 1, sentRecord(), { db });
    const b = await made();
    await markSent(ACME, b.id, 1, sentRecord({ to: ["su_bo"], recipients: 1, queued: 1 }), { db });
    expect(await removeFromSentUpdates(ACME, ["su_ann"], { db })).toBe(1);
    expect((await readUpdate(ACME, a.id, { db }))!.sent).toMatchObject({ to: ["su_bo"], recipients: 2 });
    expect((await readUpdate(ACME, b.id, { db }))!.sent!.to).toEqual(["su_bo"]);
  });
});

describe("H. a view never carries who an update went to", () => {
  it("leaves out the recipients and the kept email", async () => {
    const u = await made();
    await markSent(ACME, u.id, 1, sentRecord(), { db });
    const view = await viewOf({ ...ACME, role: "member" }, (await readUpdate(ACME, u.id, { db }))!, deps());
    expect(view.update.sent).toMatchObject({ recipients: 2, subject: "s" });
    expect(view.update.sent).not.toHaveProperty("to");
    expect(view.update.sent).not.toHaveProperty("html");
    expect(view.sendHash).toBeNull();
  });
});
