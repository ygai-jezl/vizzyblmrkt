import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setStopped } from "@/lib/tenant/testing/brand";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { SenderDomain } from "@/lib/types/tenant";

/**
 * Looks at a brand's sending domains, on real brand records with a made up email provider: the second
 * look the scheduled email run takes, with nobody's page open, and what each look does to the note.
 * What a first look does, and what the page is told, is in domains/verify/route.test.ts.
 */
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));

const { lookAtDomain, takeSecondLooks } = await import("./look");
const { listAllTenants } = await import("@/lib/tenant");
const { processEmailJobsForAllTenants } = await import("@/lib/email/delivery");
const { resolveSender } = await import("@/lib/email/sender");

const T0 = Date.parse("2026-12-30T12:00:00.000Z");
const MIN = 60_000;
const iso = (at: number) => new Date(at).toISOString();
const DOMAIN = "mail.fernhill.example";

let db: FakeFirestore;
/** What the provider answers about a domain: true, its records are there; false, they aren't; null, no answer. */
let provider: (domain: string) => boolean | null;
let asked: string[];

const row = (over: Partial<SenderDomain> = {}): SenderDomain => ({
  domain: DOMAIN,
  status: "verified",
  dkimValid: true,
  spfValid: true,
  records: [],
  addedAt: "2026-12-01T00:00:00.000Z",
  lastCheckedAt: "2026-12-01T00:00:00.000Z",
  verifiedAt: "2026-12-01T00:00:00.000Z",
  verifyTxtKey: "KEY",
  ...over,
});
const brand = (id: string, domains: SenderDomain[]) =>
  db.seed("tenants", id, {
    tenantName: "Fernhill",
    rootDomain: "fernhill.example",
    status: "active",
    region: "us",
    allowedOrigins: [],
    ownerId: "usr_1",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    emailSenderConfig: { senderName: "Fernhill", fromLocalPart: "hello", fromDomain: DOMAIN, domains },
  });
const saved = (id = "ten_A", domain = DOMAIN) => (db.raw("tenants", id) as { emailSenderConfig: { domains: SenderDomain[] } }).emailSenderConfig.domains.find((d) => d.domain === domain);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  vi.stubEnv("MANDRILL_API_KEY", "md-made-up");
  db = new FakeFirestore();
  store.db = db;
  provider = () => false;
  asked = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const { domain } = JSON.parse(String(init.body)) as { domain: string };
    asked.push(`${String(url).includes("add-domain") ? "add " : ""}${domain}`);
    const signed = provider(domain);
    if (signed === null) return Response.json({ status: "error", name: "GeneralError", message: "try later" }, { status: 500 });
    return Response.json({ domain, verify_txt_key: "KEY", verified_at: "2026-12-01 00:00:00", spf: { valid: true }, dkim: { valid: signed }, valid_signing: signed });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const at = (ms: number) => vi.setSystemTime(ms);
const run = async () => takeSecondLooks(await listAllTenants(), Date.now());

