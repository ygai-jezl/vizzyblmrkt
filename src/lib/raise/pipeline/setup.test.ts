import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { commitSettingsChange } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { readFieldList, saveFieldListChange } from "@/lib/audience/fieldList";
import { assertNoRemoval } from "@/lib/settings/archive";
import { FIELD_LIMITS, type RecordField } from "@/lib/types/recordField";
import { raiseFieldsOf } from "./fields";
import { applyRaiseSetup, firstKitOf, planRaiseSetup, setupPreviewRequest, setupRequest, type SetupPlan } from "./setup";
import { SETUP_WORDS } from "./words";
import { RAISING_STAGES } from "./presets";
import { addPasteBatch } from "@/lib/crm/paste/apply";
import { readPaste } from "@/lib/crm/paste/batch";

const admin: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "u_admin", role: "admin" };
const other: TenantContext = { ...admin, tenantId: "ten_b" };
const by = { type: "member", id: "u_admin" } as const;
const NOW = "2026-11-26T09:00:00.000Z";
const at = "2026-11-01T00:00:00.000Z";

let n = 0;
const ids = () => ({ newFieldId: () => `fld_${String(++n).padStart(12, "0")}`, newOptionId: () => `opt_${String(++n).padStart(8, "0")}` });
const field = (key: string, label: string, type: RecordField["type"], extra: Partial<RecordField> = {}) =>
  ({ key, label, type, object: "person", archivedAt: null, archivedBy: null, replacedBy: null, createdAt: at, createdBy: null, ...extra }) as RecordField;
const opt = (id: string, label: string, archivedAt: string | null = null) => ({ id, label, archivedAt });
const plan = (items: RecordField[], kit: "raising" | "funding" = "raising", currency = "GBP") => {
  const p = planRaiseSetup(items, kit, { currency, nowIso: NOW, userId: "u_admin", ...ids() });
  if (!p.ok) throw new Error(p.error);
  return p;
};
const labels = (f: RecordField | undefined) => (f?.options ?? []).map((o) => o.label);
const versions = (db: FakeFirestore, tenantId = "ten_a") => db.dump("settings_versions").filter((v) => v.tenantId === tenantId);

let db: FakeFirestore;
beforeEach(() => {
  n = 0;
  db = new FakeFirestore();
});
afterEach(() => vi.unstubAllEnvs());

