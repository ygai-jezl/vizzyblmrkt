import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { driveError, driveTransport, seedDriveConnection, stubDriveEnv, type DriveExportAnswer } from "@/lib/connectors/testing/drive";
import { ctx as base, seedWorld, T0 } from "@/lib/lifecycle/testing/fixtures";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { addPasteBatch } from "./apply";
import type { PasteDeps } from "./batch";
import { PASTE_LIMITS } from "./parse";
import { readPickedSheet, sheetPart, type SheetReadInput } from "./sheet";

/** Pick a Google Sheet: its first tab, 50 rows at a time, by the sheet's own row numbers. Made-up firms only. */

/** `n` rows of made-up firms, from number `from`. */
const firms = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `Firm ${from + i},firm${from + i}.example,Home`);
const HEADER = "Firm,Website,Sector";

const part = (csv: string, after?: number, opts?: Parameters<typeof sheetPart>[2]) => {
  const p = sheetPart(csv, after, opts);
  if (!p.ok) throw new Error(p.error);
  return p;
};

describe("the rows of a sheet's first tab", () => {
  it("are read 50 at a time, each part after the last, by the sheet's own row numbers", () => {
    const csv = [HEADER, ...firms(112)].join("\n");
    const first = part(csv);
    expect(first.sheet.header).toEqual(["Firm", "Website", "Sector"]);
    expect(first.sheet.rows).toHaveLength(50);
    expect(first.sheet.rows[0]).toEqual({ row: 2, cells: ["Firm 1", "firm1.example", "Home"] });
    expect(first.part).toEqual({ first: 2, last: 51, left: 62 });
    const second = part(csv, first.part.last);
    expect(second.sheet.header).toEqual(first.sheet.header);
    expect(second.sheet.rows[0]).toEqual({ row: 52, cells: ["Firm 51", "firm51.example", "Home"] });
    expect(second.part).toEqual({ first: 52, last: 101, left: 12 });
    expect(part(csv, second.part.last).part).toEqual({ first: 102, last: 113, left: 0 });
    expect(sheetPart(csv, 113)).toEqual({ ok: false, error: "empty" });
  });

  it("pass over blank rows, which keep their numbers and are never counted", () => {
    const csv = [HEADER, "Oak Lane,oaklane.example,Home", ",,", "", " , ,", "Harbour Row,harbourrow.example,Food", ",,", ",,"].join("\n");
    const p = part(csv);
    expect(p.sheet.rows.map((r) => [r.row, r.cells[0]])).toEqual([[2, "Oak Lane"], [6, "Harbour Row"]]);
    expect(p.part).toEqual({ first: 2, last: 6, left: 0 });
    expect(part(csv, 2, { most: 50 }).part).toEqual({ first: 6, last: 6, left: 0 });
  });

  it("count a cell with line breaks and commas in it as one row, as the sheet does", () => {
    const p = part(`${HEADER}\n"Oak\nLane, and Sons",oaklane.example,"Home\n\nGarden"\nHarbour Row,harbourrow.example,Food`);
    expect(p.sheet.rows).toEqual([
      { row: 2, cells: ["Oak\nLane, and Sons", "oaklane.example", "Home\n\nGarden"] },
      { row: 3, cells: ["Harbour Row", "harbourrow.example", "Food"] },
    ]);
  });

  it("are split at commas alone, whatever is in a cell", () => {
    const p = part("Firm;s,Website\tor,Sector\nOak;Lane,oaklane.example\t,Home|Garden");
    expect(p.sheet.header).toEqual(["Firm;s", "Website\tor", "Sector"]);
    expect(p.sheet.rows[0]!.cells).toEqual(["Oak;Lane", "oaklane.example", "Home|Garden"]);
  });
});

