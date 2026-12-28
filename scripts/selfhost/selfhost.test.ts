// npm run selfhost and npm run doctor -- --cloud against a fake gcloud and firebase on PATH
// (scripts/selfhost/testing/fake-cloud.mjs). Each test copies the scripts into a temp folder,
// so the env file and temporary configs are written there, never into this checkout.

import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseBuildCommit, SELFHOST_BUILD_COMMIT_MARK } from "../lib/build-values.mjs";
import { entryMap, switchNames } from "./envfile.mjs";
import { parseSwitchList, switchOnIn } from "../../src/lib/switches/expand.mjs";
import { CORE_SECRETS, KEPT_OFF, REQUIRED_APIS, switchesForAddon, transcriptBucketName, transcriptBucketProblems } from "./spec.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const PROJECT = "acme-growth-test";
const WEB_API_KEY = "AIzaFakeWebKeyForTests0000000000000000";
/** These tests start real child processes; under a full parallel run they take longer. */
const SLOW = 60_000;

type State = Record<string, unknown> & {
  project: string;
  exists: boolean;
  account: string;
  billing: boolean;
};

/** What the test server keeps for the REST APIs, beside the fake CLIs' own state. */
type FakeCloudState = State & {
  backends?: { id: string; environment: string }[];
  traffic?: { build: string; percent: number }[];
  buildConfigs?: Record<string, { env?: unknown[] }>;
  firebase?: boolean;
  googleSignIn?: boolean;
  authorizedDomains?: string[];
  secrets?: string[];
  granted?: string[];
  /** Identity Toolkit's config (admin v2), less authorizedDomains. Its `subtype` "FIREBASE_AUTH" refuses request logging. */
  identityConfig?: Record<string, unknown>;
  /** Each config PATCH's updateMask, and "identityPlatform:initializeAuth" for the upgrade, in order. */
  patches?: string[];
  /** The upgrade to Identity Platform is refused (as on a project without billing). */
  refuseUpgrade?: boolean;
  /** The upgrade call fails with a 503, after the upgrade went through ("applied") or not ("lost"). */
  upgradeServerError?: "applied" | "lost";
  /** The Firebase CLI's backend list fails with this (fake-cloud.mjs). */
  backendListError?: string;
  /** Times IAM refuses a project grant of a role before it works (fake-cloud.mjs). */
  iamGrantFailures?: Record<string, number>;
  /** Every project grant tried (fake-cloud.mjs). */
  iamGrants?: { role: string; member: string; ok: boolean }[];
  /** updateMask prefixes the project refuses. */
  refuseMasks?: string[];
  logMetrics?: Record<string, { name: string; filter: string }>;
  alertPolicies?: Record<string, unknown>[];
  notificationChannels?: Record<string, unknown>[];
  monitoringOff?: boolean;
  /** Services whose service agent was made (Service Usage generateServiceIdentity). */
  serviceIdentities?: string[];
};

function getPath(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
}
function setPath(obj: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  const [head, ...rest] = path.split(".");
  if (!rest.length) return { ...obj, [head!]: value };
  const inner = obj[head!] && typeof obj[head!] === "object" ? (obj[head!] as Record<string, unknown>) : {};
  return { ...obj, [head!]: setPath(inner, rest.join("."), value) };
}

let dir = "";
let server: Server;
let port = 0;

function readState(): State {
  return JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
}
function writeState(state: Partial<State>) {
  writeFileSync(join(dir, "state.json"), JSON.stringify({ ...readState(), ...state }, null, 2));
}
function calls(): { tool: string; args: string[] }[] {
  const text = existsSync(join(dir, "calls.log")) ? readFileSync(join(dir, "calls.log"), "utf8") : "";
  return text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
}
function secretValues(): string[] {
  const text = existsSync(join(dir, "secrets.log")) ? readFileSync(join(dir, "secrets.log"), "utf8") : "";
  return text.split("\n").filter(Boolean);
}
const appUrl = () => `https://127.0.0.1:${port}`;

function run(script: string, args: string[], input = ""): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(dir, "repo", "scripts", script), ...args], {
      cwd: join(dir, "repo"),
      env: {
        ...process.env,
        PATH: `${join(dir, "bin")}:${process.env.PATH}`,
        FAKE_CLOUD_STATE: join(dir, "state.json"),
        FAKE_CLOUD_LOG: join(dir, "calls.log"),
        FAKE_CLOUD_SECRETS: join(dir, "secrets.log"),
        SELFHOST_WORKSPACE_TOOL: join(dir, "bin", "workspace"),
        SELFHOST_APPHOSTING_URL: `http://127.0.0.1:${port}`,
        SELFHOST_IDENTITY_TOOLKIT_URL: `http://127.0.0.1:${port}`,
        SELFHOST_FIREBASE_URL: `http://127.0.0.1:${port}`,
        SELFHOST_SECRETMANAGER_URL: `http://127.0.0.1:${port}`,
        SELFHOST_LOGGING_URL: `http://127.0.0.1:${port}`,
        SELFHOST_MONITORING_URL: `http://127.0.0.1:${port}`,
        SELFHOST_SERVICEUSAGE_URL: `http://127.0.0.1:${port}`,
        SELFHOST_HEALTH_WAIT_MS: "1",
        SELFHOST_RETRY_WAIT_MS: "1",
        GOOGLE_APPLICATION_CREDENTIALS: join(dir, "adc.json"),
        FIRESTORE_EMULATOR_HOST: "",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("exit", (code) => resolve({ code: code ?? 1, out }));
    child.stdin.end(input);
  });
}
const selfhost = (args: string[], input = "") => run("selfhost.mjs", ["--project", PROJECT, ...args], input);

const CORE_ANSWERS = [
  "--app-url", "", // filled per call
  "--admin-email", "owner@example.com",
  "--privacy-url", "https://example.com/privacy",
  "--workspace-name", "Acme",
  "--workspace-domain", "acme.test",
];
const coreAnswers = () => CORE_ANSWERS.map((a, i) => (i === 1 ? appUrl() : a));

const MUTATING = [
  ["gcloud", "services", "enable"],
  ["gcloud", "secrets", "create"],
  ["gcloud", "firestore", "databases", "create"],
  ["gcloud", "storage", "buckets", "create"],
  ["gcloud", "kms", "keys", "create"],
  ["gcloud", "scheduler", "jobs", "create"],
  ["firebase", "projects:addfirebase"],
  ["firebase", "apps:create"],
  ["firebase", "apphosting:backends:create"],
];
const mutatingCalls = (list: { tool: string; args: string[] }[]) =>
  list.filter((c) => MUTATING.some(([tool, ...words]) => c.tool === tool && words.every((w, i) => c.args[i] === w)));

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "selfhost-test-"));
  const repo = join(dir, "repo");
  for (const path of ["scripts/selfhost.mjs", "scripts/doctor.mjs", "scripts/selfhost", "scripts/lib", "scripts/config", "src/lib/switches", "apphosting.yaml", "firestore.rules", "firestore.indexes.json", "infra/lifecycle", "infra/email-worker", "infra/distribute-worker", "infra/work-transcripts", "infra/sites-hosting", "workers/pages-server"]) {
    cpSync(join(REPO, path), join(repo, path), { recursive: true });
  }
  mkdirSync(join(dir, "bin"));
  const fake = join(REPO, "scripts", "selfhost", "testing", "fake-cloud.mjs");
  for (const tool of ["gcloud", "firebase", "workspace"]) {
    writeFileSync(join(dir, "bin", tool), `#!/bin/sh\nexec "${process.execPath}" "${fake}" ${tool} "$@"\n`);
    chmodSync(join(dir, "bin", tool), 0o755);
  }
  writeFileSync(join(dir, "adc.json"), "{}");
  writeFileSync(join(dir, "state.json"), JSON.stringify({ project: PROJECT, exists: true, account: "owner@example.com", billing: true, webApiKey: WEB_API_KEY }));

  // The REST endpoints selfhost reads with gcloud's token: App Hosting (environment name),
  // Identity Toolkit (Google sign-in, authorised domains, the password settings), and Logging
  // and Monitoring (the sign-in alerts).
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const state = readState() as FakeCloudState;
      const url = req.url ?? "";
      const send = (status: number, data: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(data));
      };
      if (req.method === "PATCH" && url.includes("/backends/")) {
        const id = url.split("/backends/")[1]?.split("?")[0];
        state.backends = (state.backends ?? []).map((b) => (b.id === id ? { ...b, environment: JSON.parse(body).environment } : b));
        writeState(state);
        return send(200, { name: "operations/fake" });
      }
      // Secret Manager: who may read a secret, as apphosting:secrets:grantaccess leaves it.
      const policy = new RegExp(`^/v1/projects/${PROJECT}/secrets/([^/:]+):getIamPolicy$`).exec(url);
      if (req.method === "GET" && policy) {
        const name = decodeURIComponent(policy[1]!);
        if (!(state.secrets ?? []).includes(name)) return send(404, { error: { message: `Secret [${name}] not found` } });
        const members = (state.granted ?? []).includes(name) ? [`serviceAccount:firebase-app-hosting-compute@${PROJECT}.iam.gserviceaccount.com`] : [];
        return send(200, members.length ? { bindings: [{ role: "roles/secretmanager.secretAccessor", members }] } : {});
      }
      if (req.method === "GET" && url === `/v1beta1/projects/${PROJECT}`) return state.firebase ? send(200, { projectId: PROJECT }) : send(404, { error: { message: "not found" } });
      // App Hosting: which build serves traffic, and that build's settings (the doctor reads them).
      if (req.method === "GET" && url.endsWith("/traffic")) return state.traffic ? send(200, { current: { splits: state.traffic } }) : send(404, { error: { message: "not found" } });
      const buildAt = /\/builds\/([^/?]+)$/.exec(url);
      if (req.method === "GET" && buildAt) {
        const config = state.buildConfigs?.[buildAt[1]!];
        return config ? send(200, { name: url, state: "READY", config }) : send(404, { error: { message: "build not found" } });
      }
      if (url.endsWith("/defaultSupportedIdpConfigs/google.com")) return state.googleSignIn ? send(200, { enabled: true }) : send(404, { error: { message: "CONFIGURATION_NOT_FOUND" } });
      if (req.method === "GET" && url.endsWith("/config")) {
        return send(200, { ...(state.identityConfig ?? {}), authorizedDomains: state.authorizedDomains ?? ["localhost", `${PROJECT}.firebaseapp.com`] });
      }
      if (req.method === "PATCH" && url.includes("/config?")) {
        // Applies each updateMask path from the body, as the admin v2 API does.
        const mask = new URL(url, "http://x").searchParams.get("updateMask") ?? "";
        state.patches = [...(state.patches ?? []), mask];
        if ((state.refuseMasks ?? []).some((m) => mask.split(",").some((p) => p.startsWith(m)))) {
          writeState(state);
          return send(400, { error: { message: `INVALID_CONFIG: ${mask} can't be changed on this project` } });
        }
        // Plain Firebase Authentication refuses request logging, as a real project does.
        if (getPath(state.identityConfig, "subtype") === "FIREBASE_AUTH" && mask.split(",").some((p) => p.startsWith("monitoring.requestLogging"))) {
          writeState(state);
          return send(400, { error: { message: "OPERATION_NOT_ALLOWED : activity logging can only be enabled in GCIP" } });
        }
        const sent = JSON.parse(body);
        for (const path of mask.split(",").filter(Boolean)) {
          if (path === "authorizedDomains") state.authorizedDomains = sent.authorizedDomains;
          else state.identityConfig = setPath(state.identityConfig ?? {}, path, getPath(sent, path));
        }
        writeState(state);
        return send(200, {});
      }
      // Identity Toolkit: the upgrade to Identity Platform (Firebase Authentication with Identity Platform).
      if (req.method === "POST" && url === `/v2/projects/${PROJECT}/identityPlatform:initializeAuth`) {
        state.patches = [...(state.patches ?? []), "identityPlatform:initializeAuth"];
        if (state.refuseUpgrade) {
          writeState(state);
          return send(400, { error: { message: "BILLING_NOT_ENABLED : the project needs billing for Identity Platform" } });
        }
        if (state.upgradeServerError !== "lost") state.identityConfig = { ...(state.identityConfig ?? {}), subtype: "IDENTITY_PLATFORM" };
        writeState(state);
        if (state.upgradeServerError) return send(503, { error: { message: "The service is currently unavailable." } });
        return send(200, {});
      }
      // Service Usage: a service's own service agent, made on request (the fake project's number).
      const identity = /^\/v1beta1\/projects\/123456789012\/services\/([^/:]+):generateServiceIdentity$/.exec(url);
      if (req.method === "POST" && identity) {
        state.serviceIdentities = [...new Set([...(state.serviceIdentities ?? []), identity[1]!])];
        writeState(state);
        const email = `service-123456789012@gcp-sa-${identity[1]!.split(".")[0]}.iam.gserviceaccount.com`;
        return send(200, { name: "operations/fake", done: true, response: { email, uniqueId: "1" } });
      }
      // Cloud Logging: log based metrics.
      const metricsAt = `/v2/projects/${PROJECT}/metrics`;
      if (url.startsWith(metricsAt)) {
        const metrics = state.logMetrics ?? {};
        const name = url.slice(metricsAt.length + 1).split("?")[0] ?? "";
        if (req.method === "GET" && name) return metrics[name] ? send(200, metrics[name]) : send(404, { error: { message: `Metric ${name} does not exist.` } });
        if ((req.method === "POST" && !name) || (req.method === "PUT" && name)) {
          const m = JSON.parse(body);
          state.logMetrics = { ...metrics, [m.name]: m };
          writeState(state);
          return send(200, m);
        }
      }
      // Cloud Monitoring: alert policies and notification channels.
      for (const [field, kind] of [
        ["alertPolicies", "alertPolicies"],
        ["notificationChannels", "notificationChannels"],
      ] as const) {
        const at = `/v3/projects/${PROJECT}/${kind}`;
        if (!url.startsWith(at)) continue;
        if (state.monitoringOff) return send(403, { error: { message: "Cloud Monitoring API has not been used in project before or it is disabled." } });
        const list = (state[field] ?? []) as Record<string, unknown>[];
        if (req.method === "GET") return send(200, { [field]: list });
        if (req.method === "POST") {
          const item = { ...JSON.parse(body), name: `projects/${PROJECT}/${kind}/${list.length + 1}` };
          state[field] = [...list, item] as never;
          writeState(state);
          return send(200, item);
        }
      }
      send(404, { error: { message: "not found" } });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(dir, { recursive: true, force: true });
});

