import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { resolveSender } from "@/lib/email/sender";
import type { SenderDomain } from "@/lib/types/tenant";

// Two brands, one domain, through the real routes and the real rule. Every brand shares one account
// at the email provider, so its "verified" is for all of them at once: a second brand can't send from
// the domain, or claim its web address, until a DNS record of its own is found. The first keeps
// sending. The provider and DNS are made up here; nothing leaves the test.

const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));
/** What the provider's one account says, for whichever brand asks, and what DNS holds. `during` runs once, while it is being asked. */
const world = vi.hoisted(() => ({ provider: "pending" as "pending" | "verified" | "timeout", txt: [] as string[], dnsDown: false, during: null as null | (() => Promise<unknown>) }));
vi.mock("@/lib/email/senderDomains", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/email/senderDomains")>();
  const answer = async () => {
    const meanwhile = world.during;
    world.during = null;
    await meanwhile?.();
    return world.provider === "timeout"
      ? { ok: false, dkimValid: false, spfValid: false, ownershipValid: false, status: "pending" as const, detail: "timeout" }
      : { ok: true, dkimValid: world.provider === "verified", spfValid: world.provider === "verified", ownershipValid: world.provider === "verified", verifyTxtKey: "KEY", status: world.provider };
  };
  return { ...real, mandrillConfigured: () => true, addSendingDomain: answer, checkSendingDomain: answer };
});
vi.mock("node:dns/promises", () => ({
  Resolver: class {
    async resolveTxt(): Promise<string[][]> {
      if (world.dnsDown) throw Object.assign(new Error("slow"), { code: "ETIMEOUT" });
      if (world.txt.length === 0) throw Object.assign(new Error("none"), { code: "ENOTFOUND" });
      return world.txt.map((t) => [t]);
    }
  },
}));
vi.mock("@/lib/security/recaptcha", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/security/recaptcha")>()),
  registerRecaptchaDomain: async () => ({ ok: true, skipped: true }),
}));

const domains = await import("./route");
const verify = await import("./verify/route");
const webRouting = await import("./web-routing/route");

const DOMAIN = "mail.fernhill.example";
const T0 = "2026-12-01T00:00:00.000Z";
const who = (tenantId: string) => ({ tenantId, region: "us", source: "idtoken", userId: `usr_${tenantId}`, role: "admin", email: "owner@elsewhere.test", emailVerified: true });
const as = (tenantId: string) => session.getAdminContext.mockResolvedValue(who(tenantId));

const call = (handler: (req: Request) => Promise<Response>, method: string, body: unknown = { domain: DOMAIN }) =>
  handler(new Request("https://yougrow.test/api/admin/account/domains", { method, headers: { "content-type": "application/json", host: "yougrow.test" }, body: JSON.stringify(body) }));
const add = async (tenantId: string) => (as(tenantId), call(domains.POST, "POST"));
const check = async (tenantId: string, background = true) => (as(tenantId), call(verify.POST, "POST", { domain: DOMAIN, background }));
const remove = async (tenantId: string) => (as(tenantId), call(domains.DELETE, "DELETE"));
const claimWeb = async (tenantId: string) => (as(tenantId), call(webRouting.POST, "POST"));

let db: FakeFirestore;
const brand = (id: string) => db.raw("tenants", id) as { emailSenderConfig?: { domains: SenderDomain[] }; allowedOrigins: string[] };
const mineOf = (b: ReturnType<typeof brand>) => b.emailSenderConfig!.domains.find((d) => d.domain === DOMAIN)!;
const mine = (id: string) => mineOf(brand(id));
/** The From address an email from this brand would carry; undefined means the copy's own. */
const from = (id: string) => resolveSender({ emailSenderConfig: { ...brand(id).emailSenderConfig, fromLocalPart: "hello", fromDomain: DOMAIN } } as never).fromEmail;
const ownRow = (id: string) => mine(id).records.filter((r) => r.host === "_vizzybl-challenge.fernhill.example");
const publishOwn = (id: string) => world.txt.push(ownRow(id)[0]!.value);
const grants = () => db.dump("domain_grants").map((g) => [g.tenantId, g.action, g.use, g.method]);

