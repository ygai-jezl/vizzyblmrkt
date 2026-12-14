import { describe, expect, it } from "vitest";
import type { ConnectorResponse } from "@/lib/connectors/safeFetch";
import type { BuiltDeck } from "./build";
import { BATCH_MAX, sendDeck, SLIDES_API, type SlidesCall } from "./send";

// Saving a built deck through a stub of Google's Slides API: the order of calls, the fields masks,
// what each refusal means, the picture retry, and that a file Google made is never deleted.

const FILE = "made-up-presentation-0001";
const ok = (body: unknown): ConnectorResponse => ({ ok: true, status: 200, body });
const refused = (status: number, body: unknown = null): ConnectorResponse => ({
  ok: false,
  code: status === 401 || status === 403 ? "token_refused" : status === 429 ? "rate_limited" : status >= 500 ? "provider_error" : "query_refused",
  status,
  body,
  retryAfterSec: null,
});

function deck(over: Partial<BuiltDeck> = {}): BuiltDeck {
  return {
    slides: [
      { objectId: "ygs01", notes: "Say the count first." },
      { objectId: "ygs02", notes: "" },
    ],
    requests: [{ createSlide: { objectId: "ygs01" } }, { createSlide: { objectId: "ygs02" } }],
    charts: [{ createImage: { objectId: "ygs02_e05", url: "https://app.yougrow.test/api/raise/slides-chart/t" } }],
    logos: [{ createImage: { objectId: "ygs02_e01", url: "https://app.yougrow.test/api/brand-logo/ten_acme/l.png" } }],
    logoFallback: [{ insertText: { objectId: "ygs02_e01_n", text: "Acme" } }],
    slidesWithNeeds: 0,
    charted: 1,
    ...over,
  };
}

interface Seen {
  url: string;
  method: string;
  json?: unknown;
}

/** A stub that answers by what is asked, and records every call. */
function stub(answer: (c: Seen, i: number) => ConnectorResponse | undefined) {
  const calls: Seen[] = [];
  const call: SlidesCall = async (c) => {
    calls.push(c);
    const a = answer(c, calls.length - 1);
    if (a) return a;
    if (c.method === "POST" && c.url.startsWith(`${SLIDES_API}?`)) return ok({ presentationId: FILE, pageSize: { width: { magnitude: 9144000, unit: "EMU" }, height: { magnitude: 5143500, unit: "EMU" } }, slides: [{ objectId: "p" }] });
    if (c.method === "GET") return ok({ slides: [{ objectId: "ygs01", slideProperties: { notesPage: { notesProperties: { speakerNotesObjectId: "n1" } } } }, { objectId: "ygs02", slideProperties: { notesPage: { notesProperties: { speakerNotesObjectId: "n2" } } } }] });
    return ok({ presentationId: FILE });
  };
  return { call, calls };
}
const requestsOf = (c: Seen) => (c.json as { requests: Array<Record<string, unknown>> }).requests;