describe("brand search's switches (ADR-0025, ADR-0040)", () => {
  it("turns the brand map family on with addon:search, and has no read or retire switches left", () => {
    expect(switchesForAddon("search")).toContain("SEARCH_FAMILY_INDEX_ENABLED");
    expect(Object.keys(KEPT_OFF).filter((n) => /_READS_ENABLED$|^SEARCH_OLD_VECTORS/.test(n))).toEqual([]);
  });
});

describe("the learning loops' switch (ADR-0029)", () => {
  it("stays off on a new copy, no add-on turns it on, and its why sends you to the privacy page, the operators and the doc's section", () => {
    const kept = KEPT_OFF.LOOPS_ENABLED;
    expect(kept.addon).toBeNull();
    const addons = new Set(Object.values(KEPT_OFF).flatMap((k) => (k.addon ? [k.addon] : [])));
    for (const addon of addons) expect(switchesForAddon(addon), addon).not.toContain("LOOPS_ENABLED");
    expect(kept.why).toContain("counts what every brand on this copy makes and keeps");
    expect(kept.why).toContain("privacy page");
    expect(kept.why).toContain("LOOPS_OPERATOR_EMAILS");
    expect(kept.why).not.toMatch(/[\u2013\u2014]|\s-\s/);
    // The section it names is titled exactly so in docs/self-host.md, which agrees the switch stays off.
    const section = /\(docs\/self-host\.md, ([^)]+)\)/.exec(kept.why)?.[1];
    expect(section).toBe("Loops counts stay inside this copy");
    const doc = readFileSync(new URL("../../docs/self-host.md", import.meta.url), "utf8");
    const loops = doc.split("\n\n").find((p) => p.startsWith("**Upgrading to the learning loops.**"))?.replace(/\s+/g, " ") ?? "";
    expect(loops).toContain(`**${section}:**`);
    expect(loops).toContain("A new copy keeps it off, since it counts what every brand on the copy makes and keeps");
    expect(loops).not.toContain("has it on");
  });
});

