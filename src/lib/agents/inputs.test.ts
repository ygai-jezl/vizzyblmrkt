import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOOP_DAYS, loopDayId } from "@/lib/tenant/loops";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { LoopStamp, Made } from "@/lib/types/loopStamp";
import { STAMP_MAX_BYTES } from "@/lib/types/loopStamp";
import {
  envelopeInputs,
  envelopeRefs,
  forgetSeenInputs,
  h12,
  hashedRef,
  inputRef,
  INPUT_KINDS,
  INPUTS_CAPS,
  keepInputs,
  keepTurnInputs,
  packHash,
  partHash,
  partOf,
  readInputs,
  stampWithPack,
  withInputs,
  type InputKind,
} from "./inputs";
import { contextEnvelope } from "./agentRuntime";
import { countVizzyTurn, newTurnTrace, traceEvent } from "./vizzyTrace";

// The inputs (STAMP_INPUTS_ENABLED): what went into Hearth Bakery's Vizzy answers and article
// drafts, kept by id in its own region, never words and never a person's id.

const hearth: TenantContext = { tenantId: "ten_hearth", region: "us", source: "idtoken", userId: "usr_maya", role: "admin" };
const lumen: TenantContext = { tenantId: "ten_lumen", region: "us", source: "idtoken", userId: "usr_ana", role: "admin" };
const NOW = new Date("2026-12-03T10:00:00.000Z");
const DAY = 86_400_000;

let db: FakeFirestore;
const deps = (now = NOW) => ({ db: db as unknown as FirestoreLike, now });
const both = () => {
  vi.stubEnv("STAMP_INPUTS_ENABLED", "true");
  vi.stubEnv("VIZZY_TRACE_ENABLED", "true");
};
const loopDocs = () => db.dump(LOOP_DAYS) as Array<Record<string, unknown>>;
/** Hold every create in the fake database until the returned function is called, as a slow regional write. */
const holdCreates = (): (() => void) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  db.createWaits = () => held;
  return release;
};

