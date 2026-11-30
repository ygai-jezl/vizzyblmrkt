import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import type { HttpAnswer } from "../src/workHook/transcript.js";
import type { Requester } from "../src/workHook/run.js";
import type { Runner } from "../src/workHook/keychain.js";
import { workKeyChecksum } from "../src/workHook/keychain.js";
import { pathsFor, type HookPaths } from "../src/workHook/state.js";

/**
 * Made up things for the hook's tests: a Work key with a good checksum, made in code each time so no
 * whole key is ever written in a file; a throwaway home folder; and fakes for Work and for the
 * programs the hook runs. No real key, keychain or address is used.
 */

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function madeUpWorkKey(): string {
  const bytes = randomBytes(63);
  const id = Array.from(bytes.subarray(0, 20), (b) => BASE32[b & 31]).join("");
  const secret = Array.from(bytes.subarray(20), (b) => B64URL[b & 63]).join("");
  const body = ["yg", "w_", id, "_", secret].join("");
  return body + workKeyChecksum(body);
}

export const SESSION = "7f3c2a10-5b9d-4e1f-8c6a-000000000001";
export const WORK_SESSION = "ws_abcdefghijklmnopqrst";
export const COPY = "https://app.hearth.example";

export interface TempHome {
  home: string;
  paths: HookPaths;
  done: () => void;
}

export function tempHome(): TempHome {
  const home = mkdtempSync(join(tmpdir(), "yougrow-hook-"));
  return { home, paths: pathsFor(home), done: () => rmSync(home, { recursive: true, force: true }) };
}

export interface Sent {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Buffer | undefined;
  json: Record<string, unknown> | null;
}

/** A fake Work: answers each request from `answer`, and keeps what was sent. */
export function fakeWork(answer: (r: Sent) => HttpAnswer | Promise<HttpAnswer>): { request: Requester; sent: Sent[] } {
  const sent: Sent[] = [];
  const request: Requester = async (o) => {
    let json: Record<string, unknown> | null = null;
    if (o.body && o.headers["content-type"] === "application/json") json = JSON.parse(o.body.toString("utf8")) as Record<string, unknown>;
    const r: Sent = { method: o.method, url: o.url, headers: o.headers, body: o.body, json };
    sent.push(r);
    return answer(r);
  };
  return { request, sent };
}

export const answer = (status: number, body: Record<string, unknown> | null = {}): HttpAnswer => ({ status, body, retryAfter: null });

/** A session event's answer from Work, with the transcript on from part 1. */
export const started = (more: Record<string, unknown> = {}): HttpAnswer =>
  answer(201, {
    session: WORK_SESSION,
    task: { ref: 42, title: "Order cut-off time on the website" },
    context: `This chat is recorded in Work as session ${WORK_SESSION} for Work task 42, Order cut-off time on the website.`,
    facts: `This chat is Work session ${WORK_SESSION}, on Work task 42 Order cut-off time on the website.`,
    transcript: { on: true, nextPart: 1, offset: 0, minScan: 1 },
    ...more,
  });

export interface RunCall {
  file: string;
  args: readonly string[];
  input: string | undefined;
  env: NodeJS.ProcessEnv | undefined;
}

/** A fake for the programs the hook runs (git, security, secret-tool), keeping every call. */
export function fakeRunner(answer: (c: RunCall) => { code: number; stdout: string }): { run: Runner; calls: RunCall[] } {
  const calls: RunCall[] = [];
  const run: Runner = async (file, args, o) => {
    const c = { file, args, input: o.input, env: o.env };
    calls.push(c);
    return answer(c);
  };
  return { run, calls };
}

/** A runner where git answers nothing, as in a folder that isn't a repo. */
export const noGit = fakeRunner(() => ({ code: 128, stdout: "" })).run;
