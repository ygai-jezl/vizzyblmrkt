import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { DRAFT_BUCKETS, NAME, downSteps, imageOf, liveBucketName, pagesHostProblem, serverAccount, settingsFor, upSteps } from "../../infra/sites-hosting/plan.mjs";
import { bringUp, dnsRecords, parse, takeDown, verify, whatIsUp } from "../../infra/sites-hosting/setup.mjs";
import { hosting } from "./testing/fake-hosting.mjs";
import { DRAFT_BUCKET_ENV } from "@/lib/tenant/builtPageStore";
import { readConfig } from "../../workers/pages-server/src/config.mjs";

/**
 * Hosting's set up and take down (Work task 28) against a fake gcloud on PATH: what is made and in
 * what order, that nothing answers before the limit and the lock are on, that a second run changes
 * nothing, and that it won't come down while a DNS record still points at it.
 */

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const PROJECT = "acme-growth-test";
const IP = "192.0.2.10"; // what the fake gives every address
const HOST = "pages.example.com";
const settings = (over: Partial<Parameters<typeof settingsFor>[0]> = {}) => settingsFor({ project: PROJECT, region: "us-central1", pagesHost: HOST, appOrigin: "https://app.example.com", databases: { "(default)": "nam5", "signups-eu": "eur3" }, ...over });

/** The few fields these tests change on what the fake made. */
type Thing = { rules?: object[]; managed?: { state: string }; metadata?: { annotations: Record<string, string> } };
type State = { project: string; databases: Record<string, string>; refuse?: string; buckets: string[]; policies: Record<string, { role: string; members: string[] }[]>; apis: string[]; things: Record<string, Thing> };
let state: State;
let ran: string[][] = [];
let said: string[] = [];
let records: Record<string, string[] | Error> = {};
let answers: Record<string, number> = {};

const changes = () => ran.map((c) => c.join(" "));
const forget = () => void (ran = []);

/** The fake Google Cloud: buckets here, everything else in fake-hosting.mjs. */
function gcloud(args: string[]): { data?: unknown; error?: string } {
  if (args[0] === "services") {
    if (args[1] === "list") return { data: state.apis.map((name) => ({ config: { name } })) };
    state.apis.push(...args.slice(2));
    return {};
  }
  if (args[0] !== "storage") return hosting(state, args) ?? { error: `the fake doesn't know ${args.join(" ")}` };
  const uri = args[3]!;
  if (args[2] === "create") state.buckets.push(uri);
  if (!state.buckets.includes(uri)) return { error: `${uri} not found: 404` };
  const policy = (state.policies[uri] ??= []);
  if (args[2] === "add-iam-policy-binding") policy.push({ role: args.find((a) => a.startsWith("--role="))!.slice(7), members: [args.find((a) => a.startsWith("--member="))!.slice(9)] });
  return { data: args[2] === "get-iam-policy" ? { bindings: policy } : { name: uri } };
}

function io() {
  const look = (name: string) => {
    const hit = Object.entries(records).find(([k]) => (k.startsWith("*.") ? name.endsWith(k.slice(1)) : name === k))?.[1] ?? [];
    return hit instanceof Error ? Promise.reject(hit) : Promise.resolve(hit);
  };
  return {
    say: (line: string) => void said.push(line),
    read(args: string[]) {
      const r = gcloud(args);
      return { ok: !r.error, data: r.error ? null : r.data, why: r.error ?? "" };
    },
    run(args: string[]) {
      ran.push(args);
      const r = gcloud(args);
      return { ok: !r.error, why: r.error ?? "" };
    },
    wait: async () => undefined,
    dns: { a: look, cname: look },
    fetch: (async (url: string) => ({ status: answers[new URL(url).protocol] ?? 500 })) as unknown as typeof globalThis.fetch,
  };
}

beforeEach(() => {
  state = { project: PROJECT, databases: { "(default)": "nam5" }, buckets: [], policies: {}, apis: [], things: {} };
  ran = [];
  said = [];
  records = {};
  answers = { "https:": 404, "http:": 301 };
});

