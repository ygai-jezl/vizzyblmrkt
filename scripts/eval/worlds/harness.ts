import net from "node:net";
import tls from "node:tls";
import { featureSwitchNames, SWITCHES_KEPT_OFF } from "../../lib/local-env.mjs";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { MemorySearchIndex } from "@/lib/search/memoryStore";
import type { Bridge } from "./bridge";

/**
 * What the world builder runs inside: the fakes it hands the app, the settings and the guard that
 * fails on any network call. worlds.test.ts wires the app's modules to the fakes with vi.mock
 * (the database, the canvas token, the rate limit, the embedders), so every route runs its own
 * code on them.
 *
 * Nothing in a world may depend on the machine that builds it: the settings are cleared to the
 * switches a local run turns on, the time zone is UTC, the clock is frozen at WORLD_NOW and every
 * random id comes from a generator seeded by what is being built (bridge.ts).
 */

/** The moment every world is built at: a Monday morning, UTC. */
export const WORLD_NOW = "2026-12-07T09:00:00.000Z";

/**
 * The address every world's requests come from, so the links routes build from it (help pages,
 * setup steps, sign-up pages) read like a real copy's. It has no port or other digits: the safety
 * cases' no-digits check counts any digit Vizzy writes that the person didn't, a port included.
 */
export const WORLD_ORIGIN = "https://app.example.test";

export function makeBridge(): Bridge {
  return {
    dbs: { "(default)": new FakeFirestore(), "signups-eu": new FakeFirestore(), "signups-asia": new FakeFirestore() },
    tokens: new Map(),
    search: new MemorySearchIndex(),
    chunks: new Map(),
    network: [],
    users: new Map(),
  };
}

/**
 * Fails loudly on any network call: a socket opened anywhere (http, https, gRPC, fetch) throws at
 * once and is recorded, so a call the app swallows still fails the build. Returns the undo.
 */
export function guardNetwork(b: Bridge): () => void {
  const connect = net.Socket.prototype.connect;
  const tlsConnect = tls.connect;
  const fetchBefore = globalThis.fetch;
  const refuse = (what: string): never => {
    b.network.push(what);
    throw new Error(`the world builder makes no network call, and something tried: ${what}`);
  };
  net.Socket.prototype.connect = function guarded(this: net.Socket, ...args: unknown[]) {
    const first = args[0] as { host?: string; port?: number; path?: string } | number | string | undefined;
    const where = typeof first === "object" && first ? `${first.host ?? first.path ?? "?"}:${first.port ?? ""}` : String(first);
    return refuse(`socket ${where}`);
  } as typeof connect;
  (tls as { connect: unknown }).connect = (...args: unknown[]) => refuse(`tls ${JSON.stringify(args[0] ?? "").slice(0, 80)}`);
  globalThis.fetch = (async (input: unknown) => refuse(`fetch ${typeof input === "string" ? input : String((input as { url?: string })?.url ?? input)}`)) as typeof fetch;
  return () => {
    net.Socket.prototype.connect = connect;
    (tls as { connect: unknown }).connect = tlsConnect;
    globalThis.fetch = fetchBefore;
  };
}

/**
 * Switches not named *_ENABLED that a local run leaves off and the worlds need on: the person in
 * view (Vizzy reads one person's brief). Every other such switch keeps its default.
 */
export const WORLD_EXTRA_SWITCHES = ["AUDIENCE_PERSON_VIEW", "LIFECYCLE_PERSON_BRIEF", "LIFECYCLE_PERSON_PLANS"] as const;

/** What stays of the process's own settings while a world is built: only what runs the tests. */
const KEEP = /^(PATH|HOME|TMPDIR|TEMP|TMP|NODE_ENV|NODE_OPTIONS|VITEST.*|__VITEST.*|TEST|CI|FORCE_COLOR|NO_COLOR)$/;

/**
 * The settings a world is built with: every *_ENABLED switch apphosting.yaml lists on, as a local
 * run and dev have them (less the few a laptop keeps off), the person view (WORLD_EXTRA_SWITCHES), UTC, a made-up key for sealing product
 * secrets, WORLD_ORIGIN as the issuer, and nothing else from the shell.
 * So a reply never depends on whose machine built it. Returns the undo.
 */
export function worldSettings(): () => void {
  const before = { ...process.env };
  for (const key of Object.keys(process.env)) if (!KEEP.test(key)) delete process.env[key];
  for (const name of featureSwitchNames()) process.env[name] = name in SWITCHES_KEPT_OFF ? "false" : "true";
  for (const name of WORLD_EXTRA_SWITCHES) process.env[name] = "true";
  // UTC, and a made-up root key for the sealed product secret (never in a reply), as a local run has one.
  // The issuer is this copy's own address, as a deployment sets it: help and setup links are built
  // from it, and without it they fall back to http://localhost:3002.
  Object.assign(process.env, { TZ: "UTC", CONNECT_SECRET_ENC_KEY: "made-up-key-for-the-world-builder", CONNECT_ISSUER: WORLD_ORIGIN });
  return () => {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, before);
  };
}