describe("planRaiseSetup", () => {
  it("adds the ten fields to an empty brand, each field and option marked", () => {
    const p = plan([]);
    expect(p.addFields.map((f) => f.label)).toEqual(["Relationship", "Firm", "Tier", "Cheque", "Route in", "Last touch", "Next step", "Next step date", "Stage", "Pass reason"]);
    expect(p.added).toEqual({ fields: 10, options: 3 + 3 + 10 + 23 });
    expect(p.items.map((f) => f.preset)).toEqual([
      "raise.relationship",
      "raise.firm",
      "raise.tier",
      "raise.cheque",
      "raise.route_in",
      "raise.last_touch",
      "raise.next_step",
      "raise.next_step_date",
      "raise.stage",
      "raise.pass_reason",
    ]);
    for (const f of p.items) for (const o of f.options ?? []) expect(o.preset).toMatch(/^[a-z_]+$/);
    expect(p.items.find((f) => f.preset === "raise.cheque")).toMatchObject({ type: "currency", currency: "GBP" });
    expect(p.items.find((f) => f.preset === "raise.stage")!.type).toBe("status");
    const r = raiseFieldsOf(p.items);
    expect(r.setUp).toBe(true);
    expect(r.kinds).toEqual(["raising"]);
    expect(p.nothing).toBe(false);
  });

  it("plans nothing on a second press", () => {
    const first = plan([]);
    const second = plan(first.items);
    expect(second.nothing).toBe(true);
    expect(second.addFields).toEqual([]);
    expect(second.addOptions).toEqual([]);
    expect(second.items).toEqual(first.items);
  });

  it("keeps the team's own Stage: every option, id, label and order, with the missing ones in place", () => {
    const stage = field("fld_ownstage0001", "Stage", "select", {
      options: [opt("opt_research", "Research"), opt("opt_contactd", "Contacted"), opt("opt_meeting1", "Meeting"), opt("opt_diligenc", "Diligence"), opt("opt_committd", "Committed"), opt("opt_passed01", "Passed")],
    });
    const p = plan([stage]);
    const after = p.items.find((f) => f.key === stage.key)!;
    expect(after.label).toBe("Stage");
    expect(after.type).toBe("select");
    expect(labels(after)).toEqual(["Research", "Contacted", "Replied", "First meeting", "Next meeting", "Meeting", "Diligence", "Term sheet", "Committed", "Money in", "Passed"]);
    // Every option it had is still there, unchanged but for its marker, in the same order.
    const kept = after.options!.filter((o) => stage.options!.some((s) => s.id === o.id));
    expect(kept.map((o) => [o.id, o.label])).toEqual(stage.options!.map((o) => [o.id, o.label]));
    expect(kept.map((o) => o.preset ?? null)).toEqual(["research", "contacted", null, "diligence", "committed", "passed"]);
    expect(p.adopt).toEqual([{ label: "Stage", preset: "raise.stage" }]);
    expect(p.addFields.map((f) => f.label)).not.toContain("Stage");
    expect(() => assertNoRemoval([stage], p.items)).not.toThrow();
  });

  it("adopts Committed under either name, and never renames it", () => {
    for (const name of ["Committed (a promise)", "committed"]) {
      const stage = field("fld_ownstage0002", "Pipeline stage", "status", { options: [opt("opt_committd", name)] });
      const after = plan([stage]).items.find((f) => f.key === stage.key)!;
      expect(after.preset).toBe("raise.stage");
      expect(after.label).toBe("Pipeline stage");
      expect(after.options!.find((o) => o.id === "opt_committd")).toMatchObject({ label: name, preset: "committed" });
      expect(after.options!.filter((o) => o.preset === "committed")).toHaveLength(1);
    }
  });

  it("keeps a text Stage as it is, adds no second Stage, and leaves the board unbound", () => {
    const stage = field("fld_textstage001", "Stage", "text");
    const p = plan([stage]);
    expect(p.items.filter((f) => f.label === "Stage")).toHaveLength(1);
    expect(p.items.find((f) => f.key === stage.key)).toEqual(stage);
    expect(p.kept).toContainEqual({ label: "Stage", note: "‘Stage’ is a text field, so it stays as it is. The board needs Stage to be a select or status field." });
    expect(raiseFieldsOf(p.items).setUp).toBe(false);
    expect(p.addFields).toHaveLength(9);
  });

  it("doesn't add back a field or an option the team archived", () => {
    const tier = field("fld_oldtier00001", "Tier", "select", { options: [opt("opt_tiera001", "A")], archivedAt: at });
    const stage = field("fld_ownstage0003", "Stage", "status", { options: [opt("opt_research", "Research"), opt("opt_replied1", "Replied", at)] });
    const p = plan([tier, stage]);
    expect(p.items.filter((f) => f.label === "Tier")).toEqual([tier]);
    expect(p.kept).toContainEqual({ label: "Tier", note: "You archived ‘Tier’, so it stays archived. Bring it back in Data model if you want it." });
    const after = p.items.find((f) => f.key === stage.key)!;
    expect(after.options!.filter((o) => o.label === "Replied")).toEqual([opt("opt_replied1", "Replied", at)]);
    expect(p.kept.map((k) => k.label)).toContain("Replied");
  });

  it("puts Plan to Funds in before Passed when funding follows raising, and Relationship gains Lender and Bank", () => {
    const raised = plan([]).items;
    const p = plan(raised, "funding");
    const stage = p.items.find((f) => f.preset === "raise.stage")!;
    expect(labels(stage)).toEqual([
      "Research",
      "Contacted",
      "Replied",
      "First meeting",
      "Next meeting",
      "Diligence",
      "Term sheet",
      "Committed (a promise)",
      "Money in",
      "Plan",
      "Applied",
      "Decision",
      "Funds in",
      "Passed",
    ]);
    expect(labels(p.items.find((f) => f.preset === "raise.relationship"))).toEqual(["Investor", "Advisor", "Accelerator", "Lender", "Bank"]);
    expect(p.addFields).toEqual([]);
    expect(p.added).toEqual({ fields: 0, options: 6 });
    expect(raiseFieldsOf(p.items).kinds).toEqual(["raising", "funding"]);
    // Stage and Relationship came from the first press: they gain options, and aren't called the team's own.
    expect(p.adopt).toEqual([]);
  });

  it("names every field of the team's it starts using, even when it adds nothing", () => {
    // A team that made all ten fields by hand, by the same names: nothing to add, everything used.
    const own = plan([]).items.map(({ preset: _p, ...f }) => ({ ...f, ...(f.options ? { options: f.options.map(({ preset: _o, ...o }) => o) } : {}) }) as RecordField);
    const p = plan(own);
    expect(p.nothing).toBe(false);
    expect(p.added).toEqual({ fields: 0, options: 0 });
    expect(p.adopt.map((a) => a.label)).toEqual(own.map((f) => f.label));
    expect(p.adopt.find((a) => a.preset === "raise.stage")).toEqual({ label: "Stage", preset: "raise.stage" });
    expect(raiseFieldsOf(p.items).setUp).toBe(true);
  });

  it("sets up a plant shop's bank loan on its own", () => {
    const p = plan([], "funding");
    expect(labels(p.items.find((f) => f.preset === "raise.stage"))).toEqual(["Plan", "Applied", "Decision", "Funds in", "Passed"]);
    expect(raiseFieldsOf(p.items).kinds).toEqual(["funding"]);
  });

  it("makes Cheque in the currency asked, and keeps the team's own Cheque in its own", () => {
    expect(plan([], "raising", "EUR").items.find((f) => f.preset === "raise.cheque")!.currency).toBe("EUR");
    const own = field("fld_owncheque001", "Cheque size", "currency", { currency: "USD" });
    const p = plan([own], "raising", "GBP");
    expect(p.items.find((f) => f.key === own.key)).toMatchObject({ currency: "USD", preset: "raise.cheque", label: "Cheque size" });
    expect(p.kept).toContainEqual({ label: "Cheque size", note: "‘Cheque size’ keeps its amounts in USD." });
  });

  it("answers field_list_full past a cap", () => {
    const full = Array.from({ length: FIELD_LIMITS.liveFields - 2 }, (_, i) => field(`fld_${String(i).padStart(12, "a")}`.slice(0, 16), `Field ${i}`, "text"));
    expect(planRaiseSetup(full, "raising", { currency: "GBP", nowIso: NOW, userId: null, ...ids() })).toEqual({ ok: false, error: "field_list_full" });
    const reasons = field("fld_ownreason001", "Pass reason", "select", { options: Array.from({ length: 40 }, (_, i) => opt(`opt_${String(i).padStart(8, "r")}`.slice(0, 12), `Reason ${i}`)) });
    expect(planRaiseSetup([reasons], "raising", { currency: "GBP", nowIso: NOW, userId: null, ...ids() })).toEqual({ ok: false, error: "field_list_full" });
  });
});