describe("what hosting is made of", () => {
  it("names the drafts' buckets by the variables the app reads", () => {
    expect(Object.fromEntries(DRAFT_BUCKETS.map((b) => [b.region, b.env]))).toEqual(DRAFT_BUCKET_ENV);
    expect(settings().drafts).toEqual([
      { env: "SITES_DRAFT_BUCKET_US", name: `${PROJECT}-yougrow-sites-us`, location: "US" },
      { env: "SITES_DRAFT_BUCKET_EU", name: `${PROJECT}-yougrow-sites-eu`, location: "EU" },
    ]);
  });

  it("starts the pages server with settings it accepts, shut to everyone but the balancer", () => {
    const deploy = upSteps(settings({ pagesHost: "Pages.Example.com ", oldCookieDomain: "example.com" })).flatMap((s) => (typeof s.run === "function" ? [] : s.run)).find((c) => c[0] === "run")!;
    const env = Object.fromEntries(deploy.find((a) => a.startsWith("--set-env-vars="))!.slice("--set-env-vars=".length).split(",").map((p) => p.split("=")));
    expect(readConfig(env)).toMatchObject({ pagesHost: HOST, appOrigin: "https://app.example.com", bucket: liveBucketName(PROJECT), oldCookieDomain: "example.com", local: false });
    for (const flag of ["--ingress=internal-and-cloud-load-balancing", "--no-default-url", "--no-invoker-iam-check", `--service-account=${serverAccount(PROJECT)}`, "--min-instances=0", "--max-instances=10"]) expect(deploy).toContain(flag);
  });

  it("gives the pages server one role: reading the live files", () => {
    const grants = upSteps(settings()).flatMap((s) => (typeof s.run === "function" ? [] : s.run)).filter((c) => c.includes(`--member=serviceAccount:${serverAccount(PROJECT)}`));
    expect(grants).toEqual([["storage", "buckets", "add-iam-policy-binding", `gs://${liveBucketName(PROJECT)}`, `--member=serviceAccount:${serverAccount(PROJECT)}`, "--role=roles/storage.objectViewer"]]);
  });

  it("names the image by what is in the server's folder", () => {
    const folder = mkdtempSync(join(tmpdir(), "server-"));
    writeFileSync(join(folder, "a.mjs"), "1");
    const one = imageOf(settings(), folder);
    expect(imageOf(settings(), folder)).toBe(one);
    writeFileSync(join(folder, "a.mjs"), "2");
    expect(imageOf(settings(), folder)).not.toBe(one);
    rmSync(folder, { recursive: true });
  });

  it("refuses a pages host that isn't one, is the whole domain, or is where the app is", () => {
    expect(pagesHostProblem(HOST, "https://app.example.com")).toBe("");
    for (const bad of ["", "https://pages.example.com", "pages.example.com/x", "pages", "example.com", "app.example.com"]) expect(pagesHostProblem(bad, "https://app.example.com"), bad).not.toBe("");
    expect(pagesHostProblem("apps.example.com", "https://grow.apps.example.com")).toContain("the app itself is at grow.apps.example.com");
  });
});

