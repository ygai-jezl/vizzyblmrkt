import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { parsePressSignals, type PublisherSuggestion } from "@/lib/types/pressSignals";
import { dismissSuggestion, readPressSignals, saveSuggestions, suggestionsForScreen, visibleSuggestions } from "./pressSignals";
import { watchPublisher } from "./store";

/**
 * The brand's press signals record: one per brand, read leniently, written only in the fields each
 * write names, with dismissed sites kept out of every later week's suggestions.
 */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
const AT = new Date("2026-12-02T12:00:00.000Z");
const now = () => AT;

const suggestion = (site: string, score: number, kind: "ai_answers" | "google" | "not_competitor" = "google"): PublisherSuggestion => ({
  site,
  name: site.split(".")[0]!,
  address: `https://www.${site}`,
  evidence: [{ kind, count: 3, text: `In Google's top 10 for 3 of your questions` }],
  score,
});

describe("reading the record leniently", () => {
  it("drops what doesn't read, item by item, never the whole record", () => {
    const r = parsePressSignals({
      id: "ps_ten_A",
      tenantId: "ten_A",
      suggestions: [
        suggestion("health-desk.example", 5),
        { site: "Not A Site", address: "https://x.example", evidence: [{ kind: "google", count: 1, text: "x" }] },
        { site: "no-address.example", address: "http://no-address.example", evidence: [{ kind: "google", count: 1, text: "x" }] },
        { site: "no-evidence.example", address: "https://no-evidence.example", evidence: [{ kind: "rumour", count: 1, text: "x" }] },
        { ...suggestion("stride-notes.example", 9), evidence: [{ kind: "ai_answers", count: -2, text: "  AI answers   cite it  " }, "junk"], future: true },
        suggestion("health-desk.example", 1),
        "junk",
      ],
      dismissed: [{ site: "gone.example", at: "2026-12-01T00:00:00.000Z" }, { site: "gone.example", at: "2026-11-01T00:00:00.000Z" }, { site: 7 }, { site: "when.example", at: "not a time" }],
      computedAt: "yesterday",
      // A later piece's own field: read past, never a reason to drop the record.
      rising: [{ subject: "sub_runs01" }],
    });
    expect(r).toEqual({
      id: "ps_ten_A",
      tenantId: "ten_A",
      suggestions: [
        { site: "stride-notes.example", name: "stride-notes", address: "https://www.stride-notes.example", evidence: [{ kind: "ai_answers", count: 0, text: "AI answers cite it" }], score: 9 },
        suggestion("health-desk.example", 5),
      ],
      dismissed: [
        { site: "gone.example", at: "2026-12-01T00:00:00.000Z" },
        { site: "when.example", at: "" },
      ],
      computedAt: null,
      retryAt: null,
      retries: 0,
      attemptedAt: null,
      sourcesKey: null,
      updatedAt: "",
    });
    expect(parsePressSignals({ suggestions: [] })).toBeNull();
    expect(parsePressSignals(null)).toBeNull();
  });

  it("reads the sources key when it is a short string, and a record without one as before (rollback safe)", () => {
    const base = { id: "ps_ten_A", tenantId: "ten_A", computedAt: "2026-12-01T00:00:00.000Z", suggestions: [suggestion("health-desk.example", 5)] };
    expect(parsePressSignals({ ...base, sourcesKey: "3f2a9c01d4e5b6a7" })).toMatchObject({ sourcesKey: "3f2a9c01d4e5b6a7", computedAt: base.computedAt });
    // Saved before the key was kept: everything else reads the same, the key is null.
    const without = parsePressSignals(base)!;
    expect(without.sourcesKey).toBeNull();
    expect(without).toEqual({ ...parsePressSignals({ ...base, sourcesKey: "3f2a9c01d4e5b6a7" })!, sourcesKey: null });
    for (const bad of ["", "x".repeat(65), 42, null, ["a"]]) expect(parsePressSignals({ ...base, sourcesKey: bad })!.sourcesKey, String(bad)).toBeNull();
  });

  it("keeps 10 suggestions and 50 dismissed sites at most", () => {
    const r = parsePressSignals({
      id: "ps_ten_A",
      tenantId: "ten_A",
      suggestions: Array.from({ length: 14 }, (_, i) => suggestion(`site${i}.example`, i + 1)),
      dismissed: Array.from({ length: 60 }, (_, i) => ({ site: `gone${i}.example`, at: AT.toISOString() })),
    })!;
    expect(r.suggestions).toHaveLength(10);
    expect(r.suggestions[0]!.site).toBe("site13.example");
    expect(r.dismissed).toHaveLength(50);
    expect(r.dismissed[0]!.site).toBe("gone0.example");
  });
});

