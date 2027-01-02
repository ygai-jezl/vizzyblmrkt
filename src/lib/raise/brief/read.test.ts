import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFieldList, saveFieldListChange } from "@/lib/audience/fieldList";
import { setFieldValues } from "@/lib/audience/fields";
import { removeCompany } from "@/lib/crm/companyRemove";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { addPasteBatch } from "@/lib/crm/paste/apply";
import { readPaste } from "@/lib/crm/paste/batch";
import { pasteBatchItems } from "@/lib/crm/paste/review";
import { applyRaiseSetup } from "@/lib/raise/pipeline/setup";
import { boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { ADMIN, foundFirmsSwitches, seedFirm } from "@/lib/raise/find/testing/world";
import { forTenant } from "@/lib/tenant";
import { setTenantRaiseBrief } from "@/lib/tenant/control";
import { getTenantById } from "@/lib/tenant/registry";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { RaiseBriefAnswers } from "@/lib/types/raiseBrief";
import { sortFirms } from "./match";
import { FIRMS_LIMITS, readInvestorFirms, type FirmLine } from "./read";

/** Which of a brand's own firms are investors, and what each says beside what the brand raises. Every firm and person is made up. */

const OTHER: TenantContext = { ...ADMIN, tenantId: "ten_b", userId: "u_b" };
const REFILLS: RaiseBriefAnswers = { round: "pre_seed", amount: 250_000, currency: "GBP", sectors: ["home"], country: "GB", stage: "idea" };
let db: FakeFirestore;
let board: BoardWorld;
let minute = 0;

beforeEach(async () => {
  foundFirmsSwitches((k, v) => vi.stubEnv(k, v));
  vi.stubEnv("PASTE_COLUMN_CHECK_ENABLED", "true");
  vi.stubEnv("RAISE_BRIEF_ENABLED", "true");
  db = new FakeFirestore();
  minute = 0;
  for (const id of ["ten_a", "ten_b"])
    db.seed("tenants", id, { tenantName: `Example ${id}`, rootDomain: "example.com", status: "active", region: "us", allowedOrigins: [], billingTier: "mvp_free", ownerId: "u_admin", createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z" });
  board = await boardWorld(db);
});
afterEach(() => vi.unstubAllEnvs());

/** Paste a list as an admin does, a minute after the last one. `investors`: from the investor board or Find investors. */
async function paste(lines: string[], opts: { investors?: boolean; source?: string; ctx?: TenantContext } = {}) {
  const ctx = opts.ctx ?? ADMIN;
  minute += 1;
  const deps = { db, nowMs: Date.parse("2027-01-04T09:00:00.000Z") + minute * 60_000, meaning: false as const };
  const r = await readPaste(ctx, { text: lines.join("\n"), source: opts.source ?? "An event list", from: "box", investors: opts.investors ?? true }, deps);
  if (!r.ok || r.outcome !== "ready") return r;
  const added = await addPasteBatch(ctx, r.batch.id, r.batch.rev, deps);
  if (!added.ok) throw new Error(added.error);
  return { ...r, added };
}
const raise = (answers: RaiseBriefAnswers = REFILLS, id = "ten_a") => setTenantRaiseBrief(id, answers, "u_admin", db);
async function read(ctx: TenantContext = ADMIN) {
  const r = await readInvestorFirms(ctx, { db, loadTenant: (id) => getTenantById(id, db) });
  if (!r.show) throw new Error("no board");
  return r;
}
const named = (firms: readonly FirmLine[]) => firms.map((f) => f.name);
const one = async (name: string) => (await read()).firms.find((f) => f.name === name)!;
/** A firm's answers, as "fits: Home". */
const says = (f: FirmLine) => Object.fromEntries(Object.entries(f.checks).map(([k, c]) => [k, c.says === null ? c.verdict : `${c.verdict}: ${c.says}`]));

describe("three businesses, each with a list of its own", () => {
  it("a home refill shop still an idea", async () => {
    await raise();
    await paste([
      "Investor,Website,Type,City,Stage,Sector,Invests in,Cheque size",
      "Harbour Row Capital,harbourrow.test,VC,Leeds,\"Pre-seed, Seed\",\"Home, Pets\",UK,£25k to £150k",
      "Fennel Street Angels,fennelstreet.test,Angel network,Bristol,Pre-seed,Sector agnostic,UK,",
      "Larch Growth,larchgrowth.test,Growth equity,New York,\"Series B, Series C\",Fintech,United States,$10m to $50m",
      "Quiet Oak,quietoak.test,Family office,Edinburgh,,,,",
    ]);
    const { firms, total, complete, brief, stage } = await read();
    expect({ total, complete, stage, round: brief?.round }).toEqual({ total: 4, complete: true, stage: "Research", round: "pre_seed" });
    const sorted = sortFirms(firms);
    expect([named(sorted.matches), named(sorted.out), named(sorted.unsaid)]).toEqual([["Harbour Row Capital", "Fennel Street Angels"], ["Larch Growth"], ["Quiet Oak"]]);
    expect(sorted.matches[0]).toMatchObject({ kind: "VC", where: "Leeds", from: { via: "paste", source: "An event list" }, person: null, stage: null, written: false, people: [], more: 0 });
    expect(says(sorted.matches[0]!)).toEqual({ round: "fits: Pre-seed", sector: "fits: Home", country: "fits: United Kingdom", cheque: "fits: £25,000 to £150,000", idea: "unknown" });
    expect(says(sorted.matches[1]!)).toEqual({ round: "fits: Pre-seed", sector: "fits: Any sector", country: "fits: United Kingdom", cheque: "unknown", idea: "unknown" });
  });

  it("a physiotherapy clinic taking its next step", async () => {
    await raise({ round: "seed", amount: 600_000, currency: "EUR", sectors: ["health"], country: "IE", stage: "running" });
    await paste(
      [
        "Fund name,URL,HQ,Investment stage,Focus,Geography,Min check,Max check",
        "Clover Health Partners,https://clover.test/about,Dublin,Seed to Series A,Digital health,Europe,€200k,€2m",
        "Rowan Medical Fund,rowan.test,Berlin,Seed,Medtech,Germany only,€1m,€3m",
        "Anywhere Ventures,anywhere.test,Lisbon,Any stage,Any,Global,€50k,€250k",
      ],
      { source: "A public list" },
    );
    const sorted = sortFirms((await read()).firms);
    expect([named(sorted.matches), named(sorted.out)]).toEqual([["Anywhere Ventures", "Clover Health Partners"], ["Rowan Medical Fund"]]);
    expect(says(sorted.out[0]!)).toMatchObject({ round: "fits: Seed", sector: "fits: Medtech", country: "out: Germany", cheque: "out: €1,000,000 to €3,000,000" });
  });

  it("a software business selling to startups, whose customers have a stage too", async () => {
    await raise({ round: "seed", amount: 1_500_000, currency: "USD", sectors: ["software", "ai"], country: "US", stage: "running" });
    await paste(["Company,Website,Funding stage,Industry,Country", "Birch Payments,birchpay.test,Seed,Fintech,United States", "Tern Robotics,tern.test,Series A,Robotics,Canada", "Sorrel AI,sorrel.test,Seed/Series A,AI,United States", "Alder Apps,alder.test,Seed,SaaS,United States"], { investors: false, source: "Our customers" });
    expect((await read()).total).toBe(0);
    await paste(["Firm,Website,Stage,Sector,Country", "Cedar Row Ventures,cedarrow.test,Seed,\"B2B SaaS, AI\",USA"]);
    const { firms } = await read();
    expect(named(firms)).toEqual(["Cedar Row Ventures"]);
    expect(says(firms[0]!)).toMatchObject({ round: "fits: Seed", sector: "fits: Software, AI", country: "fits: United States" });
  });
});

describe("only investors", () => {
  it("shows what a tool found and firms with someone on the board, and no other company", async () => {
    await raise();
    seedFirm(db, "acmefound.test", "Acme Found Fund");
    seedFirm(db, "customer.test", "A Customer", { addedBy: undefined });
    const theirs = seedFirm(db, "onboard.test", "Onboard Capital", { addedBy: undefined, createdAt: "2026-11-01T00:00:00.000Z" });
    const jo = await board.add({ email: "jo@onboard.test", first: "Jo", last: "Example", stage: "research" });
    db.seed("contacts", jo, { ...db.raw("contacts", jo)!, companyId: theirs });
    const { firms } = await read();
    expect(named(firms)).toEqual(["Acme Found Fund", "Onboard Capital"]);
    expect(firms[0]).toMatchObject({ from: { via: "tool", source: "Acme Funds on 24 Dec 2026" } });
    expect(firms[1]).toMatchObject({ from: null, addedAt: "2026-11-01T00:00:00.000Z", person: { id: jo, name: "Jo Example", intro: true } });
  });

  it("counts a list pasted before it was asked, when it can only be one of investors", async () => {
    vi.stubEnv("RAISE_BRIEF_ENABLED", "false");
    await paste(["Firm,Website,Stage,Cheque size", "Cheque Row,cheque.test,Seed,", "Second Row,second.test,,£50k"], { source: "Cheques" });
    await paste(["Firm,Website,Stage", "Several Row,several.test,\"Pre-seed, Seed\"", "One Row,one.test,Seed"], { source: "Rounds" });
    await paste(["Firm,Website,Stage", "Lone Row,lone.test,Seed"], { source: "One round each" });
    await paste(["Firm,Website,Sector", "Sector Row,sector.test,Fintech"], { source: "Sectors" });
    // One customer between two rounds makes nobody's customers investors.
    await paste(["Company,Website,Stage", "Birch Payments,birchpay.test,Seed/Series A", "Tern Robotics,tern.test,Bootstrapped", "Elm Studio,elm.test,"], { source: "Our customers" });
    vi.stubEnv("RAISE_BRIEF_ENABLED", "true");
    expect(named((await read()).firms).sort()).toEqual(["Cheque Row", "One Row", "Second Row", "Several Row"]);
  });

  it("keeps a customers' list out when one of them is on a list of investors too, pasted with the page on or off", async () => {
    await raise();
    for (const on of ["true", "false"]) {
      vi.stubEnv("RAISE_BRIEF_ENABLED", on);
      const at = (name: string) => `${name}-${on}.test`;
      await paste(["Company,Website,Industry,Country", `Birch ${on},${at("birch")},Fintech,United Kingdom`, `Tern ${on},${at("tern")},Home,United Kingdom`, `Elm ${on},${at("elm")},Design,United Kingdom`], { investors: false, source: "Our customers" });
      await paste(["Firm,Website,Stage,Cheque size", `Birch ${on},${at("birch")},Seed,£50k to £100k`, `Harbour ${on},${at("harbour")},Pre-seed,£25k`]);
    }
    vi.stubEnv("RAISE_BRIEF_ENABLED", "true");
    // Pasted with the page off, nothing marks the customer that invests: better missed until it is pasted again than every customer shown.
    expect(named((await read()).firms).sort()).toEqual(["Birch true", "Harbour false", "Harbour true"]);
  });

  it("never shows a customer because an angel works there, as their Firm names another", async () => {
    const customer = seedFirm(db, "birchpay.test", "Birch Payments", { addedBy: undefined });
    const jo = await board.add({ email: "jo@birchpay.test", first: "Jo", last: "Example", stage: "research", firm: "Leeds Angels" });
    db.seed("contacts", jo, { ...db.raw("contacts", jo)!, companyId: customer });
    expect((await read()).total).toBe(0);
    await setFieldValues(ADMIN, { object: "person", recordId: jo, changes: { [board.ids.firm]: "Birch Payments Ltd" }, by: { type: "member", id: "u_admin" }, source: "editor" }, { db });
    expect(named((await read()).firms)).toEqual(["Birch Payments"]);
  });

  it("shows no lender for a loan in Plan, on a board for both", async () => {
    await applyRaiseSetup(ADMIN, { kit: "funding", currency: "GBP", by: { type: "member", id: "u_admin" } }, db);
    await board.refresh();
    const lender = seedFirm(db, "alderbank.test", "Alder Bank", { addedBy: undefined });
    const sam = await board.add({ email: "sam@alderbank.test", first: "Sam", stage: "plan" });
    db.seed("contacts", sam, { ...db.raw("contacts", sam)!, companyId: lender });
    expect((await read()).total).toBe(0);
  });

  it("never reads another brand's firms or people", async () => {
    await boardWorld(db, { ctx: OTHER });
    await paste(["Firm,Website,Stage", "Theirs Capital,theirs.test,Pre-seed"], { ctx: OTHER });
    await paste(["Firm,Website,Stage", "Ours Capital,ours.test,Pre-seed"]);
    expect(named((await read()).firms)).toEqual(["Ours Capital"]);
    expect(named((await read(OTHER)).firms)).toEqual(["Theirs Capital"]);
  });

  it("shows nothing on a brand with no investor board", async () => {
    await boardWorld(db, { ctx: OTHER, kit: "funding" });
    expect(await readInvestorFirms(OTHER, { db, loadTenant: (id) => getTenantById(id, db) })).toEqual({ show: false });
  });

  it("answers with no checks until the brand has said what it's raising", async () => {
    await paste(["Firm,Website,Stage", "Ours Capital,ours.test,Pre-seed"]);
    expect(await read()).toMatchObject({ brief: null, total: 1, firms: [{ name: "Ours Capital", checks: {} }] });
  });
});

describe("the same list pasted again as investors", () => {
  const ROWS = ["Firm,Website,Sector,Country", "Harbour Row,harbourrow.test,Home,United Kingdom", "Fennel Street,fennelstreet.test,Pets,United Kingdom"];

  it("marks the firms already in Companies, though nothing else on it is new", async () => {
    await raise();
    await paste(ROWS, { investors: false });
    expect((await read()).total).toBe(0);
    const again = await paste(ROWS);
    expect(again).toMatchObject({ outcome: "ready", batch: { counts: { companies: 0, people: 0 }, investors: 2 }, added: { added: { companies: 0 }, keep: { investors: 2 } } });
    expect(named((await read()).firms).sort()).toEqual(["Fennel Street", "Harbour Row"]);
    // And the third time there is nothing left to do.
    expect(await paste(ROWS)).toMatchObject({ ok: true, outcome: "nothing_to_add" });
  });

  it("marks a firm it also fills something for, once, and the card counts it before the add as after", async () => {
    await paste(ROWS, { investors: false });
    const again = await paste(["Firm,Website,Stage", "Harbour Row,harbourrow.test,Pre-seed", "New Row,newrow.test,Seed"]);
    expect(again).toMatchObject({ batch: { counts: { companies: 1 }, investors: 1 }, added: { added: { companies: 1 }, keep: { investors: 1, filled: { companies: 1, values: 1 } } } });
    expect(named((await read()).firms).sort()).toEqual(["Harbour Row", "New Row"]);
  });

  it("marks nothing on a list of lenders, to start in a loan's own stage", async () => {
    vi.stubEnv("RAISE_REASONS_ENABLED", "true");
    await applyRaiseSetup(ADMIN, { kit: "funding", currency: "GBP", by: { type: "member", id: "u_admin" } }, db);
    await board.refresh();
    const list = ["Firm,Website,Name,Email", "Alder Bank,alderbank.test,Sam Sample,sam@alderbank.test"];
    const marks = async (stage: string) => {
      const r = await readPaste(ADMIN, { text: list.join("\n"), source: "Local lenders", from: "box", investors: true, board: { stage: board.stage(stage) } }, { db, nowMs: Date.parse("2027-01-04T09:00:00.000Z"), meaning: false });
      if (!r.ok || r.outcome !== "ready") throw new Error("setup");
      return "investors" in (await forTenant(ADMIN, db).agentActions.getById(r.batch.id))!.proposal!;
    };
    expect([await marks("plan"), await marks("research")]).toEqual([false, true]);
  });

  it("waits in Review as firms to show, and forgets one that is removed before it's added", async () => {
    await paste(ROWS, { investors: false });
    const nowMs = Date.parse("2027-01-05T09:00:00.000Z");
    const waiting = await readPaste(ADMIN, { text: ROWS.join("\n"), source: "An event list", from: "box", investors: true }, { db, nowMs, meaning: false });
    if (!waiting.ok || waiting.outcome !== "ready") throw new Error("setup");
    expect((await pasteBatchItems(ADMIN, db, new Date(nowMs).toISOString())).map((i) => i.detail)).toEqual(["2 firms already in Companies, to show in Find investors. Where it's from: An event list. It goes after 7 days."]);
    const [gone, kept] = ["harbourrow.test", "fennelstreet.test"].map((d) => deterministicCompanyId("ten_a", d));
    expect(await removeCompany(ADMIN, gone!, { db })).toMatchObject({ ok: true });
    const now = (await forTenant(ADMIN, db).agentActions.getById(waiting.batch.id))!;
    expect((now.proposal as { investors: string[] }).investors).toEqual([kept]);
    expect(await addPasteBatch(ADMIN, waiting.batch.id, now.rev, { db, nowMs, meaning: false })).toMatchObject({ ok: true, added: { companies: 0 }, keep: { investors: 1 } });
    expect(named((await read()).firms)).toEqual(["Fennel Street"]);
  });

  it("marks nothing with the switch off, when it's read or when it's added", async () => {
    vi.stubEnv("RAISE_BRIEF_ENABLED", "false");
    await paste(ROWS);
    expect([...db.cols.get("companies")!.values()].some((c) => "investor" in c)).toBe(false);
    expect(await paste(ROWS)).toMatchObject({ outcome: "nothing_to_add" });
  });
});

describe("who to write to", () => {
  const FIRM = ["Firm,Website,Stage", "Harbour Row,harbourrow.test,Pre-seed"];
  const add = async (stage: string, over: Partial<Parameters<BoardWorld["add"]>[0]> & { companyId?: string } = {}) => {
    const { companyId, ...p } = over;
    const id = await board.add({ email: `${stage}@example.com`, first: stage, last: "Example", stage, ...p });
    if (companyId) db.seed("contacts", id, { ...db.raw("contacts", id)!, companyId });
    return id;
  };

  it("names someone on the board nobody has written to, by their link or by the firm they name", async () => {
    await paste(FIRM);
    const linked = await add("research", { companyId: (await one("Harbour Row")).id });
    expect((await one("Harbour Row")).person).toEqual({ id: linked, name: "research Example", intro: true });
    await paste(["Firm,Website,Stage", "Named Row,namedrow.test,Seed"]);
    const byName = await add("research", { email: "byname@example.com", firm: "named row " });
    expect((await one("Named Row")).person?.id).toBe(byName);
  });

  it("doesn't guess which of two firms with one name someone means", async () => {
    await paste(["Firm,Website,Stage", "Twin Row,twinone.test,Seed", "Twin Row,twintwo.test,Seed"]);
    await add("research", { firm: "Twin Row" });
    expect((await read()).firms.map((f) => f.person)).toEqual([null, null]);
  });

  it("goes by someone's Firm once they have moved, and not by the company they are still linked to", async () => {
    await paste(["Firm,Website,Stage", "Harbour Row,harbourrow.test,Seed", "Fennel Street,fennelstreet.test,Seed"]);
    const jo = await add("research", { firm: "Fennel Street", companyId: (await one("Harbour Row")).id });
    const people = await add("contacted", { email: "sam@example.com", firm: "Harbour Row", companyId: (await one("Harbour Row")).id });
    expect((await one("Fennel Street")).person?.id).toBe(jo);
    expect(await one("Harbour Row")).toMatchObject({ person: null, written: true, stage: "Contacted" });
    expect(people).not.toBe(jo);
  });

  it("counts nobody in the stage people start in as written to, with Research out of use", async () => {
    await paste(FIRM);
    const companyId = (await one("Harbour Row")).id;
    const { rev } = await readFieldList(ADMIN, "person", db);
    await saveFieldListChange(ADMIN, "person", { baseRev: rev, change: { op: "archive_option", key: board.ids.stage, optionId: board.stage("research") }, by: { type: "member", id: "u_admin" } }, db);
    const jo = await add("contacted", { companyId });
    expect((await read()).stage).toBe("Contacted");
    expect(await one("Harbour Row")).toMatchObject({ written: false, stage: "Contacted", person: { id: jo } });
    await add("first_meeting", { companyId });
    expect(await one("Harbour Row")).toMatchObject({ written: true, person: null });
  });

  it("says neither of a stage of the brand's own, and names who is in it", async () => {
    await paste(FIRM);
    const companyId = (await one("Harbour Row")).id;
    const { rev } = await readFieldList(ADMIN, "person", db);
    await saveFieldListChange(ADMIN, "person", { baseRev: rev, change: { op: "add_option", key: board.ids.stage, label: "Shortlist" }, by: { type: "member", id: "u_admin" } }, db);
    const own = (await board.refresh()).stage!.options.find((o) => o.label === "Shortlist")!.optionId;
    const jo = await add("research", { companyId });
    await setFieldValues(ADMIN, { object: "person", recordId: jo, changes: { [board.ids.stage]: own }, by: { type: "member", id: "u_admin" }, source: "editor" }, { db });
    expect(await one("Harbour Row")).toMatchObject({ written: false, stage: "Shortlist", person: { id: jo } });
  });

  it("counts someone as written to once Last touch or Room shared has a day, whatever their stage", async () => {
    await paste(["Firm,Website,Stage", "Harbour Row,harbourrow.test,Seed", "Fennel Street,fennelstreet.test,Seed"]);
    await add("research", { companyId: (await one("Harbour Row")).id, lastTouch: "2027-01-03" });
    expect(await one("Harbour Row")).toMatchObject({ written: true, stage: "Research", person: null });
    vi.stubEnv("RAISE_ROOM_ENABLED", "true");
    vi.stubEnv("RAISE_ROOM_LINKS_ENABLED", "true");
    await applyRaiseSetup(ADMIN, { kit: "raising", currency: "GBP", by: { type: "member", id: "u_admin" } }, db);
    const room = (await board.refresh()).byPreset["raise.room_shared"]!.key;
    const sam = await add("research", { email: "sam@example.com", companyId: (await one("Fennel Street")).id });
    await setFieldValues(ADMIN, { object: "person", recordId: sam, changes: { [room]: "2027-01-03" }, by: { type: "member", id: "u_admin" }, source: "editor" }, { db });
    expect(await one("Fennel Street")).toMatchObject({ written: true });
  });

  it("names someone linked to a firm since, though its count of people still says none", async () => {
    await paste(FIRM);
    const f = await one("Harbour Row");
    const jo = await board.add({ email: "jo@harbourrow.test", first: "Jo", last: "Example" });
    db.seed("contacts", jo, { ...db.raw("contacts", jo)!, companyId: f.id });
    expect(db.raw("companies", f.id)).toMatchObject({ contactCount: 0 });
    expect(await one("Harbour Row")).toMatchObject({ person: null, people: [{ id: jo, name: "Jo Example" }] });
  });

  it("once someone there has been written to, gives the stage of the one furthest along", async () => {
    await paste(FIRM);
    const companyId = (await one("Harbour Row")).id;
    await add("research", { companyId });
    await add("passed", { companyId });
    expect(await one("Harbour Row")).toMatchObject({ written: true, stage: "Passed", person: null });
    await add("contacted", { companyId });
    expect(await one("Harbour Row")).toMatchObject({ written: true, stage: "Contacted" });
  });

  it("names people there who aren't on the board, up to three, and counts the rest", async () => {
    await paste(["Firm,Website,Name,Email", ...["Ann", "Bea", "Cal", "Dee"].map((n) => `Harbour Row,harbourrow.test,${n} Example,${n.toLowerCase()}@harbourrow.test`)]);
    const f = await one("Harbour Row");
    expect(f).toMatchObject({ person: null, stage: null, more: 1 });
    expect(f.people).toHaveLength(3);
  });

  it("takes where the people there are as a fit, and never as a reason to rule a firm out", async () => {
    await raise();
    await paste(["Firm,Website,Name,Email,Country,Stage", "Harbour Row,harbourrow.test,Ann Example,ann@harbourrow.test,United Kingdom,Pre-seed", "Fennel Street,fennelstreet.test,Bea Example,bea@fennelstreet.test,Germany,Pre-seed"]);
    expect(says(await one("Harbour Row")).country).toBe("fits: United Kingdom");
    expect(says(await one("Fennel Street")).country).toBe("unknown");
  });
});

it("reads the board's people in the order an index has, as only Firestore itself refuses a read with none", () => {
  const { indexes } = JSON.parse(readFileSync(join(process.cwd(), "firestore.indexes.json"), "utf8")) as { indexes: Array<{ collectionGroup: string; fields: Array<{ fieldPath: string; order?: string; arrayConfig?: string }> }> };
  const board = [{ fieldPath: "tenantId", order: "ASCENDING" }, { fieldPath: "memberOf", arrayConfig: "CONTAINS" }, { fieldPath: "sortKey", order: "DESCENDING" }];
  expect(indexes.filter((i) => i.collectionGroup === "contacts").map((i) => i.fields)).toContainEqual(board);
});

describe("a very long list", () => {
  it("holds the newest, and says how many there are", async () => {
    for (let i = 0; i < FIRMS_LIMITS.firms + 5; i++) seedFirm(db, `f${i}.test`, `Firm ${i}`, { investor: true, addedBy: { kind: "member", id: "u_admin", via: "paste", source: "Big", at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString() } });
    const { firms, total, complete } = await read();
    expect({ n: firms.length, total, complete, first: firms[0]!.name }).toEqual({ n: FIRMS_LIMITS.firms, total: FIRMS_LIMITS.firms + 5, complete: true, first: `Firm ${FIRMS_LIMITS.firms + 4}` });
  });

  it("says so when a read stopped at its cap", async () => {
    for (let i = 0; i < FIRMS_LIMITS.page * FIRMS_LIMITS.pages; i++) seedFirm(db, `f${i}.test`, `Firm ${i}`, { investor: true });
    expect(await read()).toMatchObject({ complete: false });
  });
});