describe("up", () => {
  it("makes everything, and the address answers only once the limit and the lock are on", async () => {
    expect(await bringUp(settings(), io())).toEqual({ ok: true, why: "" });
    const made = changes();
    const at = (start: string) => made.findIndex((c) => c.startsWith(start));
    const front = at("compute forwarding-rules create");
    expect(front).toBeGreaterThan(0);
    for (const before of ["run deploy", `compute backend-services update ${NAME} --global --security-policy`, "compute security-policies rules create 1000", "compute security-policies rules update 2147483647", "certificate-manager certificates create"]) {
      expect(at(before), before).toBeGreaterThan(-1);
      expect(at(before), before).toBeLessThan(front);
    }
    expect(made.slice(-2).every((c) => c.startsWith("compute forwarding-rules create"))).toBe(true);
    // Every bucket is private, and a deleted file is gone at once.
    const buckets = [liveBucketName(PROJECT), `${PROJECT}-yougrow-sites-us`, `${PROJECT}-yougrow-sites-eu`];
    expect(state.buckets).toEqual(buckets.map((b) => `gs://${b}`));
    for (const b of buckets) expect(made).toContain(`storage buckets update gs://${b} --uniform-bucket-level-access --public-access-prevention --clear-soft-delete`);
  });

  it("changes nothing the second time but what is always put right", async () => {
    await bringUp(settings(), io());
    forget();
    expect((await bringUp(settings(), io())).ok).toBe(true);
    expect(changes().map((c) => c.split(" ").slice(0, 3).join(" ")).sort()).toEqual([`run deploy ${NAME}`, "storage buckets update", "storage buckets update", "storage buckets update"]);
  });

  it("puts a changed limit back", async () => {
    await bringUp(settings(), io());
    state.things[`compute security-policies ${NAME}-limit`]!.rules = [{ priority: 1000, action: "allow" }, { priority: 2147483647, action: "deny(403)" }];
    forget();
    await bringUp(settings(), io());
    expect(changes().filter((c) => c.includes("rules")).map((c) => c.split(" ").slice(0, 5).join(" "))).toEqual(["compute security-policies rules update 2147483647", "compute security-policies rules update 1000"]);
  });

  it("dry run: prints every command and runs none", async () => {
    expect((await bringUp(settings(), io(), { dryRun: true })).ok).toBe(true);
    expect(changes()).toEqual([]);
    const printed = said.filter((l) => l.includes("$ gcloud"));
    forget();
    await bringUp(settings(), io());
    expect(printed).toHaveLength(changes().length);
    expect(printed.every((l) => l.includes(`--project=${PROJECT}`))).toBe(true);
  });

  it("stops at what fails, says the command, and goes on from there next time", async () => {
    state.refuse = "compute url-maps create";
    const r = await bringUp(settings(), io());
    expect(r.ok).toBe(false);
    expect(r.why).toContain("PERMISSION_DENIED");
    expect(r.why).toContain(`gcloud compute url-maps create ${NAME}`);
    expect(changes().some((c) => c.startsWith("compute forwarding-rules"))).toBe(false);
    state.refuse = undefined;
    forget();
    expect((await bringUp(settings(), io())).ok).toBe(true);
    expect(changes().some((c) => c.startsWith("builds submit"))).toBe(false);
  });

  it("stops when it can't tell whether something is there, rather than making another", async () => {
    state.refuse = "compute addresses describe";
    expect((await bringUp(settings(), io())).why).toContain("Can't tell whether this is there: One internet address. PERMISSION_DENIED");
  });

  it("waits for a service that was turned on a moment ago, on the first thing that uses it, and not for a refusal", async () => {
    let clock = 0;
    const real = io();
    const slow = { ...real, wait: async (ms: number) => void (clock += ms), run: (args: string[]) => (args[0] === "certificate-manager" && clock < 100_000 ? { ok: false, why: "ERROR: Certificate Manager API has not been used in project 1 before or it is disabled." } : real.run(args)) };
    expect(await bringUp(settings(), slow)).toEqual({ ok: true, why: "" });
    expect(said.filter((l) => l.includes("turning a service on"))).toHaveLength(1);
    clock = 0;
    const refused = { ...slow, run: (args: string[]) => (args[0] === "run" ? { ok: false, why: "PERMISSION_DENIED" } : real.run(args)) };
    expect((await bringUp(settings(), refused)).why).toContain("PERMISSION_DENIED");
    expect(clock).toBe(35_000);
  });

  it("won't change the pages host under pages that are up", async () => {
    await bringUp(settings(), io());
    forget();
    const r = await bringUp(settings({ pagesHost: "sites.example.com" }), io());
    expect(r).toEqual({ ok: false, why: `Hosting is set up for ${HOST}, not sites.example.com. Nothing changed. To move it, take it down first, then set it up again.` });
    // It says so before the running server hears of the new name, which would close every address.
    expect(changes()).toEqual([]);
  });

  it("goes on where hosting is, with the setting it had, and never makes a second one in another region", async () => {
    expect(whatIsUp(io())).toEqual({ region: "", oldCookieDomain: "" });
    await bringUp(settings({ region: "europe-west1", oldCookieDomain: "example.com" }), io());
    expect(whatIsUp(io())).toEqual({ region: "europe-west1", oldCookieDomain: "example.com" });
    expect(whatIsUp(io(), "europe-west1").region).toBe("europe-west1");
    expect(() => whatIsUp(io(), "us-central1")).toThrow("Hosting is set up in europe-west1, not us-central1.");
    // Told another region all the same, it stops rather than leaving visitors on the old server.
    expect((await bringUp(settings({ region: "us-central1" }), io())).why).toContain("Visitors go to a pages server in europe-west1, not us-central1.");
    // Two servers now, and visitors still go to the first.
    expect(whatIsUp(io())).toEqual({ region: "europe-west1", oldCookieDomain: "example.com" });
    delete state.things["compute backend-services yougrow-pages"];
    expect(() => whatIsUp(io())).toThrow("Hosting is in europe-west1 and us-central1. Say which with --region.");
    expect(whatIsUp(io(), "us-central1").region).toBe("us-central1");
    state.refuse = "run services list";
    expect(() => whatIsUp(io())).toThrow("Can't tell whether a pages server is running: PERMISSION_DENIED");
  });

  it("puts a server that was deleted by hand back where visitors are sent", async () => {
    await bringUp(settings({ region: "europe-west1" }), io());
    delete state.things["run services yougrow-pages"];
    expect(whatIsUp(io())).toEqual({ region: "europe-west1", oldCookieDomain: "" });
    expect(() => whatIsUp(io(), "us-central1")).toThrow("Hosting is set up in europe-west1, not us-central1.");
    expect(await bringUp(settings({ region: whatIsUp(io()).region }), io())).toEqual({ ok: true, why: "" });
    expect(state.things["run services yougrow-pages"]).toMatchObject({ where: "europe-west1" });
    state.refuse = "compute backend-services describe";
    expect(() => whatIsUp(io())).toThrow("Can't tell where hosting is set up: PERMISSION_DENIED");
  });

  it("finds the region by the server's images when both the server and the way to it are gone", async () => {
    await bringUp(settings({ region: "europe-west1" }), io());
    delete state.things["run services yougrow-pages"];
    state.refuse = "artifacts repositories delete";
    expect((await takeDown(settings({ region: "europe-west1" }), io())).ok).toBe(false);
    state.refuse = undefined;
    expect(state.things["compute backend-services yougrow-pages"]).toBeUndefined();
    expect(whatIsUp(io()).region).toBe("europe-west1");
    expect((await takeDown(settings({ region: whatIsUp(io()).region }), io())).ok).toBe(true);
    expect(whatIsUp(io()).region).toBe("");
  });

  it("names Node exactly, so its updates are a change to the server's folder, which is what builds it again", () => {
    expect(readFileSync(join(REPO, "workers/pages-server/Dockerfile"), "utf8")).toMatch(/^FROM node:24\.\d+\.\d+-trixie-slim@sha256:[0-9a-f]{64}$/m);
  });
});

