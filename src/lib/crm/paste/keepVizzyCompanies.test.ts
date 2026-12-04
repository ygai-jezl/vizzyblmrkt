import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { readFieldList } from "@/lib/audience/fieldList";
import { agentCompany } from "@/lib/audience/agentCompanies";
import { ctx, seedWorld, T0 } from "@/lib/lifecycle/testing/fixtures";
import { choicesToSend, initialChoices, type KeepChoices } from "@/components/admin/crm/pasteApi";
import { addPasteBatch } from "./apply";
import { readPaste } from "./batch";
import { firmMeaning } from "./keep";
import { COMPANY_VIZZY_NOTE } from "./keepBatch";

/**
 * Paste keeps everything with Vizzy reading company fields (VIZZY_COMPANY_FIELDS_ENABLED): the
 * sheet's Vizzy column says Yes for a firm's fields, a new text field has a box the admin can
 * change before Add, and a firm's text starts ticked only when it is about the firm and no row
 * carries a person. Off: as before, "not yet", and no mark on the new field. Made-up firms only.
 */

const ON = { AUDIENCE_PERSON_LINKS_ENABLED: "true", AUDIENCE_ONE_VIEW_ENABLED: "true", ONTOLOGY_PERSON_IDS_ENABLED: "true", AUDIENCE_FIELDS_ENABLED: "true", AUDIENCE_VIZZY_FIELDS_ENABLED: "true", AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED: "true" };
const FIRMS = ["Website,Recent investments,Portfolio count,Notes", "meadowseed.test,Acme and Brightpath,212,Met at the summit", "oaklane.test,Dovetail,48,Warm intro", "birch.test,Hops,300,Cold"].join("\n");
const PEOPLE = [
  "First Name,Last Name,Email,Website,Notes",
  "Jane,Okafor,jane@meadowseed.test,meadowseed.test,Jane Okafor prefers mobile +44 7700 900123 and writes from jane.okafor(at)home.test",
  "Raj,Patel,raj@oaklane.test,oaklane.test,Raj Patel was ill in March",
].join("\n");

beforeEach(() => {
  __resetRateLimitState();
  for (const [k, v] of Object.entries(ON)) vi.stubEnv(k, v);
});
afterEach(() => vi.unstubAllEnvs());

async function paste(text: string, change: (c: KeepChoices, item: (h: string) => { id: string }) => void = () => undefined) {
  const db = new FakeFirestore();
  seedWorld(db);
  const r = await readPaste(ctx, { text, source: "A test list", from: "box" }, { db, nowMs: T0, fields: true, keepAll: true, meaning: false });
  if (!r.ok || r.outcome !== "ready") throw new Error(JSON.stringify(r));
  const item = (header: string) => r.batch.keep!.items.find((i) => i.headers.includes(header))!;
  const choices = initialChoices(r.batch.keep!);
  change(choices, item);
  const added = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 1000, fields: true, choices: choicesToSend(r.batch.keep!, choices) });
  if (!added.ok) throw new Error(JSON.stringify(added));
  const field = async (label: string) => (await readFieldList(ctx, "company", db)).items.find((f) => f.label === label);
  return { db, item, field };
}

describe("which firm columns start ticked", () => {
  it("only names about the firm itself, never generic text", () => {
    for (const h of ["Fund HQ", "Headquarters", "Sector", "Investment focus", "Invests at", "Recent investments", "Fund description", "Founded", "Cheque size"]) expect(firmMeaning(h), h).toBe(true);
    for (const h of ["Notes", "Comments", "Description", "About", "Bio", "Other", "Remarks", "Thesis", "Title"]) expect(firmMeaning(h), h).toBe(false);
  });
});

describe("the paste's Vizzy column for a firm's fields", () => {
  it("says Yes, offers a box on each new text field, and ticks a firm column about the firm while no row carries a person", async () => {
    vi.stubEnv("VIZZY_COMPANY_FIELDS_ENABLED", "true");
    const { item, field } = await paste(FIRMS);
    expect(item("Recent investments")).toMatchObject({ object: "company", type: "text", vizzyToggle: true, vizzyDefault: true, vizzy: true, vizzyNote: null });
    expect(item("Notes")).toMatchObject({ object: "company", type: "text", vizzyToggle: true, vizzyDefault: false, vizzy: false });
    expect(item("Portfolio count")).toMatchObject({ type: "number", vizzyToggle: false, vizzy: true, vizzyNote: null });
    expect(await field("Recent investments")).toMatchObject({ vizzyReads: true });
    expect(await field("Notes")).not.toHaveProperty("vizzyReads");
  });

  it("starts every firm text unticked when rows carry a person, and Vizzy never reads it unless the admin ticks it", async () => {
    vi.stubEnv("VIZZY_COMPANY_FIELDS_ENABLED", "true");
    const { db, item, field } = await paste(PEOPLE);
    expect(item("Notes")).toMatchObject({ object: "company", vizzyToggle: true, vizzyDefault: false });
    expect(await field("Notes")).not.toHaveProperty("vizzyReads");
    expect(JSON.stringify((await agentCompany(ctx, { q: "meadowseed.test" }, db)).body)).not.toContain("prefers mobile");
  });

  it("keeps the admin's tick, and then sends the text with the linked person, their phone and addresses taken out", async () => {
    vi.stubEnv("VIZZY_COMPANY_FIELDS_ENABLED", "true");
    const { db, field } = await paste(PEOPLE, (c, item) => {
      c[item("Notes").id]!.vizzyReads = true;
    });
    expect(await field("Notes")).toMatchObject({ vizzyReads: true });
    const text = JSON.stringify((await agentCompany(ctx, { q: "meadowseed.test" }, db)).body);
    expect(text).toContain("prefers mobile");
    for (const never of ["Jane", "Okafor", "7700", "900123", "home.test"]) expect(text).not.toContain(never);
  });

  it("lets the admin untick a firm column that started ticked", async () => {
    vi.stubEnv("VIZZY_COMPANY_FIELDS_ENABLED", "true");
    const { field } = await paste(FIRMS, (c, item) => {
      c[item("Recent investments").id]!.vizzyReads = false;
    });
    expect(await field("Recent investments")).not.toHaveProperty("vizzyReads");
  });

  it("with text fields off offers no box and stores no tick, so the field never becomes readable later unasked", async () => {
    vi.stubEnv("VIZZY_COMPANY_FIELDS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED", "false");
    const { item, field } = await paste(FIRMS);
    expect(item("Recent investments")).toMatchObject({ vizzyToggle: false, vizzy: false, vizzyNote: null });
    expect(item("Portfolio count")).toMatchObject({ vizzy: true });
    expect(await field("Recent investments")).not.toHaveProperty("vizzyReads");
  });

  it("says not yet, offers no box and leaves the new field unmarked, while Vizzy doesn't read company fields", async () => {
    const { item, field } = await paste(FIRMS);
    expect(item("Recent investments")).toMatchObject({ vizzy: false, vizzyNote: COMPANY_VIZZY_NOTE, vizzyToggle: false });
    expect(item("Portfolio count")).toMatchObject({ vizzy: false, vizzyNote: COMPANY_VIZZY_NOTE });
    expect(await field("Recent investments")).not.toHaveProperty("vizzyReads");
  });
});
