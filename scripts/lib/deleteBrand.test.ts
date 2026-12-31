import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HARBOUR, IDENTITIES_PROJECT, MadeUpCopy, MAIN, orgOf, TIDEWELL } from "@/lib/brands/testing/copy";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

// scripts/delete-brand.ts, as an operator runs it, on a made-up copy with one of everything in it.
// What Delete a brand does is covered in src/lib/brands/delete.test.ts; this is what the script says,
// asks for and passes on. Nothing reaches a project.
const at = vi.hoisted(() => ({ copy: null as unknown as import("@/lib/brands/testing/copy").MadeUpCopy, noStores: false }));
vi.mock("@next/env", () => ({ loadEnvConfig: () => {} }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: (id?: string) => at.copy.db(id),
}));
vi.mock("@/lib/auth/adminAuth", () => ({ adminAuth: () => at.copy.auth }));
vi.mock("@/lib/tenant/searchIndex", () => ({ searchStoreFor: (ctx: { tenantId: string }) => at.copy.searchFor(ctx) }));
vi.mock("@/lib/brands/delete", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/brands/delete")>();
  const stores = () => (at.noStores ? {} : { stores: at.copy.stores });
  return {
    ...real,
    lookAtBrand: (id: string, opts: Parameters<typeof real.lookAtBrand>[1]) => real.lookAtBrand(id, { ...opts, ...stores() }),
    deleteBrand: (id: string, opts: Parameters<typeof real.deleteBrand>[1]) => real.deleteBrand(id, { ...opts, ...stores() }),
  };
});

class Exit extends Error {}
const argv = process.argv;
const everythingSaid: string[] = [];
let copy: MadeUpCopy;