describe("the DNS records and verify", () => {
  const challenge = `_acme-challenge.${HOST}`;
  const good = () => ({ [challenge]: ["abc.4.authorize.certificatemanager.goog"], [`*.${HOST}`]: [IP] });

  it("gives the two records to add", async () => {
    await bringUp(settings(), io());
    expect(dnsRecords(io()).records).toEqual([
      { type: "CNAME", name: challenge, value: "abc.4.authorize.certificatemanager.goog" },
      { type: "A", name: `*.${HOST}`, value: IP },
    ]);
  });

  it("says nothing is set up, and what is still to come, and changes nothing", async () => {
    expect(await verify(settings(), io())).toEqual({ ok: false, up: false });
    expect(said.at(-1)).toBe(`Hosting isn't set up in ${PROJECT}. Nothing is running, and nothing costs money.`);
    await bringUp(settings(), io());
    forget();
    expect((await verify(settings(), io())).ok).toBe(false);
    expect(said.join("\n")).toContain(`A *.${HOST} should be ${IP}, and is not there`);
    expect(said.join("\n")).toContain("The certificate is on its way");
    expect(changes()).toEqual([]);
  });

  it("is right once the certificate is ready and the address answers", async () => {
    await bringUp(settings(), io());
    state.things[`certificate-manager certificates ${NAME}-cert`]!.managed!.state = "ACTIVE";
    records = good();
    expect(await verify(settings(), io())).toEqual({ ok: true, up: true });
    answers["https:"] = 200;
    expect((await verify(settings(), io())).ok).toBe(false);
  });

  it("says how to start again when Google gave up on the certificate, and when the server is open", async () => {
    await bringUp(settings(), io());
    state.things[`certificate-manager certificates ${NAME}-cert`]!.managed!.state = "FAILED";
    state.things[`run services ${NAME}`]!.metadata!.annotations["run.googleapis.com/ingress"] = "all";
    await verify(settings(), io());
    expect(said.join("\n")).toContain("Google gave up on the certificate");
    expect(said.join("\n")).toContain("The pages server may answer without the balancer in front of it");
  });
});