beforeEach(() => {
  db = new FakeFirestore();
  forgetSeenInputs();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

interface Golden {
  refs: Array<{ name: string; kind: InputKind; id: string; ver: string | number | null; ref: string | null }>;
  envelopes: Array<{ name: string; payload: Record<string, unknown>; mode: string | null; refs: string[]; part: string }>;
  parts: Array<{ name: string; refs: string[]; part: string }>;
  packs: Array<{ name: string; env: string; tokens: string[]; pack: string }>;
}
const golden = JSON.parse(readFileSync(join(process.cwd(), "agents/root_agent/tests/data/inputs.golden.json"), "utf8")) as Golden;

describe("the shared examples (agents/root_agent/tests/data/inputs.golden.json, tested by pytest too)", () => {
  it.each(golden.refs.map((x) => [x.name, x] as const))("ref: %s", (_name, x) => {
    expect(inputRef(x.kind, x.id, x.ver)).toBe(x.ref);
  });
  it.each(golden.envelopes.map((x) => [x.name, x] as const))("envelope: %s", (_name, x) => {
    expect(envelopeRefs(x.payload, x.mode)).toEqual(x.refs);
    expect(partHash(x.refs)).toBe(x.part);
  });
  it.each(golden.parts.map((x) => [x.name, x] as const))("part: %s", (_name, x) => {
    expect(partHash(x.refs)).toBe(x.part);
  });
  it.each(golden.packs.map((x) => [x.name, x] as const))("pack: %s", (_name, x) => {
    expect(packHash(x.env, x.tokens)).toBe(x.pack);
  });
  it("covers every kind it names, and no envelope example keeps a person's id or the words of a page", () => {
    for (const k of new Set(golden.refs.map((r) => r.kind))) expect(Object.keys(INPUT_KINDS)).toContain(k);
    const json = JSON.stringify(golden.envelopes.map((e) => e.refs));
    for (const secret of ["p_9f8e7d", "Clay Club", "ten_alpha_u_1", "tok.abc", "tr_2"]) expect(json, secret).not.toContain(secret);
  });
});

describe("refs and parts", () => {
  it("keeps a ref over 80 characters, or with a space or words in it, as a hash, never cut", () => {
    const long = inputRef("hit", `article:${"x".repeat(90)}`)!;
    expect(long).toMatch(/^hit:#[0-9a-f]{12}$/);
    expect(inputRef("hit", "knowledge:a page with words")).toMatch(/^hit:#[0-9a-f]{12}$/);
    expect(inputRef("bf", null)).toBeNull();
    expect(hashedRef("cl", "Brand map", undefined, undefined, "Subject: Bread.")).toMatch(/^cl:[0-9a-f]{12}$/);
  });

  it("keeps at most 200 refs a part, the reply's hash always among them, and counts the rest as over", () => {
    const many = Array.from({ length: 250 }, (_, i) => `bf:bf_${String(i).padStart(16, "0")}`);
    const p = partOf([...many, "r:ffffffffffff", "not a ref", "zz:unknown_kind", null]);
    expect(p.refs).toHaveLength(INPUTS_CAPS.refs);
    expect(p.refs).toContain("r:ffffffffffff");
    expect(p.over).toBe(51);
    expect(p.refs.every((r) => r.length <= INPUTS_CAPS.refChars)).toBe(true);
    expect(p.part).toBe(partHash(p.refs));
  });
});

describe("the envelope part (packEnv)", () => {
  const ctx = { tenantId: "ten_hearth", region: "eu" as const, source: "idtoken" as const, userId: "ten_hearth_usr_maya" };
  const text = () =>
    contextEnvelope(ctx, "tr_9", "thinking", { ctxToken: "tok.sig", page: "People › Sam Rivers", personId: "p_123abc", journeyId: "jr_7", locale: "de", profileRev: "41" }) +
    'Why did {"x": 1}] sign-ups drop?';

  it("sends the message as it was while either switch is off", () => {
    expect(envelopeInputs(text(), "thinking")).toBeNull();
    vi.stubEnv("STAMP_INPUTS_ENABLED", "true");
    expect(envelopeInputs(text(), "thinking")).toBeNull();
    vi.stubEnv("STAMP_INPUTS_ENABLED", "false");
    vi.stubEnv("VIZZY_TRACE_ENABLED", "true");
    expect(envelopeInputs(text(), "thinking")).toBeNull();
  });

  it("adds packEnv to the same envelope, leaves the person's words as they were, and keeps no id of a person and no words", () => {
    both();
    const r = envelopeInputs(text(), "thinking")!;
    expect(r.env.refs).toEqual(["env:journeyId=jr_7", "env:locale=de", "env:mode=thinking", `env:page=#${h12("People › Sam Rivers")}`, "env:personId=1", "env:profileRev=41"]);
    expect(r.env.part).toBe(partHash(r.env.refs));
    const before = text();
    const at = before.indexOf("] [mode:");
    expect(r.message).toBe(`${before.slice(0, at - 1)},"packEnv":"${r.env.part}"}${before.slice(at)}`);
    expect(r.message.endsWith('[mode:thinking] Why did {"x": 1}] sign-ups drop?')).toBe(true);
    for (const secret of ["p_123abc", "Sam Rivers", "usr_maya", "tok.sig", "tr_9"]) expect(JSON.stringify(r.env), secret).not.toContain(secret);
  });

  it("leaves a message with no envelope as it was", () => {
    both();
    expect(envelopeInputs("hello", "fast")).toBeNull();
    expect(envelopeInputs("[ctx:{not json", "fast")).toBeNull();
  });
});

describe("a covered route's part (withInputs)", () => {
  const reply = { status: 200, body: { rev: 3, facts: [{ kind: "goal", text: "A hundred sign-ups by spring" }] }, refs: ["bp:profile@3", "bf:bf_0123456789abcdef"] };

  it("changes nothing and writes nothing while either switch is off", async () => {
    vi.stubEnv("STAMP_INPUTS_ENABLED", "true");
    expect(await withInputs(hearth, reply, deps())).toEqual({ status: 200, body: reply.body });
    vi.stubEnv("STAMP_INPUTS_ENABLED", "");
    vi.stubEnv("VIZZY_TRACE_ENABLED", "true");
    expect(await withInputs(hearth, reply, deps())).toEqual({ status: 200, body: reply.body });
    expect(loopDocs()).toEqual([]);
  });

  it("adds packPart and keeps the part's refs only, no words, in the brand's own ip: document", async () => {
    both();
    const r = await withInputs(hearth, reply, deps());
    const part = (r.body as { packPart: string }).packPart;
    expect(part).toMatch(/^[0-9a-f]{12}$/);
    expect(r.body).toEqual({ ...reply.body, packPart: part });
    expect(r).not.toHaveProperty("refs");
    const doc = db.raw(LOOP_DAYS, loopDayId.part(hearth.tenantId, part))!;
    expect(doc.tenantId).toBe(hearth.tenantId);
    expect((doc.d as { refs: string[] }).refs).toEqual(["bf:bf_0123456789abcdef", "bp:profile@3", hashedRef("r", JSON.stringify(reply.body))]);
    expect((doc.ttlAt as Date).getTime()).toBe(NOW.getTime() + 400 * DAY);
    expect(JSON.stringify(doc)).not.toMatch(/sign-ups|goal|usr_maya/);
  });

  it("gives a changed reply a new part, though no id moved", async () => {
    both();
    const a = (await withInputs(hearth, reply, deps())).body as { packPart: string };
    const b = (await withInputs(hearth, { ...reply, body: { ...reply.body, rev: 4 } }, deps())).body as { packPart: string };
    expect(a.packPart).not.toBe(b.packPart);
  });

  it("leaves anything but a 200 as it was, and a part it couldn't keep out, never the reply", async () => {
    both();
    expect(await withInputs(hearth, { status: 404, body: { error: "not_found" }, refs: [] }, deps())).toEqual({ status: 404, body: { error: "not_found" } });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    db.createFails = () => true;
    expect(await withInputs(hearth, reply, deps())).toEqual({ status: 200, body: reply.body });
  });

  it("leaves packPart out when the part isn't kept in time, and names it once the late write lands", async () => {
    both();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const release = holdCreates();
    expect(await withInputs(hearth, reply, { ...deps(), waitMs: 5 })).toEqual({ status: 200, body: reply.body });
    expect(warned).toHaveBeenCalledWith("[inputs] keeping a part took over 5 ms: left out");
    expect(loopDocs()).toEqual([]);
    release();
    await vi.waitFor(() => expect(loopDocs()).toHaveLength(1));
    const again = (await withInputs(hearth, reply, { ...deps(), waitMs: 5 })).body as { packPart: string };
    expect(db.raw(LOOP_DAYS, loopDayId.part(hearth.tenantId, again.packPart))).toBeDefined();
  });

  it("writes a part once in a week from one process, and moves its time to live on at most once a week", async () => {
    both();
    const part = ((await withInputs(hearth, reply, deps())).body as { packPart: string }).packPart;
    const id = loopDayId.part(hearth.tenantId, part);
    await withInputs(hearth, reply, deps(new Date(NOW.getTime() + 6 * DAY)));
    expect(db.writeCountFor(LOOP_DAYS, id)).toBe(1);
    // Another process (nothing seen) a day later: the stored time to live is fresh, so nothing is written.
    forgetSeenInputs();
    await withInputs(hearth, reply, deps(new Date(NOW.getTime() + DAY)));
    expect(db.writeCountFor(LOOP_DAYS, id)).toBe(1);
    // Eight days on, it moves on, once.
    forgetSeenInputs();
    const later = new Date(NOW.getTime() + 8 * DAY);
    await withInputs(hearth, reply, deps(later));
    await withInputs(hearth, reply, deps(new Date(later.getTime() + DAY)));
    expect(db.writeCountFor(LOOP_DAYS, id)).toBe(2);
    expect((db.raw(LOOP_DAYS, id)!.ttlAt as Date).getTime()).toBe(later.getTime() + 400 * DAY);
  });
});

/** A stamped model reply naming a pack, and its part tokens when given. */
const stamped = (pack: string, parts?: string[]) => ({
  content: { role: "model", parts: [{ text: "Hi" }] },
  custom_metadata: { vizzy: { s: 1, vz: "3fa91c", core: "f20114", code: "b7e402", agent: "vizzy_root#f20114", model: "gemini-3.8-flash", think: "thinking", adk: "2.2.0", pack, ...(parts ? { parts } : {}) } },
});

describe("a chat turn's lists (keepTurnInputs)", () => {
  const env = { refs: ["env:locale=de", "env:mode=thinking", "env:personId=1"], part: partHash(["env:locale=de", "env:mode=thinking", "env:personId=1"]) };
  const tokens = ["0a1b2c3d4e5f", "t:get_usage#4e5f6a"];

  it("does nothing while the switches are off (no envelope part)", async () => {
    const trace = newTurnTrace();
    traceEvent(stamped(packHash(env.part, tokens), tokens), trace);
    await keepTurnInputs(hearth, null, trace, deps());
    expect(trace.inputs).toBeUndefined();
    expect(loopDocs()).toEqual([]);
  });

  it("keeps a pack that adds up, with the envelope's refs and the tokens, and counts it", async () => {
    both();
    const pack = packHash(env.part, tokens);
    const trace = newTurnTrace();
    traceEvent(stamped(pack, tokens), trace);
    traceEvent(stamped(pack), trace);
    await keepTurnInputs(hearth, env, trace, deps());
    expect(trace.inputs).toEqual({ with: 1, without: 0, kept: 1, failed: 0, mismatch: 0, over: 0 });
    const doc = db.raw(LOOP_DAYS, loopDayId.inputs(hearth.tenantId, pack))!;
    expect(doc.d).toEqual({ s: 1, env: env.refs, parts: tokens, first: "2026-12-03" });
  });

  it("counts a pack that doesn't add up as a mismatch and never keeps it", async () => {
    both();
    const trace = newTurnTrace();
    traceEvent(stamped("abcdefabcdef", tokens), trace);
    await keepTurnInputs(hearth, env, trace, deps());
    expect(trace.inputs).toEqual({ with: 1, without: 0, kept: 0, failed: 0, mismatch: 1, over: 0 });
    expect(loopDocs()).toEqual([]);
  });

  it("keeps a pack of the envelope alone with no tokens, and counts one whose tokens never came as over", async () => {
    both();
    const trace = newTurnTrace();
    traceEvent(stamped(packHash(env.part, [])), trace);
    traceEvent(stamped("111111111111"), trace);
    await keepTurnInputs(hearth, env, trace, deps());
    expect(trace.inputs).toEqual({ with: 1, without: 0, kept: 1, failed: 0, mismatch: 0, over: 1 });
  });

  it("keeps the last 8 packs of a turn whose inputs grow, so the answer's own pack is kept, and counts the first as over", async () => {
    both();
    // Each model call after a tool round reads one more reply, as Vizzy stamps them: 9 packs, each
    // holding every token before it.
    const grown = Array.from({ length: 9 }, (_, i) => Array.from({ length: i + 1 }, (_, j) => `t:get_work#${String(j).padStart(6, "0")}`));
    const packs = grown.map((t) => packHash(env.part, t));
    const trace = newTurnTrace();
    grown.forEach((t, i) => traceEvent(stamped(packs[i]!, t), trace));
    expect(trace.packs.size).toBe(INPUTS_CAPS.packs);
    await keepTurnInputs(hearth, env, trace, deps());
    expect(trace.inputs).toEqual({ with: 1, without: 0, kept: 8, failed: 0, mismatch: 0, over: 1 });
    const final = db.raw(LOOP_DAYS, loopDayId.inputs(hearth.tenantId, packs[8]!));
    expect((final?.d as { parts: string[] }).parts).toEqual(grown[8]);
    expect(db.raw(LOOP_DAYS, loopDayId.inputs(hearth.tenantId, packs[0]!))).toBeUndefined();
  });

  it("counts a stamped turn with no pack as without, and a write that fails as failed", async () => {
    both();
    const none = newTurnTrace();
    traceEvent({ ...stamped("x"), custom_metadata: { vizzy: { ...stamped("x").custom_metadata.vizzy, pack: undefined } } }, none);
    await keepTurnInputs(hearth, env, none, deps());
    expect(none.inputs).toMatchObject({ with: 0, without: 1 });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    db.createFails = () => true;
    const trace = newTurnTrace();
    traceEvent(stamped(packHash(env.part, tokens), tokens), trace);
    await keepTurnInputs(hearth, env, trace, deps());
    expect(trace.inputs).toMatchObject({ kept: 0, failed: 1 });
  });

  it("adds the counts to the brand's week in the same write, only with the switch on", async () => {
    both();
    const trace = newTurnTrace();
    traceEvent(stamped(packHash(env.part, tokens), tokens), trace);
    await keepTurnInputs(hearth, env, trace, deps());
    await countVizzyTurn(hearth, trace, "done", "thinking", deps());
    const week = db.raw(LOOP_DAYS, loopDayId.vizzyWeek(hearth.tenantId, "2026-W49")) as { d: { inputs: Record<string, number> } };
    expect(week.d.inputs).toEqual({ with: 1, kept: 1 });
    vi.stubEnv("STAMP_INPUTS_ENABLED", "false");
    const db2 = new FakeFirestore();
    await countVizzyTurn(hearth, trace, "done", "thinking", { db: db2 as unknown as FirestoreLike, now: NOW });
    expect((db2.dump(LOOP_DAYS)[0] as { d: Record<string, unknown> }).d).not.toHaveProperty("inputs");
  });
});

describe("the writer's list (keepInputs) and the stamp", () => {
  const refs = ["q:q_bread", "ll:lrn_0a1b2c", hashedRef("know", "https://hearth.example/flour")];

  it("keeps nothing and gives no pack while the switch is off", async () => {
    expect(await keepInputs(hearth, refs, deps())).toBeNull();
    expect(loopDocs()).toEqual([]);
  });

  it("keeps the refs as the brand's in: list and gives its pack", async () => {
    vi.stubEnv("STAMP_INPUTS_ENABLED", "true");
    const pack = (await keepInputs(hearth, refs, deps()))!;
    expect(pack).toBe(packHash(partHash(refs), []));
    expect(db.raw(LOOP_DAYS, loopDayId.inputs(hearth.tenantId, pack))!.d).toEqual({ s: 1, refs: [...refs].sort(), first: "2026-12-03" });
  });

  it("gives no pack when the list isn't kept in time, or its write fails, and never throws", async () => {
    vi.stubEnv("STAMP_INPUTS_ENABLED", "true");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const release = holdCreates();
    expect(await keepInputs(hearth, refs, { ...deps(), waitMs: 5 })).toBeNull();
    release();
    await vi.waitFor(() => expect(loopDocs()).toHaveLength(1));
    vi.restoreAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    forgetSeenInputs();
    db.createFails = () => true;
    expect(await keepInputs(hearth, ["q:q_rye"], deps())).toBeNull();
  });

  const stamp: LoopStamp = {
    made: "m1.blog_write.0.n",
    kind: "blog_write",
    scope: "blog_write",
    v: 0,
    arm: "none",
    items: [],
    prompt: "content.blog_draft@3#a1b2c3",
    tokens: { rules: 0, examples: 0 },
    at: "2026-12-03T10:00:00.000Z",
  };

  it("puts the pack on a stamp when it fits, and leaves an unstamped record or a full stamp as it was", () => {
    expect(stampWithPack(stamp, "0123456789ab")).toEqual({ ...stamp, pack: "0123456789ab" });
    expect(stampWithPack(stamp, null)).toBe(stamp);
    expect(stampWithPack(stamp, "not hex")).toBe(stamp);
    const unstamped: Made = { unstamped: "loops_off" };
    expect(stampWithPack(unstamped, "0123456789ab")).toBe(unstamped);
    const full: LoopStamp = {
      ...stamp,
      prompt: "p".repeat(65),
      items: Array.from({ length: 8 }, (_, i) => `item_${i}_xxxxxxxxx`),
      sources: ["refs:12", "best_of:12", "fallback_drawn", "not_learning"],
      root: "m1.blog_write.0.n.abcdef",
      by: "vizzy",
    };
    const room = STAMP_MAX_BYTES - new TextEncoder().encode(JSON.stringify(full)).length;
    expect(room).toBeGreaterThanOrEqual(0);
    expect(room).toBeLessThan(`,"pack":"0123456789ab"`.length);
    expect(stampWithPack(full, "0123456789ab")).toBe(full);
  });
});

describe("reading them back (readInputs)", () => {
  const tenant = (rev: number) => ({
    tenantName: "Hearth Bakery",
    rootDomain: "hearth.example",
    status: "active",
    region: "us",
    allowedOrigins: [],
    ownerId: "usr_owner",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    businessProfile: { status: "done", answers: {}, rev, startedAt: "2026-11-25T09:00:00.000Z" },
  });
  const seedTurn = async () => {
    both();
    db.seed("tenants", hearth.tenantId, tenant(3));
    db.seed("business_facts", "bf_0000000000000001", { tenantId: hearth.tenantId, kind: "goal", text: "words" });
    db.seed("brand_notes", "bn_kept0001", { tenantId: hearth.tenantId, updatedAt: "2026-12-01T10:00:00.000Z" });
    db.seed("brand_skills", "bs_kept", { tenantId: hearth.tenantId, on: { version: 2 } });
    db.seed("brand_skills", "bs_newer", { tenantId: hearth.tenantId, on: { version: 3 } });
    db.seed("brand_skills", "bs_off", { tenantId: hearth.tenantId, on: null });
    db.seed("brand_skills", "bs_theirs", { tenantId: lumen.tenantId, on: { version: 1 } });
    db.seed("brand_notes", "bn_edited01", { tenantId: hearth.tenantId, updatedAt: "2026-12-05T10:00:00.000Z" });
    const reply = {
      status: 200,
      body: { ok: true },
      refs: ["bp:profile@3", "bf:bf_0000000000000001", "bf:bf_00000000000000ff", "note:bn_kept0001@2026-12-01T10:00:00.000Z", "note:bn_edited01@2026-12-01T10:00:00.000Z", "hit:article:pl_1", "skill:bs_kept@2", "skill:bs_newer@2", "skill:bs_off@1", "skill:bs_theirs@1"],
    };
    const part = ((await withInputs(hearth, reply, deps())).body as { packPart: string }).packPart;
    const env = { refs: ["env:mode=fast"], part: partHash(["env:mode=fast"]) };
    const tokens = [part, "t:get_usage#4e5f6a"];
    const pack = packHash(env.part, tokens);
    const trace = newTurnTrace();
    traceEvent(stamped(pack, tokens), trace);
    await keepTurnInputs(hearth, env, trace, deps());
    return { pack, part };
  };

  it("marks each ref same, changed, gone or unknown as of now", async () => {
    const { pack, part } = await seedTurn();
    db.seed("tenants", hearth.tenantId, tenant(4));
    const r = await readInputs(hearth, pack, deps(new Date(NOW.getTime() + DAY)));
    expect(r.found).toBe(true);
    expect(r.first).toBe("2026-12-03");
    expect(r.env).toEqual([{ ref: "env:mode=fast", status: "unknown" }]);
    expect(r.tools).toEqual(["t:get_usage#4e5f6a"]);
    expect(r.parts).toHaveLength(1);
    expect(r.parts[0]!.part).toBe(part);
    expect(Object.fromEntries(r.parts[0]!.refs.map((x) => [x.ref, x.status]))).toEqual({
      "bp:profile@3": "changed",
      "bf:bf_0000000000000001": "same",
      "bf:bf_00000000000000ff": "gone",
      "note:bn_kept0001@2026-12-01T10:00:00.000Z": "same",
      "note:bn_edited01@2026-12-01T10:00:00.000Z": "changed",
      "hit:article:pl_1": "unknown",
      "skill:bs_kept@2": "same",
      "skill:bs_newer@2": "changed",
      "skill:bs_off@1": "changed",
      "skill:bs_theirs@1": "gone",
      [hashedRef("r", JSON.stringify({ ok: true }))]: "unknown",
    });
  });

  it("reads a list past its time to live as not there, and never another brand's", async () => {
    const { pack } = await seedTurn();
    expect((await readInputs(hearth, pack, deps(new Date(NOW.getTime() + 401 * DAY)))).found).toBe(false);
    expect((await readInputs(lumen, pack, deps())).found).toBe(false);
    expect((await readInputs(hearth, "not a pack", deps())).found).toBe(false);
  });

  it("keeps no words, no person id and no memory id in any document", async () => {
    await seedTurn();
    const json = JSON.stringify(loopDocs());
    for (const secret of ["words", "Hearth Bakery", "usr_maya", "goal"]) expect(json, secret).not.toContain(secret);
  });
});
