import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { EmailJob } from "@/lib/types/emailJob";
import type { Tenant } from "@/lib/types/tenant";
import { metricReader } from "@/lib/raise/docs/metrics";
import { ACME, NOW, block, weeksOf } from "@/lib/raise/docs/testing/fixtures";
import { saveFromRequest, viewOf } from "./adminApi";
import { figuresIn, termsIn, updateChecks } from "./checks";
import { wordsFromAnswer } from "./draft";
import { lockedListFields, listLaunch, setUpList } from "./list";
import { comparisonsCurrent, draftNumbers, refreshNumbers, updateRequestOf } from "./numbers";
import { fromLine, personalCopy, previewHash, processRaiseUpdateJob, sendUpdate } from "./send";
import { createUpdate, deleteUpdate, listAllUpdates, markSent, readUpdate, saveUpdate, type NewUpdate } from "./store";
import { UNSUBSCRIBE_PLACEHOLDER, type RaiseUpdate, type Sent } from "./types";

// What the two reviews of S4 found, each pinned: comparisons kept current, the From line sent as
// shown, no figures or terms anywhere printed, refresh in both switch states, the frozen email and
// recipients, a delete that can't race Send, the drafts cap and list reads without the kept email.

let db: FakeFirestore;
const tenant = { id: "ten_acme", tenantName: "Acme", emailSenderConfig: { privacyPolicyUrl: "https://acme.example/privacy" } } as unknown as Tenant;
const at = (min: number) => () => new Date(NOW.getTime() + min * 60_000);

beforeEach(() => {
  db = new FakeFirestore();
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("RAISE_UPDATES_ENABLED", "true");
  vi.stubEnv("EMAIL_DEFAULT_PRIVACY_URL", "");
  vi.stubEnv("EMAIL_FROM", "YouGrow <hello@platform.example>");
});
afterEach(() => vi.unstubAllEnvs());

const mrr = (value: number, over = {}) => block({ id: "mb_mrrmrrmr", meaning: "mrr", grain: "total", weeks: undefined, name: "Monthly recurring revenue", value, unit: "money", currency: "USD", display: `$${value.toLocaleString("en-US")}`, periodWords: undefined, source: { kind: "connected", connector: "Stripe" }, ...over });
const base = (over: Partial<NewUpdate> = {}): NewUpdate => ({ month: "2026-11", title: "Acme, November 2026", intro: "Hi.", wins: [], hard: [], help: [], numbers: [{ block: mrr(6200) }], by: "usr_admin", ...over });
const sentRecord = (over: Partial<Sent> = {}): Sent => ({ at: NOW.toISOString(), by: "usr_admin", recipients: 0, queued: 0, to: [], subject: "s", html: "<p>h</p>", text: "t", from: "Acme <x@acme.example>", ...over });