describe("down", () => {
  it("won't start while the DNS record still points here, or when it can't look", async () => {
    await bringUp(settings(), io());
    forget();
    // A proxy in front answers with its own address, and still sends visitors here.
    records = { [`*.${HOST}`]: ["198.51.100.7"] };
    expect((await takeDown(settings(), io())).why).toContain(`*.${HOST} still leads somewhere (198.51.100.7)`);
    records = { [`*.${HOST}`]: [IP] };
    expect((await takeDown(settings(), io())).why).toContain(`*.${HOST} still points at ${IP}. Delete that DNS record first`);
    records = { [`*.${HOST}`]: Object.assign(new Error("x"), { code: "ETIMEOUT" }) };
    expect((await takeDown(settings(), io())).why).toContain("couldn't look up");
    expect(changes()).toEqual([]);
    // Someone who has looked themselves can go on.
    records = { [`*.${HOST}`]: ["198.51.100.7"] };
    expect((await takeDown(settings(), io(), { recordsAreGone: true })).ok).toBe(true);
  });

  it("doesn't take the address for gone because a second look at it failed", async () => {
    await bringUp(settings(), io());
    forget();
    records = { [`*.${HOST}`]: [IP] };
    const real = io();
    let asked = 0;
    const flaky = { ...real, read: (args: string[]) => (args[1] === "addresses" && ++asked > 1 ? { ok: false, data: null, why: "timed out" } : real.read(args)) };
    expect((await takeDown(settings(), flaky)).why).toContain("still points at");
    expect(changes()).toEqual([]);
  });

  it("goes on in the same region when it stopped half way", async () => {
    const there = settings({ region: "europe-west1" });
    await bringUp(there, io());
    state.refuse = "artifacts repositories delete";
    expect((await takeDown(there, io())).ok).toBe(false);
    expect(whatIsUp(io()).region).toBe("europe-west1");
    state.refuse = undefined;
    expect((await takeDown(there, io())).ok).toBe(true);
    expect(Object.keys(state.things).filter((k) => !k.startsWith("artifacts docker images"))).toEqual([]);
  });

  it("won't take away a brand's own domain", async () => {
    await bringUp(settings(), io());
    state.things["certificate-manager maps entries own-1"] = {};
    expect((await takeDown(settings(), io())).why).toContain("1 brand's own domain has a certificate here");
  });

  it("removes everything it made but the buckets, front door first and the address near the end", async () => {
    await bringUp(settings(), io());
    forget();
    expect(await takeDown(settings(), io())).toEqual({ ok: true, why: "" });
    const gone = changes();
    expect(gone[0]).toBe(`compute forwarding-rules delete ${NAME}-https --global`);
    expect(gone.at(-2)).toBe(`compute addresses delete ${NAME}-ip --global`);
    expect(Object.keys(state.things).filter((k) => !k.startsWith("artifacts docker images"))).toEqual([]);
    expect(state.buckets).toHaveLength(3);
    expect(gone).toHaveLength(downSteps(settings()).length);
    // And up again after that.
    expect((await bringUp(settings(), io())).ok).toBe(true);
  });

  it("dry run: says what stops it, prints the rest and removes nothing", async () => {
    await bringUp(settings(), io());
    forget();
    records = { [`*.${HOST}`]: [IP] };
    expect((await takeDown(settings(), io(), { dryRun: true })).ok).toBe(true);
    expect(said.join("\n")).toContain("It would stop here for now");
    expect(changes()).toEqual([]);
  });
});