describe("the second look", () => {
  it("is taken by the scheduled email run, with nobody's page open, before it sends anything", async () => {
    brand("ten_A", [row()]);
    await lookAtDomain({ tenantId: "ten_A", entry: saved()! });
    expect(saved()).toMatchObject({ status: "verified", doubtedAt: iso(T0) });

    let from: string | undefined = "nothing sent";
    const emailRun = () =>
      processEmailJobsForAllTenants(10, {
        drain: async () => {
          from = resolveSender(await listAllTenants().then((all) => all[0])).fromEmail;
          return { processed: 0, done: 0, failed: 0 };
        },
        syncStats: async () => {},
      });
    at(T0 + 4 * MIN);
    await emailRun();
    expect(asked).toHaveLength(1);
    expect(from).toBe(`hello@${DOMAIN}`);

    at(T0 + 6 * MIN);
    await emailRun();
    expect(asked).toHaveLength(2);
    expect(saved()).toMatchObject({ status: "pending", dkimValid: false, verifiedAt: "2026-12-01T00:00:00.000Z" });
    expect(saved()?.doubtedAt).toBeUndefined();
    // From the shared address from here on, and nobody looks again until somebody opens the page.
    expect(from).toBeUndefined();
    at(T0 + 60 * MIN);
    await emailRun();
    expect(asked).toHaveLength(2);
  });

  it("clears the note when the records are there after all", async () => {
    brand("ten_A", [row({ doubtedAt: iso(T0 - 5 * MIN), dkimValid: false })]);
    provider = () => true;
    await run();
    expect(saved()).toMatchObject({ status: "verified", dkimValid: true });
    expect(saved()?.doubtedAt).toBeUndefined();
  });

  it("is only for a verified domain whose note is 5 minutes old, on every brand and every domain of it", async () => {
    const old = iso(T0 - 5 * MIN);
    brand("ten_A", [row({ doubtedAt: old }), row({ domain: "news.fernhill.example", doubtedAt: old }), row({ domain: "sure.fernhill.example" })]);
    brand("ten_B", [row({ domain: "mail.lumen.example", doubtedAt: iso(T0 - 5 * MIN + 1) }), row({ domain: "new.lumen.example", status: "pending", verifiedAt: undefined })]);
    brand("ten_C", [row({ domain: "mail.kiln.example", doubtedAt: old })]);
    db.seed("tenants", "ten_D", { ...db.raw("tenants", "ten_C"), emailSenderConfig: undefined });
    await run();
    expect([...asked].sort()).toEqual(["mail.fernhill.example", "mail.kiln.example", "news.fernhill.example"]);
    expect([saved()?.status, saved("ten_A", "news.fernhill.example")?.status, saved("ten_A", "sure.fernhill.example")?.status, saved("ten_C", "mail.kiln.example")?.status]).toEqual(["pending", "pending", "verified", "pending"]);
  });

  it("waits when the provider can't be asked, and is due again in the next run", async () => {
    brand("ten_A", [row({ doubtedAt: iso(T0 - 5 * MIN) })]);
    provider = () => null;
    await run();
    expect(saved()).toMatchObject({ status: "verified", doubtedAt: iso(T0 - 5 * MIN) });
    provider = () => false;
    await run();
    expect(saved()?.status).toBe("pending");
  });

  it("leaves a stopped brand's domain alone, and is taken first thing once the brand is started again", async () => {
    brand("ten_A", [row({ doubtedAt: iso(T0 - 5 * MIN) })]);
    const emailRun = () => processEmailJobsForAllTenants(10, { drain: async () => ({ processed: 0, done: 0, failed: 0 }), syncStats: async () => {} });
    setStopped(db, "ten_A", true);
    await emailRun();
    expect([asked, saved()?.status]).toEqual([[], "verified"]);
    setStopped(db, "ten_A", false);
    await emailRun();
    expect([asked, saved()?.status]).toEqual([[DOMAIN], "pending"]);
  });

  it("asks nobody when there is no provider, and never stops the run", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    brand("ten_A", [row({ doubtedAt: iso(T0 - 5 * MIN) })]);
    brand("ten_B", [row({ doubtedAt: iso(T0 - 5 * MIN) })]);
    brand("ten_C", [row({ doubtedAt: iso(T0 - 5 * MIN) })]);
    vi.stubEnv("MANDRILL_API_KEY", "");
    await run();
    expect(asked).toEqual([]);
    expect([db.writeCountFor("tenants", "ten_A"), saved()]).toEqual([0, row({ doubtedAt: iso(T0 - 5 * MIN) })]);
    vi.stubEnv("MANDRILL_API_KEY", "md-made-up");
    const tenants = await listAllTenants();
    const write = db.runTransaction.bind(db);
    let writes = 0;
    vi.spyOn(db, "runTransaction").mockImplementation((work) => ((writes += 1) === 2 ? Promise.reject(new Error("unavailable")) : write(work)));
    await expect(takeSecondLooks(tenants, Date.now())).resolves.toBeUndefined();
    // The second of the three wasn't saved, and is named. The one after it was.
    const left = tenants.map((t) => t.id).filter((id) => saved(id)?.status === "verified");
    expect(left).toEqual([tenants[1]!.id]);
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([`[domains] tenant ${left[0]} second look failed: unavailable`]);
  });

  it("takes 10 at once at most, and the others in the next run", async () => {
    brand("ten_A", Array.from({ length: 12 }, (_, i) => row({ domain: `m${i}.fernhill.example`, doubtedAt: iso(T0 - 5 * MIN) })));
    await run();
    expect(asked).toHaveLength(10);
    await run();
    expect(asked).toHaveLength(12);
    expect(new Set(asked).size).toBe(12);
  });
});

describe("the note", () => {
  const look = (entry = saved()!) => lookAtDomain({ tenantId: "ten_A", entry });

  it("starts again when it is an hour old, so one bad answer today never counts with one from last week", async () => {
    brand("ten_A", [row({ doubtedAt: iso(T0 - 60 * MIN) })]);
    await look();
    expect(saved()).toMatchObject({ status: "verified", doubtedAt: iso(T0) });
    brand("ten_A", [row({ doubtedAt: iso(T0 - 60 * MIN + 1) })]);
    await look();
    expect(saved()?.status).toBe("pending");
  });

  it("goes by the domain as it is when the answer is saved, not as it was when the look began", async () => {
    // A look that began with a note 5 minutes old. Another one confirmed the domain meanwhile: this is a first answer again.
    const began = row({ doubtedAt: iso(T0 - 6 * MIN) });
    brand("ten_A", [row()]);
    await look(began);
    expect(saved()).toMatchObject({ status: "verified", doubtedAt: iso(T0) });
    // And one that began while the domain was pending, and was verified meanwhile.
    brand("ten_A", [row()]);
    await look(row({ status: "pending" }));
    expect(saved()).toMatchObject({ status: "verified", doubtedAt: iso(T0) });
  });

  it("is never written on a domain taken off, or taken off and added again, meanwhile", async () => {
    brand("ten_A", [row({ addedAt: "2026-12-30T11:59:00.000Z" })]);
    await look(row());
    expect(saved()?.doubtedAt).toBeUndefined();
    brand("ten_A", []);
    expect((await look(row())).domains).toEqual([]);
  });
});

it("asks for the ownership key only when told to, and only when the domain has none", async () => {
  brand("ten_A", [row({ verifyTxtKey: undefined })]);
  await lookAtDomain({ tenantId: "ten_A", entry: saved()! });
  expect(asked).toEqual([DOMAIN]);
  brand("ten_A", [row({ verifyTxtKey: undefined })]);
  await lookAtDomain({ tenantId: "ten_A", entry: saved()!, newKey: true });
  await lookAtDomain({ tenantId: "ten_A", entry: saved()!, newKey: true });
  expect(asked).toEqual([DOMAIN, `add ${DOMAIN}`, DOMAIN, DOMAIN]);
});