describe("applyRaiseSetup", () => {
  it("saves one version with the message, and a second press writes nothing", async () => {
    const r = await applyRaiseSetup(admin, { kit: "raising", currency: "GBP", by, nowIso: NOW, ...ids() }, db);
    if (!r.ok) throw new Error(r.error);
    expect(r.rev).toBe(1);
    expect(r.message).toBe("Added 10 fields and 39 options.");
    expect(versions(db)).toHaveLength(1);
    expect(versions(db)[0]).toMatchObject({ message: "Set up for raising: added 10 fields and 39 options", source: "editor", by });
    const list = await readFieldList(admin, "person", db);
    expect(list.items).toHaveLength(10);
    expect(list.items.every((f) => typeof f.preset === "string")).toBe(true);

    const again = await applyRaiseSetup(admin, { kit: "raising", currency: "GBP", by, nowIso: NOW, ...ids() }, db);
    if (!again.ok) throw new Error(again.error);
    expect(again.plan.nothing).toBe(true);
    expect(again.message).toBe("Everything is already here. Nothing was added.");
    expect(versions(db)).toHaveLength(1);
  });

  it("names what it used in the version's message", async () => {
    await commitSettingsChange(admin, { subject: "fields:person", baseRev: 0, value: { items: [field("fld_ownstage0004", "Stage", "status", { options: [opt("opt_research", "Research")] })] }, by, source: "editor" }, db);
    const r = await applyRaiseSetup(admin, { kit: "raising", currency: "GBP", by, nowIso: NOW, ...ids() }, db);
    if (!r.ok) throw new Error(r.error);
    expect(versions(db).find((v) => v.rev === 2)!.message).toBe("Set up for raising: added 9 fields and 38 options, and used your Stage");
  });

  it("plans again from the list as it is when someone saved at the same moment", async () => {
    db.onBeforeCommit = async () => {
      await saveFieldListChange(admin, "person", { baseRev: 0, change: { op: "add", label: "Notes", type: "text" }, by, newFieldId: () => "fld_notes0000001" }, db);
    };
    const r = await applyRaiseSetup(admin, { kit: "raising", currency: "GBP", by, nowIso: NOW, ...ids() }, db);
    if (!r.ok) throw new Error(r.error);
    expect(r.rev).toBe(2);
    const list = await readFieldList(admin, "person", db);
    expect(list.items.map((f) => f.label)).toEqual(["Notes", "Relationship", "Firm", "Tier", "Cheque", "Route in", "Last touch", "Next step", "Next step date", "Stage", "Pass reason"]);
  });

  it("answers fields_changed after three tries", async () => {
    // Someone saves between every read and its commit: the hook is armed as each press attempt commits.
    let k = 0;
    const busy = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "runTransaction" && k < 3) {
          target.onBeforeCommit = async () => {
            k += 1;
            await saveFieldListChange(admin, "person", { baseRev: k - 1, change: { op: "add", label: `Notes ${k}`, type: "text" }, by }, target);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    expect(await applyRaiseSetup(admin, { kit: "raising", currency: "GBP", by, nowIso: NOW }, busy)).toEqual({ ok: false, error: "fields_changed" });
    expect(k).toBe(3);
    expect((await readFieldList(admin, "person", db)).items.map((f) => f.label)).toEqual(["Notes 1", "Notes 2", "Notes 3"]);
  });

  it("never touches another brand's list", async () => {
    await saveFieldListChange(other, "person", { baseRev: 0, change: { op: "add", label: "Stage", type: "text" }, by }, db);
    await applyRaiseSetup(admin, { kit: "raising", currency: "GBP", by, nowIso: NOW, ...ids() }, db);
    expect((await readFieldList(other, "person", db)).items.map((f) => f.label)).toEqual(["Stage"]);
    expect(versions(db, "ten_b")).toHaveLength(1);
  });
});

describe("the setup requests", () => {
  const loadTenant = async () => ({ id: "ten_a", timeZone: "Europe/Paris", businessProfile: { answers: { run: "shop" } } }) as never;

  it("preview the funding kit first for a shop, in the time zone's currency, and write nothing", async () => {
    const r = await setupPreviewRequest(admin, {}, { db, loadTenant, nowIso: NOW });
    expect(r.status).toBe(200);
    const body = r.body as { kit: string; currency: string; firstKit: string; plan: Pick<SetupPlan, "addFields" | "nothing"> };
    expect(body).toMatchObject({ kit: "funding", currency: "EUR", firstKit: "funding" });
    expect(body.plan.addFields).toHaveLength(10);
    expect(versions(db)).toHaveLength(0);
    const raising = await setupPreviewRequest(admin, { kit: "raising", currency: "USD" }, { db, loadTenant, nowIso: NOW });
    expect(raising.body).toMatchObject({ kit: "raising", currency: "USD" });
    expect((await setupPreviewRequest(admin, { kit: "loan" }, { db, loadTenant })).status).toBe(400);
    expect((await setupPreviewRequest(admin, { currency: "pounds" }, { db, loadTenant })).status).toBe(400);
  });

  it("press, then press again for Everything is already here", async () => {
    const first = await setupRequest(admin, { kit: "raising", currency: "GBP" }, { db, loadTenant, nowIso: NOW, ...ids() });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ added: { fields: 10, options: 39 }, adopted: [], rev: 1, boardHref: "/admin/crm?tab=investors", board: "raising" });
    const second = await setupRequest(admin, { kit: "raising" }, { db, loadTenant, nowIso: NOW, ...ids() });
    expect(second.body).toMatchObject({ added: { fields: 0, options: 0 }, message: "Everything is already here. Nothing was added.", rev: 1 });
    expect((await setupRequest(admin, { kit: "raising", extra: 1 }, { db, loadTenant })).status).toBe(400);
    expect((await setupRequest(admin, null, { db, loadTenant })).status).toBe(400);
  });

  it("say where the board is after a press that only uses the team's own fields", async () => {
    const own = plan([]).items.map(({ preset: _p, ...f }) => ({ ...f, ...(f.options ? { options: f.options.map(({ preset: _o, ...o }) => o) } : {}) }) as RecordField);
    await commitSettingsChange(admin, { subject: "fields:person", baseRev: 0, value: { items: own }, by, source: "editor" }, db);
    const r = await setupRequest(admin, { kit: "raising", currency: "GBP" }, { db, loadTenant, nowIso: NOW, ...ids() });
    expect(r.body).toMatchObject({ added: { fields: 0, options: 0 }, changed: true, board: "raising", message: "Nothing new was added. The board now uses fields you already have." });
    expect((r.body as { adopted: string[] }).adopted).toHaveLength(10);
    expect(versions(db).at(-1)!.message).toMatch(/^Set up for raising: used your Relationship, Firm and Tier and more$/);
    const again = await setupRequest(admin, { kit: "raising" }, { db, loadTenant, nowIso: NOW, ...ids() });
    expect(again.body).toMatchObject({ changed: false, board: "raising", adopted: [] });
  });

  it("answer no board while the team's own Stage is of another type", async () => {
    await commitSettingsChange(admin, { subject: "fields:person", baseRev: 0, value: { items: [field("fld_textstage002", "Stage", "text")] }, by, source: "editor" }, db);
    const r = await setupRequest(admin, { kit: "raising", currency: "GBP" }, { db, loadTenant, nowIso: NOW, ...ids() });
    expect(r.body).toMatchObject({ changed: true, board: null });
  });

  it("give the preview its own counter, so trying kits never uses up the press", async () => {
    for (let i = 0; i < 12; i++) expect((await setupPreviewRequest(admin, { kit: i % 2 ? "raising" : "funding" }, { db, loadTenant, nowIso: NOW })).status).toBe(200);
    expect((await setupRequest(admin, { kit: "raising", currency: "GBP" }, { db, loadTenant, nowIso: NOW, ...ids() })).status).toBe(200);
  });

  it("pick the first kit from the business profile", () => {
    expect(firstKitOf(null)).toBe("raising");
    expect(firstKitOf({ businessProfile: { answers: { run: "app" } } } as never)).toBe("raising");
    expect(firstKitOf({ businessProfile: { answers: { run: "service" } } } as never)).toBe("funding");
  });
});

