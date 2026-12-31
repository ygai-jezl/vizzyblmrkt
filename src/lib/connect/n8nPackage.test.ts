import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { forTenant } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { seedBrand, setStopped } from "@/lib/tenant/testing/brand";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import {
  apiAddress,
  checkAnswer,
  deleteCall,
  eventCall,
  GROUP_SIZE,
  groupCall,
  groupResults,
  groupUser,
  refusalWords,
  updateCall,
  userPath,
  userResult,
  type Call,
  type GroupAnswer,
  type ReadDate,
  type Run,
  type UserFields,
} from "../../../sdk/n8n/nodes/YouGrow/calls";
import { __resetConnectionCaches } from "./connectionAuth";
import { createConnection } from "./keys";
import { RESERVED_USER_IDS, V2_LIMITS } from "./v2/contract";
import { handleBatch, handleDeleteUser, handleGetUser, handlePatchUser, handleUserEvent } from "./v2/http";

// What YouGrow's n8n node sends (sdk/n8n, Work task 85), answered by our own API v2. The node's own tests,
// `npm test` in its folder, run the built node with answers made up. n8n isn't installed here.

const ORIGIN = "https://yougrow.test";
const NOW = "2026-12-28T09:00:00.000Z";
const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "system" };
type Json = Record<string, unknown>;

/** The node reads dates with n8n's own Luxon. Here, ISO dates with a zone are all these tests use. */
const read: ReadDate = (value) => (typeof value === "string" && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null);
const RUN: Run = { began: NOW, executionId: "77", item: 0, nodeId: "node-1", runIndex: 0, workflowId: "workflow-1" };
/** A call for one user, by a run that began at `at`. */
const update = (id: unknown, fields: UserFields, at = NOW) => updateCall(id, fields, at, read)!;

/** One brand's product, and its API as the node reaches it. */
async function yougrow(password?: string) {
  const db = new FakeFirestore();
  seedBrand(db, "ten_A", { region: "eu" });
  const { connection, secret } = await createConnection(ctx, { name: "Fernhill Plant Care", kind: "custom" }, db);
  const call = async ({ answers, method, path, body }: Call): Promise<{ status: number; answer: Json }> => {
    const basic = Buffer.from(`${connection.keyId}:${password ?? secret}`).toString("base64");
    const url = `${apiAddress(`${ORIGIN}/`)}${path}`;
    const req = new Request(url, { method, headers: { authorization: `Basic ${basic}`, "content-type": "application/json" }, body: body && JSON.stringify(body) });
    // As Next hands our routes the id: read from the address, with its percent signs worked out.
    const [, , , , part, more] = new URL(url).pathname.split("/");
    const id = decodeURIComponent(part!);
    const res = await (id === "batch"
      ? handleBatch(req, { db })
      : more === "events"
        ? handleUserEvent(req, id, { db })
        : method === "DELETE"
          ? handleDeleteUser(req, id, { db })
          : handlePatchUser(req, id, { db }));
    const answer = res.status === 204 ? {} : ((await res.json()) as Json);
    // As the node does: our own yes is never taken for another site's.
    if (res.ok) checkAnswer({ answers, method, path }, res.status === 204 ? "" : answer);
    return { status: res.status, answer };
  };
  const count = async () => (await forTenant(ctx, db).productUsers.find({ limit: 1000 })).length;
  /** What YouGrow has of someone, as its API gives it back. */
  const kept = async (id: string) => {
    const basic = Buffer.from(`${connection.keyId}:${secret}`).toString("base64");
    const res = await handleGetUser(new Request(`${ORIGIN}/api/v2/users/${encodeURIComponent(id)}`, { headers: { authorization: `Basic ${basic}` } }), id, { db });
    return res.status === 200 ? ((await res.json()) as Json) : null;
  };
  /** Somebody stops the brand, or starts it again. */
  const stopped = (yes: boolean) => {
    setStopped(db, "ten_A", yes);
    __resetConnectionCaches();
  };
  return { call, count, kept, stopped };
}

beforeAll(() => {
  process.env.CONNECT_SECRET_ENC_KEY = "unit-test-connect-root-key-rotate-me";
});
beforeEach(() => {
  vi.stubEnv("API_V2_ENABLED", "true");
  __resetConnectionCaches();
  __resetRateLimitState();
});
afterEach(() => vi.unstubAllEnvs());