describe("npm run selfhost: the plan", { timeout: SLOW }, () => {
  it("on a project that doesn't exist, says so, gives the next command, and changes nothing", async () => {
    writeState({ exists: false });
    const r = await selfhost([]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`Project ${PROJECT} wasn't found`);
    expect(r.out).toContain("Read-only checks: nothing was changed.");
    expect(r.out).toMatch(/2 {2}apis {7}can't tell/);
    expect(r.out).toContain(`Next: check the project id, or create it: gcloud projects create ${PROJECT}`);
    expect(mutatingCalls(calls())).toEqual([]);
  });

  it("on an empty project, lists every core step with its state and the next command", async () => {
    const r = await selfhost(["--json", "--app-url", appUrl()]);
    expect(r.code).toBe(0);
    const plan = JSON.parse(r.out);
    const states = Object.fromEntries(plan.steps.map((s: { id: string; state: string }) => [s.id, s.state]));
    expect(states).toEqual({
      account: "done",
      apis: "todo",
      firebase: "todo",
      firestore: "todo",
      storage: "todo",
      secrets: "todo",
      workspace: "todo",
      backend: "todo",
      connect: "todo",
      envfile: "todo",
      signin: "todo",
      scheduler: "todo",
      rollout: "todo",
    });
    // Every command keeps the run's --app-url, as the backend list may still be unreadable.
    expect(plan.next).toBe(`npm run selfhost -- --project ${PROJECT} --apply apis --app-url ${appUrl()}`);
    expect(plan.addons.map((a: { id: string }) => a.id)).toContain("addon:vizzy");
    expect(mutatingCalls(calls())).toEqual([]);
  });

  it("refuses an emulator-only project id and a bad option", async () => {
    const demo = await run("selfhost.mjs", ["--project", "demo-yougrow"]);
    expect(demo.code).toBe(2);
    expect(demo.out).toContain("emulator-only project id");
    const bad = await selfhost(["--apply", "everything"]);
    expect(bad.code).toBe(2);
    expect(bad.out).toContain('--apply "everything" is not a step');
  });
});

describe("npm run selfhost --apply", { timeout: SLOW }, () => {
  it("asks before a change: no stops it, yes goes ahead", async () => {
    const no = await selfhost(["--apply", "apis"], "n\n");
    expect(no.code).toBe(1);
    expect(no.out).toContain("It will:");
    expect(no.out).toContain("Go ahead? [y/N]");
    expect(no.out).toContain("Stopped. Nothing else was changed.");
    expect(mutatingCalls(calls())).toEqual([]);

    const yes = await selfhost(["--apply", "apis"], "y\n");
    expect(yes.code).toBe(0);
    expect(new Set(readState().apis as string[])).toEqual(new Set(REQUIRED_APIS.map((a) => a.id)));
  });

  it("with --yes, asks nothing and stops on a missing answer instead", async () => {
    writeState({ firebase: true, webApps: [{ appId: "1:1:web:x", displayName: "YouGrow" }], databases: { "(default)": "nam5" } });
    const r = await selfhost(["--apply", "workspace", "--yes"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("pass --workspace-name (with --yes nothing is asked)");
    expect(r.out).not.toContain("Go ahead?");
    expect(r.out).toContain("only with the user's go-ahead");
  });

  it("passes the workspace step when its organisation fails, printing the repair", async () => {
    writeState({ firebase: true, webApps: [{ appId: "1:1:web:x", displayName: "YouGrow" }], databases: { "(default)": "nam5" }, workspaceOrganisationFails: true });
    const r = await selfhost(["--apply", "workspace", "--yes", "--workspace-name", "Acme", "--workspace-domain", "acme.test"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("ok   workspace ten_acme");
    expect(r.out).toContain("The workspace was created without an organisation.");
    expect(r.out).toContain(`GOOGLE_CLOUD_PROJECT=${PROJECT} npx tsx scripts/backfill-organisations.ts --tenant ten_acme --plan self_hosted`);
    expect(r.out).toContain("--apply --by <label>");
    expect(readState().tenants).toEqual([{ id: "ten_acme", name: "Acme", region: "us" }]);
  });

  it("--apply core --yes takes an empty project through every step, and a second run changes nothing", async () => {
    writeState({ googleSignIn: true });
    const first = await selfhost(["--apply", "core", "--yes", ...coreAnswers()]);
    // Everything but the last check: the fake backend never answers /api/health.
    expect(first.code).toBe(1);
    expect(first.out).toContain("Step 13 of 13 (rollout)");
    expect(first.out).toContain("/api/health doesn't answer yet");

    const s = readState() as State & {
      apis: string[];
      firebase: boolean;
      webApps: unknown[];
      databases: Record<string, string>;
      indexesDeployed: boolean;
      buckets: string[];
      secrets: string[];
      tenants: unknown[];
      backends: unknown[];
      granted: string[];
      kmsKey: boolean;
      authorizedDomains: string[];
      jobs: { name: string; uri: string }[];
      lastDeployConfig: { apphosting: { backendId: string }[] };
      deployConfigs: { firestore?: { database: string }[] }[];
    };
    expect(new Set(s.apis)).toEqual(new Set(REQUIRED_APIS.map((a) => a.id)));
    expect(s.firebase).toBe(true);
    expect(s.webApps).toHaveLength(1);
    expect(s.databases).toEqual({ "(default)": "nam5" });
    expect(s.indexesDeployed).toBe(true);
    expect(s.buckets).toEqual([`gs://${PROJECT}-yougrow-assets`]);
    expect(new Set(s.secrets)).toEqual(new Set([...CORE_SECRETS.map((x) => x.name), "firebase-web-api-key"]));
    expect(s.tenants).toEqual([{ id: "ten_acme", name: "Acme", region: "us" }]);
    expect(s.backends).toEqual([{ id: PROJECT, region: "us-central1", environment: "live" }]);
    expect(new Set(s.granted)).toEqual(new Set(s.secrets));
    expect(s.kmsKey).toBe(true);
    expect(s.authorizedDomains).toContain(`127.0.0.1:${port}`);
    expect(s.jobs.map((j) => j.name).sort()).toEqual(["distribute-scheduled-worker", "email-delivery-worker", "lifecycle-tick"]);
    for (const j of s.jobs) expect(j.uri.startsWith(`${appUrl()}/api/admin/`)).toBe(true);
    // The last deploy was the local-source rollout; Firestore went to (default) only.
    expect(s.lastDeployConfig.apphosting[0]?.backendId).toBe(PROJECT);
    expect(existsSync(join(dir, "repo", "firebase.selfhost.json"))).toBe(false);
    const firestoreDeploy = s.deployConfigs.find((c) => c.firestore);
    expect(firestoreDeploy?.firestore?.map((d) => d.database)).toEqual(["(default)"]);

    const before = calls().length;
    const second = await selfhost(["--apply", "core", "--yes", ...coreAnswers()]);
    expect(second.out).toContain("Step 2 of 13 (apis): done already.");
    expect(second.out).toContain("Step 12 of 13 (scheduler): done already.");
    expect(mutatingCalls(calls().slice(before))).toEqual([]);

    // No secret value, web key or worker secret is ever printed.
    const printed = `${first.out}\n${second.out}`;
    const values = [...secretValues(), WEB_API_KEY, "fake-secret-value-of"];
    expect(values.length).toBeGreaterThan(CORE_SECRETS.length);
    for (const v of values) expect(printed).not.toContain(v);
  });

  it("on a copy set up before a core secret was added, makes it and gives the backend access to it", async () => {
    const before = CORE_SECRETS.map((x) => x.name).filter((n) => n !== "connectors-vault-key");
    writeState({
      apis: REQUIRED_APIS.map((a) => a.id),
      firebase: true,
      webApps: [{ appId: "1:1:web:x", displayName: "YouGrow" }],
      databases: { "(default)": "nam5" },
      secrets: [...before, "firebase-web-api-key"],
      granted: [...before, "firebase-web-api-key"],
      backends: [{ id: PROJECT, region: "us-central1", environment: "live" }],
    });
    const stateOf = async (id: string) =>
      (JSON.parse((await selfhost(["--json", "--app-url", appUrl()])).out).steps as { id: string; state: string; detail: string }[]).find((s) => s.id === id)!;
    expect(await stateOf("secrets")).toMatchObject({ state: "todo", detail: expect.stringContaining("connectors-vault-key") });
    expect((await stateOf("backend")).state).toBe("done");

    expect((await selfhost(["--apply", "secrets", "--yes"])).code).toBe(0);
    // The secret exists now, but the backend can't read it: a rollout would fail.
    const backend = await stateOf("backend");
    expect(backend).toMatchObject({ state: "todo", detail: expect.stringContaining("can't read 1 of the app's secrets yet: connectors-vault-key") });

    const r = await selfhost(["--apply", "backend", "--yes", "--app-url", appUrl()]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("including 1 added since it was set up: connectors-vault-key");
    expect(readState().granted).toContain("connectors-vault-key");
    expect((await stateOf("backend")).state).toBe("done");
    for (const v of secretValues()) expect(r.out).not.toContain(v);
  });

  it("stops at Google sign-in with the console steps when it isn't turned on", async () => {
    writeState({ backends: [{ id: PROJECT, region: "us-central1", environment: "live" }] });
    const r = await selfhost(["--apply", "signin", "--app-url", appUrl()]);
    expect(r.code).toBe(1);
    expect(r.out).toContain(`https://console.firebase.google.com/project/${PROJECT}/authentication/providers`);
    expect(r.out).toContain(`Add domain: 127.0.0.1:${port}`);
    expect(r.out).toContain(`When that's done, run: npm run selfhost -- --project ${PROJECT} --apply signin`);
  });
});

describe("the env file npm run selfhost writes", { timeout: SLOW }, () => {
  async function setUpToEnvFile() {
    writeState({
      apis: REQUIRED_APIS.map((a) => a.id),
      firebase: true,
      webApps: [{ appId: "1:1:web:x", displayName: "YouGrow" }],
      databases: { "(default)": "nam5" },
      tenants: [{ id: "ten_acme", name: "Acme", region: "us" }],
      backends: [{ id: PROJECT, region: "us-central1", environment: "live" }],
    });
    return selfhost(["--apply", "envfile", "--yes", ...coreAnswers()]);
  }

  it("holds the project, the admin, the workspace, the address, secrets by name and the switches", async () => {
    const r = await setUpToEnvFile();
    expect(r.code).toBe(0);
    const text = readFileSync(join(dir, "repo", "apphosting.live.yaml"), "utf8");
    const env = entryMap(text);
    expect(env.get("GOOGLE_CLOUD_PROJECT")?.value).toBe(PROJECT);
    expect(env.get("NEXT_PUBLIC_FIREBASE_PROJECT_ID")?.availability).toEqual(["BUILD", "RUNTIME"]);
    expect(env.get("ADMIN_ALLOWED_EMAILS")?.value).toBe("owner@example.com");
    expect(env.get("ADMIN_BOOTSTRAP_TENANT_ID")?.value).toBe("ten_acme");
    expect(env.get("EMAIL_DEFAULT_PRIVACY_URL")?.value).toBe("https://example.com/privacy");
    expect(env.get("CONNECT_ISSUER")?.value).toBe(appUrl());
    expect(env.get("NEXT_PUBLIC_FIREBASE_API_KEY")?.secret).toBe("firebase-web-api-key");
    for (const s of CORE_SECRETS) expect(env.get(s.env)?.secret).toBe(s.name);
    expect(env.has("LIFECYCLE_MODE_CEILING")).toBe(false); // unset: product journeys stay in test mode

    // Every switch but the kept-off ones is on through the one SWITCHES_ON list (ADR-0047), none
    // with an entry of its own, so the file stays far under App Hosting's 50 KB config cap.
    const switches = switchNames(readFileSync(join(REPO, "src/lib/switches/switches.json"), "utf8"));
    expect(env.get("SWITCHES_ON")?.availability).toEqual(["BUILD", "RUNTIME"]);
    expect(text).toMatch(/- variable: SWITCHES_ON\n {4}value: >-\n {6}[A-Z]/);
    for (const name of switches.filter((n) => !(n in KEPT_OFF))) {
      expect(switchOnIn(env, name), name).toBe(true);
      expect(env.has(name), name).toBe(false);
    }
    for (const name of Object.keys(KEPT_OFF)) {
      expect(env.has(name), name).toBe(false);
      expect(switchOnIn(env, name), name).toBe(false);
    }
    expect(text).toContain("SITE_HOME_ENABLED: YouGrow's own marketing homepage");
    expect(text).not.toMatch(/[\u2013\u2014]/);
  });

  it("keeps the owner's edits on a re-run and only adds what is missing", async () => {
    await setUpToEnvFile();
    const file = join(dir, "repo", "apphosting.live.yaml");
    const edited = readFileSync(file, "utf8")
      .replace('value: "owner@example.com"', 'value: "someone@example.com"')
      .replace(/\n {6}BRAND_MAP_ENABLED\n/, "\n");
    writeFileSync(file, edited);
    expect(switchOnIn(entryMap(edited), "BRAND_MAP_ENABLED")).toBe(false);

    const plan = JSON.parse((await selfhost(["--json", "--app-url", appUrl()])).out);
    expect(plan.steps.find((s: { id: string }) => s.id === "envfile").state).toBe("todo");

    const r = await selfhost(["--apply", "envfile", "--yes", "--app-url", appUrl()]);
    expect(r.code).toBe(0);
    const env = entryMap(readFileSync(file, "utf8"));
    expect(env.get("ADMIN_ALLOWED_EMAILS")?.value).toBe("someone@example.com");
    expect(switchOnIn(env, "BRAND_MAP_ENABLED")).toBe(true);
    expect(env.has("BRAND_MAP_ENABLED")).toBe(false);
    // Added to the list once, and the list keeps the rest in their order.
    expect(parseSwitchList(env.get("SWITCHES_ON")?.value).names.filter((n) => n === "BRAND_MAP_ENABLED")).toHaveLength(1);
  });
});

/** A copy with every core step done up to its settings file, ready for an add-on. */
async function readyForAddons() {
  writeState({
    apis: REQUIRED_APIS.map((a) => a.id),
    firebase: true,
    webApps: [{ appId: "1:1:web:x", displayName: "YouGrow" }],
    databases: { "(default)": "nam5" },
    tenants: [{ id: "ten_acme", name: "Acme", region: "us" }],
    backends: [{ id: PROJECT, region: "us-central1", environment: "live" }],
  });
  const r = await selfhost(["--apply", "envfile", "--yes", ...coreAnswers()]);
  expect(r.code).toBe(0);
}

/** Give the copy an email provider, as addon:email would: password sign-in needs one for its codes. */
function withEmailProvider() {
  const file = join(dir, "repo", "apphosting.live.yaml");
  writeFileSync(file, `${readFileSync(file, "utf8").replace(/\n?$/, "\n")}  - variable: MANDRILL_API_KEY\n    secret: mandrill-api-key\n    availability:\n      - RUNTIME\n`);
}

/** Identity Toolkit's config as addon:password leaves it, less the reset link. */
const READY_CONFIG = {
  signIn: { email: { enabled: true, passwordRequired: true }, allowDuplicateEmails: false },
  emailPrivacyConfig: { enableImprovedEmailPrivacy: true },
  passwordPolicyConfig: { passwordPolicyEnforcementState: "ENFORCE", passwordPolicyVersions: [{ customStrengthOptions: { minPasswordLength: 12 } }], forceUpgradeOnSignin: false },
  recaptchaConfig: { emailPasswordEnforcementState: "AUDIT" },
  monitoring: { requestLogging: { enabled: true } },
};

const ACCOUNT_RULES = "signIn.email.passwordRequired,emailPrivacyConfig.enableImprovedEmailPrivacy";

describe("npm run selfhost: addon:password", { timeout: SLOW }, () => {
  const password = (extra: string[] = []) => selfhost(["--apply", "addon:password", "--yes", "--app-url", appUrl(), ...extra]);
  const envFile = () => entryMap(readFileSync(join(dir, "repo", "apphosting.live.yaml"), "utf8"));

  it("in the plan, says what differs on a copy with Google sign-in only, and changes nothing", async () => {
    await readyForAddons();
    const before = calls().length;
    const plan = JSON.parse((await selfhost(["--json", "--app-url", appUrl()])).out);
    const addon = plan.addons.find((a: { id: string }) => a.id === "addon:password");
    expect(addon).toMatchObject({ title: "Turn on email and password sign-in", state: "todo" });
    for (const part of [
      "the Email/Password provider is off",
      "email enumeration protection is off",
      "the password policy isn't enforced",
      "reCAPTCHA bot protection for passwords is off",
      "no log metric yougrow_auth_signups",
      "no log metric yougrow_auth_codes_locked",
      'no alert "YouGrow: accounts removed at sign-in"',
      'no alert "YouGrow: sign-in codes locked"',
      "PASSWORD_SIGNIN_ENABLED is off",
      "no email provider yet (addon:email)",
      `password reset links open Firebase's own page, not ${appUrl()}/auth/reset`,
    ]) {
      expect(addon.detail).toContain(part);
    }
    expect((readState() as FakeCloudState).patches ?? []).toEqual([]);
    expect(mutatingCalls(calls().slice(before))).toEqual([]);
  });

  it("the command the troubleshooting row names really says the switch and the email provider are missing", async () => {
    await readyForAddons();
    const row = readFileSync(new URL("../../docs/self-host.md", import.meta.url), "utf8")
      .split("\n")
      .find((line) => line.startsWith("| The sign-in page has no email and password fields |"));
    const named = /`npm run selfhost -- --project <id>([^`]*)`/.exec(row ?? "");
    expect(named, "the row names an npm run selfhost command").not.toBeNull();
    const args = named![1]!.trim().split(/\s+/).filter(Boolean);
    const r = await selfhost([...args, "--app-url", appUrl()]);
    expect(r.out).toContain("PASSWORD_SIGNIN_ENABLED is off");
    expect(r.out).toContain("no email provider yet (addon:email)");
  });

  it("leaves the switch off without an email provider, though Identity Platform and the alerts are set", async () => {
    await readyForAddons();
    const r = await password();
    expect(r.code).toBe(0);
    expect(r.out).toContain("ok   read back: Email/Password on, 12 characters or more");
    expect(r.out).toContain("PASSWORD_SIGNIN_ENABLED stays off: password sign-in");
    expect(r.out).toContain(`--apply addon:email`);
    expect(r.out).toContain("Leave PASSWORD_SIGNIN_ENABLED off in apphosting.live.yaml: no email provider yet (addon:email)");
    expect(r.out).not.toContain("Turn on PASSWORD_SIGNIN_ENABLED");
    expect(switchOnIn(envFile(), "PASSWORD_SIGNIN_ENABLED")).toBe(false);
    expect(r.out).not.toContain("Done: Email/Password on");
    expect(r.out).not.toMatch(/[–—]/);
  });

  it("sets every protection first, the provider last and alone, reads it back, makes the alerts and turns the switch on", async () => {
    await readyForAddons();
    withEmailProvider();
    const r = await password();
    expect(r.code).toBe(0);
    expect(r.out).toContain("It will:");
    expect(r.out).toContain("The Email/Password provider goes on last, after every protection above");
    expect(r.out).toContain("Turn on PASSWORD_SIGNIN_ENABLED in apphosting.live.yaml");
    const s = readState() as FakeCloudState & { apis: string[] };
    expect(s.patches).toEqual([
      ACCOUNT_RULES,
      "passwordPolicyConfig",
      "recaptchaConfig.emailPasswordEnforcementState",
      "monitoring.requestLogging.enabled",
      "notification.sendEmail.callbackUri",
      "signIn.email.enabled",
    ]);
    expect(s.identityConfig).toEqual({ ...READY_CONFIG, signIn: { email: { enabled: true, passwordRequired: true } }, notification: { sendEmail: { callbackUri: `${appUrl()}/auth/reset` } } });
    expect(r.out).toContain("ok   read back: Email/Password on, 12 characters or more");
    for (const api of ["recaptchaenterprise.googleapis.com", "logging.googleapis.com", "monitoring.googleapis.com"]) expect(s.apis).toContain(api);

    // Three log metrics and three alerts, each naming its resource type, emailing the first admin.
    expect(Object.keys(s.logMetrics ?? {}).sort()).toEqual(["yougrow_auth_accounts_removed", "yougrow_auth_codes_locked", "yougrow_auth_signups"]);
    expect(s.logMetrics?.yougrow_auth_signups?.filter).toContain('resource.type="identitytoolkit_project"');
    expect(s.logMetrics?.yougrow_auth_accounts_removed?.filter).toBe('resource.type="cloud_run_revision" AND jsonPayload.event="auth_account_removed"');
    expect(s.logMetrics?.yougrow_auth_codes_locked?.filter).toBe('resource.type="cloud_run_revision" AND jsonPayload.event="auth_code_locked"');
    expect(s.notificationChannels).toEqual([expect.objectContaining({ type: "email", labels: { email_address: "owner@example.com" } })]);
    const channel = (s.notificationChannels?.[0] as { name: string }).name;
    const policies = s.alertPolicies as { displayName: string; notificationChannels: string[]; conditions: { conditionThreshold: { filter: string; duration: string; evaluationMissingData: string } }[] }[];
    expect(policies.map((p) => p.displayName)).toEqual(["YouGrow: many password sign-ups", "YouGrow: accounts removed at sign-in", "YouGrow: sign-in codes locked"]);
    for (const p of policies) {
      expect(p.notificationChannels).toEqual([channel]);
      const t = p.conditions[0]!.conditionThreshold;
      expect(t.filter).toMatch(/^metric\.type="logging\.googleapis\.com\/user\/yougrow_auth_\w+" AND resource\.type="\w+"$/);
      expect(t.evaluationMissingData).toBe("EVALUATION_MISSING_DATA_INACTIVE");
      expect(t.duration).not.toBe("0s");
    }

    expect(switchOnIn(envFile(), "PASSWORD_SIGNIN_ENABLED")).toBe(true);
    expect(switchOnIn(envFile(), "PASSWORD_CLEANUP_DELETE_ENABLED")).toBe(false);
    expect(r.out).not.toContain("PASSWORD_SIGNIN_ENABLED stays off");
    expect(r.out).toContain("reCAPTCHA starts in audit mode");
    expect(r.out).toContain("Done: Email/Password on, 12 characters or more, reCAPTCHA in audit mode, alerts set");
    expect(r.out).not.toMatch(/[–—]/);

    // reCAPTCHA's keys need Identity Platform's service agent, with its role, before the config.
    const agent = "service-123456789012@gcp-sa-identitytoolkit.iam.gserviceaccount.com";
    expect(r.out).toContain("Make Identity Platform's service agent and give it roles/identitytoolkit.serviceAgent");
    expect(s.serviceIdentities).toEqual(["identitytoolkit.googleapis.com"]);
    // The codes' TTL clean-up, for copies set up before these collections existed.
    for (const group of ["email_codes", "email_code_guards", "email_confirm_links"]) {
      expect(calls()).toContainEqual({
        tool: "gcloud",
        args: ["firestore", "fields", "ttls", "update", "ttl", `--collection-group=${group}`, "--enable-ttl", "--database=(default)", `--project=${PROJECT}`, "--async"],
      });
    }
    expect(calls()).toContainEqual({
      tool: "gcloud",
      args: ["projects", "add-iam-policy-binding", PROJECT, `--member=serviceAccount:${agent}`, "--role=roles/identitytoolkit.serviceAgent", "--condition=None"],
    });
    expect(r.out.indexOf(`ok   roles/identitytoolkit.serviceAgent for ${agent}`)).toBeLessThan(r.out.indexOf("reCAPTCHA bot protection (recaptchaConfig"));

    // A second run finds it done and sends nothing again.
    const again = await password();
    expect(again.code).toBe(0);
    expect(again.out).toContain("set up already");
    const after = readState() as FakeCloudState;
    expect(after.patches).toHaveLength(6);
    expect(after.alertPolicies).toHaveLength(3);
    expect(after.notificationChannels).toHaveLength(1);
    expect(again.out).toContain('alert "YouGrow: many password sign-ups" (already there, left as it is)');
  });

  it("makes no email channel on a later run when the alerts are there, even for a new first admin", async () => {
    await readyForAddons();
    expect((await password()).code).toBe(0);
    const yaml = join(dir, "repo", "apphosting.live.yaml");
    writeFileSync(yaml, readFileSync(yaml, "utf8").replace('value: "owner@example.com"', 'value: "new.owner@example.com"'));
    const again = await password();
    expect(again.code).toBe(0);
    expect(again.out).toContain("the alerts are already there and keep their recipients");
    expect(again.out).not.toContain("new.owner@example.com");
    const s = readState() as FakeCloudState;
    expect(s.notificationChannels).toHaveLength(1);
    expect(s.notificationChannels?.[0]).toMatchObject({ labels: { email_address: "owner@example.com" } });
  });

  it("gives a copy that has the two older alerts only the locked codes alert, and leaves the others' recipients", async () => {
    await readyForAddons();
    withEmailProvider();
    expect((await password()).code).toBe(0);
    // As a copy set up before the third alert left it, with its owner's own recipient on the two.
    const set = readState() as FakeCloudState;
    const { yougrow_auth_codes_locked: _locked, ...older } = set.logMetrics ?? {};
    const theirs = { type: "email", displayName: "Security team", labels: { email_address: "security@example.com" }, name: `projects/${PROJECT}/notificationChannels/9` };
    const kept = (set.alertPolicies ?? [])
      .filter((p) => p.displayName !== "YouGrow: sign-in codes locked")
      .map((p) => ({ ...p, notificationChannels: [theirs.name] }));
    writeState({ logMetrics: older, alertPolicies: kept, notificationChannels: [theirs], patches: [] });

    const plan = JSON.parse((await selfhost(["--json", "--app-url", appUrl()])).out);
    const addon = plan.addons.find((a: { id: string }) => a.id === "addon:password");
    expect(addon.state).toBe("todo");
    expect(addon.detail).toBe('no log metric yougrow_auth_codes_locked; no alert "YouGrow: sign-in codes locked".');

    const again = await password();
    expect(again.code).toBe(0);
    expect(again.out).toContain("ok   log metric yougrow_auth_signups (already there)");
    expect(again.out).toContain("ok   log metric yougrow_auth_codes_locked");
    expect(again.out).toContain('alert "YouGrow: accounts removed at sign-in" (already there, left as it is)');
    expect(again.out).toContain('ok   alert "YouGrow: sign-in codes locked"');
    const s = readState() as FakeCloudState;
    expect(s.patches).toEqual([]);
    expect(s.logMetrics?.yougrow_auth_codes_locked?.filter).toBe('resource.type="cloud_run_revision" AND jsonPayload.event="auth_code_locked"');
    // The two older alerts keep their owner's recipient; only the new one gets the first admin.
    const policies = s.alertPolicies as { displayName: string; notificationChannels: string[] }[];
    expect(policies.slice(0, 2)).toEqual(kept);
    const owner = (s.notificationChannels ?? []).find((c) => (c as { labels: { email_address: string } }).labels.email_address === "owner@example.com") as { name: string };
    expect(owner).toBeDefined();
    expect(policies[2]).toMatchObject({ displayName: "YouGrow: sign-in codes locked", notificationChannels: [owner.name] });
    expect(s.notificationChannels).toHaveLength(2);

    // Done now, and a third run makes nothing.
    const third = await password();
    expect(third.out).toContain("set up already");
    expect((readState() as FakeCloudState).alertPolicies).toHaveLength(3);
    expect((readState() as FakeCloudState).notificationChannels).toHaveLength(2);
  });

  it("emails the alerts to --alert-email when given, instead of the first admin", async () => {
    await readyForAddons();
    expect((await password(["--alert-email", "alerts@example.com"])).code).toBe(0);
    const s = readState() as FakeCloudState;
    expect(s.notificationChannels).toEqual([expect.objectContaining({ type: "email", labels: { email_address: "alerts@example.com" } })]);
  });

  it("refuses an --alert-email that isn't an address, before changing anything", async () => {
    await readyForAddons();
    const r = await password(["--alert-email", "not-an-address"]);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("--alert-email must be an email address");
    expect((readState() as FakeCloudState).patches ?? []).toEqual([]);
  });

  it("changes only what differs, and keeps a stricter project's settings it doesn't own", async () => {
    await readyForAddons();
    withEmailProvider();
    writeState({
      identityConfig: {
        ...READY_CONFIG,
        signIn: { email: { enabled: true, passwordRequired: true }, allowDuplicateEmails: true },
        passwordPolicyConfig: {
          passwordPolicyEnforcementState: "ENFORCE",
          passwordPolicyVersions: [{ customStrengthOptions: { minPasswordLength: 8, maxPasswordLength: 64, containsUppercaseCharacter: true } }],
        },
        recaptchaConfig: { emailPasswordEnforcementState: "ENFORCE" },
        notification: { sendEmail: { callbackUri: `${appUrl()}/auth/reset` } },
      },
    });
    const r = await password();
    expect(r.code).toBe(0);
    const s = readState() as FakeCloudState;
    expect(s.patches).toEqual(["signIn.allowDuplicateEmails", "passwordPolicyConfig"]);
    expect(getPath(s.identityConfig, "passwordPolicyConfig.passwordPolicyVersions")).toEqual([{ customStrengthOptions: { minPasswordLength: 12, maxPasswordLength: 64 } }]);
    expect(getPath(s.identityConfig, "recaptchaConfig.emailPasswordEnforcementState")).toBe("ENFORCE");
    expect(r.out).toContain("reCAPTCHA enforced");
  });

  it("only warns when the project refuses the reset link's address, and still turns the provider on", async () => {
    await readyForAddons();
    writeState({ refuseMasks: ["notification"] });
    const r = await password();
    expect(r.code).toBe(0);
    expect(r.out).toContain("warn reset link address (notification.sendEmail.callbackUri)");
    expect(r.out).toContain("Warning: Identity Platform refused the reset link's address. Set it by hand");
    expect(r.out).toContain(`Customize action URL: ${appUrl()}/auth/reset`);
    const s = readState() as FakeCloudState;
    expect(s.patches?.at(-1)).toBe("signIn.email.enabled");
    expect(getPath(s.identityConfig, "signIn.email.enabled")).toBe(true);
    expect(r.out).toContain("Also: password reset links open Firebase's own page");
  });

  it("stops at a refused protection, before the provider, and leaves the switch off", async () => {
    await readyForAddons();
    writeState({ refuseMasks: ["passwordPolicyConfig"] });
    const r = await password();
    expect(r.code).toBe(1);
    expect(r.out).toContain("fail password policy (passwordPolicyConfig)");
    expect(r.out).toContain(
      "Nothing after it was sent (reCAPTCHA bot protection, request logging, reset link address, Email/Password provider), so the Email/Password provider stays as it was.",
    );
    const s = readState() as FakeCloudState;
    expect(s.patches).toEqual([ACCOUNT_RULES, "passwordPolicyConfig"]);
    expect(getPath(s.identityConfig, "signIn.email.enabled")).toBeUndefined();
    expect(s.alertPolicies ?? []).toEqual([]);
    expect(switchOnIn(envFile(), "PASSWORD_SIGNIN_ENABLED")).toBe(false);
  });

  it("leaves the switch off when the alerts can't be made, and says to run it again", async () => {
    await readyForAddons();
    writeState({ monitoringOff: true });
    const r = await password();
    expect(r.code).toBe(1);
    expect(r.out).toContain("Making the sign-in alerts failed (see above). Identity Platform is set; run this add-on again to finish the alerts.");
    expect(r.out).toContain("PASSWORD_SIGNIN_ENABLED is still off in apphosting.live.yaml.");
    expect(getPath((readState() as FakeCloudState).identityConfig, "signIn.email.enabled")).toBe(true);
    expect(switchOnIn(envFile(), "PASSWORD_SIGNIN_ENABLED")).toBe(false);
  });

  it("on a copy with password sign-in on, says the switch stayed on when only a newer alert fails", async () => {
    await readyForAddons();
    withEmailProvider();
    expect((await password()).code).toBe(0);
    expect(switchOnIn(envFile(), "PASSWORD_SIGNIN_ENABLED")).toBe(true);
    // As a copy set up before the third alert, whose Monitoring then refuses the new one.
    const set = readState() as FakeCloudState;
    const { yougrow_auth_codes_locked: _locked, ...older } = set.logMetrics ?? {};
    const kept = (set.alertPolicies ?? []).filter((p) => p.displayName !== "YouGrow: sign-in codes locked");
    writeState({ logMetrics: older, alertPolicies: kept, patches: [], monitoringOff: true });
    const r = await password();
    expect(r.code).toBe(1);
    expect(r.out).toContain("Making the sign-in alerts failed (see above).");
    expect(r.out).toContain("PASSWORD_SIGNIN_ENABLED is still on in apphosting.live.yaml, as it was: only the alerts are unfinished.");
    expect(r.out).not.toContain("is still off");
    expect(switchOnIn(envFile(), "PASSWORD_SIGNIN_ENABLED")).toBe(true);
  });

  it("on a copy with password sign-in on but no email provider, says the switch is on, not that it stays off", async () => {
    await readyForAddons();
    // The switch on by hand, or a provider removed since: the doctor flags it, and a re-run adds the newer alert.
    const file = join(dir, "repo", "apphosting.live.yaml");
    writeFileSync(file, `${readFileSync(file, "utf8").replace(/\n?$/, "\n")}  - variable: PASSWORD_SIGNIN_ENABLED\n    value: "true"\n    availability:\n      - RUNTIME\n`);
    const r = await password();
    expect(r.code).toBe(0);
    expect(r.out).toContain("ok   read back: Email/Password on, 12 characters or more");
    expect(r.out).toContain("PASSWORD_SIGNIN_ENABLED is on in apphosting.live.yaml,");
    expect(r.out).toContain("nobody gets a confirmation code until there is an email provider");
    expect(r.out).toContain("--apply addon:email");
    expect(r.out).not.toContain("stays off");
    expect(r.out).not.toContain("Turn on PASSWORD_SIGNIN_ENABLED");
    expect(r.out).not.toContain("Leave PASSWORD_SIGNIN_ENABLED off");
    expect(r.out).not.toMatch(/[–—]/);
    expect(switchOnIn(envFile(), "PASSWORD_SIGNIN_ENABLED")).toBe(true);
  });

  it("when the backend list fails, says why and the two ways on, not that there is no backend", async () => {
    await readyForAddons();
    const lapsed = "Authentication Error: Your credentials are no longer valid. Please run firebase login --reauth";
    writeState({ backendListError: lapsed });
    const r = await selfhost(["--apply", "addon:password", "--yes", "--upgrade-identity-platform", "--alert-email", "ops@example.com"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain(`Can't list App Hosting backends, so the app's address isn't known: ${lapsed}`);
    expect(r.out).toContain(
      `Either pass the app's https address: npm run selfhost -- --project ${PROJECT} --apply addon:password --app-url https://<your-app-host> --upgrade-identity-platform --alert-email ops@example.com`,
    );
    expect(r.out).toContain(`When that's done, run: npm run selfhost -- --project ${PROJECT} --apply addon:password --upgrade-identity-platform --alert-email ops@example.com`);
    expect(r.out).toContain("Or sign the Firebase CLI in again (firebase login --reauth) and run this again.");
    expect(r.out).not.toContain("No backend yet");
    expect((readState() as FakeCloudState).patches ?? []).toEqual([]);

    // The checks that need the address say they can't tell, rather than waiting for a backend.
    const plan = JSON.parse((await selfhost(["--json"])).out);
    for (const id of ["backend", "signin", "scheduler", "rollout"]) {
      const step = plan.steps.find((x: { id: string }) => x.id === id);
      expect(step, id).toMatchObject({ state: "unknown", next: "firebase login --reauth" });
      expect(step.detail, id).toContain("Can't list App Hosting backends");
    }
    // The printed plan names the same command on every row, never plain `firebase login`.
    const text = (await selfhost([])).out;
    expect(text.match(/run: firebase login --reauth/g)).toHaveLength(4);
    expect(text).not.toMatch(/firebase login(?! --reauth)/);
    // The backend step stops with the reason, without offering to create a backend that may be there.
    const backendRun = await selfhost(["--apply", "backend"]);
    expect(backendRun.code).toBe(1);
    expect(backendRun.out).toContain(`Can't list App Hosting backends: ${lapsed}`);
    expect(backendRun.out).toContain("Sign the Firebase CLI in again (firebase login --reauth) and run this again.");
    expect(backendRun.out).not.toContain(`Create the App Hosting backend "${PROJECT}"`);
    expect(backendRun.out).not.toContain("It will:");
    expect(backendRun.out).not.toContain("Go ahead?");
    expect(calls().some((c) => c.tool === "firebase" && c.args[0] === "apphosting:backends:create")).toBe(false);
    // The rollout needs the backend itself, so it stops too, without deploying anything.
    const rollout = await selfhost(["--apply", "rollout", "--yes"]);
    expect(rollout.code).toBe(1);
    expect(rollout.out).not.toContain("It will:");
    expect(rollout.out).toContain(`Can't list App Hosting backends: ${lapsed}`);
    expect(rollout.out).not.toContain("No backend yet");
    expect(calls().some((c) => c.tool === "firebase" && c.args[0] === "deploy")).toBe(false);

    // With --app-url the add-on goes ahead.
    expect((await password()).code).toBe(0);
  });

  it("says there is no backend yet when the list works and has none", async () => {
    await readyForAddons();
    writeState({ backends: [] });
    const r = await selfhost(["--apply", "addon:password", "--yes"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain(`No backend yet, so the reset link's address isn't known. Run: npm run selfhost -- --project ${PROJECT} --apply backend`);
    expect(r.out).not.toContain("Can't list App Hosting backends");
  });

  it("tries the service agent's role again when IAM doesn't know the new agent yet", async () => {
    await readyForAddons();
    withEmailProvider();
    writeState({ iamGrantFailures: { "roles/identitytoolkit.serviceAgent": 2 } });
    const r = await password();
    expect(r.code).toBe(0);
    const agent = "service-123456789012@gcp-sa-identitytoolkit.iam.gserviceaccount.com";
    // gcloud's own cause line, not its hint about linting conditions printed first.
    expect(r.out).toContain(`wait roles/identitytoolkit.serviceAgent for ${agent}: INVALID_ARGUMENT: Service account ${agent} does not exist.; trying again in 0s`);
    expect(r.out).not.toContain("lint-condition");
    expect(r.out).toContain(`ok   roles/identitytoolkit.serviceAgent for ${agent}`);
    const s = readState() as FakeCloudState;
    expect((s.iamGrants ?? []).filter((g) => g.role === "roles/identitytoolkit.serviceAgent").map((g) => g.ok)).toEqual([false, false, true]);
    expect(getPath(s.identityConfig, "signIn.email.enabled")).toBe(true);
  });

  it("stops after the last try when IAM keeps refusing the role, before Identity Platform is touched", async () => {
    await readyForAddons();
    withEmailProvider();
    // Even with the upgrade asked for: the upgrade comes after the agent, so nothing is upgraded.
    writeState({ identityConfig: { subtype: "FIREBASE_AUTH" }, iamGrantFailures: { "roles/identitytoolkit.serviceAgent": 99 } });
    const r = await password(["--upgrade-identity-platform"]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/fail roles\/identitytoolkit\.serviceAgent for \S+ \(tried 4 times\): INVALID_ARGUMENT: Service account \S+ does not exist\./);
    expect(r.out).toContain("IAM doesn't know the new service agent yet. Run this add-on again in a minute.");
    expect(r.out).not.toContain("lint-condition");
    expect(r.out).toContain("Nothing in Identity Platform was changed.");
    const s = readState() as FakeCloudState;
    expect((s.iamGrants ?? []).filter((g) => g.role === "roles/identitytoolkit.serviceAgent")).toHaveLength(4);
    expect(s.patches ?? []).toEqual([]);
    expect(s.identityConfig).toEqual({ subtype: "FIREBASE_AUTH" });
    expect(switchOnIn(envFile(), "PASSWORD_SIGNIN_ENABLED")).toBe(false);
  });

  it("on plain Firebase Authentication, turns on everything but request logging and the sign-ups alert, and says how to add them", async () => {
    await readyForAddons();
    withEmailProvider();
    writeState({ identityConfig: { subtype: "FIREBASE_AUTH" } });
    const r = await password();
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      "Leave out request logging and the many password sign-ups alert: this project is on Firebase Authentication without the Identity Platform upgrade (add --upgrade-identity-platform to opt in)",
    );
    expect(r.out).not.toContain("Upgrade to Firebase Authentication with Identity Platform");
    const s = readState() as FakeCloudState;
    expect(s.patches).toEqual([ACCOUNT_RULES, "passwordPolicyConfig", "recaptchaConfig.emailPasswordEnforcementState", "notification.sendEmail.callbackUri", "signIn.email.enabled"]);
    expect(s.identityConfig?.subtype).toBe("FIREBASE_AUTH");
    expect(getPath(s.identityConfig, "signIn.email.enabled")).toBe(true);
    expect(getPath(s.identityConfig, "monitoring")).toBeUndefined();
    expect(Object.keys(s.logMetrics ?? {}).sort()).toEqual(["yougrow_auth_accounts_removed", "yougrow_auth_codes_locked"]);
    expect((s.alertPolicies ?? []).map((p) => p.displayName)).toEqual(["YouGrow: accounts removed at sign-in", "YouGrow: sign-in codes locked"]);
    expect(switchOnIn(envFile(), "PASSWORD_SIGNIN_ENABLED")).toBe(true);
    // The closing lines say what was left out and the command that adds it.
    expect(r.out).toContain('Left out: request logging and the "YouGrow: many password sign-ups" alert.');
    expect(r.out).toContain(`To add them later: npm run selfhost -- --project ${PROJECT} --apply addon:password --upgrade-identity-platform`);
    // check() calls it done, with the note.
    expect(r.out).toContain("Done: Email/Password on, 12 characters or more, reCAPTCHA in audit mode, alerts set");
    expect(r.out).toContain("request logging and the many password sign-ups alert need the Identity Platform upgrade");
    expect(r.out).not.toMatch(/[–—]/);
    const plan = JSON.parse((await selfhost(["--json", "--app-url", appUrl()])).out);
    const addon = plan.addons.find((a: { id: string }) => a.id === "addon:password");
    expect(addon.state).toBe("done");
    expect(addon.detail).toContain("(run addon:password with --upgrade-identity-platform to opt in)");
  });

  it("with --upgrade-identity-platform on plain Firebase Authentication, upgrades first, then turns on everything", async () => {
    await readyForAddons();
    withEmailProvider();
    writeState({ identityConfig: { subtype: "FIREBASE_AUTH" } });
    // The plan with the flag counts the upgrade as to do.
    const plan = JSON.parse((await selfhost(["--json", "--app-url", appUrl(), "--upgrade-identity-platform"])).out);
    const addon = plan.addons.find((a: { id: string }) => a.id === "addon:password");
    expect(addon.detail).toContain("the project is on Firebase Authentication without the Identity Platform upgrade");
    expect(addon.detail).toContain("Identity Platform's request logging is off");
    expect((readState() as FakeCloudState).patches ?? []).toEqual([]);

    const r = await password(["--upgrade-identity-platform"]);
    expect(r.code).toBe(0);
    const firstChange = r.out.split("It will:\n")[1]!.split("\n")[0];
    expect(firstChange).toContain("- Upgrade to Firebase Authentication with Identity Platform: free up to 50,000 monthly active users, can't be undone");
    expect(r.out).toContain("ok   read back: the project is on Identity Platform");
    const s = readState() as FakeCloudState;
    expect(s.patches).toEqual([
      "identityPlatform:initializeAuth",
      ACCOUNT_RULES,
      "passwordPolicyConfig",
      "recaptchaConfig.emailPasswordEnforcementState",
      "monitoring.requestLogging.enabled",
      "notification.sendEmail.callbackUri",
      "signIn.email.enabled",
    ]);
    expect(s.identityConfig?.subtype).toBe("IDENTITY_PLATFORM");
    expect(getPath(s.identityConfig, "monitoring.requestLogging.enabled")).toBe(true);
    expect((s.alertPolicies ?? []).map((p) => p.displayName)).toEqual(["YouGrow: many password sign-ups", "YouGrow: accounts removed at sign-in", "YouGrow: sign-in codes locked"]);
    expect(r.out).not.toContain("Left out:");
    expect(r.out).toContain("Done: Email/Password on, 12 characters or more, reCAPTCHA in audit mode, alerts set");

    // Again with the flag: the project is upgraded, so nothing more is sent.
    const again = await password(["--upgrade-identity-platform"]);
    expect(again.out).toContain("set up already");
    expect((readState() as FakeCloudState).patches).toHaveLength(7);
  });

  it("stops before any setting when the upgrade is refused", async () => {
    await readyForAddons();
    withEmailProvider();
    writeState({ identityConfig: { subtype: "FIREBASE_AUTH" }, refuseUpgrade: true });
    const r = await password(["--upgrade-identity-platform"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("fail upgrade to Firebase Authentication with Identity Platform: BILLING_NOT_ENABLED");
    expect(r.out).toContain("The upgrade to Identity Platform was refused (BILLING_NOT_ENABLED : the project needs billing for Identity Platform), so no sign-in setting was changed.");
    expect(r.out).toContain("It needs billing on the project (the Blaze plan).");
    // Every command it prints keeps the flag, so following one still upgrades.
    expect(r.out).toContain(`Fix what it says, then run this again: npm run selfhost -- --project ${PROJECT} --apply addon:password --upgrade-identity-platform --app-url ${appUrl()}`);
    expect(r.out).toContain(`When that's done, run: npm run selfhost -- --project ${PROJECT} --apply addon:password --app-url ${appUrl()} --upgrade-identity-platform`);
    expect(r.out).not.toMatch(/run: npm run selfhost -- [^\n]*--apply addon:password(?![^\n]*--upgrade-identity-platform)/);
    const s = readState() as FakeCloudState;
    expect(s.patches).toEqual(["identityPlatform:initializeAuth"]);
    expect(s.identityConfig).toEqual({ subtype: "FIREBASE_AUTH" });
    expect(switchOnIn(envFile(), "PASSWORD_SIGNIN_ENABLED")).toBe(false);
  });

  it("on an upgraded project, the flag changes nothing", async () => {
    await readyForAddons();
    withEmailProvider();
    writeState({ identityConfig: { subtype: "IDENTITY_PLATFORM" } });
    const r = await password(["--upgrade-identity-platform"]);
    expect(r.code).toBe(0);
    const s = readState() as FakeCloudState;
    expect(s.patches?.[0]).toBe(ACCOUNT_RULES);
    expect(s.patches).toContain("monitoring.requestLogging.enabled");
    expect(s.alertPolicies).toHaveLength(3);
  });

  it("refuses a value on a yes/no flag, so --upgrade-identity-platform=false never upgrades", async () => {
    await readyForAddons();
    withEmailProvider();
    writeState({ identityConfig: { subtype: "FIREBASE_AUTH" } });
    for (const flag of ["--upgrade-identity-platform=false", "--upgrade-identity-platform=no", "--upgrade-identity-platform=true"]) {
      const r = await password([flag]);
      expect(r.code, flag).toBe(2);
      expect(r.out, flag).toContain("--upgrade-identity-platform takes no value (leave it out for no)");
    }
    const yes = await selfhost(["--apply", "addon:password", "--yes=false", "--app-url", appUrl()]);
    expect(yes.code).toBe(2);
    expect(yes.out).toContain("--yes takes no value");
    const s = readState() as FakeCloudState;
    expect(s.patches ?? []).toEqual([]);
    expect(s.identityConfig).toEqual({ subtype: "FIREBASE_AUTH" });
  });

  it("when the backend list fails for another reason, gives that reason, not firebase login", async () => {
    await readyForAddons();
    const off = "Request to https://firebaseapphosting.googleapis.com had HTTP Error: 403, Firebase App Hosting API has not been used in project";
    writeState({ backendListError: off });
    const r = await selfhost(["--apply", "addon:password", "--yes"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain(`Can't list App Hosting backends, so the app's address isn't known: ${off}`);
    expect(r.out).toContain("Or fix what it says and run this again.");
    expect(r.out).not.toContain("firebase login");
    const backendRun = await selfhost(["--apply", "backend"]);
    expect(backendRun.out).toContain("Fix what it says and run this again.");
    expect(backendRun.out).not.toContain("firebase login");
    const plan = JSON.parse((await selfhost(["--json"])).out);
    expect(plan.steps.find((x: { id: string }) => x.id === "backend").next).toBe(`npm run selfhost -- --project ${PROJECT} --apply backend`);
    expect(plan.steps.find((x: { id: string }) => x.id === "signin").next).toBe(`npm run selfhost -- --project ${PROJECT} --apply signin`);
    // That command gives the reason too, rather than console steps for an unknown host.
    const signin = await selfhost(["--apply", "signin", "--yes"]);
    expect(signin.out).toContain(`Can't list App Hosting backends, so the app's address isn't known: ${off}`);
    expect(signin.out).not.toContain("<your app's host>");
  });

  it("when the upgrade call fails without a clear answer but went through, reads it back and goes on", async () => {
    await readyForAddons();
    withEmailProvider();
    writeState({ identityConfig: { subtype: "FIREBASE_AUTH" }, upgradeServerError: "applied" });
    const r = await password(["--upgrade-identity-platform"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("fail upgrade to Firebase Authentication with Identity Platform: The service is currently unavailable.");
    expect(r.out).toContain("ok   read back: the project is on Identity Platform");
    const s = readState() as FakeCloudState;
    expect(s.identityConfig?.subtype).toBe("IDENTITY_PLATFORM");
    expect(s.patches).toContain("monitoring.requestLogging.enabled");
    expect(s.alertPolicies).toHaveLength(3);
  });

  it("when the upgrade call fails without a clear answer and didn't go through, says it isn't known, not billing", async () => {
    await readyForAddons();
    withEmailProvider();
    writeState({ identityConfig: { subtype: "FIREBASE_AUTH" }, upgradeServerError: "lost" });
    const r = await password(["--upgrade-identity-platform"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain(
      "The upgrade to Identity Platform didn't answer clearly (The service is currently unavailable.), so it may or may not have happened. No sign-in setting was changed.",
    );
    expect(r.out).toContain(`Run this again to find out and finish: npm run selfhost -- --project ${PROJECT} --apply addon:password --upgrade-identity-platform`);
    expect(r.out.split("fail upgrade")[1]).not.toMatch(/billing|refused/i);
    const s = readState() as FakeCloudState;
    expect(s.patches).toEqual(["identityPlatform:initializeAuth"]);
    expect(switchOnIn(envFile(), "PASSWORD_SIGNIN_ENABLED")).toBe(false);
  });

  it("keeps --alert-email in the command that adds the upgrade later, and in the JSON plan's next", async () => {
    await readyForAddons();
    withEmailProvider();
    writeState({ identityConfig: { subtype: "FIREBASE_AUTH" } });
    const r = await password(["--alert-email", "ops@example.com"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      `To add them later: npm run selfhost -- --project ${PROJECT} --apply addon:password --upgrade-identity-platform --app-url ${appUrl()} --alert-email ops@example.com`,
    );
    writeState({ identityConfig: { subtype: "FIREBASE_AUTH" } });
    const plan = JSON.parse((await selfhost(["--json", "--app-url", appUrl(), "--upgrade-identity-platform", "--alert-email", "ops@example.com"])).out);
    const addon = plan.addons.find((a: { id: string }) => a.id === "addon:password");
    expect(addon.next).toBe(`npm run selfhost -- --project ${PROJECT} --apply addon:password --app-url ${appUrl()} --upgrade-identity-platform --alert-email ops@example.com`);
    // Another add-on's command doesn't carry addon:password's options.
    const recaptcha = plan.addons.find((a: { id: string }) => a.id === "addon:recaptcha");
    expect(recaptcha.next).toBe(`npm run selfhost -- --project ${PROJECT} --apply addon:recaptcha --app-url ${appUrl()}`);
  });

  it("needs the core steps first", async () => {
    writeState({ backends: [{ id: PROJECT, region: "us-central1", environment: "live" }] });
    const r = await password();
    expect(r.code).toBe(1);
    expect(r.out).toContain("No apphosting.live.yaml yet. Run the core steps first");
    expect((readState() as FakeCloudState).patches ?? []).toEqual([]);
  });
});

describe("npm run doctor -- --cloud", { timeout: SLOW }, () => {
  const writeEnv = (entries: string) => writeFileSync(join(dir, "repo", "apphosting.live.yaml"), `env:\n${entries}`);
  const SWITCH_ON = '  - variable: PASSWORD_SIGNIN_ENABLED\n    value: "true"\n    availability:\n      - RUNTIME\n';
  const MANDRILL = "  - variable: MANDRILL_API_KEY\n    secret: mandrill-api-key\n    availability:\n      - RUNTIME\n";

  it("fails when the build serving traffic has no settings, and passes one that has them (ADR-0047)", async () => {
    const at = `projects/123456789012/locations/us-central1/backends/${PROJECT}/builds`;
    writeState({
      backends: [{ id: PROJECT, region: "us-central1", environment: "live" }],
      traffic: [{ build: `${at}/build-2`, percent: 100 }],
      buildConfigs: { "build-2": {}, "build-1": { env: [{ variable: "GOOGLE_CLOUD_PROJECT", value: PROJECT }] } },
    });
    writeEnv(MANDRILL);
    const empty = await run("doctor.mjs", ["--cloud", "--project", PROJECT]);
    expect(empty.out).toContain("fail  Build build-2 serves 100% of traffic with no settings at all: App Hosting stored an empty config, as it does when the config passes 51,200 bytes (ADR-0047).");
    expect(empty.out).toContain("fix: roll back to the last build with settings (Firebase console, App Hosting, Rollouts), then bring the settings under budget: npm run check:settings -- --env live");
    expect(empty.out).toMatch(/ok +Settings for the next build: about [\d,]+ bytes, \d+% of the 51,200 App Hosting can hand to a rollout/);
    expect(empty.code).toBe(1);
    expect(mutatingCalls(calls())).toEqual([]);

    writeState({ ...(readState() as FakeCloudState), traffic: [{ build: `${at}/build-1`, percent: 100 }] });
    const fine = await run("doctor.mjs", ["--cloud", "--project", PROJECT]);
    expect(fine.out).toContain("ok    Build build-1 serves 100% of traffic with 1 settings");
  });

  it("fails a settings file past the size budget, and says how to pack it", async () => {
    writeState({ backends: [{ id: PROJECT, region: "us-central1", environment: "live" }] });
    const many = Array.from({ length: 400 }, (_, i) => `  - variable: SETTING_${i}_ENABLED\n    value: "true"\n    availability:\n      - RUNTIME\n`).join("");
    writeEnv(MANDRILL + many);
    const r = await run("doctor.mjs", ["--cloud", "--project", PROJECT]);
    expect(r.out).toMatch(/fail +apphosting\.live\.yaml \(about [\d,]+ bytes, \d+% of the 51,200 App Hosting can hand to a rollout\): The published config would be about/);
    expect(r.out).toContain("fix: npm run switches:pack -- apphosting.live.yaml, then npm run check:settings -- --env live");
    expect(r.code).toBe(1);
  });

  it("with password sign-in on, fails without an email provider or a ready Identity Platform", async () => {
    writeState({ backends: [{ id: PROJECT, region: "us-central1", environment: "live" }] });
    writeEnv(SWITCH_ON);
    const r = await run("doctor.mjs", ["--cloud", "--project", PROJECT]);
    expect(r.out).toContain("fail  PASSWORD_SIGNIN_ENABLED is on, but no email provider is set");
    expect(r.out).toContain(`fix: npm run selfhost -- --project ${PROJECT} --apply addon:email`);
    expect(r.out).toMatch(/fail +Password sign-in is on, but Identity Platform isn't ready: .*the Email\/Password provider is off/);
    expect(r.out).toContain("warn  Password sign-in: reCAPTCHA bot protection for passwords is off.");
    expect(r.out).toContain(`fix: npm run selfhost -- --project ${PROJECT} --apply addon:password`);
    expect(r.code).toBe(1);
    expect(mutatingCalls(calls())).toEqual([]);
  });

  it("with password sign-in on and set up, passes; with it off, checks nothing about it", async () => {
    const host = `https://${PROJECT}--${PROJECT}.us-central1.hosted.app`;
    writeState({
      backends: [{ id: PROJECT, region: "us-central1", environment: "live" }],
      identityConfig: { ...READY_CONFIG, notification: { sendEmail: { callbackUri: `${host}/auth/reset` } } },
    });
    writeEnv(SWITCH_ON + MANDRILL);
    const on = await run("doctor.mjs", ["--cloud", "--project", PROJECT]);
    expect(on.out).toContain("ok    Identity Platform is set for password sign-in (12 characters or more, one account per address)");
    expect(on.out).not.toContain("email provider");
    expect(on.out).not.toContain("Password sign-in:");

    writeEnv(MANDRILL);
    const off = await run("doctor.mjs", ["--cloud", "--project", PROJECT]);
    expect(off.out).not.toContain("Identity Platform");
  });

  it("on plain Firebase Authentication, notes the optional upgrade instead of warning about request logging", async () => {
    const host = `https://${PROJECT}--${PROJECT}.us-central1.hosted.app`;
    const { monitoring: _monitoring, ...plain } = READY_CONFIG;
    writeState({
      backends: [{ id: PROJECT, region: "us-central1", environment: "live" }],
      identityConfig: { ...plain, subtype: "FIREBASE_AUTH", notification: { sendEmail: { callbackUri: `${host}/auth/reset` } } },
    });
    writeEnv(SWITCH_ON + MANDRILL);
    const r = await run("doctor.mjs", ["--cloud", "--project", PROJECT]);
    expect(r.out).toContain("ok    Identity Platform is set for password sign-in");
    expect(r.out).not.toContain("request logging is off");
    expect(r.out).toContain("info  Password sign-in: request logging and the many password sign-ups alert need the Identity Platform upgrade, which is optional.");
    expect(r.out).toContain(`fix: optional, can't be undone, only when you want it: npm run selfhost -- --project ${PROJECT} --apply addon:password --upgrade-identity-platform`);
    expect(r.out).not.toMatch(/warn +Password sign-in/);
  });

  it("names the Firebase CLI's sign-in when the backend list fails", async () => {
    writeState({ backendListError: "Authentication Error: Your credentials are no longer valid." });
    const r = await run("doctor.mjs", ["--cloud", "--project", PROJECT]);
    expect(r.out).toContain("warn  Can't list App Hosting backends: Authentication Error: Your credentials are no longer valid.");
    expect(r.out).toContain("fix: firebase login --reauth");
  });

  it("doesn't send a backend list that fails for another reason to firebase login", async () => {
    const off = "Request to https://firebaseapphosting.googleapis.com had HTTP Error: 403, Firebase App Hosting API has not been used in project";
    writeState({ backendListError: off });
    const r = await run("doctor.mjs", ["--cloud", "--project", PROJECT]);
    expect(r.out).toContain(`warn  Can't list App Hosting backends: ${off}`);
    expect(r.out).toContain(`fix: fix what it says, then: npm run doctor -- --cloud --project ${PROJECT}`);
    expect(r.out).not.toContain("firebase login");
  });

  it("says what is missing, read-only, with a fix for each", async () => {
    writeState({ apis: ["firestore.googleapis.com"], secrets: ["lifecycle-worker-secret"] });
    const r = await run("doctor.mjs", ["--cloud", "--project", PROJECT]);
    expect(r.out).toContain("ok    gcloud signed in as owner@example.com");
    expect(r.out).toContain(`ok    Project ${PROJECT}`);
    expect(r.out).toContain("ok    Billing is on");
    expect(r.out).toMatch(/fail +\d+ required APIs are off/);
    expect(r.out).toContain(`fix: npm run selfhost -- --project ${PROJECT} --apply apis`);
    expect(r.out).toMatch(/fail +11 core secrets are missing/);
    expect(r.out).toContain("connectors-vault-key");
    expect(r.out).toContain(`No App Hosting backend "${PROJECT}"`);
    expect(r.out).toContain("No apphosting.live.yaml in this folder.");
    expect(r.code).toBe(1);
    expect(mutatingCalls(calls())).toEqual([]);
  });

  it("on a project that doesn't exist, stops at the project check", async () => {
    writeState({ exists: false });
    const r = await run("doctor.mjs", ["--cloud", "--project", PROJECT]);
    expect(r.out).toContain(`Project ${PROJECT} wasn't found`);
    expect(r.out).not.toContain("Billing");
    expect(r.code).toBe(1);
  });
});

// Coding session transcripts (K's Work slice, decision S12): a private bucket a region.
const SA = `firebase-app-hosting-compute@${PROJECT}.iam.gserviceaccount.com`;
const GOOD_BUCKET = {
  location: "US",
  uniform_bucket_level_access: true,
  public_access_prevention: "enforced",
  lifecycle_config: { rule: [{ action: { type: "Delete" }, condition: { age: 180 } }] },
};
const GOOD_POLICY = { bindings: [{ role: "roles/storage.objectUser", members: [`serviceAccount:${SA}`] }] };

describe("Work's delivery line and npm run selfhost (ADR-0038)", { timeout: SLOW }, () => {
  const repo = () => join(dir, "repo");
  const COMMIT = "c".repeat(40);
  /** Make the copied folder a git checkout of acme/yougrow on a branch, with one commit. */
  function gitCheckout(): string {
    const git = (...args: string[]) => {
      const r = spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: repo(), encoding: "utf8" });
      expect(r.status, r.stderr).toBe(0);
      return r.stdout.trim();
    };
    git("init", "-q", "-b", "feat/delivery");
    git("remote", "add", "origin", "https://user:token@github.com/Acme/YouGrow.git");
    git("commit", "-q", "--allow-empty", "-m", "a commit");
    return git("rev-parse", "HEAD");
  }

  it("turns the delivery line on with addon:github-app, and its changes name every switch it turns on", async () => {
    expect(switchesForAddon("github-app")).toEqual(expect.arrayContaining(["GIT_REPO_SELECTION_ENABLED", "GITHUB_APP_LINK_ENABLED", "WORK_DELIVERY_ENABLED"]));
    await readyForAddons();
    const r = await selfhost(["--apply", "addon:github-app", "--app-url", appUrl()], "n\n");
    expect(r.out).toContain("It will:");
    const line = r.out.split("\n").find((l) => l.includes("Set the app's public ids")) ?? "";
    for (const name of switchesForAddon("github-app")) expect(line, name).toContain(name);
  });

  it("names the commit in .build-commit for a local source upload when there is none, and removes it after", async () => {
    await readyForAddons();
    const head = gitCheckout();
    const r = await selfhost(["--apply", "rollout", "--yes", "--app-url", appUrl()]);
    expect(r.out).toContain(`.build-commit names commit ${head.slice(0, 12)} of acme/yougrow for this upload`);
    expect((readState() as State & { uploadedBuildCommit?: string }).uploadedBuildCommit).toBe(`${SELFHOST_BUILD_COMMIT_MARK}\nrepo acme/yougrow\ncommit ${head}\nbranch feat/delivery\n`);
    expect(parseBuildCommit((readState() as State & { uploadedBuildCommit?: string }).uploadedBuildCommit!)).toEqual({ commit: head, repo: "acme/yougrow", branch: "feat/delivery" });
    expect(r.out).not.toContain("token");
    expect(existsSync(join(repo(), ".build-commit"))).toBe(false);
  });

  it("removes the .build-commit it wrote even when the upload fails", async () => {
    await readyForAddons();
    gitCheckout();
    writeState({ apphostingDeployFails: true } as Partial<State>);
    const r = await selfhost(["--apply", "rollout", "--yes", "--app-url", appUrl()]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("The rollout failed");
    expect((readState() as State & { uploadedBuildCommit?: string }).uploadedBuildCommit).toContain("commit ");
    expect(existsSync(join(repo(), ".build-commit"))).toBe(false);
  });

  it("leaves a .build-commit that is already there byte for byte, and says which commit it names", async () => {
    await readyForAddons();
    gitCheckout();
    const mine = `repo acme/platform\ncommit ${COMMIT}\nbranch main\n# written by the deployment's sync\n`;
    writeFileSync(join(repo(), ".build-commit"), mine);
    const r = await selfhost(["--apply", "rollout", "--yes", "--app-url", appUrl()]);
    expect(r.out).toContain(`.build-commit is already here, naming commit ${COMMIT.slice(0, 12)} of acme/platform: left as it is`);
    expect((readState() as State & { uploadedBuildCommit?: string }).uploadedBuildCommit).toBe(mine);
    expect(readFileSync(join(repo(), ".build-commit"), "utf8")).toBe(mine);
  });

  it("replaces a .build-commit an earlier upload left behind when it was stopped, and removes it after", async () => {
    await readyForAddons();
    const head = gitCheckout();
    writeFileSync(join(repo(), ".build-commit"), `${SELFHOST_BUILD_COMMIT_MARK}\nrepo acme/yougrow\ncommit ${COMMIT}\nbranch old\n`);
    const r = await selfhost(["--apply", "rollout", "--yes", "--app-url", appUrl()]);
    expect(r.out).toContain(".build-commit was left by an earlier upload that was stopped, so it goes");
    expect(r.out).toContain(`.build-commit names commit ${head.slice(0, 12)} of acme/yougrow for this upload`);
    expect((readState() as State & { uploadedBuildCommit?: string }).uploadedBuildCommit).toContain(`commit ${head}\n`);
    expect(existsSync(join(repo(), ".build-commit"))).toBe(false);
  });

  it("writes none outside a git checkout, and says the build won't know its commit", async () => {
    await readyForAddons();
    const r = await selfhost(["--apply", "rollout", "--yes", "--app-url", appUrl()]);
    expect(r.out).toContain("git names no commit here");
    expect((readState() as State & { uploadedBuildCommit?: string | null }).uploadedBuildCommit).toBeNull();
    expect(existsSync(join(repo(), ".build-commit"))).toBe(false);
  });
});

describe("addon:work-transcripts", { timeout: SLOW }, () => {
  it("keeps WORK_TRANSCRIPTS_ENABLED off until the add-on runs, and the add-on turns only it on", () => {
    expect(KEPT_OFF.WORK_TRANSCRIPTS_ENABLED.addon).toBe("work-transcripts");
    expect(switchesForAddon("work-transcripts")).toEqual(["WORK_TRANSCRIPTS_ENABLED"]);
    expect(transcriptBucketName(PROJECT, "eu")).toBe(`${PROJECT}-yougrow-work-eu`);
  });

  it("says what is wrong with a bucket: its place, access, soft delete, the lifecycle rule and the role", () => {
    expect(transcriptBucketProblems(GOOD_BUCKET, GOOD_POLICY, { location: "US", serviceAccount: SA })).toEqual([]);
    const bad = transcriptBucketProblems(
      { location: "EU", uniform_bucket_level_access: false, soft_delete_policy: { retentionDurationSeconds: "604800" }, lifecycle_config: { rule: [{ action: { type: "Delete" }, condition: { age: 30 } }] } },
      { bindings: [{ role: "roles/storage.objectViewer", members: [`serviceAccount:${SA}`] }] },
      { location: "US", serviceAccount: SA },
    );
    expect(bad).toEqual([
      "it is in EU, not US beside its region's database",
      "uniform bucket level access is off",
      "public access prevention isn't enforced",
      "soft delete keeps deleted parts 7 days, so Remove isn't final at once",
      "no lifecycle rule deletes parts at 180 days",
      `${SA} lacks roles/storage.objectUser on it`,
    ]);
  });

  it("makes a private bucket for each region with a database, sets the rule and the role, and turns the switch on", async () => {
    await readyForAddons();
    writeState({ databases: { "(default)": "nam5", "signups-eu": "eur3" } });
    const before = calls().length;
    const r = await selfhost(["--apply", "addon:work-transcripts", "--yes"]);
    expect(r.code).toBe(0);
    const made = calls().slice(before).filter((c) => c.tool === "gcloud" && c.args[0] === "storage");
    const us = `gs://${PROJECT}-yougrow-work-us`;
    const eu = `gs://${PROJECT}-yougrow-work-eu`;
    expect(made.filter((c) => c.args[2] === "create").map((c) => [c.args[3], c.args.find((a) => a.startsWith("--location="))])).toEqual([
      [us, "--location=US"],
      [eu, "--location=EU"],
    ]);
    for (const uri of [us, eu]) {
      expect(made.some((c) => c.args[3] === uri && c.args.includes("--uniform-bucket-level-access") && c.args.includes("--public-access-prevention"))).toBe(true);
      expect(made.some((c) => c.args[2] === "update" && c.args[3] === uri && c.args.includes("--clear-soft-delete"))).toBe(true);
      expect(made.some((c) => c.args[2] === "update" && c.args[3] === uri && c.args.some((a) => a.startsWith("--lifecycle-file=") && a.endsWith("infra/work-transcripts/lifecycle.json")))).toBe(true);
      expect(made.some((c) => c.args[2] === "add-iam-policy-binding" && c.args[3] === uri && c.args.includes("--role=roles/storage.objectUser") && c.args.includes(`--member=serviceAccount:${SA}`))).toBe(true);
    }
    expect(made.some((c) => String(c.args[3]).endsWith("-asia"))).toBe(false);
    const env = entryMap(readFileSync(join(dir, "repo", "apphosting.live.yaml"), "utf8"));
    expect(env.get("WORK_TRANSCRIPT_BUCKET_US")?.value).toBe(`${PROJECT}-yougrow-work-us`);
    expect(env.get("WORK_TRANSCRIPT_BUCKET_EU")?.value).toBe(`${PROJECT}-yougrow-work-eu`);
    expect(env.has("WORK_TRANSCRIPT_BUCKET_ASIA")).toBe(false);
    expect(switchOnIn(env, "WORK_TRANSCRIPTS_ENABLED")).toBe(true);
  });

  it("doctor --cloud checks each named bucket, and nothing while transcripts are off", async () => {
    const name = `${PROJECT}-yougrow-work-us`;
    const writeEnv = (entries: string) => writeFileSync(join(dir, "repo", "apphosting.live.yaml"), `env:\n${entries}`);
    const ON = '  - variable: WORK_TRANSCRIPTS_ENABLED\n    value: "true"\n    availability:\n      - RUNTIME\n';
    const BUCKET = `  - variable: WORK_TRANSCRIPT_BUCKET_US\n    value: ${name}\n    availability:\n      - RUNTIME\n`;
    writeState({ backends: [{ id: PROJECT, region: "us-central1", environment: "live" }], databases: { "(default)": "nam5" }, buckets: [`gs://${name}`], bucketDetails: { [`gs://${name}`]: GOOD_BUCKET }, bucketPolicies: { [`gs://${name}`]: GOOD_POLICY } });
    writeEnv(ON + BUCKET);
    const good = await run("doctor.mjs", ["--cloud", "--project", PROJECT]);
    expect(good.out).toContain(`ok    Transcript bucket gs://${name}: private, beside its database, soft delete off, deleted at 180 days`);
    expect(mutatingCalls(calls())).toEqual([]);

    writeState({ bucketDetails: { [`gs://${name}`]: { ...GOOD_BUCKET, soft_delete_policy: { retentionDurationSeconds: "604800" } } } });
    const soft = await run("doctor.mjs", ["--cloud", "--project", PROJECT]);
    expect(soft.out).toContain(`fail  The transcript bucket gs://${name}: soft delete keeps deleted parts 7 days, so Remove isn't final at once.`);
    expect(soft.out).toContain(`fix: npm run selfhost -- --project ${PROJECT} --apply addon:work-transcripts`);

    writeEnv(ON);
    const none = await run("doctor.mjs", ["--cloud", "--project", PROJECT]);
    expect(none.out).toContain("fail  WORK_TRANSCRIPTS_ENABLED is on, but no transcript bucket is set, so no region keeps transcripts.");

    writeEnv("");
    const off = await run("doctor.mjs", ["--cloud", "--project", PROJECT]);
    expect(off.out).not.toContain("ranscript");
  });
});

describe("addon:sites-hosting", { timeout: SLOW }, () => {
  const HOSTING = ["--apply", "addon:sites-hosting", "--pages-host", "pages.example.com"];

  it("keeps SITES_HOSTING_ENABLED off until the add-on runs", () => {
    expect(KEPT_OFF.SITES_HOSTING_ENABLED.addon).toBe("sites-hosting");
    expect(switchesForAddon("sites-hosting")).toEqual(["SITES_HOSTING_ENABLED"]);
  });

  it("says what it will make and what it costs, and makes nothing until someone says yes", async () => {
    await readyForAddons();
    const no = await selfhost([...HOSTING, "--app-url", appUrl()], "n\n");
    expect(no.code).toBe(1);
    expect(no.out).toContain("about $25 a month while it is up");
    expect((readState() as State & { things?: object }).things ?? {}).toEqual({});
    const bad = await selfhost(["--apply", "addon:sites-hosting", "--yes", "--pages-host", "example.com"]);
    expect(bad.out).toContain("use a name under your domain, such as pages.example.com");
  });

  it("sets hosting up, lets the reCAPTCHA key work there, writes the settings and gives the DNS records", async () => {
    await readyForAddons();
    const file = join(dir, "repo", "apphosting.live.yaml");
    writeFileSync(file, `${readFileSync(file, "utf8")}\n  - variable: NEXT_PUBLIC_RECAPTCHA_SITE_KEY\n    value: "key-1"\n    availability:\n      - RUNTIME\n`);
    writeState({ things: { "recaptcha keys key-1": { webSettings: { allowedDomains: ["app.example.com"] } } } });
    const r = await selfhost([...HOSTING, "--yes"]);
    expect(r.code, r.out).toBe(0);
    const things = (readState() as State & { things: Record<string, { webSettings?: { allowedDomains: string[] } }> }).things;
    expect(things["compute forwarding-rules yougrow-pages-https"]).toBeDefined();
    expect(things["recaptcha keys key-1"]!.webSettings!.allowedDomains).toEqual(["app.example.com", "pages.example.com"]);
    const env = entryMap(readFileSync(file, "utf8"));
    expect(env.get("SITES_PAGES_HOST")?.value).toBe("pages.example.com");
    expect(env.get("SITES_LIVE_BUCKET")?.value).toBe(`${PROJECT}-yougrow-live-pages`);
    expect(env.get("SITES_DRAFT_BUCKET_US")?.value).toBe(`${PROJECT}-yougrow-sites-us`);
    expect(switchOnIn(env, "SITES_HOSTING_ENABLED")).toBe(true);
    expect(r.out).toMatch(/A +\*\.pages\.example\.com +192\.0\.2\.10/);
    // The server is told the app's address from the app's own settings.
    const deploy = calls().find((c) => c.args[0] === "run" && c.args[1] === "deploy")!;
    expect(deploy.args.find((a) => a.startsWith("--set-env-vars="))).toContain(`PAGES_APP_ORIGIN=${env.get("NEXT_PUBLIC_PLATFORM_ORIGIN")?.value}`);
  });
});

describe("addon:vizzy", { timeout: SLOW }, () => {
  /** Stand-ins for the agent's tools: setup.sh works, and deploy.sh prints an engine id and exits with `code`. */
  function stubAgent(code: number) {
    const repo = join(dir, "repo");
    mkdirSync(join(repo, "agents", ".venv", "bin"), { recursive: true });
    mkdirSync(join(repo, "agents", "root_agent"), { recursive: true });
    mkdirSync(join(repo, "infra", "agent"), { recursive: true });
    writeFileSync(join(repo, "agents", ".venv", "bin", "python"), "#!/bin/sh\nexit 0\n");
    chmodSync(join(repo, "agents", ".venv", "bin", "python"), 0o755);
    writeFileSync(join(repo, "infra", "agent", "setup.sh"), "exit 0\n");
    writeFileSync(
      join(repo, "agents", "root_agent", "deploy.sh"),
      `echo "deploy PROJECT=$PROJECT REGION=$REGION AGENT_ENGINE_ID=\${AGENT_ENGINE_ID:-none}"\necho "  AGENT_ENGINE_ID=4242              (for this script)"\nexit ${code}\n`,
    );
  }
  const vizzy = () => selfhost(["--apply", "addon:vizzy", "--yes", "--app-url", appUrl()]);

  it("saves the engine id when deploy.sh deployed but its settings check failed (exit 3), and says how to check again", async () => {
    await readyForAddons();
    stubAgent(3);
    const r = await vizzy();
    expect(r.code).toBe(0);
    expect(r.out).toContain("deploy PROJECT=acme-growth-test REGION=us-central1 AGENT_ENGINE_ID=none");
    const env = entryMap(readFileSync(join(dir, "repo", "apphosting.live.yaml"), "utf8"));
    expect(env.get("ROOT_AGENT_RESOURCE_ID")?.value).toBe("4242");
    expect(env.get("ROOT_AGENT_LOCATION")?.value).toBe("us-central1");
    expect(switchOnIn(env, "VIZZY_TRACE_ENABLED")).toBe(true);
    expect(r.out).toContain("warn Engine 4242 is deployed and saved, but its settings check failed (see above).");
    expect(r.out).toContain(`AGENT_ENGINE_ID=4242 PROJECT=${PROJECT} REGION=us-central1 CANVAS_CALLBACK_URL=${appUrl()} bash agents/root_agent/deploy.sh --check`);

    // Run again: it updates the saved engine, never makes a second one.
    const again = await vizzy();
    expect(again.out).toContain("AGENT_ENGINE_ID=4242");
    expect(again.out).toContain("deploy PROJECT=acme-growth-test REGION=us-central1 AGENT_ENGINE_ID=4242");
  });

  it("saves nothing when the deploy itself failed", async () => {
    await readyForAddons();
    stubAgent(1);
    const r = await vizzy();
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("The agent deploy failed (see above).");
    expect(r.out).not.toContain("deploy.sh --check");
    const env = entryMap(readFileSync(join(dir, "repo", "apphosting.live.yaml"), "utf8"));
    expect(env.has("ROOT_AGENT_RESOURCE_ID")).toBe(false);
    expect(switchOnIn(env, "VIZZY_TRACE_ENABLED")).toBe(false);
  });
});