describe("the record's writes", () => {
  it("keeps the week's suggestions, replacing the last, and leaves other fields alone", async () => {
    const db = new FakeFirestore();
    expect(await readPressSignals(A, { db })).toBeNull();
    await saveSuggestions(A, [suggestion("health-desk.example", 2), suggestion("stride-notes.example", 7)], { db, now });
    expect(await readPressSignals(A, { db })).toMatchObject({ computedAt: AT.toISOString(), suggestions: [{ site: "stride-notes.example" }, { site: "health-desk.example" }], dismissed: [] });
    db.seed("press_signals", "ps_ten_A", { ...db.raw("press_signals", "ps_ten_A")!, rising: [{ subject: "sub_runs01" }] });
    await saveSuggestions(A, [suggestion("run-times.example", 1)], { db, now });
    expect(db.raw("press_signals", "ps_ten_A")).toMatchObject({ tenantId: "ten_A", suggestions: [{ site: "run-times.example" }], rising: [{ subject: "sub_runs01" }] });
    expect(db.raw("press_signals", "ps_ten_B")).toBeUndefined();
  });

  it("keeps the sources key on a full run and on a short one, and leaves it alone when none is given", async () => {
    const db = new FakeFirestore();
    await saveSuggestions(A, [suggestion("health-desk.example", 2)], { db, now }, { sourcesKey: "aaaaaaaaaaaaaaaa" });
    expect(await readPressSignals(A, { db })).toMatchObject({ sourcesKey: "aaaaaaaaaaaaaaaa", computedAt: AT.toISOString(), retryAt: null });
    // A short run keeps the key as it read the sources too.
    await saveSuggestions(A, [suggestion("health-desk.example", 2)], { db, now }, { retryInMs: 86_400_000, sourcesKey: "bbbbbbbbbbbbbbbb" });
    expect(await readPressSignals(A, { db })).toMatchObject({ sourcesKey: "bbbbbbbbbbbbbbbb", retries: 1 });
    // No key given (its sources couldn't be read): the stored one stays.
    await saveSuggestions(A, [suggestion("run-times.example", 1)], { db, now });
    expect(await readPressSignals(A, { db })).toMatchObject({ sourcesKey: "bbbbbbbbbbbbbbbb", suggestions: [{ site: "run-times.example" }] });
    // A first save with no key makes a record without one.
    await saveSuggestions(B, [], { db, now });
    expect(db.raw("press_signals", "ps_ten_B")).not.toHaveProperty("sourcesKey");
    expect((await readPressSignals(B, { db }))!.sourcesKey).toBeNull();
  });

  it("dismisses a site for good: it leaves the list, stays out of later weeks, newest first, 50 at most", async () => {
    const db = new FakeFirestore();
    await saveSuggestions(A, [suggestion("health-desk.example", 2), suggestion("stride-notes.example", 7)], { db, now });
    const after = await dismissSuggestion(A, "stride-notes.example", { db, now });
    expect(after.suggestions.map((s) => s.site)).toEqual(["health-desk.example"]);
    expect(after.dismissed).toEqual([{ site: "stride-notes.example", at: AT.toISOString() }]);
    // The next week finds it again: it stays out.
    expect((await saveSuggestions(A, [suggestion("stride-notes.example", 9), suggestion("run-times.example", 1)], { db, now })).map((s) => s.site)).toEqual(["run-times.example"]);
    // Dismissed again: once on the list, newest first.
    await dismissSuggestion(A, "run-times.example", { db, now });
    await dismissSuggestion(A, "stride-notes.example", { db, now: () => new Date(AT.getTime() + 1000) });
    expect((await readPressSignals(A, { db }))!.dismissed.map((d) => d.site)).toEqual(["stride-notes.example", "run-times.example"]);
    for (let i = 0; i < 55; i++) await dismissSuggestion(A, `gone${i}.example`, { db, now });
    const list = (await readPressSignals(A, { db }))!.dismissed;
    expect(list).toHaveLength(50);
    expect(list[0]!.site).toBe("gone54.example");
    await expect(dismissSuggestion(A, "Not a site", { db, now })).rejects.toThrow("site_invalid");
  });

  it("a dismiss keeps what a later copy wrote on the other items, kinds of evidence it doesn't know included", async () => {
    const db = new FakeFirestore();
    const later = { ...suggestion("health-desk.example", 5), pitch: "Pitch them in spring", evidence: [{ kind: "press_rise", count: 4, text: "Moving fast in the press" }, { kind: "google", count: 3, text: "In Google's top 10 for 3 of your questions" }] };
    db.seed("press_signals", "ps_ten_A", {
      tenantId: "ten_A",
      suggestions: [later, suggestion("stride-notes.example", 9)],
      dismissed: [{ site: "gone.example", at: "2026-11-01T00:00:00.000Z", why: "not_relevant" }],
      computedAt: "2026-12-01T00:00:00.000Z",
      rising: [{ subject: "sub_runs01" }],
    });
    await dismissSuggestion(A, "stride-notes.example", { db, now });
    expect(db.raw("press_signals", "ps_ten_A")).toEqual({
      tenantId: "ten_A",
      suggestions: [later],
      dismissed: [
        { site: "stride-notes.example", at: AT.toISOString() },
        { site: "gone.example", at: "2026-11-01T00:00:00.000Z", why: "not_relevant" },
      ],
      computedAt: "2026-12-01T00:00:00.000Z",
      rising: [{ subject: "sub_runs01" }],
      updatedAt: AT.toISOString(),
    });
  });

  it("a dismiss before the first week makes a record that is still due", async () => {
    const db = new FakeFirestore();
    await dismissSuggestion(B, "gone.example", { db, now });
    expect(await readPressSignals(B, { db })).toMatchObject({ computedAt: null, suggestions: [], dismissed: [{ site: "gone.example" }] });
    expect(await readPressSignals(A, { db })).toBeNull();
  });
});

describe("what the tab shows", () => {
  it("leaves out sites dismissed and sites the brand watches now", async () => {
    const record = { suggestions: [suggestion("health-desk.example", 3, "not_competitor"), suggestion("stride-notes.example", 2), suggestion("gone.example", 1)], dismissed: [{ site: "gone.example", at: "" }] };
    expect(visibleSuggestions(record, ["stride-notes.example"])).toEqual([
      { site: "health-desk.example", name: "health-desk", address: "https://www.health-desk.example", evidence: record.suggestions[0]!.evidence, notCompetitor: true },
    ]);
    expect(visibleSuggestions(null, [])).toEqual([]);

    const db = new FakeFirestore();
    await saveSuggestions(A, record.suggestions, { db, now });
    await watchPublisher(A, { address: "https://www.health-desk.example/running/" }, { db, loadTenant: async () => null });
    // Watching one takes it off at once, before next week's are worked out.
    expect((await suggestionsForScreen(A, { db })).map((s) => s.site)).toEqual(["stride-notes.example", "gone.example"]);
    expect(await suggestionsForScreen(B, { db })).toEqual([]);
  });
});