describe("the column names of a sheet", () => {
  it.each([
    ["a title", ["Our investors,,", HEADER], 2],
    ["a title that is a column's name", ["Investors,,", HEADER], 2],
    ["blank rows, a title and the date", [",,", "Investors to ask,,", '"Updated 3 December, by Jo",,', ",,", HEADER], 5],
    ["a note of two cells", ["Updated,3 December,", HEADER], 2],
    ["nothing", [HEADER], 1],
  ])("are found under %s", (_, top, at) => {
    const p = part([...top, ...firms(3)].join("\n"));
    expect(p.sheet.header).toEqual(["Firm", "Website", "Sector"]);
    expect(p.part).toEqual({ first: at + 1, last: at + 3, left: 0 });
  });

  it("are the first filled row when no row names a column", () => {
    const p = part("Oak Lane,Leeds\nHarbour Row,York");
    expect(p.sheet.header).toEqual(["Oak Lane", "Leeds"]);
    expect(p.part).toEqual({ first: 2, last: 2, left: 0 });
  });

  it("are never a firm whose words are names of columns too, which would lose the firms above it", () => {
    const list = ["Investor,Type,Website,How to reach", "Larch Capital,VC,larch.example,Intro", "Rowan Capital,Fund,rowan.example,Email", "Oak Lane,VC,oaklane.example,Intro"];
    for (const top of [[], ["Our investors,,,"]]) {
      const p = part([...top, ...list].join("\n"));
      expect([p.sheet.header[0], p.sheet.rows.length]).toEqual(["Investor", 3]);
    }
    // Headings with no name a paste knows, under a title.
    expect(part("Angels to ask,,\nAngel,LinkedIn,Cheque size\nJo Example,https://www.linkedin.com/in/jo-example,£10k").sheet.header).toEqual(["Angel", "LinkedIn", "Cheque size"]);
    expect(part("Angels to ask,\nAngel,LinkedIn\nJo Example,https://www.linkedin.com/in/jo-example").sheet.header).toEqual(["Angel", "LinkedIn"]);
    // A list of one column.
    expect(part("Angels to ask\nWebsite\nlarch.example").sheet.header).toEqual(["Website"]);
  });

  it("are looked for in the first ten filled rows, never down among the firms", () => {
    const csv = ["Oak Lane,,", ...Array.from({ length: 9 }, (_, i) => `Shop ${i},,`), HEADER, "Harbour Row,harbourrow.example,Home"].join("\n");
    expect(part(csv).sheet.header).toEqual(["Oak Lane"]);
    expect(part(csv.replace("Shop 0,,\n", "")).sheet.header).toEqual(["Firm", "Website", "Sector"]);
  });

  it("stop at the last one, or go on under no name with the column check, and never past the most a paste takes", () => {
    const csv = "Firm,Website,,\nOak Lane,oaklane.example,Home,Leeds";
    expect(part(csv).sheet.rows[0]!.cells).toEqual(["Oak Lane", "oaklane.example"]);
    const wide = part(csv, 0, { wide: true });
    expect(wide.sheet.header).toEqual(["Firm", "Website", "", ""]);
    expect(wide.sheet.wider).toEqual({ names: 2, cells: 4 });
    const names = Array.from({ length: PASTE_LIMITS.columns }, (_, i) => `Note ${i}`);
    expect(sheetPart(`${names.join(",")}\nx`).ok).toBe(true);
    expect(sheetPart(`${names.join(",")},Website\nx`)).toEqual({ ok: false, error: "too_many_columns" });
  });

  it("say it is empty with nothing under them, or nothing at all", () => {
    for (const csv of ["", ",,\n,,", HEADER, `${HEADER}\n,,\n`]) expect(sheetPart(csv)).toEqual({ ok: false, error: "empty" });
  });
});

const FILE = "1MadeUpInvestorSheet00";
const MINE = "dcn_aaaaaaaaaaaaaaaaaaaa";
const THEIRS = "dcn_bbbbbbbbbbbbbbbbbbbb";
const PAUSED = "dcn_cccccccccccccccccccc";
const ENDED = "dcn_dddddddddddddddddddd";
const ME = "usr_admin";
const ctx = { ...base, userId: ME };