describe("the command", () => {
  let dir = "";
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sites-hosting-"));
    writeFileSync(join(dir, "gcloud"), `#!/bin/sh\nexec "${process.execPath}" "${join(REPO, "scripts/selfhost/testing/fake-cloud.mjs")}" gcloud "$@"\n`);
    chmodSync(join(dir, "gcloud"), 0o755);
    writeFileSync(join(dir, "state.json"), JSON.stringify({ project: PROJECT, exists: true, account: "owner@example.com", databases: { "(default)": "nam5" } }));
    return () => rmSync(dir, { recursive: true, force: true });
  });
  const kept = () => JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
  const run = (...args: string[]) => {
    const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAKE_CLOUD_STATE: join(dir, "state.json"), FAKE_CLOUD_LOG: join(dir, "calls.log"), FAKE_CLOUD_SECRETS: join(dir, "secrets.log") };
    const r = spawnSync(process.execPath, [join(REPO, "infra/sites-hosting/setup.mjs"), ...args], { encoding: "utf8", env, input: "" });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const UP = ["up", "--project", PROJECT, "--pages-host", HOST, "--app-url", "https://app.example.com"];

  it("reads its options, and says what is wrong with them", () => {
    expect(parse(UP).errors).toEqual([]);
    expect(parse(["up", "--project", PROJECT]).errors).toHaveLength(2);
    expect(parse(["down", "--project", "NOPE", "--force"]).errors).toHaveLength(2);
    expect(parse(["verify", "--project", PROJECT]).errors).toEqual([]);
    expect(parse([...UP, "--old-cookie-domain", "other.test"]).errors).toEqual(["--old-cookie-domain is a domain the pages host is under"]);
  });

  it("doesn't take a region that didn't answer for one with nothing running", () => {
    const missing = `*backend-services*) echo 'NOT_FOUND: it was not found' >&2; exit 1;;`;
    const answers = (warns: string, words: string) => writeFileSync(join(dir, "gcloud"), `#!/bin/sh\ncase "$*" in ${missing} ${warns}) echo 'WARNING: ${words}' >&2;; esac\necho '[]'\n`);
    answers("*'run services'*", "The following Cloud Run regions did not respond: europe-west1. List results may be incomplete.");
    expect(run("down", "--project", PROJECT, "--yes")).toMatchObject({ code: 1, out: expect.stringContaining("Can't tell whether a pages server is running: a Google region didn't answer") });
    answers("*'artifacts repositories'*", `Failed to list repositories for project projects/${PROJECT}/locations/europe-west1`);
    expect(run("down", "--project", PROJECT, "--yes")).toMatchObject({ code: 1, out: expect.stringContaining("Can't tell where hosting is set up: a Google region didn't answer") });
  }, 60_000);

  it("changes nothing until the project id is typed", () => {
    expect(run(...UP)).toMatchObject({ code: 1, out: expect.stringContaining("Stopped. Nothing changed.") });
    expect(kept().things ?? {}).toEqual({});
  }, 60_000);

  it("sets it up with --yes, naming the project in every command, and prints the records and the app's settings", () => {
    const r = run(...UP, "--yes");
    expect(r.code, r.out).toBe(0);
    for (const line of [`*.${HOST}`, IP, `SITES_PAGES_HOST: ${HOST}`, `SITES_LIVE_BUCKET: ${liveBucketName(PROJECT)}`, `SITES_DRAFT_BUCKET_US: ${PROJECT}-yougrow-sites-us`]) expect(r.out).toContain(line);
    const calls = readFileSync(join(dir, "calls.log"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { args: string[] });
    expect(calls.length).toBeGreaterThan(30);
    expect(calls.every((c) => c.args.includes(`--project=${PROJECT}`))).toBe(true);
  }, 60_000);
});
