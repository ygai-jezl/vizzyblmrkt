import { describe, expect, it } from "vitest";
import type { ConnectorResponse } from "@/lib/connectors/safeFetch";
import { acmeSlides } from "../testing/view";
import { loadDeckTheme } from "../theme";
import { buildDeck, type BuiltDeck, type SlidesRequest } from "./build";
import { BATCH_MAX, READ_BACK_FIELDS, sendDeck, SLIDES_API, type SlidesCall } from "./send";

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
    logoFallback: [{ insertText: { objectId: "ygs02_e01", text: "Acme" } }],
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
    expect(r).toEqual({ ok: true, fileId: FILE, url: `https://docs.google.com/presentation/d/${FILE}/edit`, leftOut: { charts: 0, logo: null } });
    expect(page).toEqual({ width: 720, height: 405 });
    expect(calls.map((c) => `${c.method} ${c.url.replace(SLIDES_API, "")}`)).toEqual([
      `POST ?fields=${encodeURIComponent("presentationId,pageSize,slides(objectId)")}`,
      `POST /${FILE}:batchUpdate?fields=presentationId`,
      `GET /${FILE}?fields=${encodeURIComponent("slides(objectId,slideProperties(notesPage(notesProperties(speakerNotesObjectId))))")}`,
      `POST /${FILE}:batchUpdate?fields=presentationId`,
      `POST /${FILE}:batchUpdate?fields=presentationId`,
      `POST /${FILE}:batchUpdate?fields=presentationId`,
    ]);
    expect(calls[0]!.json).toEqual({ title: "Acme pre-seed, version 5" });
    // The empty slide Google made goes after the new ones.
    expect(requestsOf(calls[1]!).at(-1)).toEqual({ deleteObject: { objectId: "p" } });
    // Notes only where a slide has some.
    expect(requestsOf(calls[3]!)).toEqual([{ insertText: { objectId: "n1", insertionIndex: 0, text: "Say the count first." } }]);
    // The charts, then the logos, each in its own batch.
    expect(requestsOf(calls[4]!).map((q) => (q.createImage as { objectId: string }).objectId)).toEqual(["ygs02_e05"]);
    expect(requestsOf(calls[5]!).map((q) => (q.createImage as { objectId: string }).objectId)).toEqual(["ygs02_e01"]);
  });

  it("splits a long batch, keeping the order", async () => {
    const many = Array.from({ length: BATCH_MAX + 10 }, (_, i) => ({ createShape: { objectId: `ygs01_e${i}` } }));
    const { call, calls } = stub(() => undefined);
    await sendDeck({ title: "T", build: () => deck({ requests: many, charts: [], logos: [], logoFallback: [] }) }, call);
    const batches = calls.filter((c) => c.url.includes(":batchUpdate")).map(requestsOf);
    expect(batches[0]).toHaveLength(BATCH_MAX);
    expect(batches[1]!.map((q) => (q.createShape as { objectId: string } | undefined)?.objectId ?? "delete")).toEqual([...many.slice(BATCH_MAX).map((m) => m.createShape.objectId), "delete"]);
  });

  it("says what a refusal to make the file means: a sign in, the API off, a full Drive, another refusal, Google busy, or anything else", async () => {
    const create = (r: ConnectorResponse) => stub((c, i) => (i === 0 ? r : undefined)).call;
    expect(await sendDeck({ title: "T", build: () => deck() }, create(refused(401)))).toEqual({ ok: false, made: false, why: "sign_in" });
    expect(await sendDeck({ title: "T", build: () => deck() }, create(refused(403, { error: { status: "PERMISSION_DENIED", details: [{ reason: "SERVICE_DISABLED" }] } })))).toEqual({ ok: false, made: false, why: "api_off" });
    // Only a 401 is the sign in: a 403 is the API off, a full Drive, a rate limit, or a plain refusal.
    expect(await sendDeck({ title: "T", build: () => deck() }, create(refused(403, { error: { message: "Request had insufficient authentication scopes." } })))).toEqual({ ok: false, made: false, why: "refused" });
    expect(await sendDeck({ title: "T", build: () => deck() }, create(refused(403, { error: { errors: [{ reason: "storageQuotaExceeded" }], message: "The user's Drive storage quota has been exceeded." } })))).toEqual({ ok: false, made: false, why: "drive_full" });
    expect(await sendDeck({ title: "T", build: () => deck() }, create(refused(403, { error: { errors: [{ reason: "userRateLimitExceeded" }] } })))).toEqual({ ok: false, made: false, why: "busy" });
    expect(await sendDeck({ title: "T", build: () => deck() }, create(refused(429)))).toEqual({ ok: false, made: false, why: "busy" });
    expect(await sendDeck({ title: "T", build: () => deck() }, create({ ok: false, code: "busy", status: null, body: null, retryAfterSec: null }))).toEqual({ ok: false, made: false, why: "busy" });
    expect(await sendDeck({ title: "T", build: () => deck() }, create(refused(500)))).toEqual({ ok: false, made: false, why: "failed" });
    // No answer to the create: Google may have made the file, so it isn't nothing made.
    const noAnswer: ConnectorResponse = { ok: false, code: "timeout", status: null, body: null, retryAfterSec: null };
    expect(await sendDeck({ title: "T", build: () => deck() }, create(noAnswer))).toEqual({ ok: false, made: false, why: "maybe_made" });
    expect(await sendDeck({ title: "T", build: () => deck() }, create({ ...noAnswer, code: "network" }))).toEqual({ ok: false, made: false, why: "maybe_made" });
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

  const hasImage = (c: Seen, id: string) => c.url.includes(":batchUpdate") && requestsOf(c).some((q) => (q.createImage as { objectId?: string } | undefined)?.objectId === id);
  const twoCharts = () =>
    deck({
      charts: [
        { createImage: { objectId: "ygs02_e05", url: "https://app.yougrow.test/api/raise/slides-chart/a" } },
        { createImage: { objectId: "ygs03_e05", url: "https://app.yougrow.test/api/raise/slides-chart/b" } },
      ],
      charted: 2,
    });

  it("keeps every good chart when Google refuses the logo, and puts the brand's name there instead", async () => {
    // Say the logo is a PNG over Google's size limit: only its batch fails.
    const { call, calls } = stub((c) => (hasImage(c, "ygs02_e01") ? refused(400, { error: { message: "The provided image is too large." } }) : undefined));
    const r = await sendDeck({ title: "T", build: () => twoCharts() }, call);
    expect(r).toMatchObject({ ok: true, leftOut: { charts: 0, logo: "named" } });
    const charts = calls.find((c) => hasImage(c, "ygs02_e05"))!;
    expect(requestsOf(charts).map((q) => (q.createImage as { objectId: string }).objectId)).toEqual(["ygs02_e05", "ygs03_e05"]);
    expect(requestsOf(calls.at(-1)!)).toEqual([{ insertText: { objectId: "ygs02_e01", text: "Acme" } }]);
  });

  it("tries the charts one by one when their batch fails, so one Google can't fetch leaves the others in", async () => {
    const { call, calls } = stub((c) => (hasImage(c, "ygs03_e05") ? refused(400, { error: { message: "There was a problem retrieving the image." } }) : undefined));
    const r = await sendDeck({ title: "T", build: () => twoCharts() }, call);
    expect(r).toMatchObject({ ok: true, leftOut: { charts: 1, logo: null } });
    const pictureBatches = calls.filter((c) => c.url.includes(":batchUpdate") && requestsOf(c).some((q) => q.createImage)).map((c) => requestsOf(c).map((q) => (q.createImage as { objectId: string }).objectId));
    expect(pictureBatches).toEqual([["ygs02_e05", "ygs03_e05"], ["ygs02_e05"], ["ygs03_e05"], ["ygs02_e01"]]);
  });

  it("saves with the words, tables and notes in when every picture batch is refused, busy or the sign in ends, saying what it left out", async () => {
    for (const status of [429, 500, 401]) {
      const { call, calls } = stub((c) => (c.url.includes(":batchUpdate") && requestsOf(c).some((q) => q.createImage || (q.insertText as { objectId?: string } | undefined)?.objectId === "ygs02_e01") ? refused(status) : undefined));
      const r = await sendDeck({ title: "T", build: () => twoCharts() }, call);
      expect(r, String(status)).toEqual({ ok: true, fileId: FILE, url: `https://docs.google.com/presentation/d/${FILE}/edit`, leftOut: { charts: 2, logo: "missing" } });
      // Busy or signed out, every chart would fail the same way: no one by one tries. Anything else tries each.
      expect(calls.filter((c) => hasImage(c, "ygs02_e05")), String(status)).toHaveLength(status === 500 ? 2 : 1);
    }
  });

  const timedOut: ConnectorResponse = { ok: false, code: "timeout", status: null, body: null, retryAfterSec: null };
  /** Google's answer to reading the file's element ids back. */
  const elements = (ids: string[]): ConnectorResponse => ok({ slides: [{ objectId: "ygs02", pageElements: ids.map((objectId) => ({ objectId })) }] });
  const readBack = (c: Seen) => c.method === "GET" && c.url.includes(`fields=${encodeURIComponent(READ_BACK_FIELDS)}`);
  /** A batch with the brand's name in the logo's place. */
  const named = (c: Seen) => c.url.includes(":batchUpdate") && requestsOf(c).some((q) => (q.insertText as { objectId?: string } | undefined)?.objectId === "ygs02_e01");

  it("reads the file back after a chart batch times out, and sends nothing again when Google applied it", async () => {
    let first = true;
    const { call, calls } = stub((c) => {
      if (hasImage(c, "ygs02_e05") && first) return ((first = false), timedOut);
      if (readBack(c)) return elements(["ygs02_e05", "ygs03_e05"]);
      return undefined;
    });
    const r = await sendDeck({ title: "T", build: () => twoCharts() }, call);
    expect(r).toMatchObject({ ok: true, leftOut: { charts: 0, logo: null } });
    // One chart batch, one read back through a fields mask, then the logo: no chart sent twice.
    expect(calls.filter((c) => hasImage(c, "ygs02_e05") || hasImage(c, "ygs03_e05"))).toHaveLength(1);
    expect(calls.filter(readBack)).toHaveLength(1);
  });

  it("after a chart batch times out and Google didn't apply it, sends only the charts that aren't there, one by one", async () => {
    let first = true;
    const { call, calls } = stub((c) => {
      if (hasImage(c, "ygs02_e05") && first) return ((first = false), timedOut);
      if (readBack(c)) return elements(["ygs02_e01_x"]);
      return undefined;
    });
    const r = await sendDeck({ title: "T", build: () => twoCharts() }, call);
    expect(r).toMatchObject({ ok: true, leftOut: { charts: 0, logo: null } });
    const chartBatches = calls.filter((c) => hasImage(c, "ygs02_e05") || hasImage(c, "ygs03_e05")).map((c) => requestsOf(c).map((q) => (q.createImage as { objectId: string }).objectId));
    expect(chartBatches).toEqual([["ygs02_e05", "ygs03_e05"], ["ygs02_e05"], ["ygs03_e05"]]);
    // A chart Google already has, refused for its id on a later try, counts as in.
    const again = stub((c) => {
      if (hasImage(c, "ygs02_e05") && requestsOf(c).length === 2) return timedOut;
      if (readBack(c)) return elements([]);
      if (hasImage(c, "ygs02_e05")) return refused(400, { error: { message: "Invalid requests[0].createImage: The object ID (ygs02_e05) should be unique among all pages and page elements." } });
      return undefined;
    });
    expect(await sendDeck({ title: "T", build: () => twoCharts() }, again.call)).toMatchObject({ ok: true, leftOut: { charts: 0 } });
  });

  it("never puts the brand's name on a logo Google inserted before a timeout, and names only where a logo isn't", async () => {
    const applied = stub((c) => (hasImage(c, "ygs02_e01") ? timedOut : readBack(c) ? elements(["ygs02_e05", "ygs02_e01"]) : undefined));
    expect(await sendDeck({ title: "T", build: () => deck() }, applied.call)).toMatchObject({ ok: true, leftOut: { charts: 0, logo: null } });
    expect(applied.calls.filter(named)).toHaveLength(0);
    const missing = stub((c) => (hasImage(c, "ygs02_e01") ? timedOut : readBack(c) ? elements(["ygs02_e05"]) : undefined));
    expect(await sendDeck({ title: "T", build: () => deck() }, missing.call)).toMatchObject({ ok: true, leftOut: { charts: 0, logo: "named" } });
    expect(requestsOf(missing.calls.at(-1)!)).toEqual([{ insertText: { objectId: "ygs02_e01", text: "Acme" } }]);
    // The file can't be read back: no name on a guess, and the page says the logo may be missing.
    const unread = stub((c) => (hasImage(c, "ygs02_e01") ? timedOut : readBack(c) ? refused(500) : undefined));
    expect(await sendDeck({ title: "T", build: () => deck() }, unread.call)).toMatchObject({ ok: true, leftOut: { logo: "missing" } });
    expect(unread.calls.filter(named)).toHaveLength(0);
  });

  describe("a logo batch Google finishes after the save stopped waiting for it", () => {
    // A made-up Google file: every batch is all or nothing, and an object id it already has refuses the whole batch.
    async function race(order: "logos_first" | "names_first" | "both_time_out_logos_land" | "both_time_out_names_land") {
      const theme = await loadDeckTheme({ tenantId: "ten_acme", region: "us", source: "system" } as never, {
        loadTenant: async () => ({ tenantName: "Acme Shops" }) as never,
        logos: async () => [{ id: "lg", tenantId: "ten_acme", filename: "l.png", mimeType: "image/png", title: "L", byteSize: 1, isPrimary: true, createdAt: "2026-01-01T00:00:00.000Z" }] as never,
        fonts: async () => [],
      });
      const file = new Map<string, string>();
      let pending: SlidesRequest[] = [];
      const logoIds = new Set<string>();
      const made = (reqs: SlidesRequest[]) => reqs.filter((q) => Object.keys(q)[0]!.startsWith("create")).map((q) => [(Object.values(q)[0] as { objectId: string }).objectId, Object.keys(q)[0]!] as const);
      const apply = (reqs: SlidesRequest[]): ConnectorResponse => {
        const ids = made(reqs);
        const taken = ids.find(([id]) => file.has(id));
        if (taken) return refused(400, { error: { message: `Invalid requests: The object ID (${taken[0]}) should be unique among all pages and page elements.` } });
        for (const [id, kind] of ids) file.set(id, kind);
        return ok({ presentationId: FILE });
      };
      const r = await sendDeck(
        {
          title: "Acme, version 1",
          build: (page) => buildDeck({ deckTitle: "Acme", audience: "investor", stage: "pre_seed", version: { n: 1, at: "2026-12-01T00:00:00.000Z", slides: acmeSlides() }, theme, fonts: { heading: "Inter", body: "Inter" }, logoUrl: "https://app.yougrow.test/api/brand-logo/ten_acme/l.png", chartUrl: () => "https://app.yougrow.test/c", page, monthRows: false, now: new Date("2026-12-14T00:00:00Z") }),
        },
        async (c) => {
          if (c.url.startsWith(`${SLIDES_API}?`)) return ok({ presentationId: FILE, slides: [] });
          // Google's read back: each element's id, with its image's link when it is a picture.
          if (readBack(c)) return ok({ slides: [{ objectId: "ygs01", pageElements: [...file].map(([objectId, kind]) => ({ objectId, ...(kind === "createImage" ? { image: { contentUrl: "https://lh3.googleusercontent.test/made-up" } } : {}) })) }] });
          if (c.method === "GET") return ok({ slides: Array.from({ length: 8 }, (_, i) => ({ objectId: `ygs0${i + 1}`, slideProperties: { notesPage: { notesProperties: { speakerNotesObjectId: `n${i}` } } } })) });
          const reqs = requestsOf(c) as SlidesRequest[];
          // The logos time out, and Google keeps working on them.
          if (reqs.some((q) => (q.createImage as { url?: string } | undefined)?.url?.includes("brand-logo"))) {
            for (const [id] of made(reqs)) logoIds.add(id);
            pending = reqs;
            return timedOut;
          }
          const names = pending.length > 0 && made(reqs).some(([id]) => logoIds.has(id));
          // Google lands the logo batch before the names arrive, or after.
          if ((order === "logos_first" || order === "both_time_out_logos_land") && names) {
            apply(pending);
            pending = [];
          }
          // The names time out too, whatever Google did with them.
          if (order.startsWith("both_time_out") && names) return (apply(reqs), timedOut);
          return apply(reqs);
        },
      );
      if (pending.length) apply(pending);
      expect(logoIds.size).toBeGreaterThan(0);
      // Each logo's corner: what Google holds at that id now, a picture or the name's box.
      const corners = [...logoIds].map((id) => file.get(id));
      return { r, corners };
    }

    it("names first: the late logos are refused for the names' ids, so each corner has the name only", async () => {
      const { r, corners } = await race("names_first");
      expect(r).toMatchObject({ ok: true, leftOut: { logo: "named" } });
      expect(new Set(corners)).toEqual(new Set(["createShape"]));
    });

    it("both time out and the late logos land first: the read back sees pictures, so nothing says the name was used", async () => {
      const { r, corners } = await race("both_time_out_logos_land");
      expect(new Set(corners)).toEqual(new Set(["createImage"]));
      expect(r).toMatchObject({ ok: true, leftOut: { logo: null } });
    });

    it("both time out and the names land first: the read back sees the names' boxes, so the page says the name was used", async () => {
      const { r, corners } = await race("both_time_out_names_land");
      expect(new Set(corners)).toEqual(new Set(["createShape"]));
      expect(r).toMatchObject({ ok: true, leftOut: { logo: "named" } });
    });

    it("logos first: the names are refused for the logos' ids, so each corner has the logo only, and nothing says it's missing", async () => {
      const { r, corners } = await race("logos_first");
      expect(r).toMatchObject({ ok: true, leftOut: { logo: null } });
      expect(new Set(corners)).toEqual(new Set(["createImage"]));
    });
  });

  it("makes no picture batch when there are no pictures, and says none were left out", async () => {
    const { call, calls } = stub(() => undefined);
    const r = await sendDeck({ title: "T", build: () => deck({ charts: [], logos: [], logoFallback: [], slides: [{ objectId: "ygs01", notes: "" }] }) }, call);
    expect(r).toMatchObject({ ok: true, leftOut: { charts: 0, logo: null } });
    expect(calls.map((c) => c.method)).toEqual(["POST", "POST"]);
  });
});
