import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import vectorsFile from "./vectors.json";
import { madeUpWorkKey, SESSION, WORK_SESSION } from "./workHook.helpers";

/**
 * Packs the SDK the way npm publishes it (prepack builds dist/), installs the
 * tarball into throwaway consumer projects, and uses it from there: require()
 * and import at runtime, and type-checks under the module settings customers
 * compile with (e.g. Firebase Cloud Functions compile to CommonJS).
 */

const run = promisify(execFile);
const sdkDir = fileURLToPath(new URL("..", import.meta.url));
const distDir = join(sdkDir, "dist");
const requireHere = createRequire(import.meta.url);
const tscBin = join(dirname(requireHere.resolve("typescript/package.json")), "bin", "tsc");
const typeRoots = dirname(dirname(requireHere.resolve("@types/node/package.json")));

/** The client's methods: constructing it sends nothing, and nothing here calls it. */
const CLIENT_SHAPE = `[yg.users.update, yg.users.batch, yg.users.get, yg.users.delete, yg.events.track, yg.me].map((f) => typeof f)`;

const CJS_CHECK = `
const { YouGrow, YouGrowError, YouGrowBatchError } = require("@yougrowai/node");
const { createVerifier } = require("@yougrowai/node/server");
const vectors = require("./node_modules/@yougrowai/node/test/vectors.json");

(async () => {
  const out = vectors.outbound;
  const verifier = createVerifier({ keyId: out.audience, origin: out.issuer, jwks: out.jwks });
  const tokens = [];
  for (const t of out.tokens) {
    const headers = { authorization: "Bearer " + t.token };
    const asString = await verifier.verify({ headers, rawBody: t.body, direction: t.direction, nowMs: out.nowMs });
    const asBuffer = await verifier.verify({ headers, rawBody: Buffer.from(t.body), direction: t.direction, nowMs: out.nowMs });
    tokens.push([asString.ok, asBuffer.ok]);
  }
  const yg = new YouGrow({ keyId: "k", secret: "s" });
  console.log(JSON.stringify({
    resolved: [require.resolve("@yougrowai/node"), require.resolve("@yougrowai/node/server")],
    version: require("@yougrowai/node/package.json").version,
    tokens,
    client: ${CLIENT_SHAPE},
    errors: [new YouGrowError("x", 400).name, new YouGrowBatchError("x", { applied: 0, ignored: 0, failed: 0, results: [] }).name],
  }));
})();
`;

const ESM_CHECK = `
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { YouGrow, YouGrowError, YouGrowBatchError } from "@yougrowai/node";
import { createVerifier } from "@yougrowai/node/server";

const vectors = JSON.parse(readFileSync(new URL("./node_modules/@yougrowai/node/test/vectors.json", import.meta.url), "utf8"));
const out = vectors.outbound;
const verifier = createVerifier({ keyId: out.audience, origin: out.issuer, jwks: out.jwks });
const tokens = [];
for (const t of out.tokens) {
  const headers = { authorization: "Bearer " + t.token };
  const asString = await verifier.verify({ headers, rawBody: t.body, direction: t.direction, nowMs: out.nowMs });
  const asBuffer = await verifier.verify({ headers, rawBody: Buffer.from(t.body), direction: t.direction, nowMs: out.nowMs });
  tokens.push([asString.ok, asBuffer.ok]);
}
const yg = new YouGrow({ keyId: "k", secret: "s" });
console.log(JSON.stringify({
  resolved: [import.meta.resolve("@yougrowai/node"), import.meta.resolve("@yougrowai/node/server")],
  version: createRequire(import.meta.url)("@yougrowai/node/package.json").version,
  tokens,
  client: ${CLIENT_SHAPE},
  errors: [new YouGrowError("x", 400).name, new YouGrowBatchError("x", { applied: 0, ignored: 0, failed: 0, results: [] }).name],
}));
`;

