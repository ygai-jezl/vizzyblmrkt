import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { forTenant } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { seedBrand } from "@/lib/tenant/testing/brand";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { __resetConnectionCaches } from "./connectionAuth";
import { createConnection } from "./keys";
import { N8N_LINES, N8N_NAMES } from "./n8nNames";
import { n8nChangeNodes, n8nEveryoneNodes, n8nPasteText, n8nRemoveNodes, n8nSignUpNodes, type N8nNode, type N8nPaste } from "./n8nNodes";
import { BatchRequestSchema, UserPatchSchema } from "./v2/contract";
import { handleBatch, handleDeleteUser, handlePatchUser } from "./v2/http";

// The nodes a person pastes into n8n (Work task 85), run here as n8n runs them, with every call answered by
// YouGrow's own API v2 handlers. n8n itself isn't in this repo: this stands in for the three kinds of node they use.

const ORIGIN = "https://yougrow.test";
const NOW = "2026-12-28T09:00:00.000Z";
/** What time it is in the run: later once a test says so. */
let clock = NOW;
const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "system" };

type Json = Record<string, unknown>;

/**
 * n8n's DateTime, as far as the nodes use it. It reads what n8n's does: a year or a month alone too, and a time with
 * no zone as the workflow's own, New York here, unless it is told another. Anything else is null.
 */
const ISO = /^(\d{4})(?:-(\d{2})(?:-(\d{2})(?:T(\d{2}:\d{2})(?::(\d{2})(\.\d{1,3})?\d*)?(Z|[+-]\d{2}(?::?\d{2})?)?)?)?)?$/;
const DateTime = {
  fromISO(text: unknown, { zone }: { zone?: string } = {}) {
    const m = ISO.exec(String(text));
    const own = m?.[7] ?? (zone === "utc" ? "Z" : "-05:00");
    const offset = own === "Z" ? "Z" : `${own.slice(0, 3)}:${own.replace(":", "").slice(3) || "00"}`;
    const at = m ? new Date(`${m[1]}-${m[2] ?? "01"}-${m[3] ?? "01"}T${m[4] ?? "00:00"}:${m[5] ?? "00"}${m[6] ?? ""}${offset}`) : null;
    return { toISO: () => (at && !Number.isNaN(at.getTime()) ? at.toISOString() : null) };
  },
};
const $now = { toISO: () => clock };

type Line = { name: string; value: string; type: string };
/** The kind n8n's editor gives a value. */
const kindOf = (v: unknown) => (Array.isArray(v) ? "array" : typeof v);
/** Another node's own fields as a person left them, before n8n works them out: `$('New sign up').params`. */
type Look = (name: string) => { params: Record<string, unknown> };

/** What a node's field comes to for one item: the text in it, or the expression n8n works out. An empty one is empty text. */
function worked(field: unknown, $json: Json, $: Look): unknown {
  if (typeof field !== "string" || !field.startsWith("=")) return field;
  if (field === "=") return "";
  return new Function("$json", "$now", "DateTime", "$", `return (${/^=\{\{([\s\S]*)\}\}$/.exec(field)![1]});`)($json, $now, DateTime, $);
}

type Call = { method: string; url: string; body?: string };