function seed(id: string, over: Record<string, unknown> = {}) {
  db.seed("tenants", id, { tenantName: id, rootDomain: `${id.replace("_", "")}.test`, status: "active", region: "us", allowedOrigins: [], ownerId: `usr_${id}`, createdAt: T0, updatedAt: T0, ...over });
}
/** A domain as it was saved before this rule: no stamp, no record of its own. */
const savedBefore = (over: Partial<SenderDomain> = {}) => ({
  emailSenderConfig: { domains: [{ domain: DOMAIN, status: "verified", dkimValid: true, spfValid: true, records: [], addedAt: T0, lastCheckedAt: T0, verifyTxtKey: "KEY", ...over }] },
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  db = new FakeFirestore();
  store.db = db;
  Object.assign(world, { provider: "pending", txt: [], dnsDown: false, during: null });
  seed("ten_first");
  seed("ten_second");
});

describe("one domain, two brands", () => {
  it("a brand that has the domain to itself verifies it with the provider's records alone, as before", async () => {
    await add("ten_first");
    expect(mine("ten_first")).toMatchObject({ status: "pending" });
    expect(mine("ten_first").ownRecord).toBeUndefined();
    expect(ownRow("ten_first")).toEqual([]);
    world.provider = "verified";
    await check("ten_first");
    expect(mine("ten_first").status).toBe("verified");
    expect(ownRow("ten_first")).toEqual([]);
    expect(from("ten_first")).toBe(`hello@${DOMAIN}`);
    expect(grants()).toEqual([["ten_first", "grant", "sending", "mandrill_dns"]]);
  });

  it("the second brand can't send from it, or claim its web address, until its own record is there", async () => {
    seed("ten_first", savedBefore());
    world.provider = "verified"; // for the whole account
    const added = await (await add("ten_second")).json();
    expect(added.domains[0]).toMatchObject({ status: "pending", ownRecord: "needed" });
    // The extra record is the last one in the list, and it isn't ticked.
    expect(mine("ten_second").records.at(-1)).toMatchObject({ type: "TXT", host: "_vizzybl-challenge.fernhill.example", valid: false });

    await check("ten_second");
    await check("ten_second", false);
    expect(mine("ten_second").status).toBe("pending");
    expect(from("ten_second")).toBeUndefined();
    const web = await (await claimWeb("ten_second")).json();
    expect(web).toMatchObject({ ok: false, needsDns: true, record: { value: ownRow("ten_second")[0]!.value } });
    expect(brand("ten_second").allowedOrigins).toEqual([]);
    expect(grants()).toEqual([]);

    // The first brand sends all along.
    await check("ten_first");
    expect(from("ten_first")).toBe(`hello@${DOMAIN}`);
    expect(ownRow("ten_first")).toEqual([]);

    // Its own record, and only its own, opens it.
    world.txt.push("vizzybl-site-verification=somebody-elses");
    await check("ten_second");
    expect(from("ten_second")).toBeUndefined();
    publishOwn("ten_second");
    await check("ten_second");
    expect(mine("ten_second")).toMatchObject({ status: "verified", ownRecord: "found" });
    expect(mine("ten_second").records.at(-1)).toMatchObject({ host: "_vizzybl-challenge.fernhill.example", valid: true });
    expect(from("ten_second")).toBe(`hello@${DOMAIN}`);
    expect(from("ten_first")).toBe(`hello@${DOMAIN}`);
    expect(grants()).toEqual([["ten_second", "grant", "sending", "dns_txt"]]);
  });

  it("a brand that listed the domain first can't ride on the owner's records either", async () => {
    await add("ten_first"); // lists somebody else's domain, and waits
    await add("ten_second"); // the owner, who sees one more record from the start
    expect(mine("ten_second").ownRecord).toBe("needed");
    world.provider = "verified"; // the owner published the provider's records
    await check("ten_first");
    expect(mine("ten_first")).toMatchObject({ status: "pending", ownRecord: "needed" });
    expect(from("ten_first")).toBeUndefined();
    publishOwn("ten_second");
    await check("ten_second");
    expect(from("ten_second")).toBe(`hello@${DOMAIN}`);
    await check("ten_first");
    expect(from("ten_first")).toBeUndefined();
  });

  it("nor once the owner has taken the domain off, or the brand itself is gone", async () => {
    await add("ten_first");
    seed("ten_second", savedBefore()); // verified before this rule, so nothing is on the log yet
    await remove("ten_second");
    expect(grants()).toEqual([["ten_second", "revoke", "sending", undefined]]);
    world.provider = "verified";
    await check("ten_first");
    expect(mine("ten_first")).toMatchObject({ status: "pending", ownRecord: "needed" });
    // The brand deleted, with only the log of grants left of it.
    const [first, log] = [brand("ten_first"), db.dump("domain_grants")];
    store.db = db = new FakeFirestore();
    db.seed("tenants", "ten_first", { ...first, emailSenderConfig: { domains: [{ ...mineOf(first), ownRecord: undefined, dnsTxtToken: undefined }] } });
    log.forEach((g, i) => db.seed("domain_grants", `g${i}`, g));
    await check("ten_first");
    expect(mine("ten_first")).toMatchObject({ status: "pending", ownRecord: "needed" });
    expect(from("ten_first")).toBeUndefined();
  });

  it("nor once the owner has taken it off again before it ever counted", async () => {
    await add("ten_first"); // lists somebody else's domain, and waits
    await add("ten_second"); // the owner, asked for a record of its own because of that
    expect(mine("ten_second")).toMatchObject({ status: "pending", ownRecord: "needed" });
    await remove("ten_second"); // who thinks better of it, with the provider's records still in place
    expect(grants()).toEqual([["ten_second", "revoke", "sending", undefined]]);
    world.provider = "verified";
    await check("ten_first");
    expect(mine("ten_first")).toMatchObject({ status: "pending", ownRecord: "needed" });
    expect(from("ten_first")).toBeUndefined();
  });

  it("taking off a domain that isn't on the list says nothing about anyone", async () => {
    await remove("ten_second");
    expect(grants()).toEqual([]);
  });

  it("a brand asked for its own record is asked until it is found, even once nobody else has the domain", async () => {
    seed("ten_first", savedBefore());
    world.provider = "verified";
    await add("ten_second");
    const left = brand("ten_second");
    store.db = db = new FakeFirestore(); // the first brand removed by hand, so with nothing on the log
    db.seed("tenants", "ten_second", left);
    await check("ten_second");
    expect(mine("ten_second")).toMatchObject({ status: "pending", ownRecord: "needed" });
    publishOwn("ten_second");
    await check("ten_second");
    expect(mine("ten_second")).toMatchObject({ status: "verified", ownRecord: "found" });
  });

  it("a domain above it counts as having it: the brand on fernhill.example is asked about mail.fernhill.example", async () => {
    seed("ten_first", { emailSenderConfig: { domains: [{ ...savedBefore().emailSenderConfig.domains[0], domain: "fernhill.example" }] } });
    await add("ten_second");
    expect(mine("ten_second").ownRecord).toBe("needed");
  });

  it("a verified domain stays verified while the provider doesn't answer, and never needs a record of its own", async () => {
    seed("ten_first", savedBefore());
    await add("ten_second");
    world.provider = "timeout";
    await check("ten_first");
    expect(mine("ten_first")).toMatchObject({ status: "verified", dkimValid: true, detail: "timeout" });
    expect(from("ten_first")).toBe(`hello@${DOMAIN}`);
  });

  it("nor when the provider says pending for a while: it stops counting once a second look agrees, until the provider says verified again", async () => {
    seed("ten_first", savedBefore());
    await add("ten_second");
    world.provider = "pending"; // the first answer since this rule came
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await check("ten_first");
      expect(from("ten_first")).toBe(`hello@${DOMAIN}`); // one look can go wrong
      vi.setSystemTime(Date.now() + 5 * 60_000);
      await check("ten_first");
    } finally {
      vi.useRealTimers();
    }
    expect(mine("ten_first").status).toBe("pending");
    expect(from("ten_first")).toBeUndefined();
    world.provider = "verified";
    await check("ten_first");
    expect(mine("ten_first").ownRecord).toBeUndefined();
    expect(from("ten_first")).toBe(`hello@${DOMAIN}`);
  });

  it("taking a verified domain off and adding it again asks for the record", async () => {
    seed("ten_first", savedBefore());
    world.provider = "verified";
    await remove("ten_first");
    await add("ten_first");
    expect(mine("ten_first")).toMatchObject({ status: "pending", ownRecord: "needed" });
    publishOwn("ten_first");
    await check("ten_first");
    expect(from("ten_first")).toBe(`hello@${DOMAIN}`);
  });

  it("taking a domain off and adding it again is no way around the record, whatever the provider says by then", async () => {
    world.provider = "verified"; // set up by whoever runs the copy: no other brand has it
    await add("ten_first");
    expect(mine("ten_first").ownRecord).toBe("needed");
    await remove("ten_first");
    world.provider = "pending";
    await add("ten_first");
    expect(mine("ten_first").ownRecord).toBe("needed");
    world.provider = "verified";
    await check("ten_first");
    expect(from("ten_first")).toBeUndefined();
  });

  it("a brand's own past doesn't ask it for one otherwise: the domain above, its web address, or a check that was never saved", async () => {
    db.seed("domain_grants", "g1", { tenantId: "ten_first", host: "fernhill.example", action: "grant", use: "sending", createdAt: T0 });
    db.seed("domain_grants", "g2", { tenantId: "ten_first", host: "fernhill.example", action: "revoke", use: "sending", createdAt: T0 });
    db.seed("domain_grants", "g3", { tenantId: "ten_first", host: DOMAIN, action: "revoke", createdAt: T0 });
    db.seed("domain_grants", "g4", { tenantId: "ten_first", host: DOMAIN, action: "grant", use: "sending", createdAt: T0 });
    await add("ten_first");
    expect(mine("ten_first").ownRecord).toBeUndefined();
    world.provider = "verified";
    await check("ten_first");
    expect(from("ten_first")).toBe(`hello@${DOMAIN}`);
  });

  it("a provider that didn't answer when the domain was added proves nothing: its first answer decides", async () => {
    world.provider = "timeout";
    await add("ten_first");
    expect(mine("ten_first").lastCheckedAt).toBeUndefined();
    world.provider = "verified"; // set up by hand at the provider, by whoever runs the copy
    await check("ten_first");
    expect(mine("ten_first")).toMatchObject({ status: "pending", ownRecord: "needed" });
  });

  it("says so when DNS can't be read, and keeps the same record to publish", async () => {
    seed("ten_first", savedBefore());
    world.provider = "verified";
    await add("ten_second");
    const value = ownRow("ten_second")[0]!.value;
    world.dnsDown = true;
    await check("ten_second");
    expect(mine("ten_second")).toMatchObject({ status: "pending", ownRecord: "unread" });
    expect(ownRow("ten_second").map((r) => r.value)).toEqual([value]);
    world.dnsDown = false;
    publishOwn("ten_second");
    await check("ten_second");
    expect(mine("ten_second")).toMatchObject({ status: "verified", ownRecord: "found" });
  });

  it("the record stays found once it was, even when the provider's own come later and it is gone by then", async () => {
    seed("ten_first", savedBefore());
    await add("ten_second");
    publishOwn("ten_second");
    await check("ten_second");
    expect(mine("ten_second")).toMatchObject({ status: "pending", ownRecord: "found" });
    world.txt = [];
    world.provider = "verified";
    await check("ten_second");
    expect(mine("ten_second")).toMatchObject({ status: "verified", ownRecord: "found" });
    expect(from("ten_second")).toBe(`hello@${DOMAIN}`);
  });

  it("one record does for both: found for the web address, it is there for sending too", async () => {
    seed("ten_first", savedBefore());
    world.provider = "verified";
    await add("ten_second");
    publishOwn("ten_second");
    expect(await (await claimWeb("ten_second")).json()).toMatchObject({ ok: true, domain: { ownership: { method: "dns_txt" }, ownRecord: "needed" } });
    world.txt = []; // taken down again once it was found
    await check("ten_second");
    expect(mine("ten_second")).toMatchObject({ status: "verified", ownRecord: "found", capabilities: { webRouting: true } });
  });

  it("turning on the web address with a matching email doesn't change the record sending waits for", async () => {
    seed("ten_first", savedBefore());
    world.provider = "verified";
    await add("ten_second");
    const value = ownRow("ten_second")[0]!.value;
    session.getAdminContext.mockResolvedValue({ ...who("ten_second"), email: "owner@fernhill.example" });
    expect(await (await call(webRouting.POST, "POST")).json()).toMatchObject({ ok: true, domain: { ownership: { method: "email_match" } } });
    await check("ten_second");
    expect(mine("ten_second")).toMatchObject({ status: "pending", ownRecord: "needed", capabilities: { webRouting: true } });
    expect(ownRow("ten_second").map((r) => r.value)).toEqual([value]);
  });

  it("a check that began before the domain was taken off and added again says nothing about the new one", async () => {
    await add("ten_first");
    world.provider = "verified";
    const before = mine("ten_first").addedAt;
    world.during = async () => {
      await remove("ten_first");
      await vi.waitFor(() => expect(new Date().toISOString() > before).toBe(true));
      await add("ten_first");
    };
    await check("ten_first");
    expect(mine("ten_first")).toMatchObject({ status: "pending", ownRecord: "needed" });
    expect(mine("ten_first").addedAt > before).toBe(true);
    expect(from("ten_first")).toBeUndefined();
  });

  it("nor does one that was just about to save", async () => {
    await add("ten_first");
    world.provider = "verified";
    const before = mine("ten_first").addedAt;
    // The check writes its line on the log, and meanwhile the domain is taken off and added again.
    db.createWaits = (name) => {
      if (name !== "domain_grants") return null;
      db.createWaits = undefined;
      return (async () => {
        await remove("ten_first");
        await vi.waitFor(() => expect(new Date().toISOString() > before).toBe(true));
        await add("ten_first");
      })();
    };
    await check("ten_first");
    expect(mine("ten_first").addedAt > before).toBe(true);
    expect(mine("ten_first").status).toBe("pending");
    expect(from("ten_first")).toBeUndefined();
  });

  it("a check that didn't find the record never undoes one that found it in the same moment", async () => {
    seed("ten_first", savedBefore());
    world.provider = "verified";
    await add("ten_second");
    world.during = async () => {
      publishOwn("ten_second");
      await check("ten_second");
      world.txt = [];
    };
    await check("ten_second");
    expect(mine("ten_second")).toMatchObject({ status: "verified", ownRecord: "found" });
    expect(from("ten_second")).toBe(`hello@${DOMAIN}`);
  });

  it("nothing counts when the other brands can't be read", async () => {
    await add("ten_first");
    world.provider = "verified";
    const real = db.collection.bind(db);
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      const c = real(name);
      return name === "tenants" ? Object.assign(Object.create(c), { select: () => ({ get: async () => { throw new Error("unavailable"); } }), doc: c.doc.bind(c) }) : c;
    });
    await expect(check("ten_first")).rejects.toThrow("unavailable");
    vi.restoreAllMocks();
    expect(mine("ten_first").status).toBe("pending");
  });
});