/** Compiles in every module mode below (never runs); the @ts-expect-errors prove the types are real, not `any`. */
const CONSUMER_TS = `
import {
  YouGrow,
  YouGrowBatchError,
  YouGrowError,
  type BatchItem,
  type BatchResponse,
  type EventResult,
  type MeResponse,
  type PatchResponse,
  type UserPatch,
  type UserView,
  type YouGrowOptions,
} from "@yougrowai/node";
import { DEFAULT_ISSUER, contextResponse, createVerifier, type Verifier, type VerifyResult, type WebhookEvent } from "@yougrowai/node/server";

const options: YouGrowOptions = { keyId: "k", secret: "s", origin: process.env.YOUGROW_ORIGIN, timeoutMs: 5_000, maxRetryWaitMs: 1_000 };
const yg = new YouGrow(options);
const patch: UserPatch = { email: "alex@example.com", signedUpAt: new Date(0).toISOString(), consent: "soft_opt_in", steps: { create_brand: null }, traits: { plan: "pro" } };
const items: readonly BatchItem[] = [{ userId: "u1", ...patch }];

export async function sync(): Promise<Array<string | null | boolean | number>> {
  const updated: PatchResponse = await yg.users.update("u1", patch);
  const state = updated.applied ? updated.user.email : updated.reason;
  const batched: BatchResponse = await yg.users.batch(items, { quiet: true, throwOnItemError: false });
  const view: UserView | null = await yg.users.get("u1");
  await yg.users.delete("u1");
  const tracked: EventResult = await yg.events.track("u1", "report.exported", { properties: { format: "pdf" } });
  // @ts-expect-error consent is one of four bases
  await yg.users.update("u1", { consent: "maybe" });
  const me: MeResponse = await yg.me();
  return [state, batched.failed, view?.subscribed ?? null, tracked.duplicate, me.connection.environment];
}

export function onWebhook(raw: string): string {
  const event = JSON.parse(raw) as WebhookEvent;
  if (event.type !== "email.suppressed") return event.type;
  // @ts-expect-error a suppression carries a reason, not a category
  void event.data.category;
  return event.data.reason;
}

const verifier: Verifier = createVerifier({ keyId: "k", origin: process.env.YOUGROW_ORIGIN });
const checked: Promise<VerifyResult> = verifier.verify({ headers: { Authorization: "Bearer x" }, rawBody: Buffer.from("{}"), direction: "context" });
const body: string = contextResponse({ steps: [{ id: "create_brand", label: "Add your brand", done: false }] });
// @ts-expect-error timeoutMs is a number
new YouGrow({ keyId: "k", secret: "s", timeoutMs: "slow" });
export const used = [checked, body, DEFAULT_ISSUER, YouGrowError, YouGrowBatchError];
`;

const TYPE_CHECKS: Array<[project: "cjs" | "esm", module: string, moduleResolution: string]> = [
  ["cjs", "commonjs", "node10"],
  ["cjs", "node16", "node16"],
  ["cjs", "nodenext", "nodenext"],
  ["esm", "nodenext", "nodenext"],
  ["esm", "esnext", "bundler"],
];

let work = "";
let builtDist = false;
let packed = "";
const projects = { cjs: "", esm: "" };

/** A consumer project with the packed SDK extracted into node_modules/@yougrowai/node. */
async function project(name: string, tarball: string, pkg: Record<string, unknown>, files: Record<string, string>) {
  const dir = join(work, name);
  const installed = join(dir, "node_modules", "@yougrowai", "node");
  mkdirSync(installed, { recursive: true });
  await run("tar", ["-xzf", tarball, "-C", installed, "--strip-components=1"]);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name, private: true, ...pkg }));
  for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content);
  return dir;
}