async function made(over: Partial<NewUpdate> = {}): Promise<RaiseUpdate> {
  const r = await createUpdate(ACME, base(over), { db, now: at(0) });
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

async function sentUpdate(month: string, value: number, sentAt: string): Promise<RaiseUpdate> {
  const u = await made({ month, title: `Acme, ${month}`, numbers: [{ block: mrr(value) }] });
  const r = await markSent(ACME, u.id, 1, sentRecord({ at: sentAt }), { db });
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

function person(id: string, campaignId: string, over: Record<string, unknown> = {}) {
  db.seed("signups", id, { tenantId: "ten_acme", campaignId, status: "verified_active", email: `${id}@example.com`, createdAt: "2026-11-01T00:00:00.000Z", ...over });
}

describe("1. comparisons are always with the update sent last", () => {
  it("a draft opened after another update was sent compares with that one, and Send refuses a stale one", async () => {
    await sentUpdate("2026-10", 5400, "2026-11-02T00:00:00.000Z");
    const draft = await made({ month: "2026-12", numbers: [{ block: mrr(7000), was: { value: 5400, display: "$5,400", month: "2026-10" } }] });
    expect(comparisonsCurrent(draft.numbers, (await listAllUpdates(ACME, { db })).find((u) => u.status === "sent")!)).toBe(true);
    // November goes out while the December draft is open.
    await sentUpdate("2026-11", 6200, "2026-12-02T00:00:00.000Z");
    const { list } = await setUpList(ACME, "Acme", { db, now: NOW });
    person("su_ann", list.id);
    const deps = { db, loadTenant: async () => tenant, limited: async () => false };
    const refused = await sendUpdate(ACME, draft.id, { baseVersion: 1, by: "usr_admin", hash: (await previewHash(ACME, draft, deps))! }, deps);
    expect(refused).toEqual({ ok: false, status: 409, error: "comparisons_changed" });
    expect(db.dump("email_jobs")).toEqual([]);
    // Opening shows the new comparison and writes nothing.
    const view = await viewOf(ACME, draft, deps);
    expect(view.update.numbers[0]!.was).toEqual({ value: 6200, display: "$6,200", month: "2026-11" });
    expect(view.comparisonsStale).toBe(true);
    expect((await readUpdate(ACME, draft.id, { db }))!).toMatchObject({ version: 1, numbers: [{ was: { month: "2026-10" } }] });
    // A save keeps it; then Send goes.
    expect((await saveFromRequest(ACME, draft.id, { baseVersion: 1, text: { title: draft.title, intro: draft.intro, wins: [], hard: [], help: [] } }, deps)).status).toBe(200);
    const saved = (await readUpdate(ACME, draft.id, { db }))!;
    expect(saved.version).toBe(2);
    expect((await viewOf(ACME, saved, deps)).comparisonsStale).toBe(false);
    expect((await sendUpdate(ACME, draft.id, { baseVersion: 2, by: "usr_admin", hash: (await previewHash(ACME, saved, deps))! }, deps)).ok).toBe(true);
  });

  it("a save of the words alone brings stale comparisons up to date", async () => {
    await sentUpdate("2026-10", 5400, "2026-11-02T00:00:00.000Z");
    const draft = await made({ month: "2026-12", numbers: [{ block: mrr(7000), was: { value: 5400, display: "$5,400", month: "2026-10" } }] });
    await sentUpdate("2026-11", 6200, "2026-12-02T00:00:00.000Z");
    vi.stubEnv("RAISE_UPDATES_ENABLED", "true");
    const res = await saveFromRequest({ ...ACME }, draft.id, { baseVersion: 1, text: { title: "Acme, December", intro: "Hi.", wins: [], hard: [], help: [] } }, { db, limited: async () => false, loadTenant: async () => tenant });
    expect(res.status).toBe(200);
    expect((await readUpdate(ACME, draft.id, { db }))!.numbers[0]!.was!.month).toBe("2026-11");
  });
});

describe("2. the From line sent is the one shown", () => {
  it("names the brand, not the deployment, when no sender name is set, and every email keeps it", async () => {
    const line = fromLine(tenant, null);
    expect(line).toMatchObject({ name: "Acme", line: "Acme <hello@platform.example>", verified: false });
    expect(line.email).toBeUndefined();
    const { list } = await setUpList(ACME, "Acme", { db, now: NOW });
    person("su_ann", list.id);
    const u = await made();
    const r = await sendUpdate(ACME, u.id, { baseVersion: 1, by: "usr_admin", hash: (await previewHash(ACME, u, { db, loadTenant: async () => tenant }))! }, { db, loadTenant: async () => tenant });
    expect(r.ok).toBe(true);
    const send = vi.fn(async () => ({ sent: true, provider: "mandrill" }) as never);
    const job = { ...db.dump("email_jobs")[0]!, id: `raise_update:${u.id}:su_ann` } as unknown as EmailJob;
    await processRaiseUpdateJob(ACME, job, db, { send });
    expect((send.mock.calls[0] as unknown[])[0]).toMatchObject({ fromName: "Acme", fromEmail: undefined });
  });
});

describe("2b. a brand made with a sign-up link", () => {
  it("says it comes through this copy, on the page and in every email, until its domain is verified", async () => {
    const founders = { ...tenant, signupLink: { id: `sul_${"a".repeat(20)}` } } as Tenant;
    expect(fromLine(founders, null)).toMatchObject({ name: "Acme via YouGrow", line: "Acme via YouGrow <hello@platform.example>", verified: false });
    const { list } = await setUpList(ACME, "Acme", { db, now: NOW });
    person("su_ann", list.id);
    const u = await made();
    const deps = { db, loadTenant: async () => founders };
    expect((await sendUpdate(ACME, u.id, { baseVersion: 1, by: "usr_admin", hash: (await previewHash(ACME, u, deps))! }, deps)).ok).toBe(true);
    const send = vi.fn(async () => ({ sent: true, provider: "mandrill" }) as never);
    await processRaiseUpdateJob(ACME, { ...db.dump("email_jobs")[0]!, id: `raise_update:${u.id}:su_ann` } as unknown as EmailJob, db, { send });
    const email = (send.mock.calls[0] as unknown[])[0] as { fromName: string; html: string };
    expect(email.fromName).toBe("Acme via YouGrow");
    // Its words and footer name the brand alone.
    expect(email.html).not.toContain("via YouGrow");
  });
});

describe("3. figures and 8. terms anywhere an update prints", () => {
  it("drops a model line with a figure of its own, and warns on one a person wrote", () => {
    const w = wordsFromAnswer({ title: "Acme, Nov", intro: "We grew to 41 customers.", wins: ["Shipped sharing.", "Signed 3 agencies."], hard: [], help: [] }, "F");
    expect(w!.text).toMatchObject({ intro: "", wins: ["Shipped sharing."] });
    expect(figuresIn({ title: "Acme, November 2026", intro: "", wins: ["9 teams use it"], hard: [], help: [] })).toEqual(["9 teams use it"]);
    const u = { title: "Acme, November 2026", intro: "", numbers: [], wins: ["9 teams use it"], hard: [], help: [] } as unknown as RaiseUpdate;
    expect(updateChecks(u, null).warnings[0]).toContain("has a figure in its words");
  });

  it("finds terms in a number's name or source, the subject and plurals", () => {
    const typed = block({ id: "mb_typedtyp", meaning: "typed", name: "Pre-money valuation", value: 8, source: { kind: "typed", from: "our term sheets" } });
    expect(termsIn({ title: "Acme", intro: "", wins: [], hard: [], help: [], numbers: [{ block: typed }] })).toEqual(["Pre-money valuation", "our term sheets"]);
    expect(termsIn({ title: "Two valuations agreed", intro: "", wins: ["Both term sheets signed."], hard: [], help: [] })).toHaveLength(2);
  });
});

describe("4. refresh re-reads what draft and Add a number fill, either switch", () => {
  it.each(["false", "true"])("RAISE_NUMBERS_ENABLED %s", async (on) => {
    vi.stubEnv("RAISE_NUMBERS_ENABLED", on);
    const old = block({ id: "mb_monthsmo", meaning: "waitlistSignups", grain: "month", weeks: undefined, months: 3, name: "Sign-ups by month", value: 10, display: "10", asOf: "2026-10-01T00:00:00.000Z" });
    expect(updateRequestOf(old)).toMatchObject({ meaning: "waitlistSignups", grain: "month", months: 3 });
    const reader = metricReader(ACME, { now: () => NOW, weekly: async () => weeksOf(Array(12).fill(5)), monthly: async () => weeksOf(Array(12).fill(40)), launches: async () => null });
    const { numbers, changed } = await refreshNumbers(reader, [{ block: old }], null);
    expect(changed).toBe(1);
    expect(numbers[0]!.block.id).toBe("mb_monthsmo");
    expect(numbers[0]!.block.value).not.toBe(10);
  });
});

describe("9. and 10. the frozen email goes to exactly the frozen people", () => {
  it("puts in only each person's unsubscribe link, whatever changed since", () => {
    const sent = { html: `<a href="${UNSUBSCRIBE_PLACEHOLDER}">Unsubscribe</a>`, text: `Unsubscribe: ${UNSUBSCRIBE_PLACEHOLDER}`, privacyUrl: "https://acme.example/privacy" };
    expect(personalCopy(sent, "https://app.example/unsubscribe?u=a&b")).toEqual({ html: '<a href="https://app.example/unsubscribe?u=a&amp;b">Unsubscribe</a>', text: "Unsubscribe: https://app.example/unsubscribe?u=a&b" });
    expect(personalCopy(sent, "").html).toContain("https://acme.example/privacy");
  });

  it("queues the people confirmed at Send, never someone who confirmed later, and finishing ends", async () => {
    const { list } = await setUpList(ACME, "Acme", { db, now: NOW });
    person("su_ann", list.id);
    person("su_bo", list.id);
    const u = await made();
    const r = await sendUpdate(ACME, u.id, { baseVersion: 1, by: "usr_admin", hash: (await previewHash(ACME, u, { db, loadTenant: async () => tenant }))! }, { db, loadTenant: async () => tenant });
    expect(r.ok).toBe(true);
    const stored = (await readUpdate(ACME, u.id, { db }))!;
    expect(stored.sent!.to).toEqual(["su_ann", "su_bo"]);
    expect(stored.sent!.html).toContain(UNSUBSCRIBE_PLACEHOLDER);
    expect(stored.sent!.privacyUrl).toBe("https://acme.example/privacy");
    // Someone confirms after Send, and the send is finished: they get nothing.
    person("su_cy", list.id, { createdAt: "2026-10-01T00:00:00.000Z" });
    // A send stopped part way: only one of the two was queued.
    const raw = db.raw("raise_docs", u.id)!;
    db.seed("raise_docs", u.id, { ...raw, sent: { ...(raw.sent as Record<string, unknown>), queued: 1 } });
    const finish = await sendUpdate(ACME, u.id, { baseVersion: 1, by: "usr_admin", hash: (await previewHash(ACME, u, { db, loadTenant: async () => tenant }))! }, { db, loadTenant: async () => tenant });
    expect(finish).toMatchObject({ ok: true, value: { queued: 2 } });
    expect(db.dump("email_jobs").map((j) => (j.payload as { signupId: string }).signupId).sort()).toEqual(["su_ann", "su_bo"]);
    expect(await sendUpdate(ACME, u.id, { baseVersion: 1, by: "usr_admin", hash: (await previewHash(ACME, u, { db, loadTenant: async () => tenant }))! }, { db, loadTenant: async () => tenant })).toEqual({ ok: false, status: 409, error: "already_sent" });
    // A job for someone not frozen sends nothing.
    const send = vi.fn(async () => ({ sent: true, provider: "mandrill" }) as never);
    await processRaiseUpdateJob(ACME, { id: "j", campaignId: list.id, payload: { updateId: u.id, signupId: "su_cy" } } as unknown as EmailJob, db, { send });
    expect(send).not.toHaveBeenCalled();
  });

  it("sends the kept email even when the brand's privacy policy or style changed after Send", async () => {
    const { list } = await setUpList(ACME, "Acme", { db, now: NOW });
    person("su_ann", list.id);
    const u = await made();
    await sendUpdate(ACME, u.id, { baseVersion: 1, by: "usr_admin", hash: (await previewHash(ACME, u, { db, loadTenant: async () => tenant }))! }, { db, loadTenant: async () => tenant });
    const kept = (await readUpdate(ACME, u.id, { db }))!.sent!;
    const send = vi.fn(async () => ({ sent: true, provider: "mandrill" }) as never);
    const j = db.dump("email_jobs")[0]!;
    const job = { ...j, id: j.dedupeKey } as unknown as EmailJob;
    // The job reads nothing of the brand's: no style, sender or privacy policy as they are now.
    await processRaiseUpdateJob(ACME, job, db, { send });
    const sentEmail = (send.mock.calls[0] as unknown[])[0] as { html: string; text: string; subject: string };
    expect(sentEmail.html).toBe(personalCopy(kept, "").html);
    expect(sentEmail.text).toBe(personalCopy(kept, "").text);
    expect(sentEmail.subject).toBe(kept.subject);
    expect(sentEmail.html).toContain("https://acme.example/privacy");
  });
});

describe("11. a sent update can never be deleted", () => {
  it("marks a draft deleting in a transaction, after which it can't be sent or saved", async () => {
    const u = await made();
    db.seed("raise_docs", u.id, { ...db.raw("raise_docs", u.id), deleting: true });
    expect(await readUpdate(ACME, u.id, { db })).toBeNull();
    expect((await markSent(ACME, u.id, 1, sentRecord(), { db })).ok).toBe(false);
    expect((await saveUpdate(ACME, u.id, { baseVersion: 1, text: { ...u, title: "x" }, by: "x" }, { db })).ok).toBe(false);
    const s = await made();
    await markSent(ACME, s.id, 1, sentRecord(), { db });
    expect(await deleteUpdate(ACME, s.id, { db })).toEqual({ ok: false, status: 409, error: "sent_kept" });
    expect(await readUpdate(ACME, s.id, { db })).not.toBeNull();
  });
});

describe("13. a new draft starts from the last update sent", () => {
  it("carries its typed numbers as they were and reads its server ones again", async () => {
    const typed = block({ id: "mb_typedtyp", meaning: "typed", name: "Runway", value: 14, unit: "count", display: "14", source: { kind: "typed", from: "our accounts" }, asOf: "2026-11-01T00:00:00.000Z" });
    const signups = block({ id: "mb_signupss", value: 1 });
    const reader = metricReader(ACME, { now: () => NOW, weekly: async () => weeksOf(Array(12).fill(5)), launches: async () => null, catalog: () => [] });
    const out = await draftNumbers(reader, { numbers: [{ block: typed }, { block: signups }] }, []);
    expect(out.map((b) => b.id)).toEqual(["mb_typedtyp", "mb_signupss"]);
    expect(out[0]).toEqual(typed);
    expect(out[1]!.value).toBe(60);
  });
});

describe("14. and 15. the drafts cap and list reads", () => {
  it("counts drafts only, and says how to make room", async () => {
    for (let i = 0; i < 20; i += 1) await made();
    expect(await createUpdate(ACME, base(), { db })).toEqual({ ok: false, status: 409, error: "draft_limit" });
    const all = await listAllUpdates(ACME, { db });
    await markSent(ACME, all[0]!.id, 1, sentRecord(), { db });
    expect((await createUpdate(ACME, base(), { db })).ok).toBe(true);
  });

  it("reads lists without the kept email or who it went to", async () => {
    const s = await made();
    await markSent(ACME, s.id, 1, sentRecord({ html: "<p>kept</p>", to: ["su_ann"] }), { db });
    const listed = (await listAllUpdates(ACME, { db })).find((u) => u.id === s.id)!;
    expect(listed.sent).toMatchObject({ subject: "s", recipients: 0 });
    expect(listed.sent).not.toHaveProperty("html");
    expect(listed.sent).not.toHaveProperty("to");
    expect((await readUpdate(ACME, s.id, { db }))!.sent!.html).toBe("<p>kept</p>");
  });
});

describe("6. the list keeps what makes it private", () => {
  it("is for no audience and in no tone nobody picked, so our AI uses the brand's own words", () => {
    const { strategy } = listLaunch("Acme", NOW.toISOString());
    for (const field of ["targetAudience", "brandTone", "chosen"]) expect(strategy).not.toHaveProperty(field);
  });

  it("names every locked setting a save would change", () => {
    const l = listLaunch("Acme", NOW.toISOString());
    expect(lockedListFields(l)).toEqual([]);
    expect(lockedListFields({ ...l, usesSignupVerification: false, usesLeaderboard: true, hideCounts: false, aiConversation: { ...l.aiConversation!, enabled: true } })).toEqual(["usesSignupVerification", "usesLeaderboard", "hideCounts", "aiConversation"]);
  });
});