describe("the n8n node's calls, answered by our API", () => {
  it("creates a user with everything the node can send", async () => {
    const { call, kept } = await yougrow();
    const sent = update(41, {
      email: "sam@example.com",
      facts: { fact: [{ id: "plants_added", value: "3" }, { id: "plan", value: "pro" }] },
      firstName: "Sam",
      lastName: "Fern",
      marketingConsent: true,
      signedUpAt: "2026-12-28T10:00:00+01:00",
      steps: { step: [{ id: "first_plant", doneAt: NOW }, { id: "invite", doneAt: null }] },
      timezone: "Europe/London",
    });
    const { status, answer } = await call(sent);
    expect(status).toBe(200);
    // What our API has of them goes no further than the node.
    expect(userResult("41", answer)).toEqual({ userId: "41", status: "applied" });
    expect(await kept("41")).toMatchObject({
      userId: "41",
      email: "sam@example.com",
      firstName: "Sam",
      lastName: "Fern",
      timezone: "Europe/London",
      signedUpAt: "2026-12-28T09:00:00.000Z",
      consent: "consent",
      steps: { first_plant: NOW },
      facts: { plants_added: 3, plan: "pro" },
    });
  });

  it("keeps what a later call leaves out, and takes a no to marketing", async () => {
    const { call, kept } = await yougrow();
    await call(update("41", { email: "sam@example.com", firstName: "Sam", marketingConsent: true }));
    await call(update("41", { facts: { fact: [{ id: "plan", value: "pro" }] }, firstName: "" }));
    expect(await kept("41")).toMatchObject({ email: "sam@example.com", firstName: "Sam", facts: { plan: "pro" }, consent: "consent" });
    await call(update("41", { marketingConsent: null }));
    expect(await kept("41")).toMatchObject({ email: "sam@example.com", consent: "none" });
  });

  it("never lets an older yes write over a newer no, however it arrives", async () => {
    const { call, kept } = await yougrow();
    const [before, after] = ["2026-12-28T08:59:00.000Z", "2026-12-28T09:01:00.000Z"];
    await call(update("41", { email: "sam@example.com", marketingConsent: true }, before));
    // A list read at nine still has their yes. They say no a minute later, before their part of it is sent.
    const list = groupCall([groupUser("41", { marketingConsent: true }, NOW, read)!]);
    await call(update("41", { marketingConsent: false }, after));
    expect(groupResults([{ userId: "41" }], (await call(list)).answer as GroupAnswer)).toEqual([{ userId: "41", status: "ignored", reason: "stale_write" }]);
    // And one user's own call that got stuck on the way.
    const late = await call(update("41", { marketingConsent: true }));
    expect(userResult("41", late.answer)).toEqual({ userId: "41", status: "ignored", reason: "stale_write" });
    expect(await kept("41")).toMatchObject({ consent: "none" });
  });

  it("keeps a sign up that arrives just after the first step it was followed by", async () => {
    const { call, kept } = await yougrow();
    await call(update("41", { steps: { step: [{ id: "first_plant", doneAt: "2026-12-28T09:00:01.000Z" }] } }, "2026-12-28T09:00:01.000Z"));
    await call(update("41", { email: "sam@example.com", marketingConsent: true, signedUpAt: NOW }));
    expect(await kept("41")).toMatchObject({ email: "sam@example.com", signedUpAt: NOW, consent: "consent", steps: { first_plant: "2026-12-28T09:00:01.000Z" } });
  });

  it("says which field our API couldn't read, and that a bad email is an error", async () => {
    const { call, kept } = await yougrow();
    const zone = await call(update("41", { email: "sam@example.com", timezone: "Mars" }));
    expect(userResult("41", zone.answer)).toEqual({ userId: "41", status: "applied", reason: expect.stringContaining("timezone: ") as string });
    const email = await call(update("42", { email: "Sam", firstName: "Sam" }));
    expect(() => userResult("42", email.answer)).toThrow("YouGrow can't read this user's email");
    expect(await kept("42")).toMatchObject({ email: null, firstName: "Sam" });
    const people = [groupUser("43", { email: "Ana" }, NOW, read)!, groupUser("44", { email: "ben@example.com" }, NOW, read)!];
    expect(groupResults(people, (await call(groupCall(people))).answer as GroupAnswer)).toEqual([
      { userId: "43", status: "failed", reason: expect.stringContaining("email: ") as string },
      { userId: "44", status: "applied" },
    ]);
  });

  it("sends a full group, and names the one user that didn't go in", async () => {
    expect(GROUP_SIZE).toBe(V2_LIMITS.maxBatch);
    const { call, count, kept } = await yougrow();
    const people = Array.from({ length: GROUP_SIZE }, (_, i) =>
      groupUser(
        i + 1,
        { email: `person${i + 1}@example.com`, marketingConsent: i === 0, signedUpAt: "2026-01-05", ...(i === 6 ? { steps: { step: [{ id: "Not A Step", doneAt: NOW }] } } : {}) },
        NOW,
        read,
      )!,
    );
    const { status, answer } = await call(groupCall(people));
    expect(status).toBe(200);
    const results = groupResults(people, answer as GroupAnswer);
    expect(results).toHaveLength(GROUP_SIZE);
    expect(results.filter((r) => r.status !== "applied")).toEqual([{ userId: "7", status: "failed", reason: expect.stringContaining("steps") as string }]);
    expect(await count()).toBe(GROUP_SIZE - 1);
    // By a run that began earlier: what's newer stays, and the node says so.
    const late = await call(groupCall([groupUser(1, { firstName: "Old" }, "2026-12-27T09:00:00.000Z", read)!]));
    expect(groupResults([{ userId: "1" }], late.answer as GroupAnswer)).toEqual([{ userId: "1", status: "ignored", reason: "stale_write" }]);
    expect(await kept("1")).toMatchObject({ email: "person1@example.com", firstName: null, consent: "consent", signedUpAt: "2026-01-05T00:00:00.000Z" });
    expect(await kept("2")).toMatchObject({ consent: "none" });
  });

  it("deletes a user, and doesn't mind being asked twice", async () => {
    const { call, kept } = await yougrow();
    await call(update("team/41 b", { email: "sam@example.com" }));
    expect(await kept("team/41 b")).toMatchObject({ userId: "team/41 b" });
    expect((await call(deleteCall("team/41 b"))).status).toBe(204);
    expect((await call(deleteCall("team/41 b"))).status).toBe(204);
    expect(await kept("team/41 b")).toBeNull();
    // An answer about marketing that was still on its way doesn't bring them back.
    const late = await call(update("team/41 b", { email: "sam@example.com", marketingConsent: true }, "2026-01-05T09:00:00.000Z"));
    expect(userResult("team/41 b", late.answer)).toMatchObject({ status: "ignored", reason: "deleted_later" });
    expect(await kept("team/41 b")).toBeNull();
  });

  it("records an event once, however often the same run tries", async () => {
    const { call } = await yougrow();
    await call(update("41", { email: "sam@example.com" }));
    const exported = (run: Run) => eventCall("41", "report.exported", { happenedAt: "2026-12-28", properties: { property: [{ name: "pages", value: "12" }] } }, run, read);
    expect((await call(exported(RUN))).answer).toEqual({ recorded: true, duplicate: false });
    expect((await call(exported(RUN))).answer).toMatchObject({ duplicate: true });
    expect((await call(exported({ ...RUN, executionId: "78" }))).answer).toEqual({ recorded: true, duplicate: false });
    // With no run to name there's no key, and our API takes it as a new event each time.
    const unnamed = exported({ ...RUN, executionId: undefined });
    expect([(await call(unnamed)).answer, (await call(unnamed)).answer]).toEqual([
      { recorded: true, duplicate: false },
      { recorded: true, duplicate: false },
    ]);
  });

  it("has its own words for each way our API says no", async () => {
    const wrong = await (await yougrow("not-the-secret")).call(update("41", { firstName: "Sam" }));
    expect(refusalWords(String(wrong.status), wrong.answer)?.message).toBe("The Key ID or the Secret isn't right");

    const brand = await yougrow();
    const { call } = brand;
    const stranger = await call(eventCall("41", "report.exported", {}, RUN, read));
    expect(refusalWords(String(stranger.status), stranger.answer)?.message).toBe("YouGrow doesn't know this user yet");

    const step = await call(update("41", { steps: { step: [{ id: "Not A Step", doneAt: NOW }] } }));
    expect(refusalWords(String(step.status), step.answer)).toMatchObject({ message: "YouGrow can't take steps.Not A Step" });
    const named = await call(eventCall("41", "Report Exported", {}, RUN, read));
    expect(refusalWords(String(named.status), named.answer)?.description).toContain("lower-case, dot-separated");

    brand.stopped(true);
    const shut = await call(update("41", { firstName: "Sam" }));
    expect(refusalWords(String(shut.status), shut.answer)?.message).toBe("This brand is stopped in YouGrow");
    brand.stopped(false);

    vi.stubEnv("API_V2_ENABLED", "false");
    const off = await call(update("41", { firstName: "Sam" }));
    expect(refusalWords(String(off.status), off.answer)?.message).toBe("This copy of YouGrow doesn't take users from products yet");
  });

  it("of a stopped brand, still deletes a user and keeps their no, as its words say", async () => {
    const { call, kept, stopped } = await yougrow();
    for (const id of ["41", "42"]) await call(update(id, { email: `${id}@example.com`, firstName: "Sam", marketingConsent: true }));
    stopped(true);
    const no = groupCall([groupUser("41", { firstName: "Alex", marketingConsent: false }, new Date(Date.parse(NOW) + 60_000).toISOString(), read)!]);
    expect((await call(no)).status).toBe(403);
    expect((await call(deleteCall("42"))).status).toBe(204);
    stopped(false);
    expect(await kept("41")).toMatchObject({ firstName: "Sam", consent: "none" });
    expect(await kept("42")).toBeNull();
  });

  it("refuses the ids our addresses can't carry, before it calls", () => {
    for (const id of RESERVED_USER_IDS) expect(() => userPath(id)).toThrow(`can't be "${id}"`);
    expect(userPath("41 b")).toEqual({ id: "41 b", path: "users/41%20b" });
  });
});

describe("the n8n node's words", () => {
  const file = (name: string) => readFileSync(new URL(`../../../sdk/n8n/${name}`, import.meta.url), "utf8");

  it.each(["README.md", "package.json", "nodes/YouGrow/calls.ts", "nodes/YouGrow/descriptions.ts", "credentials/YouGrowApi.credentials.ts"])("%s keeps to our writing rules", (name) => {
    expect(dashesIn(file(name))).toEqual([]);
    expect(aiTellsIn(file(name))).toEqual([]);
  });
});