describe("sending a deck to Google Slides", () => {
  it("creates, fills, writes notes, then pictures, each through a fields mask, and builds for Google's page size", async () => {
    let page: unknown = null;
    const { call, calls } = stub(() => undefined);
    const r = await sendDeck({ title: "Acme pre-seed, version 5", build: (p) => ((page = p), deck()) }, call);
    expect(r).toEqual({ ok: true, fileId: FILE, url: `https://docs.google.com/presentation/d/${FILE}/edit`, picturesLeftOut: false });
    expect(page).toEqual({ width: 720, height: 405 });
    expect(calls.map((c) => `${c.method} ${c.url.replace(SLIDES_API, "")}`)).toEqual([
      `POST ?fields=${encodeURIComponent("presentationId,pageSize,slides(objectId)")}`,
      `POST /${FILE}:batchUpdate?fields=presentationId`,
      `GET /${FILE}?fields=${encodeURIComponent("slides(objectId,slideProperties(notesPage(notesProperties(speakerNotesObjectId))))")}`,
      `POST /${FILE}:batchUpdate?fields=presentationId`,
      `POST /${FILE}:batchUpdate?fields=presentationId`,
    ]);
    expect(calls[0]!.json).toEqual({ title: "Acme pre-seed, version 5" });
    // The empty slide Google made goes after the new ones.
    expect(requestsOf(calls[1]!).at(-1)).toEqual({ deleteObject: { objectId: "p" } });
    // Notes only where a slide has some.
    expect(requestsOf(calls[3]!)).toEqual([{ insertText: { objectId: "n1", insertionIndex: 0, text: "Say the count first." } }]);
    expect(requestsOf(calls[4]!).map((q) => Object.keys(q)[0])).toEqual(["createImage", "createImage"]);
  });

  it("splits a long batch, keeping the order", async () => {
    const many = Array.from({ length: BATCH_MAX + 10 }, (_, i) => ({ createShape: { objectId: `ygs01_e${i}` } }));
    const { call, calls } = stub(() => undefined);
    await sendDeck({ title: "T", build: () => deck({ requests: many, charts: [], logos: [], logoFallback: [] }) }, call);
    const batches = calls.filter((c) => c.url.includes(":batchUpdate")).map(requestsOf);
    expect(batches[0]).toHaveLength(BATCH_MAX);
    expect(batches[1]!.map((q) => (q.createShape as { objectId: string } | undefined)?.objectId ?? "delete")).toEqual([...many.slice(BATCH_MAX).map((m) => m.createShape.objectId), "delete"]);
  });

  it("says what a refusal to make the file means: a sign in, the API off, Google busy, or anything else", async () => {
    const create = (r: ConnectorResponse) => stub((c, i) => (i === 0 ? r : undefined)).call;
    expect(await sendDeck({ title: "T", build: () => deck() }, create(refused(401)))).toEqual({ ok: false, made: false, why: "sign_in" });
    expect(await sendDeck({ title: "T", build: () => deck() }, create(refused(403, { error: { status: "PERMISSION_DENIED", details: [{ reason: "SERVICE_DISABLED" }] } })))).toEqual({ ok: false, made: false, why: "api_off" });
    expect(await sendDeck({ title: "T", build: () => deck() }, create(refused(403, { error: { message: "Request had insufficient authentication scopes." } })))).toEqual({ ok: false, made: false, why: "sign_in" });
    expect(await sendDeck({ title: "T", build: () => deck() }, create(refused(429)))).toEqual({ ok: false, made: false, why: "busy" });
    expect(await sendDeck({ title: "T", build: () => deck() }, create({ ok: false, code: "busy", status: null, body: null, retryAfterSec: null }))).toEqual({ ok: false, made: false, why: "busy" });
    expect(await sendDeck({ title: "T", build: () => deck() }, create(refused(500)))).toEqual({ ok: false, made: false, why: "failed" });
    // A reply with no usable file id makes nothing to point at.
    expect(await sendDeck({ title: "T", build: () => deck() }, create(ok({ presentationId: "../x" })))).toEqual({ ok: false, made: false, why: "failed" });
  });

  it("leaves a file Google made but couldn't fill, with its link, and never deletes it", async () => {
    const { call, calls } = stub((c, i) => (i === 1 ? refused(429) : undefined));
    const r = await sendDeck({ title: "T", build: () => deck() }, call);
    expect(r).toEqual({ ok: false, made: true, why: "busy", fileId: FILE, url: `https://docs.google.com/presentation/d/${FILE}/edit` });
    expect(calls).toHaveLength(2);
    expect(calls.some((c) => (c.method as string) === "DELETE" || JSON.stringify(c.json ?? "").includes(FILE + '"'))).toBe(false);
    const notes = stub((c) => (c.method === "GET" ? refused(401) : undefined));
    expect(await sendDeck({ title: "T", build: () => deck() }, notes.call)).toMatchObject({ ok: false, made: true, why: "sign_in" });
  });

  it("saves without the chart pictures when Google can't fetch them, keeping the logos when it can", async () => {
    const { call, calls } = stub((c, i) => (c.url.includes(":batchUpdate") && requestsOf(c).length === 2 && i > 3 ? refused(400, { error: { message: "There was a problem retrieving the image." } }) : undefined));
    const r = await sendDeck({ title: "T", build: () => deck() }, call);
    expect(r).toMatchObject({ ok: true, picturesLeftOut: true });
    const last = calls.at(-1)!;
    expect(requestsOf(last).map((q) => (q.createImage as { objectId: string }).objectId)).toEqual(["ygs02_e01"]);
  });

  it("puts the brand's name where the logos were when no picture can be fetched", async () => {
    const { call, calls } = stub((c) => (c.url.includes(":batchUpdate") && requestsOf(c).some((q) => q.createImage) ? refused(400) : undefined));
    const r = await sendDeck({ title: "T", build: () => deck() }, call);
    expect(r).toMatchObject({ ok: true, picturesLeftOut: true });
    expect(requestsOf(calls.at(-1)!)).toEqual([{ insertText: { objectId: "ygs02_e01_n", text: "Acme" } }]);
    // A refused sign in while adding pictures is no picture problem: the file wasn't filled.
    const signIn = stub((c) => (c.url.includes(":batchUpdate") && requestsOf(c).some((q) => q.createImage) ? refused(401) : undefined));
    expect(await sendDeck({ title: "T", build: () => deck() }, signIn.call)).toMatchObject({ ok: false, made: true, why: "sign_in" });
  });

  it("makes no picture batch when there are no pictures, and says none were left out", async () => {
    const { call, calls } = stub(() => undefined);
    const r = await sendDeck({ title: "T", build: () => deck({ charts: [], logos: [], logoFallback: [], slides: [{ objectId: "ygs01", notes: "" }] }) }, call);
    expect(r).toMatchObject({ ok: true, picturesLeftOut: false });
    expect(calls.map((c) => c.method)).toEqual(["POST", "POST"]);
  });
});