let db: FakeFirestore;
beforeEach(async () => {
  stubDriveEnv();
  db = new FakeFirestore();
  seedWorld(db);
  const now = new Date(T0);
  await seedDriveConnection(ctx, db, { id: MINE, ownerUid: ME, now });
  await seedDriveConnection(ctx, db, { id: THEIRS, ownerUid: "usr_other", now });
  await seedDriveConnection(ctx, db, { id: PAUSED, ownerUid: ME, now, pausedAt: now.toISOString() });
  await seedDriveConnection(ctx, db, { id: ENDED, ownerUid: ME, now, status: "disconnected" });
});
afterEach(() => vi.unstubAllEnvs());

/** Read a made-up sheet as the route does, counting the calls to Drive. */
function reader(sheet: DriveExportAnswer) {
  const transport = driveTransport({}, { [FILE]: sheet });
  let at = T0;
  const deps = (): PasteDeps => ({ db, nowMs: (at += 1000), fields: true, keepAll: true, columnCheck: true, meaning: false });
  return {
    transport,
    deps,
    read: (over: Partial<SheetReadInput> = {}) =>
      readPickedSheet(ctx, { connectionId: MINE, fileId: FILE, after: 0, source: "Investors to ask", investors: true, ...over }, { ...deps(), drive: { transport, limit: async () => false, log: () => {} } }),
  };
}

const read = async (sheet: DriveExportAnswer, over?: Partial<SheetReadInput>) => {
  const r = await reader(sheet).read(over);
  return r.ok ? r : { status: r.status, error: r.error };
};