/** Runs a command in `dir`; resolves with its stdout, or rejects with everything it printed. */
async function inDir(dir: string, file: string, args: string[]): Promise<string> {
  try {
    return (await run(file, args, { cwd: dir })).stdout;
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message: string };
    throw new Error(`${e.message}\n${e.stdout ?? ""}${e.stderr ?? ""}`);
  }
}

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "yougrow-sdk-pack-"));
  builtDist = !existsSync(distDir);
  await inDir(sdkDir, "npm", ["pack", "--ignore-scripts=false", "--pack-destination", work]);
  const name = readdirSync(work).find((f) => f.endsWith(".tgz"));
  if (!name) throw new Error("npm pack made no tarball");
  const tarball = join(work, name);
  packed = tarball;
  projects.cjs = await project("cjs", tarball, {}, { "check.js": CJS_CHECK, "index.ts": CONSUMER_TS });
  projects.esm = await project("esm", tarball, { type: "module" }, { "check.js": ESM_CHECK, "index.ts": CONSUMER_TS });
}, 120_000);

afterAll(() => {
  if (work) rmSync(work, { recursive: true, force: true });
  // Leave the tree as we found it: the repo's `eslint .` would lint a stray CommonJS build.
  if (builtDist) rmSync(distDir, { recursive: true, force: true });
});

// Each case spawns node or tsc; under a full test run that can take more than the default 5 s.
describe("the packed SDK", { timeout: 60_000 }, () => {
  it("holds both builds, the hook, the vectors, README and LICENSE, and nothing else", () => {
    const root = join(projects.cjs, "node_modules", "@yougrowai", "node");
    const files = (readdirSync(root, { recursive: true }) as string[])
      .map((f) => f.split("\\").join("/"))
      .filter((f) => statSync(join(root, f)).isFile())
      .sort();
    for (const entry of ["index", "server"]) {
      expect(files).toEqual(expect.arrayContaining([`dist/${entry}.js`, `dist/${entry}.d.ts`, `dist/cjs/${entry}.js`, `dist/cjs/${entry}.d.ts`]));
    }
    expect(files).toEqual(expect.arrayContaining(["LICENSE", "README.md", "package.json", "test/vectors.json", "dist/cjs/package.json"]));
    const expected = /^(dist\/(cjs\/)?[a-z]+\.(js|d\.ts)|dist\/workHook\/[a-z]+\.(js|d\.ts)|dist\/cjs\/package\.json|test\/vectors\.json|README\.md|LICENSE|package\.json)$/;
    expect(files.filter((f) => !expected.test(f))).toEqual([]);
    expect(JSON.parse(readFileSync(join(root, "dist", "cjs", "package.json"), "utf8"))).toEqual({ type: "commonjs" });
    expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8"))).toMatchObject({ name: "@yougrowai/node", version: "0.8.0" });
  });

  it.each([
    ["require()", "cjs", /\/dist\/cjs\/index\.js$/, /\/dist\/cjs\/server\.js$/],
    ["import", "esm", /\/dist\/index\.js$/, /\/dist\/server\.js$/],
  ] as const)("works with %s: both entry points, every vector", async (_how, which, index, server) => {
    const r = JSON.parse(await inDir(projects[which], process.execPath, ["check.js"])) as {
      resolved: string[];
      tokens: boolean[][];
      version: string;
      client: string[];
      errors: string[];
    };
    expect(r.resolved[0]).toMatch(index);
    expect(r.resolved[1]).toMatch(server);
    expect(r.tokens).toEqual(vectorsFile.outbound.tokens.map(() => [true, true]));
    expect(r.version).toBe("0.8.0");
    expect(r.client).toEqual(Array(6).fill("function"));
    expect(r.errors).toEqual(["YouGrowError", "YouGrowBatchError"]);
  });

  it.concurrent.for(TYPE_CHECKS)("type-checks in a %s project with module %s, moduleResolution %s", async ([which, module, resolution], { expect }) => {
    const args = [tscBin, "--noEmit", "--strict", "--target", "es2022", "--module", module, "--moduleResolution", resolution];
    args.push("--types", "node", "--typeRoots", typeRoots, "index.ts");
    await expect(inDir(projects[which], process.execPath, args)).resolves.toBe("");
  });
});