describe("saving the sender's details", () => {
  const save = async (tenantId: string, body: unknown) => (as(tenantId), call(domains.PUT, "PUT", body));
  const PRIVACY = "https://fernhill.example/privacy";

  it("never undoes a domain that was verified in the same moment", async () => {
    await add("ten_first");
    world.provider = "verified";
    const real = db.runTransaction.bind(db);
    vi.spyOn(db, "runTransaction").mockImplementationOnce(async (fn) => {
      await check("ten_first"); // after the save read what it had, and before it wrote
      return real(fn);
    });
    const saved = await (await save("ten_first", { senderName: "Fernhill", privacyPolicyUrl: PRIVACY })).json();
    vi.restoreAllMocks();
    expect(saved).toMatchObject({ senderName: "Fernhill", privacyPolicyUrl: PRIVACY, domains: [{ domain: DOMAIN, status: "verified" }] });
    expect(mine("ten_first").status).toBe("verified");
  });

  it("keeps what it isn't given, clears what is empty, and needs a privacy policy", async () => {
    seed("ten_first", savedBefore());
    expect(await (await save("ten_first", { senderName: "Fernhill" })).json()).toEqual({ error: "privacy_policy_required" });
    await save("ten_first", { senderName: "Fernhill", replyTo: "hello@fernhill.example", privacyPolicyUrl: PRIVACY });
    await save("ten_first", { senderName: "", postalAddress: "1 High Street\nLondon" });
    expect(brand("ten_first").emailSenderConfig).toEqual({ ...savedBefore().emailSenderConfig, replyTo: "hello@fernhill.example", privacyPolicyUrl: PRIVACY, postalAddress: "1 High Street, London" });
    expect(await (await save("ten_first", { privacyPolicyUrl: "" })).json()).toEqual({ error: "privacy_policy_required" });
  });
});