describe("reading a picked sheet", () => {
  it("makes a card of its first 50 rows, then of the ones after, and asks Drive only for the sheet's text", async () => {
    const r = reader([HEADER, ...firms(53)].join("\n"));
    const one = await r.read();
    if (!one.ok || one.read.outcome !== "ready") throw new Error(JSON.stringify(one));
    expect(one.part).toEqual({ first: 2, last: 51, left: 3 });
    expect(one.read.batch).toMatchObject({ source: "Investors to ask", counts: { read: 50, companies: 50, people: 0 } });
    expect(r.transport.mock.calls.map(([url]) => url)).toEqual([`https://www.googleapis.com/drive/v3/files/${FILE}/export?mimeType=text%2Fcsv`]);
    expect(await addPasteBatch(ctx, one.read.batch.id, one.read.batch.rev, r.deps())).toMatchObject({ ok: true });
    const two = await r.read({ after: one.part.last });
    if (!two.ok || two.read.outcome !== "ready") throw new Error(JSON.stringify(two));
    expect(two.part).toEqual({ first: 52, last: 54, left: 0 });
    expect(two.read.batch.counts).toMatchObject({ read: 3, companies: 3 });
    // Its columns go to the fields the first rows made: no second Sector.
    expect(two.read.batch.keep!.items.map((i) => [i.kind, i.fieldLabel])).toEqual([["existing", "Sector"]]);
    expect(await r.read({ after: 54 })).toEqual({ ok: false, status: 409, error: "sheet_end" });
  });

  it("keeps nothing of the sheet but the rows on the card", async () => {
    await read([HEADER, ...firms(60)].join("\n"));
    const kept = JSON.stringify(["agent_actions", "data_connections", "knowledge_sources", "companies"].map((c) => db.dump(c)));
    expect(kept).toContain("firm50.example");
    expect(kept).not.toContain("firm51.example");
    expect(kept).not.toContain(FILE);
  });

  it("says which rows were left out by the sheet's own numbers", async () => {
    const r = await read(["Investors to ask,,", HEADER, "Oak Lane,oaklane.example,Home", "No Address,,Home", ",,", "Neither,,"].join("\n"));
    expect(r).toMatchObject({ ok: true, part: { first: 3, last: 6, left: 0 }, read: { skipped: [{ row: 4, reason: "no_contact" }, { row: 6, reason: "no_contact" }] } });
  });

  it("goes on past rows that are all here already", async () => {
    const r = reader([HEADER, ...firms(60)].join("\n"));
    const one = await r.read();
    if (!one.ok || one.read.outcome !== "ready") throw new Error(JSON.stringify(one));
    await addPasteBatch(ctx, one.read.batch.id, one.read.batch.rev, r.deps());
    expect(await r.read()).toMatchObject({ ok: true, read: { outcome: "nothing_to_add" }, part: { last: 51, left: 10 } });
  });

  it("reads fewer at a time when the rows are too much for one card, and leaves none out", async () => {
    // 60 firms with 1,900 letters about each: 50 of them are more than a card holds.
    const r = reader(["Firm,Website,Notes", ...Array.from({ length: 60 }, (_, i) => `Firm ${i + 1},firm${i + 1}.example,${"word ".repeat(380)}`)].join("\n"));
    const seen: string[] = [];
    for (let after = 0, left = 1; left; ) {
      const p = await r.read({ after });
      if (!p.ok || p.read.outcome !== "ready") throw new Error(JSON.stringify(p));
      expect(p.part.last - p.part.first + 1).toBeLessThan(50);
      expect(p.part.left).toBe(61 - p.part.last);
      seen.push(...p.read.batch.rows.map((x) => x.name ?? ""));
      ({ last: after, left } = p.part);
    }
    expect(seen).toEqual(Array.from({ length: 60 }, (_, i) => `Firm ${i + 1}`));
  });

  it("reads only through the Google account of the admin asking, connected and not paused", async () => {
    const csv = [HEADER, ...firms(2)].join("\n");
    const r = reader(csv);
    expect(await r.read({ connectionId: THEIRS })).toEqual({ ok: false, status: 403, error: "not_signer" });
    expect(await r.read({ connectionId: ENDED })).toEqual({ ok: false, status: 403, error: "not_signer" });
    expect(await r.read({ connectionId: PAUSED })).toEqual({ ok: false, status: 409, error: "drive_paused" });
    expect(await r.read({ source: "  " })).toEqual({ ok: false, status: 400, error: "source_needed" });
    // Another brand's, though the same person signed in to it.
    const other = { ...ctx, tenantId: "ten_other" };
    expect(await readPickedSheet(other, { connectionId: MINE, fileId: FILE, after: 0, source: "A sheet" }, { ...r.deps(), drive: { transport: r.transport, limit: async () => false, log: () => {} } })).toEqual({ ok: false, status: 403, error: "not_signer" });
    expect(r.transport).not.toHaveBeenCalled();
    expect(db.dump("agent_actions")).toHaveLength(0);
  });

  it.each([
    ["is empty", "", 409, "sheet_empty"],
    ["has names and no rows", HEADER, 409, "sheet_empty"],
    ["isn't there", () => driveError(404, "notFound"), 409, "sheet_gone"],
    ["can't be opened", () => driveError(403, "insufficientFilePermissions"), 409, "sheet_no_access"],
    ["is too big for Google to export", () => driveError(403, "exportSizeLimitExceeded"), 409, "sheet_too_large"],
    ["is asked for too often", () => driveError(429, "rateLimitExceeded"), 503, "drive_later"],
    ["has more columns than a paste takes", `${Array.from({ length: 41 }, (_, i) => `Note ${i}`).join(",")}\nx`, 400, "too_many_columns"],
    ["has no column names", "jo@example.test,Jo\nkim@example.test,Kim", 400, "no_header"],
  ] as ReadonlyArray<[string, DriveExportAnswer, number, string]>)("says so when the sheet %s", async (_, sheet, status, error) => {
    expect(await read(sheet)).toEqual({ status, error });
    expect(db.dump("agent_actions")).toHaveLength(0);
  });

  it("isn't there with Google Drive off", async () => {
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "false");
    expect(await read([HEADER, ...firms(2)].join("\n"))).toEqual({ status: 403, error: "not_signer" });
  });
});
