import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { readFieldList } from "@/lib/audience/fieldList";
import { ctx, seedWorld, T0 } from "@/lib/lifecycle/testing/fixtures";
import { choicesToSend, initialChoices } from "@/components/admin/crm/pasteApi";
import { addPasteBatch } from "./apply";
import { readPaste } from "./batch";
import { COMPANY_VIZZY_NOTE } from "./keepBatch";

/**
 * Paste keeps everything with Vizzy reading company fields (VIZZY_COMPANY_FIELDS_ENABLED): the
 * sheet's Vizzy column says Yes for a firm's fields, and a firm column made a text field starts
 * readable. Off: as before, "not yet", and no mark on the new field. Made-up firms only.
 */

const ON = { AUDIENCE_PERSON_LINKS_ENABLED: "true", AUDIENCE_ONE_VIEW_ENABLED: "true", ONTOLOGY_PERSON_IDS_ENABLED: "true", AUDIENCE_FIELDS_ENABLED: "true", AUDIENCE_VIZZY_FIELDS_ENABLED: "true", AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED: "true" };
const TEXT = ["Website,Thesis,Portfolio count", "meadowseed.test,Backs payments teams,212", "oaklane.test,Backs climate software,48", "birch.test,Backs clinics,300"].join("\n");

beforeEach(() => {
  for (const [k, v] of Object.entries(ON)) vi.stubEnv(k, v);
});
afterEach(() => vi.unstubAllEnvs());

async function pasteAndAdd() {
  const db = new FakeFirestore();
  seedWorld(db);
  const r = await readPaste(ctx, { text: TEXT, source: "A test list", from: "box" }, { db, nowMs: T0, fields: true, keepAll: true, meaning: false });
  if (!r.ok || r.outcome !== "ready") throw new Error(JSON.stringify(r));
  const item = (header: string) => r.batch.keep!.items.find((i) => i.headers.includes(header))!;
  const choices = choicesToSend(r.batch.keep!, initialChoices(r.batch.keep!));
  const added = await addPasteBatch(ctx, r.batch.id, r.batch.rev, { keepAll: true, db, nowMs: T0 + 1000, fields: true, choices });
  if (!added.ok) throw new Error(JSON.stringify(added));
  const field = async (label: string) => (await readFieldList(ctx, "company", db)).items.find((f) => f.label === label);
  return { item, field };
}

describe("the paste's Vizzy column for a firm's fields", () => {
  it("says Yes, and a new firm text field starts readable, while Vizzy reads company fields", async () => {
    vi.stubEnv("VIZZY_COMPANY_FIELDS_ENABLED", "true");
    const { item, field } = await pasteAndAdd();
    expect(item("Thesis")).toMatchObject({ object: "company", type: "text", vizzy: true, vizzyNote: null });
    expect(item("Portfolio count")).toMatchObject({ object: "company", type: "number", vizzy: true, vizzyNote: null });
    expect(await field("Thesis")).toMatchObject({ type: "text", vizzyReads: true });
  });

  it("says not yet, and leaves the new field unmarked, while it doesn't", async () => {
    const { item, field } = await pasteAndAdd();
    expect(item("Thesis")).toMatchObject({ vizzy: false, vizzyNote: COMPANY_VIZZY_NOTE });
    expect(item("Portfolio count")).toMatchObject({ vizzy: false, vizzyNote: COMPANY_VIZZY_NOTE });
    expect(await field("Thesis")).not.toHaveProperty("vizzyReads");
  });

  it("says No for a firm's text field while text fields are off, though it is marked for when they are on", async () => {
    vi.stubEnv("VIZZY_COMPANY_FIELDS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED", "false");
    const { item, field } = await pasteAndAdd();
    expect(item("Thesis")).toMatchObject({ vizzy: false, vizzyNote: null });
    expect(item("Portfolio count")).toMatchObject({ vizzy: true });
    expect(await field("Thesis")).toMatchObject({ vizzyReads: true });
  });
});