describe("the order things are asked and saved in", () => {
  it("a brand that adds the domain while the provider is being asked is seen", async () => {
    await add("ten_first"); // lists somebody else's domain, and waits
    world.provider = "verified";
    world.during = () => add("ten_second"); // the owner, just now
    await check("ten_first");
    expect(mine("ten_first")).toMatchObject({ status: "pending", ownRecord: "needed" });
  });

  it("nothing counts, and nothing comes off, while the log can't be written", async () => {
    await add("ten_first");
    world.provider = "verified";
    db.createFails = (name) => name === "domain_grants";
    await expect(check("ten_first")).rejects.toThrow();
    expect(mine("ten_first").status).toBe("pending");
    await expect(remove("ten_first")).rejects.toThrow();
    expect(mine("ten_first")).toBeDefined();
  });

  it("two checks at once show one record, and it stays", async () => {
    await add("ten_second");
    seed("ten_first", savedBefore());
    world.provider = "verified";
    let shown = "";
    world.during = async () => {
      await check("ten_second");
      shown = ownRow("ten_second")[0]!.value;
    };
    await check("ten_second");
    expect(ownRow("ten_second").map((r) => r.value)).toEqual([shown]);
  });

  it("a second domain added in the same moment stays, and a verified one keeps its first date", async () => {
    world.during = () => (as("ten_first"), call(domains.POST, "POST", { domain: "other.example" }));
    await add("ten_first");
    expect(brand("ten_first").emailSenderConfig!.domains.map((d) => d.domain).sort()).toEqual([DOMAIN, "other.example"]);
    seed("ten_second", savedBefore({ verifiedAt: T0 }));
    world.provider = "verified";
    await check("ten_second");
    expect(mine("ten_second").verifiedAt).toBe(T0);
  });
});