/** Runs node with a file and its arguments, `input` on its standard input; resolves with its exit code and what it printed. */
function node(cwd: string, args: string[], env: Record<string, string | undefined>, input = ""): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return command(process.execPath, cwd, args, env, input);
}

/** Runs a program with its arguments, `input` on its standard input; resolves with its exit code and what it printed. */
function command(file: string, cwd: string, args: string[], env: Record<string, string | undefined>, input = ""): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd, env: env as NodeJS.ProcessEnv });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input);
  });
}

describe("the packed work-hook command", { timeout: 60_000 }, () => {
  it("installs from the package into a throwaway home, and the hook it leaves runs Claude Code's events", async () => {
    const root = join(projects.esm, "node_modules", "@yougrowai", "node");
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { bin: Record<string, string> };
    expect(pkg.bin).toEqual({ "work-hook": "./dist/workHook/cli.js" });
    expect(readFileSync(join(root, "dist", "workHook", "cli.js"), "utf8").startsWith("#!/usr/bin/env node\n")).toBe(true);

    // A made up copy of YouGrow on this computer, and a made up key: nothing leaves it.
    const key = madeUpWorkKey();
    const got: Array<{ method?: string; url?: string; bearer: boolean; body: string }> = [];
    const server = createServer((req: IncomingMessage, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString()));
      req.on("end", () => {
        got.push({ method: req.method, url: req.url, bearer: req.headers.authorization === `Bearer ${key}`, body });
        res.setHeader("content-type", "application/json");
        if (req.url === "/api/v2/work/me") return res.end(JSON.stringify({ key: { name: "Laptop", app: "Claude Code", access: "Read and write back" } }));
        res.statusCode = 201;
        res.end(JSON.stringify({ session: WORK_SESSION, context: `This chat is recorded in Work as session ${WORK_SESSION}, not linked to a task yet.`, facts: `This chat is Work session ${WORK_SESSION}.`, transcript: { on: false, why: "copy", message: "" } }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const copy = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const home = join(work, "home");
    mkdirSync(join(home, ".claude"), { recursive: true });
    writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] } }));
    const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home };
    try {
      const installed = await node(projects.esm, [join(root, "dist", "workHook", "cli.js"), "install", copy, "--yes", "--key-store", "file"], { ...env, YOUGROW_WORK_KEY: key });
      expect(installed.stderr).toBe("");
      expect(installed.code).toBe(0);
      const settings = JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf8")) as { hooks: Record<string, unknown[]> };
      expect(Object.keys(settings.hooks).sort()).toEqual(["Notification", "PostCompact", "PreCompact", "PreToolUse", "SessionEnd", "SessionStart", "Stop", "StopFailure", "UserPromptSubmit"]);
      expect(settings.hooks.Stop).toHaveLength(2);
      expect(readFileSync(join(home, ".claude", "settings.json"), "utf8")).not.toContain(key);

      const hook = join(home, ".yougrow", "work-hook.mjs");
      const event = (name: string, input: Record<string, unknown> | string) => node(home, [hook, name], env, typeof input === "string" ? input : JSON.stringify({ session_id: SESSION, cwd: home, ...input }));
      const start = await event("start", { source: "startup" });
      expect(start).toEqual({ code: 0, stdout: `This chat is recorded in Work as session ${WORK_SESSION}, not linked to a task yet.\n`, stderr: "" });
      expect(await event("precompact", { trigger: "manual" })).toEqual({ code: 0, stdout: `This chat is Work session ${WORK_SESSION}.\n`, stderr: "" });
      expect(await event("start", "not json")).toEqual({ code: 0, stdout: "", stderr: "" });
      expect(await event("nonsense", { source: "startup" })).toEqual({ code: 0, stdout: "", stderr: "" });
      expect(got.map((g) => [g.method, g.url, g.bearer])).toEqual([
        ["GET", "/api/v2/work/me", true],
        ["POST", "/api/v2/work/sessions/events", true],
      ]);
      expect(JSON.parse(got[1]!.body)).toMatchObject({ v: 1, event: "start", agentSessionId: SESSION, source: "startup", where: "local", folder: "home" });
      // A prompt prints nothing (Claude Code would add it to the model's context) and ends at once;
      // a process of its own sends the status, and never the prompt's words.
      expect(await event("prompt", { prompt: "Add the cut-off, mail jo@hearth.local" })).toEqual({ code: 0, stdout: "", stderr: "" });
      for (let i = 0; i < 100 && got.length < 3; i++) await new Promise((r) => setTimeout(r, 50));
      expect(got).toHaveLength(3);
      expect(JSON.parse(got[2]!.body)).toEqual({ v: 1, event: "status", agentSessionId: SESSION, status: "working" });
      expect(got[2]!.bearer).toBe(true);
    } finally {
      server.close();
    }
  });

  it("installs for Antigravity from the package, and the launcher prints one JSON object for each of its events", async () => {
    const root = join(projects.esm, "node_modules", "@yougrowai", "node");
    const key = madeUpWorkKey();
    const got: Array<{ url?: string; bearer: boolean; body: string }> = [];
    const server = createServer((req: IncomingMessage, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString()));
      req.on("end", () => {
        got.push({ url: req.url, bearer: req.headers.authorization === `Bearer ${key}`, body });
        res.setHeader("content-type", "application/json");
        if (req.url === "/api/v2/work/me") return res.end(JSON.stringify({ key: { name: "Studio Mac", app: "Antigravity", access: "Read and write back" } }));
        res.statusCode = 201;
        res.end(JSON.stringify({ session: WORK_SESSION, context: `This chat is recorded in Work as session ${WORK_SESSION}, not linked to a task yet.`, transcript: { on: false, why: "app", message: "" } }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const copy = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const home = join(work, "home-antigravity");
    mkdirSync(home, { recursive: true });
    const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home };
    const conversation = { conversationId: SESSION, rootConversationId: SESSION, workspacePaths: [home], cwd: home, modelName: "gemini-3-pro" };
    try {
      const installed = await node(projects.esm, [join(root, "dist", "workHook", "cli.js"), "install", copy, "--yes", "--key-store", "file", "--for", "antigravity"], { ...env, YOUGROW_WORK_KEY: key });
      expect(installed.stderr).toBe("");
      expect(installed.code).toBe(0);
      expect(existsSync(join(home, ".claude"))).toBe(false);
      expect(readFileSync(join(home, ".yougrow", "work-key.antigravity"), "utf8").trim()).toBe(key);

      const hook = join(home, ".yougrow", "work-hook.mjs");
      const event = (name: string, input: Record<string, unknown> | string) => node(home, [hook, "antigravity", name], env, typeof input === "string" ? input : JSON.stringify({ ...conversation, ...input }));
      const start = await event("start", { hookEventName: "SessionStart" });
      expect(start.code).toBe(0);
      expect(start.stderr).toBe("");
      expect(start.stdout.endsWith("\n")).toBe(true);
      expect(JSON.parse(start.stdout)).toEqual({ injectSteps: [{ systemMessage: { systemMessage: `This chat is recorded in Work as session ${WORK_SESSION}, not linked to a task yet.` } }] });
      expect(await event("stop", { hookEventName: "Stop", fullyIdle: true })).toEqual({ code: 0, stdout: "{}\n", stderr: "" });
      expect(await event("start", "not json")).toEqual({ code: 0, stdout: "{}\n", stderr: "" });
      expect(await event("nonsense", {})).toEqual({ code: 0, stdout: "{}\n", stderr: "" });
      expect(got.map((g) => [g.url, g.bearer, g.body ? (JSON.parse(g.body) as { event?: string }).event : null])).toEqual([
        ["/api/v2/work/me", true, null],
        ["/api/v2/work/sessions/events", true, "start"],
        ["/api/v2/work/sessions/events", true, "stop"],
        ["/api/v2/work/sessions/events", true, "end"],
      ]);
    } finally {
      server.close();
    }
  });

  it("runs every documented line as npx runs it: the package's one bin, with work-hook as its first word", async () => {
    // npx swaps the package for its bin and passes the rest, so the bin sees `work-hook install ...`.
    // Run from the tarball, offline, with a throwaway cache and home: nothing leaves this computer.
    const key = madeUpWorkKey();
    const got: Array<{ url?: string; bearer: boolean }> = [];
    const server = createServer((req: IncomingMessage, res) => {
      req.resume();
      req.on("end", () => {
        got.push({ url: req.url, bearer: req.headers.authorization === `Bearer ${key}` });
        res.setHeader("content-type", "application/json");
        if (req.url === "/api/v2/work/me") return res.end(JSON.stringify({ key: { name: "Laptop", app: "Claude Code", access: "Read and write back" } }));
        res.statusCode = 201;
        res.end(JSON.stringify({ session: WORK_SESSION, context: `This chat is recorded in Work as session ${WORK_SESSION}, not linked to a task yet.`, facts: "", transcript: { on: false, why: "copy", message: "" } }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const copy = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const npx = (home: string, args: string[], more: Record<string, string> = {}, input = "") =>
      command("npx", home, ["-y", "--offline", `file:${packed}`, "work-hook", ...args], { PATH: process.env.PATH, HOME: home, USERPROFILE: home, npm_config_cache: join(work, "npx-cache"), npm_config_update_notifier: "false", ...more }, input);
    try {
      const home = join(work, "npx-home");
      mkdirSync(join(home, ".claude"), { recursive: true });
      expect(await npx(home, ["--version"])).toMatchObject({ code: 0, stdout: "0.8.0\n" });
      const installed = await npx(home, ["install", copy, "--yes", "--key-store", "file"], { YOUGROW_WORK_KEY: key });
      expect(installed.code).toBe(0);
      const settings = JSON.parse(readFileSync(join(home, ".claude", "settings.json"), "utf8")) as { hooks: Record<string, unknown[]> };
      expect(Object.keys(settings.hooks).sort()).toEqual(["Notification", "PostCompact", "PreCompact", "PreToolUse", "SessionEnd", "SessionStart", "Stop", "StopFailure", "UserPromptSubmit"]);
      expect((await npx(home, ["entries", "--cloud"])).stdout).toContain("work-hook run start");
      expect((await npx(home, ["uninstall", "--yes"])).code).toBe(0);

      // A repo's committed hooks in a cloud session: `work-hook run <event>`, the copy and key from the environment.
      const cloud = join(work, "npx-cloud");
      mkdirSync(cloud, { recursive: true });
      const start = await npx(cloud, ["run", "start"], { YOUGROW_WORK_URL: copy, YOUGROW_WORK_KEY: key }, JSON.stringify({ session_id: SESSION, cwd: cloud, source: "startup" }));
      expect(start).toMatchObject({ code: 0, stdout: `This chat is recorded in Work as session ${WORK_SESSION}, not linked to a task yet.\n` });
      // An event it doesn't know ends quietly, as Claude Code needs.
      expect(await npx(cloud, ["run", "nonsense"], { YOUGROW_WORK_URL: copy, YOUGROW_WORK_KEY: key }, "{}")).toMatchObject({ code: 0, stdout: "" });
      expect(got.filter((g) => g.url === "/api/v2/work/sessions/events").map((g) => g.bearer)).toEqual([true]);
    } finally {
      server.close();
    }
  });
});