describe("planRaiseSetup with the look-alike check (PASTE_KEEP_ALL_ENABLED)", () => {
  it("names a team field that looks like a ready-made one it adds, and still adds the board's own", () => {
    const mine = { key: "fld_0000000mytie", label: "Firm tier", type: "select", object: "person", options: [{ id: "opt_0000000a", label: "A" }], archivedAt: null, createdAt: "2026-12-01T00:00:00.000Z", createdBy: "u1" } as never;
    const plan = planRaiseSetup([mine], "raising", { currency: "GBP", nowIso: "2026-12-04T00:00:00.000Z", userId: "u1", lookalikes: true });
    if ("ok" in plan && plan.ok === false) throw new Error("refused");
    const p = plan as Exclude<typeof plan, { ok: false }>;
    expect(p.kept.some((k) => k.note.includes("Firm tier") && k.note.includes("rename or archive one"))).toBe(true);
    const off = planRaiseSetup([mine], "raising", { currency: "GBP", nowIso: "2026-12-04T00:00:00.000Z", userId: "u1" }) as Exclude<typeof plan, { ok: false }>;
    expect(off.kept.some((k) => k.note.includes("rename or archive one"))).toBe(false);
  });
});

describe("planRaiseSetup's look-alike notes (review fixes)", () => {
  const f = (key: string, label: string, type: string, extra = {}) => ({ key, label, type, object: "person", archivedAt: null, createdAt: "2026-12-01T00:00:00.000Z", createdBy: "u1", ...extra }) as never;
  const plan = (items: never[], lookalikes = true) =>
    planRaiseSetup(items, "raising", { currency: "GBP", nowIso: "2026-12-04T00:00:00.000Z", userId: "u1", lookalikes }) as { kept: Array<{ label: string; note: string }>; addFields: Array<{ label: string }> };

  it("reuses a same-name plural, never notes Round against the board's Stage, and notes a field once", () => {
    const p = plan([f("fld_0000000round", "Round", "select", { options: [{ id: "opt_0000000a", label: "Seed" }] }), f("fld_0000000nexts", "Next steps", "text"), f("fld_0000000compy", "Company size", "number")]);
    expect(p.addFields.map((a) => a.label)).not.toContain("Next step");
    expect(p.kept.some((k) => k.label === "Round")).toBe(false);
    const labels = p.kept.map((k) => k.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("notes a field that means the same as a ready-made one when they share a word, whatever the word before it, and a Status for Stage", () => {
    for (const [label, made] of [["First cheque", "Cheque"], ["Typical cheque", "Cheque"], ["Stage of investment", "Stage"], ["Status", "Stage"]] as const) {
      const p = plan([f("fld_0000000mine1", label, "text")]);
      expect(p.addFields.map((a) => a.label)).toContain(made);
      expect(p.kept.filter((k) => k.label === label), label).toEqual([{ label, note: SETUP_WORDS.lookalike(label, made) }]);
      expect(plan([f("fld_0000000mine1", label, "text")], false).kept.some((k) => k.label === label)).toBe(false);
    }
    // Or no word of it.
    expect(plan([f("fld_0000000mine1", "Investment size", "number")]).kept).toEqual([{ label: "Investment size", note: SETUP_WORDS.lookalike("Investment size", "Cheque") }]);
    // Once, though two of the board's are like it: Next step, and Next step date.
    expect(plan([f("fld_0000000mine1", "Step owner", "text")]).kept.map((k) => k.label)).toEqual(["Step owner"]);
  });

  it("uses a pasted Investor tier for Tier, and Investor firm for Firm", () => {
    for (const [label, type, used] of [["Investor tier", "select", "Tier"], ["Investor firm", "text", "Firm"]] as const) {
      const p = plan([f("fld_0000000mine1", label, type)]);
      expect([p.addFields.some((a) => a.label === used), p.kept], label).toEqual([false, []]);
    }
    // One with choices can't be the board's Firm, so it adds its own and says so.
    const choices = plan([f("fld_0000000mine1", "Investor firm", "select", { options: [{ id: "opt_harbour1", label: "Harbour Row", archivedAt: null }] })]);
    expect([choices.addFields.some((a) => a.label === "Firm"), choices.kept]).toEqual([true, [{ label: "Investor firm", note: SETUP_WORDS.lookalike("Investor firm", "Firm") }]]);
  });

  it("uses a pasted Check size or Ticket size for Cheque, and notes one of words, which can't hold an amount", () => {
    for (const label of ["Cheque size", "Check size", "Ticket size"]) {
      const used = plan([f("fld_0000000mine1", label, "number")]);
      expect([used.addFields.some((a) => a.label === "Cheque"), used.kept], label).toEqual([false, []]);
      const words = plan([f("fld_0000000mine1", label, "text")]);
      expect([words.addFields.some((a) => a.label === "Cheque"), words.kept], label).toEqual([true, [{ label, note: SETUP_WORDS.lookalike(label, "Cheque") }]]);
    }
  });
});

describe("a list pasted before the board is set up", () => {
  it.each([[3], [10]])("puts the %i people of a tracker on the board, at the stages it gave them", async (n) => {
    const stages = ["Contacted", "Waiting", "Passed"];
    const text = ["Name,Email,Stage", ...Array.from({ length: n }, (_, i) => `Jo Example,jo${i}@example.com,${stages[i % 3]}`)].join("\n");
    const deps = (minutes: number) => ({ db, nowMs: Date.parse(NOW) + minutes * 60_000, fields: true, keepAll: true, columnCheck: true, meaning: false as const });
    const card = await readPaste(admin, { text, source: "My tracker", from: "box" }, deps(0));
    if (!card.ok || card.outcome !== "ready") throw new Error("not ready");
    expect(await addPasteBatch(admin, card.batch.id, card.batch.rev, deps(1))).toMatchObject({ ok: true, added: { people: n } });
    expect(await applyRaiseSetup(admin, { kit: "raising", currency: "GBP", by }, db)).toMatchObject({ ok: true, plan: { adopt: [{ label: "Stage", preset: "raise.stage" }] } });
    const board = raiseFieldsOf((await readFieldList(admin, "person", db)).items);
    expect(board.setUp).toBe(true);
    const stage = (await readFieldList(admin, "person", db)).items.find((x) => x.preset === "raise.stage")!;
    expect(labels(stage)).toEqual(expect.arrayContaining(["Waiting", ...RAISING_STAGES.map((s) => s.label)]));
    const at = db.dump("contacts").map((c) => stage.options!.find((o) => o.id === (c.fields as Record<string, string>)[stage.key])?.label);
    expect(at.sort()).toEqual(Array.from({ length: n }, (_, i) => stages[i % 3]!).sort());
  });

  it("still makes a board when the tracker's Stage is in sentences, which a field beside it keeps", async () => {
    const deps = (minutes: number) => ({ db, nowMs: Date.parse(NOW) + minutes * 60_000, fields: true, keepAll: true, columnCheck: true, meaning: false as const });
    const card = await readPaste(admin, { text: "Name,Email,Stage\nJo Example,jo@example.com,Asked for the deck and a call in the spring", source: "My tracker", from: "box" }, deps(0));
    if (!card.ok || card.outcome !== "ready") throw new Error("not ready");
    expect(await addPasteBatch(admin, card.batch.id, card.batch.rev, deps(1))).toMatchObject({ ok: true });
    expect(await applyRaiseSetup(admin, { kit: "raising", currency: "GBP", by }, db)).toMatchObject({ ok: true });
    const fields = (await readFieldList(admin, "person", db)).items;
    expect(raiseFieldsOf(fields).setUp).toBe(true);
    expect(fields[0]).toMatchObject({ label: "Stage (text)" });
  });

  it("leaves the board a Cheque of its own when the list's aren't plain numbers, and fills it the next time", async () => {
    const text = "Name,Email,Cheque\nJo Example,jo@example.com,\"£25,000\"\nKim Sample,kim@example.com,\"£50,000\"\nLee Test,lee@example.com,£900";
    const deps = (minutes: number) => ({ db, nowMs: Date.parse(NOW) + minutes * 60_000, fields: true, keepAll: true, columnCheck: true, meaning: false as const });
    const add = async (minutes: number) => {
      const card = await readPaste(admin, { text, source: "My tracker", from: "box" }, deps(minutes));
      if (!card.ok || card.outcome !== "ready") throw new Error("not ready");
      expect(await addPasteBatch(admin, card.batch.id, card.batch.rev, deps(minutes + 1))).toMatchObject({ ok: true });
    };
    await add(0);
    expect(await applyRaiseSetup(admin, { kit: "raising", currency: "GBP", by }, db)).toMatchObject({ ok: true });
    await add(2);
    const fields = (await readFieldList(admin, "person", db)).items;
    const [said, board] = [fields.find((x) => x.label === "Cheque (text)")!, fields.find((x) => x.preset === "raise.cheque")!];
    expect([said.type, board.label, board.type]).toEqual(["text", "Cheque", "currency"]);
    const held = (key: string) => db.dump("contacts").map((c) => (c.fields as Record<string, unknown>)[key]);
    expect(held(said.key).sort()).toEqual(["£25,000", "£50,000", "£900"]);
    expect(held(board.key).filter(Boolean)).toHaveLength(3);
  });

  it.each([
    ["one round each", ["Pre-seed", "Seed", "Series A"], "Stage (select)"],
    ["several rounds each", ['"Pre-seed, Seed"', '"Seed, Series A"', "Seed"], "Stage (multi select)"],
  ])("leaves the board a Stage of its own when it gives the rounds angels back, and finds nothing new the next time: %s", async (_what, rounds, made) => {
    const text = ["Name,Email,Stage", ...Array.from({ length: 10 }, (_, i) => `Jo Example,jo${i}@example.com,${rounds[i % 3]}`)].join("\n");
    const deps = (minutes: number) => ({ db, nowMs: Date.parse(NOW) + minutes * 60_000, fields: true, keepAll: true, columnCheck: true, meaning: false as const });
    const paste = (minutes: number) => readPaste(admin, { text, source: "A list of angels", from: "box" }, deps(minutes));
    const card = await paste(0);
    if (!card.ok || card.outcome !== "ready") throw new Error("not ready");
    expect(await addPasteBatch(admin, card.batch.id, card.batch.rev, deps(1))).toMatchObject({ ok: true, added: { people: 10 } });
    expect(await applyRaiseSetup(admin, { kit: "raising", currency: "GBP", by }, db)).toMatchObject({ ok: true });
    const fields = (await readFieldList(admin, "person", db)).items;
    expect(fields[0]).toMatchObject({ label: made });
    expect(fields.filter((x) => x.preset === "raise.stage").map((x) => [x.label, labels(x)])).toEqual([["Stage", RAISING_STAGES.map((s) => s.label)]]);
    expect(await paste(2)).toMatchObject({ ok: true, outcome: "nothing_to_add" });
  });
});