/** What one line of Edit Fields gives. One with the kind of its field keeps a number a number. As text, a live date has quote marks. */
function lineGives(line: Line, item: Json, $: Look, lenient: boolean): unknown {
  const v = worked(line.value, item, $);
  if (v === undefined || v === null) return null;
  if (line.type !== "string") {
    if (kindOf(v) !== line.type && !lenient) throw new Error(`'${line.name}' expects a ${line.type} but we got '${String(v)}'`);
    return v;
  }
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

/** One node, given the items the one before it gave. */
async function runNode(node: N8nNode, items: Json[], call: (c: Call) => Promise<Json>, $: Look): Promise<Json[]> {
  const p = node.parameters as Json;
  if (node.type === "n8n-nodes-base.set") {
    const lines = (p.assignments as { assignments: Line[] }).assignments;
    const lenient = (p.options as { ignoreConversionErrors?: boolean }).ignoreConversionErrors === true;
    return items.map((item) => {
      try {
        return Object.fromEntries(lines.map((l) => [l.name, lineGives(l, item, $, lenient)]));
      } catch (e) {
        // With On Error at Continue, the item that couldn't be worked out is what went wrong. Without it, n8n stops.
        if (node.onError !== "continueRegularOutput") throw e;
        return { error: (e as Error).message };
      }
    });
  }
  if (node.type === "n8n-nodes-base.code") {
    const $input = { all: () => items.map((json) => ({ json })) };
    const out = new Function("$input", "$now", "DateTime", "$", p.jsCode as string)($input, $now, DateTime, $) as Array<{ json: Json }>;
    return out.map((i) => i.json);
  }
  const once = async () => {
    const out: Json[] = [];
    for (const item of items) {
      const url = String(worked(p.url, item, $));
      // n8n's own words for an address it can't call: ours follow them.
      if (!/^https?:\/\//.test(url)) throw new Error(`Invalid URL: ${url}`);
      if (p.sendBody) expect([p.specifyBody, p.authentication]).toEqual(["json", "genericCredentialType"]);
      out.push(await call({ method: p.method as string, url, ...(p.sendBody ? { body: String(worked(p.jsonBody, item, $)) } : {}) }));
    }
    return out;
  };
  // n8n makes the whole call again when it fails, working its fields out again: only the node before it stays as it was.
  for (let tries = 1; ; tries += 1) {
    try {
      return await once();
    } catch (e) {
      if (!(e instanceof Away) || tries >= (node.maxTries ?? 1)) throw e;
    }
  }
}

/** YouGrow couldn't be reached. */
class Away extends Error {}

/** The nodes in the order their lines join them. */
async function run(paste: N8nPaste, items: Json[], call: (c: Call) => Promise<Json>): Promise<Json[]> {
  let now = items;
  const $: Look = (name) => {
    const node = paste.nodes.find((n) => n.name === name);
    if (!node) throw new Error("Referenced node doesn't exist");
    return { params: node.parameters };
  };
  for (let node: N8nNode | undefined = paste.nodes[0]; node; ) {
    now = await runNode(node, now, call, $);
    const next: string | undefined = paste.connections[node.name]?.main[0]?.[0]?.node;
    node = paste.nodes.find((n) => n.name === next);
  }
  return now;
}

/**
 * The first node's lines, with a person's own fields dragged onto them. A line given as null is deleted. n8n gives a
 * line the kind of the field dropped on it, from the person it has to show: `kinds` says so for a number or a group.
 */
function dragged(paste: N8nPaste, fields: Record<string, string | null>, kinds: Record<string, string> = {}): N8nPaste {
  const copy = JSON.parse(n8nPasteText(paste)) as N8nPaste;
  const box = copy.nodes[0]!.parameters.assignments as { assignments: Line[] };
  box.assignments = box.assignments.filter((l) => fields[l.name] !== null).map((l) => ({ ...l, value: fields[l.name] ?? l.value, type: kinds[l.name] ?? l.type }));
  return copy;
}
const OWN = { id: "={{ $json.user_id }}", email: "={{ $json.email }}", name: "={{ $json.full_name }}", signedUpAt: "={{ $json.created_at }}" };

/** One brand's product, and its API as n8n's HTTP Request sees it. */
async function yougrow(password?: string) {
  const db = new FakeFirestore();
  seedBrand(db, ctx.tenantId, { region: ctx.region });
  const { connection, secret } = await createConnection(ctx, { name: "Fernhill Plant Care", kind: "custom" }, db);
  const calls: Array<{ method: string; path: string; body: Json | null; status: number }> = [];
  /** What happens while a call waits for an answer that never comes: one for each call that fails. */
  const away: Array<() => Promise<void>> = [];
  const call = async ({ method, url, body }: Call): Promise<Json> => {
    expect(url.startsWith(`${ORIGIN}/api/v2/users/`)).toBe(true);
    const meanwhile = away.shift();
    if (meanwhile) {
      await meanwhile();
      throw new Away("timeout of 5000ms exceeded");
    }
    const path = url.slice(`${ORIGIN}/api/v2/users/`.length);
    const basic = Buffer.from(`${connection.keyId}:${password ?? secret}`).toString("base64");
    const req = new Request(url, { method, headers: { authorization: `Basic ${basic}`, "content-type": "application/json" }, body });
    const id = decodeURIComponent(path);
    const res = path === "batch" ? await handleBatch(req, { db }) : method === "DELETE" ? await handleDeleteUser(req, id, { db }) : await handlePatchUser(req, id, { db });
    calls.push({ method, path, body: body ? (JSON.parse(body) as Json) : null, status: res.status });
    return res.status === 204 ? {} : ((await res.json()) as Json);
  };
  const users = () => forTenant(ctx, db).productUsers.find({ limit: 1000 });
  return { calls, call, users, away };
}

beforeAll(() => {
  process.env.CONNECT_SECRET_ENC_KEY = "unit-test-connect-root-key-rotate-me";
});
beforeEach(() => {
  vi.stubEnv("API_V2_ENABLED", "true");
  clock = NOW;
  __resetConnectionCaches();
  __resetRateLimitState();
});
afterEach(() => vi.unstubAllEnvs());

const SAM = { user_id: 41, email: "sam@example.com", full_name: "Sam Fern", created_at: "2026-12-06T10:15:00.123456+00:00", plan: "pro" };

const PASTES = {
  "for a sign up": { paste: n8nSignUpNodes(ORIGIN), names: [N8N_NAMES.person, N8N_NAMES.send], kinds: [["n8n-nodes-base.set", 3.4], ["n8n-nodes-base.httpRequest", 4.2]] },
  "for a change": { paste: n8nChangeNodes(ORIGIN), names: [N8N_NAMES.changed, N8N_NAMES.update], kinds: [["n8n-nodes-base.set", 3.4], ["n8n-nodes-base.httpRequest", 4.2]] },
  "for everyone": {
    paste: n8nEveryoneNodes(ORIGIN),
    names: [N8N_NAMES.everyone, N8N_NAMES.groups, N8N_NAMES.sendEveryone],
    kinds: [["n8n-nodes-base.set", 3.4], ["n8n-nodes-base.code", 2], ["n8n-nodes-base.httpRequest", 4.2]],
  },
  "for a deletion": { paste: n8nRemoveNodes(ORIGIN), names: [N8N_NAMES.deleted, N8N_NAMES.remove], kinds: [["n8n-nodes-base.set", 3.4], ["n8n-nodes-base.httpRequest", 4.2]] },
};

describe.each(Object.entries(PASTES))("the nodes %s", (_what, { paste, names, kinds }) => {
  it("are n8n's own, at the versions we ran, each joined to the next", () => {
    expect(paste.nodes.map((n) => n.name)).toEqual(names);
    expect(paste.nodes.map((n) => [n.type, n.typeVersion])).toEqual(kinds);
    expect(Object.entries(paste.connections)).toEqual(names.slice(1).map((next, i) => [names[i], { main: [[{ node: next, type: "main", index: 0 }]] }]));
    expect(new Set(paste.nodes.map((n) => n.position.join())).size).toBe(names.length);
  });

  it("hold no secret, no key and no login: a person picks theirs in n8n", () => {
    const text = n8nPasteText(paste);
    expect(text).not.toMatch(/ygs_|ygk_|credentials"|password|bearer/i);
    for (const node of paste.nodes.filter((n) => n.type === "n8n-nodes-base.httpRequest")) {
      expect(node.parameters).toMatchObject({ authentication: "genericCredentialType", genericAuthType: "httpBasicAuth" });
    }
    expect(JSON.parse(text)).toEqual({ nodes: paste.nodes, connections: paste.connections });
  });

  it("start with every line a person drags onto empty: n8n adds a dropped field to what a line already holds", () => {
    const lines = (paste.nodes[0]!.parameters.assignments as { assignments: Line[] }).assignments;
    const [mine, theirs] = [lines.filter((l) => l.name === "sentAt"), lines.filter((l) => l.name !== "sentAt")];
    expect(theirs.length).toBeGreaterThan(0);
    expect(theirs.filter((l) => l.value !== "" || l.type !== "string")).toEqual([]);
    for (const l of mine) expect([l.value, l.type, l === lines.at(-1)]).toEqual(["={{ $now.toISO() }}", "string", true]);
  });

  it("look at no node but their own first one, so a second paste on the same canvas never reads the other's", () => {
    // n8n renames these with the node: a second New sign up becomes New sign up1, here too.
    const looked = [...n8nPasteText(paste).matchAll(/\$\('([^']*)'\)/g)].map((m) => m[1]);
    expect(new Set([...looked, names[0]])).toEqual(new Set([names[0]]));
  });

  it("speak in the house style, where a person reads them", () => {
    const read = paste.nodes.flatMap((n) => [n.name, n.notes ?? "", ...[...String(n.parameters.jsCode ?? "").matchAll(/new Error\((.*)\);/g)].map((m) => m[1]!)]);
    for (const words of read) {
      expect(dashesIn(words), words).toEqual([]);
      expect(aiTellsIn(words), words).toEqual([]);
    }
  });
});

describe("a sign up in n8n", () => {
  it("arrives with the fields dragged, and only what our API takes", async () => {
    const w = await yougrow();
    const out = await run(dragged(n8nSignUpNodes(ORIGIN), OWN), [SAM], w.call);
    expect(w.calls).toEqual([{ method: "PATCH", path: "41", body: { email: "sam@example.com", firstName: "Sam", signedUpAt: "2026-12-06T10:15:00.123Z", updatedAt: NOW }, status: 200 }]);
    expect(UserPatchSchema.safeParse(w.calls[0]!.body).success).toBe(true);
    expect(out).toMatchObject([{ applied: true }]);
    expect(await w.users()).toMatchObject([{ externalUserId: "41", email: "sam@example.com", firstName: "Sam", signedUpAt: "2026-12-06T10:15:00.123Z" }]);
  });

  // "=" is a line n8n was told to work out, then emptied again.
  it.each(["", "="])("is dated now when no date is dragged, and goes without a name when there is none (line %j)", async (left) => {
    const w = await yougrow();
    await run(dragged(n8nSignUpNodes(ORIGIN), { id: OWN.id, email: OWN.email, signedUpAt: left }), [SAM], w.call);
    expect(w.calls[0]!.body).toEqual({ email: "sam@example.com", signedUpAt: NOW, updatedAt: NOW });
    expect(await w.users()).toMatchObject([{ externalUserId: "41", firstName: null, signedUpAt: NOW }]);
  });

  it("goes with no date when their own field has none, so now never stands in for a day we can't know", async () => {
    const w = await yougrow();
    for (const created_at of [null, undefined, ""]) await run(dragged(n8nSignUpNodes(ORIGIN), OWN), [{ ...SAM, created_at }], w.call);
    await run(dragged(n8nSignUpNodes(ORIGIN), { ...OWN, signedUpAt: null }), [SAM], w.call);
    expect(w.calls).toHaveLength(4);
    for (const c of w.calls) expect(c).toMatchObject({ status: 200, body: { email: "sam@example.com", firstName: "Sam" } });
    for (const c of w.calls) expect(c.body).not.toHaveProperty("signedUpAt");
  });

  it("is dated now without the line that says when it ran, too: someone may take it out", async () => {
    const w = await yougrow();
    await run(dragged(n8nSignUpNodes(ORIGIN), { id: OWN.id, email: OWN.email, sentAt: null }), [SAM], w.call);
    expect(w.calls[0]).toMatchObject({ status: 200, body: { signedUpAt: NOW, updatedAt: NOW } });
  });

  it("keeps an id that is a number, and takes no group of fields for an id or a name", async () => {
    const w = await yougrow();
    await run(dragged(n8nSignUpNodes(ORIGIN), OWN, { id: "number", name: "object" }), [{ ...SAM, full_name: { first: "Sam" } }], w.call);
    expect(w.calls[0]).toMatchObject({ path: "41", status: 200 });
    expect(w.calls[0]!.body).not.toHaveProperty("firstName");
    // As text every group is "[object Object]", which would make one person of everyone.
    await expect(run(dragged(n8nSignUpNodes(ORIGIN), OWN, { id: "object" }), [{ ...SAM, user_id: { oid: "41" } }], w.call)).rejects.toThrow("Drag your own id and email");
    expect(w.calls).toHaveLength(1);
  });

  it("keeps any id whole, an email too, and makes one person of two runs", async () => {
    const w = await yougrow();
    const nodes = dragged(n8nSignUpNodes(ORIGIN), { ...OWN, id: `=${N8N_LINES.emailAsId}` });
    for (const email of ["sam+plants/1@example.com", " Sam+Plants/1@Example.com"]) await run(nodes, [{ ...SAM, email }], w.call);
    expect(w.calls.map((c) => [c.path, c.status])).toEqual([["sam%2Bplants%2F1%40example.com", 200], ["sam%2Bplants%2F1%40example.com", 200]]);
    expect((await w.users()).map((u) => u.externalUserId)).toEqual(["sam+plants/1@example.com"]);
  });

  it("with nothing dragged calls nothing, and says what to do in n8n", async () => {
    const w = await yougrow();
    await expect(run(n8nSignUpNodes(ORIGIN), [SAM], w.call)).rejects.toThrow("Invalid URL: Drag your own id and email onto New sign up");
    await expect(run(dragged(n8nSignUpNodes(ORIGIN), { ...OWN, email: "={{ $json.no_such_field }}" }), [SAM], w.call)).rejects.toThrow("Drag your own id and email");
    expect(w.calls).toEqual([]);
  });

  it("with a line n8n can't work out goes on to say n8n's own reason, and sends no one", async () => {
    const w = await yougrow();
    const odd = { ...OWN, signedUpAt: "={{ $json.no_such_field.toUpperCase() }}" };
    await expect(run(dragged(n8nSignUpNodes(ORIGIN), odd), [SAM], w.call)).rejects.toThrow(/^Invalid URL: Cannot read properties of undefined/);
    await expect(run(dragged(n8nChangeNodes(ORIGIN), { id: "={{ $('Look them up').item.json.id }}", step: "first_plant" }), [SAM], w.call)).rejects.toThrow("Invalid URL: Referenced node doesn't exist");
    expect(w.calls).toEqual([]);
  });

  it.each([
    ["2026-01-05", "2026-01-05T00:00:00.000Z"],
    ["2026-01-05 10:00:00+00", "2026-01-05T10:00:00.000Z"],
    ["2026-01-05 10:00:00.123456+02:00", "2026-01-05T08:00:00.123Z"],
    // No zone: UTC, as our API's docs and our node read one, and not the workflow's own.
    ["2026-01-05 10:00:00", "2026-01-05T10:00:00.000Z"],
    [new Date("2026-01-05T10:00:00Z"), "2026-01-05T10:00:00.000Z"],
    // Airtable gives a field looked up in another table as a list.
    [["2026-01-05"], "2026-01-05T00:00:00.000Z"],
  ])("reads a date as a database gives it: %s", async (created_at, stored) => {
    const w = await yougrow();
    await run(dragged(n8nSignUpNodes(ORIGIN), OWN, Array.isArray(created_at) ? { signedUpAt: "array" } : {}), [{ ...SAM, created_at }], w.call);
    expect(await w.users()).toMatchObject([{ signedUpAt: stored }]);
  });

  it.each(["05/01/2026", "Jan 5, 2026", "2026", "2026-01", "1767607200000", 1767607200000, 260105, "yesterday"])("has %s refused by name, never read as another day", async (created_at) => {
    const w = await yougrow();
    const out = await run(dragged(n8nSignUpNodes(ORIGIN), OWN, { signedUpAt: kindOf(created_at) }), [{ ...SAM, created_at }], w.call);
    expect(w.calls[0]).toMatchObject({ status: 400, body: { signedUpAt: null } });
    expect(out).toMatchObject([{ fields: [{ path: "signedUpAt" }] }]);
    expect(await w.users()).toEqual([]);
  });

  it("never stops or holds up the person's own workflow when YouGrow is away or refuses", async () => {
    const [person, send] = n8nSignUpNodes(ORIGIN).nodes;
    expect(person).toMatchObject({ onError: "continueRegularOutput" });
    // Two tries of five seconds and a second between them: twelve seconds at the very most.
    expect(send).toMatchObject({ onError: "continueRegularOutput", retryOnFail: true, maxTries: 2, waitBetweenTries: 1000, parameters: { options: { timeout: 5000 } } });
    const w = await yougrow("ygs_not_this_one");
    const out = await run(dragged(n8nSignUpNodes(ORIGIN), OWN), [SAM], w.call);
    expect(w.calls[0]!.status).toBe(401);
    expect(String(out[0]!.message)).toContain("your key id as the username, your secret as the password");
    expect(await w.users()).toEqual([]);
  });
});

describe("someone's answer about marketing email", () => {
  const NEWS = "={{ $json.newsletter }}";
  const ANSWERS: Array<[unknown, string]> = [
    [true, "consent"],
    ["true", "consent"],
    ["Yes", "consent"],
    ["on", "consent"],
    [1, "consent"],
    [false, "none"],
    ["no", "none"],
    [0, "none"],
    ["yes please", "none"],
    ["non", "none"],
    [["Email me tips"], "none"],
    ["", "none"],
    [null, "none"],
    [undefined, "none"],
  ];

  it.each(ANSWERS)("goes with their sign up, and with everyone: %j is %s", async (newsletter, consent) => {
    const w = await yougrow();
    // A line keeps the kind of the first field dropped on it, which someone else's answer may not be.
    for (const marketing of ["string", "boolean", kindOf(newsletter ?? "")]) {
      const fields = [{ ...OWN, marketing: NEWS }, { marketing }] as const;
      const [out] = await run(dragged(n8nSignUpNodes(ORIGIN), ...fields), [{ ...SAM, newsletter }], w.call);
      expect(out, marketing).toMatchObject({ applied: true, user: { consent } });
      await run(dragged(n8nEveryoneNodes(ORIGIN), ...fields), [{ ...SAM, newsletter }], w.call);
      expect((w.calls.at(-1)!.body!.users as Json[])[0]!.consent, marketing).toBe(consent);
    }
  });

  // An unticked box of n8n's own form is an empty list, and one never shown is nothing at all.
  it.each([["a ticked box", ["Yes, email me tips"], "consent"], ["an unticked one", [], "none"], ["a list with a yes", "Yes, email me tips", "consent"], ["a list with a no", "No", "none"], ["no answer", null, "none"]] as const)(
    "is read from n8n's own form by the line our guide gives: %s",
    async (_what, tips, consent) => {
      const w = await yougrow();
      const [out] = await run(dragged(n8nSignUpNodes(ORIGIN), { ...OWN, marketing: `=${N8N_LINES.formAnswer}` }), [{ ...SAM, "Tips by email": tips }], w.call);
      expect(out).toMatchObject({ applied: true, user: { consent } });
    },
  );

  it("goes with everyone too, and is left out for a product that doesn't ask", async () => {
    const w = await yougrow();
    const three = [true, false, null].map((newsletter, i) => ({ ...SAM, user_id: i + 1, newsletter }));
    await run(dragged(n8nEveryoneNodes(ORIGIN), { ...OWN, marketing: NEWS }), three, w.call);
    await run(dragged(n8nEveryoneNodes(ORIGIN), OWN), three, w.call);
    await run(dragged(n8nSignUpNodes(ORIGIN), OWN), three.slice(0, 1), w.call);
    const said = (body: Json | null) => ((body?.users as Json[]) ?? [body]).map((u) => u!.consent);
    expect(w.calls.map((c) => said(c.body))).toEqual([["consent", "none", "none"], [undefined, undefined, undefined], [undefined]]);
  });

  it("changes when they change their mind, and a node nobody dragged it onto leaves it alone", async () => {
    const w = await yougrow();
    const answers = [];
    await run(dragged(n8nSignUpNodes(ORIGIN), { ...OWN, marketing: NEWS }), [{ ...SAM, newsletter: true }], w.call);
    for (const [fields, newsletter] of [[{ marketing: NEWS }, false], [{ step: "first_plant" }, null], [{ marketing: NEWS }, true], [{ step: "first_plant" }, null], [{ step: "first_plant", marketing: "=" }, null], [{ step: "first_plant", marketing: null }, null]] as const) {
      const [out] = await run(dragged(n8nChangeNodes(ORIGIN), { id: OWN.id, ...fields }), [{ ...SAM, newsletter }], w.call);
      answers.push((out!.user as Json).consent);
    }
    expect(answers).toEqual(["none", "none", "consent", "consent", "consent", "consent"]);
  });

  it("stays a yes when they finish a step, in a workflow that brings either one", async () => {
    const w = await yougrow();
    await run(dragged(n8nSignUpNodes(ORIGIN), { ...OWN, marketing: NEWS }), [{ ...SAM, newsletter: true }], w.call);
    const both = dragged(n8nChangeNodes(ORIGIN), { id: OWN.id, step: "={{ $json.done }}", marketing: NEWS });
    const said = [];
    for (const came of [{ done: "first_plant" }, { done: "first_plant", newsletter: false }, { newsletter: true }, {}]) {
      const [out] = await run(both, [{ ...SAM, ...came }], w.call);
      said.push((out!.user as Json).consent);
    }
    // The last brings neither: a settings form whose box was unticked, which must stop marketing email.
    expect(said).toEqual(["consent", "none", "consent", "none"]);
  });

  it("is left alone by a step that comes with an empty answer, and is a no when only an empty answer comes", async () => {
    const w = await yougrow();
    await run(dragged(n8nSignUpNodes(ORIGIN), { ...OWN, marketing: NEWS }), [{ ...SAM, newsletter: true }], w.call);
    const both = dragged(n8nChangeNodes(ORIGIN), { id: OWN.id, step: "={{ $json.done }}", marketing: NEWS });
    const said = [];
    for (const came of [{ done: "first_plant", newsletter: "" }, { done: "", newsletter: "" }]) said.push(((await run(both, [{ ...SAM, ...came }], w.call))[0]!.user as Json).consent);
    expect(said).toEqual(["consent", "none"]);
  });

  const at = (seconds: number) => new Date(Date.parse(NOW) + seconds * 1000).toISOString();
  const consentOf = async (w: Awaited<ReturnType<typeof yougrow>>) => (await w.users()).map((u) => u.consent?.basis);

  it("stays a no when the people a product already had were read before it, and sent after", async () => {
    const w = await yougrow();
    const everyone = dragged(n8nEveryoneNodes(ORIGIN), { ...OWN, marketing: NEWS });
    const table = [{ ...SAM, newsletter: true }];
    await run(everyone, table, w.call);
    // Their groups are made, then they say no, then their group is sent: 300 people take three seconds, 30,000 five minutes.
    await run(everyone, table, async (c) => {
      clock = at(3);
      await run(dragged(n8nChangeNodes(ORIGIN), { id: OWN.id, marketing: NEWS }), [{ ...SAM, newsletter: false }], w.call);
      return w.call(c);
    });
    expect(w.calls.map((c) => c.path)).toEqual(["batch", "41", "batch"]);
    expect(await consentOf(w)).toEqual(["none"]);
  });

  it.each([
    ["sign up", () => dragged(n8nSignUpNodes(ORIGIN), { ...OWN, marketing: NEWS })],
    ["change", () => dragged(n8nChangeNodes(ORIGIN), { id: OWN.id, marketing: NEWS })],
  ])("stays a no when a %s with an older yes is tried again after it", async (_what, nodes) => {
    const w = await yougrow();
    w.away.push(async () => {
      clock = at(3);
      await run(nodes(), [{ ...SAM, newsletter: false }], w.call);
      clock = at(6);
    });
    const [out] = await run(nodes(), [{ ...SAM, newsletter: true }], w.call);
    expect(w.calls.map((c) => [c.body!.consent, c.body!.updatedAt])).toEqual([["none", at(3)], ["consent", NOW]]);
    expect(out).toMatchObject({ applied: false, reason: "stale_write" });
    expect(await consentOf(w)).toEqual(["none"]);
  });

  it("goes with its time without the line that says when it ran, too", async () => {
    const w = await yougrow();
    await run(dragged(n8nChangeNodes(ORIGIN), { id: OWN.id, step: "first_plant", marketing: NEWS, sentAt: null }), [{ ...SAM, newsletter: false }], w.call);
    expect(w.calls[0]!.body).toEqual({ steps: { first_plant: NOW }, consent: "none", updatedAt: NOW });
  });
});

describe("what someone does later", () => {
  it("arrives as a step they finished, and leaves their email and sign up date as they were", async () => {
    const w = await yougrow();
    await run(dragged(n8nSignUpNodes(ORIGIN), OWN), [SAM], w.call);
    const [out] = await run(dragged(n8nChangeNodes(ORIGIN), { id: OWN.id, step: "first_plant" }), [SAM], w.call);
    expect(w.calls[1]).toEqual({ method: "PATCH", path: "41", body: { steps: { first_plant: NOW } }, status: 200 });
    expect(UserPatchSchema.safeParse(w.calls[1]!.body).success).toBe(true);
    expect(out).toMatchObject({ applied: true, user: { email: "sam@example.com", signedUpAt: "2026-12-06T10:15:00.123Z", steps: { first_plant: NOW } } });
  });

  it("never makes a sign up that lands just after it look old: a step on its own carries no time", async () => {
    const w = await yougrow();
    w.away.push(async () => {
      clock = "2026-12-28T09:00:03.000Z";
      await run(dragged(n8nChangeNodes(ORIGIN), { id: OWN.id, step: "first_plant" }), [SAM], w.call);
    });
    await run(dragged(n8nSignUpNodes(ORIGIN), OWN), [SAM], w.call);
    expect(await w.users()).toMatchObject([{ email: "sam@example.com", signedUpAt: "2026-12-06T10:15:00.123Z", steps: { first_plant: { doneAt: "2026-12-28T09:00:03.000Z" } } }]);
  });

  it("calls nothing with no id or nothing changed, and says what to do", async () => {
    const w = await yougrow();
    for (const fields of [{}, { id: OWN.id }, { id: OWN.id, marketing: "=" }, { id: OWN.id, marketing: null }, { step: "first_plant" }] as Array<Record<string, string | null>>) {
      await expect(run(dragged(n8nChangeNodes(ORIGIN), fields), [SAM], w.call)).rejects.toThrow("Invalid URL: Drag your own id and what changed onto Something changed");
    }
    expect(w.calls).toEqual([]);
  });

  it("has a step's title refused by name: it takes the name in the catalog", async () => {
    const w = await yougrow();
    const [out] = await run(dragged(n8nChangeNodes(ORIGIN), { id: OWN.id, step: "First plant" }), [SAM], w.call);
    expect(w.calls[0]!.status).toBe(400);
    expect(out).toMatchObject({ fields: [{ path: "steps.First plant" }] });
  });

  it("never stops or holds up the person's own workflow", () => {
    const [changed, update] = n8nChangeNodes(ORIGIN).nodes;
    expect(changed).toMatchObject({ onError: "continueRegularOutput" });
    expect(update).toMatchObject({ onError: "continueRegularOutput", retryOnFail: true, maxTries: 2, waitBetweenTries: 1000, parameters: { options: { timeout: 5000 } } });
  });

  it("isn't for the sign up nodes with no date of their own: now would replace the date someone joined", async () => {
    const w = await yougrow();
    await run(dragged(n8nSignUpNodes(ORIGIN), OWN), [SAM], w.call);
    await run(dragged(n8nSignUpNodes(ORIGIN), { id: OWN.id, email: OWN.email }), [SAM], w.call);
    expect(await w.users()).toMatchObject([{ signedUpAt: NOW }]);
  });
});

describe("everyone a product already has", () => {
  const people = Array.from({ length: 230 }, (_, i) => ({ user_id: i + 1, email: `p${i + 1}@example.com`, full_name: `Person ${i + 1}`, created_at: "2026-01-05 10:00:00+00" }));

  it("arrives in groups our API takes, with their real sign up dates, however often it runs", async () => {
    const w = await yougrow();
    const nodes = dragged(n8nEveryoneNodes(ORIGIN), OWN);
    expect(await run(nodes, people, w.call)).toMatchObject([{ applied: 100, failed: 0 }, { applied: 100, failed: 0 }, { applied: 30, failed: 0 }]);
    for (const c of w.calls) {
      expect([c.method, c.path, c.status]).toEqual(["POST", "batch", 200]);
      expect(BatchRequestSchema.safeParse(c.body).success).toBe(true);
      for (const { userId: _id, ...patch } of c.body!.users as Json[]) expect(UserPatchSchema.safeParse(patch).success).toBe(true);
    }
    await run(nodes, people, w.call);
    const users = await w.users();
    expect(users).toHaveLength(230);
    expect(new Set(users.map((u) => u.signedUpAt))).toEqual(new Set(["2026-01-05T10:00:00.000Z"]));
  });

  it.each([
    ["their email", { ...OWN, id: `=${N8N_LINES.emailAsId}` }, {}, "p1@example.com"],
    ["a number", OWN, { id: "number" }, "1"],
  ])("is the same person a sign up sends, when the id is %s", async (_what, fields, kinds: Record<string, string>, id) => {
    const w = await yougrow();
    await run(dragged(n8nSignUpNodes(ORIGIN), fields, kinds), [people[0]!], w.call);
    expect(await run(dragged(n8nEveryoneNodes(ORIGIN), fields, kinds), [people[0]!], w.call)).toMatchObject([{ applied: 1, failed: 0 }]);
    expect((await w.users()).map((u) => u.externalUserId)).toEqual([id]);
  });

  it("leaves out people YouGrow couldn't write to", async () => {
    const w = await yougrow();
    const out = await run(dragged(n8nEveryoneNodes(ORIGIN), OWN, { id: "number" }), [people[0]!, { ...people[1]!, email: null }, { ...people[2]!, user_id: null }, { ...people[3]!, user_id: { oid: "4" } }], w.call);
    expect(out).toMatchObject([{ applied: 1, failed: 0 }]);
    expect((await w.users()).map((u) => u.externalUserId)).toEqual(["1"]);
  });

  it("stops before it sends anyone when a date is missing or can't be read, so no one gets a late welcome", async () => {
    const w = await yougrow();
    const go = (fields: Record<string, string | null>, who: Json[] = people) => run(dragged(n8nEveryoneNodes(ORIGIN), fields), who, w.call);
    await expect(run(n8nEveryoneNodes(ORIGIN), people, w.call)).rejects.toThrow("No one here has an id and an email. Drag your own fields onto Everyone.");
    for (const signedUpAt of ["", "="]) await expect(go({ ...OWN, signedUpAt })).rejects.toThrow("Drag your real sign up date onto signedUpAt in Everyone. If you don't keep one, delete that line there.");
    await expect(go(OWN, [{ ...people[0]!, created_at: "" }, { ...people[1]!, created_at: null }])).rejects.toThrow("Drag your real sign up date onto signedUpAt in Everyone.");
    await expect(go(OWN, [people[0]!, { ...people[1]!, created_at: "05/01/2026" }])).rejects.toThrow(`YouGrow can't read "05/01/2026", the sign up date of 2. It takes dates like 2026-01-05.`);
    expect(w.calls).toEqual([]);
    // One person with no date is no reason to stop: they go without one.
    await go(OWN, [people[0]!, { ...people[1]!, created_at: null }]);
    expect((await w.users()).map((u) => u.signedUpAt ?? null)).toEqual(["2026-01-05T10:00:00.000Z", null]);
  });

  it("goes with no date for a product that keeps none, once that line is deleted", async () => {
    const w = await yougrow();
    await run(dragged(n8nEveryoneNodes(ORIGIN), { ...OWN, signedUpAt: null }), people.slice(0, 2), w.call);
    expect((await w.users()).map((u) => u.signedUpAt ?? null)).toEqual([null, null]);
  });

  it("asks at most once a second, well under what one key may, and stops on a call that fails three times", () => {
    const [everyone, groups, send] = n8nEveryoneNodes(ORIGIN).nodes;
    expect(send!.parameters.options).toEqual({ batching: { batch: { batchSize: 1, batchInterval: 1000 } }, timeout: 60000 });
    expect(send).toMatchObject({ retryOnFail: true, maxTries: 3, waitBetweenTries: 5000 });
    for (const node of [everyone, groups, send]) expect(node).not.toHaveProperty("onError");
  });
});

describe("a deleted account", () => {
  it("is erased in YouGrow by the same id, and running it again is fine", async () => {
    const w = await yougrow();
    await run(dragged(n8nSignUpNodes(ORIGIN), OWN), [SAM], w.call);
    const nodes = dragged(n8nRemoveNodes(ORIGIN), { id: OWN.id });
    await run(nodes, [SAM], w.call);
    await run(nodes, [SAM], w.call);
    expect(w.calls.slice(1)).toEqual([{ method: "DELETE", path: "41", body: null, status: 204 }, { method: "DELETE", path: "41", body: null, status: 204 }]);
    expect((await w.users()).filter((u) => u.status !== "deleted" && u.email)).toEqual([]);
  });

  it("with nothing dragged erases no one, and says what to do", async () => {
    const w = await yougrow();
    await expect(run(n8nRemoveNodes(ORIGIN), [SAM], w.call)).rejects.toThrow("Invalid URL: Drag your own id onto Deleted person");
    await expect(run(dragged(n8nRemoveNodes(ORIGIN), { id: OWN.id }, { id: "object" }), [{ user_id: { oid: "41" } }], w.call)).rejects.toThrow("Drag your own id onto Deleted person");
    expect(w.calls).toEqual([]);
  });

  it("fails the run in n8n when YouGrow can't be reached, so no one stays by mistake", () => {
    const [deleted, remove] = n8nRemoveNodes(ORIGIN).nodes;
    expect(remove).toMatchObject({ retryOnFail: true, maxTries: 5, waitBetweenTries: 5000, parameters: { options: { timeout: 10000 } } });
    for (const node of [deleted, remove]) expect(node).not.toHaveProperty("onError");
  });
});