/** Run the script with these words after its name: what it said, and whether it failed. */
async function run(...words: string[]) {
  const said: string[] = [];
  let failed = false;
  // A real run ends at its exit, so nothing is said after it.
  const line = (text: unknown) => void (failed || said.push(String(text)));
  vi.spyOn(console, "log").mockImplementation(line);
  vi.spyOn(console, "error").mockImplementation(line);
  vi.spyOn(process, "exit").mockImplementation(() => {
    failed = true;
    throw new Exit();
  });
  process.argv = ["node", "delete-brand.ts", ...words];
  vi.resetModules();
  await (await import("../delete-brand")).ran.catch((err) => {
    if (!(err instanceof Exit)) throw err;
  });
  everythingSaid.push(...said);
  return { said: said.join("\n"), failed };
}
const TENANT = ["--tenant", TIDEWELL.id, "--without", "CONNECTORS_IDENTITIES_PROJECT"];
const APPLY = ["--apply", "--by", "sam"];
/** What --without in TENANT leaves out, said each time. */
const NOT_THERE = /Not looked in, as --without says this copy doesn't have it\. If it has, run this again with it set, and what is there goes too:\n {2}CONNECTORS_IDENTITIES_PROJECT: the Google addresses made for what it connected\n/;
const tidewell = () => copy.control.raw("tenants", TIDEWELL.id);

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.parse("2026-12-30T10:00:00Z"), toFake: ["Date"] });
  vi.stubEnv("GOOGLE_CLOUD_PROJECT", "example-project");
  vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", MAIN.id);
  vi.stubEnv("CONNECTORS_IDENTITIES_PROJECT", "");
  for (const name of ["VIZZY_MEMORY_BANK_ID", "ROOT_AGENT_RESOURCE_ID"]) vi.stubEnv(name, "4242");
  at.noStores = false;
  copy = new MadeUpCopy();
  at.copy = copy;
  copy.brand(MAIN);
  copy.brand(HARBOUR);
  copy.brand(TIDEWELL, { status: "suspended", stoppedAt: "2026-12-29T09:00:00.000Z" });
  copy.person("kit", HARBOUR, [[TIDEWELL, "member"]]);
  copy.person("sam", TIDEWELL);
  await copy.fill(TIDEWELL);
  copy.writes = 0;
});
afterEach(() => {
  process.argv = argv;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// Each run loads the script afresh, which is slow on a busy machine.
describe("delete-brand", { timeout: 30_000 }, () => {
  it("shows what would go, what stays and what is left to do by hand, and changes nothing without --apply", async () => {
    const before = copy.all();
    const { said, failed } = await run(...TENANT);
    expect(failed).toBe(false);
    expect(said).toContain('Brand ten_tidewell "tidewell bikes", in eu, stopped since 2026-12-29T09:00:00.000Z.');
    // One line for each kind, whatever it is kept in: its map is in 6 collections.
    expect(said.match(/^ +6 {2}Brand map$/gm)).toHaveLength(1);
    expect(said.match(/^ +1 {2}Sign-up$/gm)).toHaveLength(1);
    expect(said).toContain("Its people: 1 account goes with it, 0 move to another brand they are in, and 1 person keeps a brand of their own and only leaves this one.");
    expect(said).toContain("What stays, and why:\n  The names its own address had stay taken");
    const stays = /What stays, and why:\n((?: {2}.+\n)+)/.exec(said)![1]!.trim().split("\n");
    expect(stays.length).toBeGreaterThan(3);
    expect(new Set(stays).size).toBe(stays.length);
    // What was never any brand's isn't put as something of this one's that stays.
    expect(said).not.toMatch(/belongs to this copy|part of a person signing in/);
    expect(said).toContain("For you to remove by hand, outside YouGrow:\n  On your reCAPTCHA key, if you have one: tidewell.test");
    expect(said).toMatch(NOT_THERE);
    expect(said).toMatch(/Dry run: nothing was changed\. Run again with --apply --by <label> to delete it\. There is no way back\.$/);
    expect(copy.all()).toEqual(before);
    expect(copy.audit).toEqual([]);
  });

  it("says what somebody who moves to another brand needs, to sign in to that one", async () => {
    expect((await run(...TENANT)).said).not.toContain("Whoever moves");
    copy.person("ana", TIDEWELL, [[HARBOUR, "member"]]);
    expect((await run(...TENANT)).said).toContain("1 moves to another brand they are in, and 1 person keeps a brand of their own and only leaves this one.\n[delete-brand] Whoever moves can sign in to that brand only while they are on the admin list (ADMIN_ALLOWED_EMAILS or ADMIN_ALLOWED_DOMAINS).");
  });

  it("says first where it would delete from and which brand is the main one, by name", async () => {
    vi.stubEnv("EMAIL_ASSET_BUCKET", "example-files");
    copy.stores.bucketsElsewhere = async () => [];
    const { said } = await run(...TENANT);
    expect(said.slice(0, said.indexOf("Brand ten_tidewell"))).toMatch(/EMAIL_ASSET_BUCKET=example-files\n.*VIZZY_MEMORY_BANK_ID=4242\n.*ROOT_AGENT_RESOURCE_ID=4242\n.*ROOT_AGENT_LOCATION=us-central1 \(not set, so this\)\n.*This copy's main brand is ten_main "mainstay bikes"\./);
    vi.stubEnv("ROOT_AGENT_LOCATION", "europe-west4");
    expect((await run(...TENANT)).said).toContain("ROOT_AGENT_LOCATION=europe-west4\n");
  });

  it("says whose Work somebody left in its organisation, and which organisation nobody will own", async () => {
    await copy.work(HARBOUR, orgOf(TIDEWELL));
    Object.assign(copy.control.raw("organisations", orgOf(HARBOUR))!, { ownerIds: ["u-sam"] });
    const { said } = await run(...TENANT);
    expect(said).toContain('6 records of ten_harbour "harbour bikes" stayed in org_ten_tidewell when that brand moved out. They are counted above, and taken to where it is now first.');
    expect(said).not.toContain("about tasks that are in");
    expect(said).toContain("Nobody will own org_ten_harbour any more: the accounts of all its owners go. Give it another first, with scripts/set-plan.ts --organisation org_ten_harbour --add-owner <user id>.");
  });

  it("says what somebody left there about a task of the whole business, and where that is now", async () => {
    copy.eu.seed("work_tasks", "wt_whole", { organisationId: orgOf(HARBOUR), brandId: null, title: "Renew the lease" });
    copy.eu.seed("work_log", "whole", { organisationId: orgOf(TIDEWELL), brandId: null, taskId: "wt_whole" });
    expect((await run(...TENANT)).said).toContain("1 record about tasks that are in org_ten_harbour now stayed in org_ten_tidewell. It is counted above, and taken to where those are now first.");
  });

  it("deletes it, says where it is and what went, and gives the list to do by hand again at the end", async () => {
    const { said, failed } = await run(...TENANT, ...APPLY);
    expect(failed).toBe(false);
    expect(said).toMatch(/Deleting, one after another:\n {2}the pages at its own address\n {2}what it connected\n[^]*\n {2}its own record\n {2}anything that came in meanwhile\n/);
    expect(said).toContain("Deleted. Its id is never used again. What went:\n");
    const [first, second] = said.split("Deleting, one after another:");
    for (const half of [first, second]) expect(half).toContain("For you to remove by hand, outside YouGrow:\n");
    expect(second).toMatch(/^ +1 {2}Sign-in account$/m);
    expect(second).toMatch(NOT_THERE);
    expect(tidewell()).toBeUndefined();
    expect(copy.control.raw("tenants", HARBOUR.id)).toBeDefined();
    expect(copy.audit.map(({ entry }) => [entry.status, entry.actor, entry.without])).toEqual([
      ["initiated", "script:sam", ["CONNECTORS_IDENTITIES_PROJECT"]],
      ["completed", "script:sam", ["CONNECTORS_IDENTITIES_PROJECT"]],
    ]);

    // Run again, it looks for what came in since.
    const again = await run(...TENANT);
    expect(again).toMatchObject({ failed: false, said: expect.stringContaining("ten_tidewell was deleted on 2026-12-30T10:00:00.000Z. This looks for anything that arrived since.") });
    expect(again.said).toMatch(new RegExp(`There is nothing to delete\\.\n.*${NOT_THERE.source}.*Dry run: nothing was changed\\.$`));
    copy.eu.seed("email_events", "late", { tenantId: TIDEWELL.id });
    expect((await run(...TENANT)).said).toMatch(/Deleting it takes:\n +1 {2}Email event\n/);
    expect(await run(...TENANT, ...APPLY)).toMatchObject({ failed: false, said: expect.stringMatching(/Deleted what was still there:\n +1 {2}Email event/) });
    expect(copy.eu.dump("email_events")).toEqual([]);
    expect((await run(...TENANT, ...APPLY)).said).toMatch(new RegExp(`Nothing more of it was found\\.\n.*${NOT_THERE.source.replace(/\\n$/, "")}$`));

    // And with the setting it was told this copy didn't have, for what that left behind.
    vi.stubEnv("CONNECTORS_IDENTITIES_PROJECT", IDENTITIES_PROJECT);
    expect(copy.addresses.size).toBe(2);
    expect((await run("--tenant", TIDEWELL.id)).said).toMatch(/Deleting it takes:\n +2 {2}Google address for a connection\n/);
    expect(await run("--tenant", TIDEWELL.id, ...APPLY)).toMatchObject({ failed: false, said: expect.stringMatching(/Deleted what was still there:\n +2 {2}Google address for a connection$/) });
    expect(copy.addresses.size).toBe(0);
  });

  it("says where it stopped and what to do, and carries on when it is run again", async () => {
    copy.chats.set("projects/example-project/locations/us-central1/reasoningEngines/4242/sessions/s9", `${TIDEWELL.id}_u-old`);
    const refuses = copy.stores.google.fetch;
    copy.stores.google.fetch = async (url, init) => (init?.method === "DELETE" && String(url).includes("/sessions/") ? new Response("{}", { status: 403 }) : refuses(url, init));
    const cut = await run(...TENANT, ...APPLY);
    expect(cut.failed).toBe(true);
    expect(cut.said).toMatch(/It stopped at its people's chats with Vizzy: chat_session_delete_403\nWhat is gone is gone, and it can't be started again\. Run this again to carry on from there\.$/);
    expect(cut.said).not.toContain("Deleted.");

    copy.stores.google.fetch = refuses;
    const look = await run(...TENANT);
    expect(look.said).toContain('The deletion of ten_tidewell "tidewell bikes" began on 2026-12-30T10:00:00.000Z and hasn\'t finished. This is what is left.');
    expect(look.said).toContain("For you to remove by hand, outside YouGrow. The first run's list may name more, since some of what this is made from has gone:\n");
    expect(look.said).toContain("Nothing of it is in the ");
    // A run that can't even begin says nothing about what an earlier one deleted.
    const put = copy.stores.audit.put;
    copy.stores.audit.put = async () => Promise.reject(new Error("no log"));
    expect((await run(...TENANT, ...APPLY)).said).toMatch(/Nothing more was deleted: no log\.$/);
    copy.stores.audit.put = put;
    expect(await run(...TENANT, ...APPLY)).toMatchObject({ failed: false, said: expect.stringContaining("Deleted. Its id is never used again.") });
    expect([tidewell(), copy.chats.size]).toEqual([undefined, 0]);
  });

  it("says nothing was deleted when it couldn't even begin", async () => {
    copy.failAt = 1;
    const { said, failed } = await run(...TENANT, ...APPLY);
    expect(failed).toBe(true);
    expect(said).toMatch(/Nothing was deleted: UNAVAILABLE: [^\n]+\.$/);
    expect(tidewell()).not.toHaveProperty("deletingAt");
  });

  it("fails when the audit log wouldn't take the last entry, and prints that to be kept", async () => {
    const put = copy.stores.audit.put;
    copy.stores.audit.put = async (path, body) => {
      if (path.includes("completed")) throw new Error("no");
      await put(path, body);
    };
    const { said, failed } = await run(...TENANT, ...APPLY);
    expect(failed).toBe(true);
    expect(said).toContain('"status":"completed"');
    expect(said).toMatch(/The audit log wouldn't take the last entry, the one that says it is done\. It is printed above: keep it\.$/);
    expect(tidewell()).toBeUndefined();
  });

  it("still shows all of it for one that can't be deleted yet, then says why not", async () => {
    Object.assign(tidewell()!, { status: "active", stoppedAt: undefined });
    for (const words of [TENANT, [...TENANT, ...APPLY]]) {
      const { said, failed } = await run(...words);
      expect(failed).toBe(true);
      expect(said).toContain('Brand ten_tidewell "tidewell bikes", in eu.');
      expect(said).toMatch(/It can't be deleted yet\.\nIt isn't stopped\. Stop it first with scripts\/stop-brand\.ts, then wait a day, in case somebody changes their mind\.$/);
    }
    expect(copy.writes).toBe(0);
  });

  it("asks for the settings that say where the copy keeps things, before anything goes", async () => {
    at.noStores = true;
    for (const name of ["AUDIT_LOG_BUCKET", "EMAIL_ASSET_BUCKET", "SITES_LIVE_BUCKET", "SITES_DRAFT_BUCKET_EU", "WORK_TRANSCRIPT_BUCKET_EU", "BQ_DATASET_EU", "VIZZY_MEMORY_BANK_ID", "ROOT_AGENT_RESOURCE_ID"]) vi.stubEnv(name, "");
    const { said, failed } = await run("--tenant", TIDEWELL.id, ...APPLY);
    expect(failed).toBe(true);
    expect(said).toContain("Set these as the copy has them, or something would be left behind:\n  AUDIT_LOG_BUCKET: the record that it was deleted, which nobody can change\n  EMAIL_ASSET_BUCKET: its pictures and its brand kit's files\n");
    expect(copy.writes).toBe(0);
    // Commas or the flag again, as other scripts take them.
    const rest = await run("--tenant", TIDEWELL.id, "--without", "EMAIL_ASSET_BUCKET,SITES_LIVE_BUCKET", "--without", "SITES_DRAFT_BUCKET_EU, WORK_TRANSCRIPT_BUCKET_EU,BQ_DATASET_EU,VIZZY_MEMORY_BANK_ID,ROOT_AGENT_RESOURCE_ID,CONNECTORS_IDENTITIES_PROJECT");
    expect(rest.said).toMatch(/Set this as the copy has it, or something would be left behind:\n {2}AUDIT_LOG_BUCKET: [^\n]+$/);
  });

  it("says which organisation it shares, and what comes along", async () => {
    Object.assign(tidewell()!, { organisationId: orgOf(HARBOUR) });
    Object.assign(copy.control.raw("organisations", orgOf(HARBOUR))!, { brandIds: [HARBOUR.id, TIDEWELL.id] });
    await copy.work(TIDEWELL, orgOf(HARBOUR));
    expect((await run(...TENANT)).said).toContain("It shares org_ten_harbour with other brands. It leaves that first and takes its 1 task along. The rest stays with them, and their history still says by its id that it was there.");
  });

  it("on the emulators, needs no settings and forgets any there are, so it can't reach a real copy's", async () => {
    const local = ["--tenant", TIDEWELL.id, "--local"];
    vi.stubEnv("AUDIT_LOG_BUCKET", "a-real-one");
    vi.stubEnv("BQ_DATASET_EU", "a_real_one");
    expect(await run(...local)).toMatchObject({ failed: true, said: expect.stringContaining("--local runs only against a demo-* project") });
    expect(process.env.AUDIT_LOG_BUCKET).toBe("a-real-one");
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "demo-yougrow");
    vi.stubEnv("FIRESTORE_EMULATOR_HOST", "127.0.0.1:1");
    // Stopped just now, which is long enough here.
    Object.assign(tidewell()!, { stoppedAt: "2026-12-30T10:00:00.000Z" });
    Object.assign(copy.stores, { audit: undefined, views: undefined });
    expect(await run(...local, ...APPLY)).toMatchObject({ failed: false, said: expect.stringContaining("Deleted.") });
    expect(["AUDIT_LOG_BUCKET", "BQ_DATASET_EU", "VIZZY_MEMORY_BANK_ID", "ROOT_AGENT_RESOURCE_ID"].map((name) => process.env[name])).toEqual([undefined, undefined, undefined, undefined]);
    expect(tidewell()).toBeUndefined();
    expect([copy.chats.size, copy.memories.size]).toEqual([1, 1]);
  });

  it("refuses the main brand, a copy that hasn't said which that is, no label or an address for one, and a brand that isn't there", async () => {
    const before = copy.all();
    expect(await run("--tenant", MAIN.id, ...APPLY)).toMatchObject({ failed: true, said: expect.stringContaining("That is this copy's main brand") });
    expect(await run(...TENANT, "--apply")).toMatchObject({ failed: true, said: expect.stringContaining("--apply needs --by <label>") });
    expect(await run(...TENANT, "--apply", "--by", "sam@example.com")).toMatchObject({ failed: true, said: expect.stringContaining("--apply needs --by <label>") });
    expect(await run("--tenant", "ten_nobody", ...APPLY)).toMatchObject({ failed: true, said: expect.stringContaining("There is no brand with that id.") });
    expect(await run(...APPLY)).toMatchObject({ failed: true, said: expect.stringContaining("Pass --tenant <tenantId>.") });
    vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", "");
    expect(await run(...TENANT, ...APPLY)).toMatchObject({ failed: true, said: expect.stringContaining("ADMIN_BOOTSTRAP_TENANT_ID isn't set") });
    expect(copy.all()).toEqual(before);
    expect(copy.audit).toEqual([]);
  });
});

it("says all of it in plain words", () => {
  // What is quoted from elsewhere is left out: the project, the audit entry, and a storage error.
  const lines = new Set(everythingSaid.flatMap((said) => said.split("\n")).filter((line) => !/project=|"status"|UNAVAILABLE/.test(line)));
  expect(lines.size).toBeGreaterThan(80);
  for (const line of lines) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);
});
