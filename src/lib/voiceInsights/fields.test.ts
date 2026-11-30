import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { RecordField } from "@/lib/types/recordField";
import { insightFieldsFor, insightFieldsOf, spokenValue, suggestFromChat } from "./fields";
import { voiceChatSignupOf, voiceChatSources } from "./source";

/** Made-up people only. */
const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "system" };
const by = { type: "member", id: "u_admin" } as const;
const SPACE = "fld_vvvvvvvvvvv1";
const TOOL = "fld_vvvvvvvvvvv2";
const PLOTS = "fld_vvvvvvvvvvv3";
const SPEND = "fld_vvvvvvvvvvv4";
const NOTE = "fld_vvvvvvvvvvv5";

const field = (over: Partial<RecordField>): RecordField =>
  ({ key: "fld_x", label: "X", type: "text", object: "person", createdAt: "2026-11-01T00:00:00.000Z", ...over }) as RecordField;

const SELECT = field({
  key: SPACE,
  label: "Growing space",
  type: "select",
  options: [
    { id: "opt_balcony", label: "Balcony" },
    { id: "opt_garden", label: "Back garden" },
    { id: "opt_gone", label: "Allotment", archivedAt: "2026-11-02T00:00:00.000Z" },
  ],
} as Partial<RecordField>);

const FLAGS = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_FIELDS_ENABLED", "AUDIENCE_VIZZY_FIELDS_ENABLED"];

afterEach(() => vi.unstubAllEnvs());

describe("a spoken value as a field stores it", () => {
  it("takes an option by its label, whatever the case or spacing, and never an archived one", () => {
    expect(spokenValue(SELECT, "balcony")).toBe("opt_balcony");
    expect(spokenValue(SELECT, "  Back   Garden. ")).toBe("opt_garden");
    expect(spokenValue(SELECT, "Allotment")).toBeUndefined();
    expect(spokenValue(SELECT, "A rooftop")).toBeUndefined();
  });

  it("never reads a comma in a number, since '3,5' is three and a half in some languages and 35 is wrong", () => {
    const n = field({ type: "number" });
    expect(spokenValue(n, "3,5")).toBeUndefined();
    expect(spokenValue(n, "1,200")).toBeUndefined();
    expect(spokenValue(n, "1 200")).toBeUndefined();
    expect(spokenValue(n, "3.")).toBeUndefined();
  });

  it("splits a multi select on commas and 'and'", () => {
    const multi = { ...SELECT, type: "multi_select" } as RecordField;
    expect(spokenValue(multi, "Balcony and back garden")).toEqual(["opt_balcony", "opt_garden"]);
    expect(spokenValue(multi, "balcony, balcony")).toEqual(["opt_balcony"]);
    expect(spokenValue(multi, "a window box")).toBeUndefined();
  });

  it("reads yes and no, numbers, days and text, and leaves currency out", () => {
    expect(spokenValue(field({ type: "checkbox" }), "Yes")).toBe(true);
    expect(spokenValue(field({ type: "checkbox" }), "no")).toBe(false);
    expect(spokenValue(field({ type: "checkbox" }), "maybe")).toBeUndefined();
    expect(spokenValue(field({ type: "number" }), "1200")).toBe(1200);
    expect(spokenValue(field({ type: "number" }), "3.5")).toBe(3.5);
    expect(spokenValue(field({ type: "number" }), "-2")).toBe(-2);
    expect(spokenValue(field({ type: "number" }), "a dozen")).toBeUndefined();
    expect(spokenValue(field({ type: "number" }), "12 plots")).toBeUndefined();
    expect(spokenValue(field({ type: "date" }), "2026-12-01")).toBe("2026-12-01");
    expect(spokenValue(field({ type: "date" }), "next spring")).toBeUndefined();
    expect(spokenValue(field({ type: "text" }), " Spreadsheets ")).toBe("Spreadsheets");
    expect(spokenValue(field({ type: "currency" }), "40")).toBeUndefined();
    expect(spokenValue(field({ type: "text" }), "   ")).toBeUndefined();
  });
});

describe("the fields a chat is read for", () => {
  const items = [
    SELECT,
    field({ key: PLOTS, label: "Plots", type: "number" }),
    field({ key: SPEND, label: "Monthly spend", type: "currency" }),
    field({ key: NOTE, label: "Notes", type: "text", vizzyReads: true } as Partial<RecordField>),
    field({ key: "fld_mail", label: "Work email", type: "email" }),
    field({ key: "fld_old", label: "Old", type: "number", archivedAt: "2026-11-02T00:00:00.000Z" } as Partial<RecordField>),
  ];

  it("are the ones Vizzy may read whose value can be spoken: no currency, email or archived field", () => {
    expect(insightFieldsOf(items, false).map((f) => f.key)).toEqual([SPACE, PLOTS]);
    // A text field only with Vizzy's text fields on and the field ticked.
    expect(insightFieldsOf(items, true).map((f) => f.key)).toEqual([SPACE, PLOTS, NOTE]);
    // A choice field's live options, by label.
    expect(insightFieldsOf(items, false)[0]).toEqual({ key: SPACE, label: "Growing space", type: "select", options: ["Balcony", "Back garden"] });
  });

  it("are none while Vizzy's field suggestions are off", async () => {
    expect(await insightFieldsFor(ctx, new FakeFirestore() as never)).toEqual({ offered: [], items: [] });
  });
});

describe("suggesting from a chat", () => {
  async function world() {
    const { saveFieldListChange } = await import("@/lib/audience/fieldList");
    const { deterministicContactId } = await import("@/lib/crm/identifiers");
    const db = new FakeFirestore();
    const admin: TenantContext = { ...ctx, source: "idtoken", userId: "u_admin", role: "admin" };
    await saveFieldListChange(admin, "person", { baseRev: 0, change: { op: "add", label: "Growing space", type: "select", options: ["Balcony"] }, by, newFieldId: () => SPACE, newOptionId: () => "opt_vvvvvv01" }, db);
    await saveFieldListChange(admin, "person", { baseRev: 1, change: { op: "add", label: "Invoicing tool", type: "text" }, by, newFieldId: () => TOOL }, db);
    const person = deterministicContactId("ten_A", "alex.moss@example.com");
    db.seed("contacts", person, { tenantId: "ten_A", email: "alex.moss@example.com", firstName: "Alex", lastName: "Moss", fields: {} });
    db.seed("campaigns", "spring", { tenantId: "ten_A", waitlistName: "Spring sale", createdAt: "2026-11-01T00:00:00Z" });
    db.seed("signups", "su1", { tenantId: "ten_A", campaignId: "spring", email: "alex.moss@example.com", createdAt: "2026-11-28T08:00:00Z" });
    return { db, person };
  }

  it("saves one suggestion that someone confirms, asked by whoever read the chat, naming the sign-up it came from", async () => {
    for (const k of FLAGS) vi.stubEnv(k, "true");
    const { db, person } = await world();
    const { items } = await insightFieldsFor(ctx, db as never);
    const out = await suggestFromChat(
      ctx,
      {
        signup: { id: "su1", email: "alex.moss@example.com" },
        candidates: [
          { fieldId: SPACE, value: "Balcony", quote: "grow herbs on my balcony" },
          // A value the field can't hold is left out.
          { fieldId: SPACE, value: "rooftop", quote: "on my roof" },
          { fieldId: "fld_unknown", value: "x", quote: "something else" },
        ],
        items,
        by: { type: "system", id: null },
      },
      { db: db as never, nowMs: Date.parse("2026-11-28T09:10:00Z") },
    );
    expect(out).toMatchObject({ ok: true, outcome: "created", fields: 1 });
    if (!out?.ok) throw new Error("not saved");
    expect(out.action).toMatchObject({
      agent: "vizzy",
      action: "person_fields.suggest",
      personId: person,
      requestedBy: { type: "system", id: null },
      signals: [{ kind: "voice_chat", ref: "su1" }],
      proposal: { fields: { [SPACE]: "opt_vvvvvv01" }, why: "" },
      state: "proposed",
    });
    // Never what they said: everyone on the team reads suggestions (decision 41).
    expect(JSON.stringify(out.action)).not.toMatch(/herbs|on my roof|something else/);
    expect(voiceChatSignupOf(out.action)).toBe("su1");
    // Where it came from, by the launch's name as it is now.
    expect(await voiceChatSources(ctx, [out.action], db as never)).toEqual(new Map([[out.action.id, "From their voice chat on the Spring sale sign-up page"]]));
  });

  it("drops only the value the save refuses, and still suggests the others", async () => {
    for (const k of [...FLAGS, "AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED"]) vi.stubEnv(k, "true");
    const { db, person } = await world();
    const { saveFieldListChange } = await import("@/lib/audience/fieldList");
    const admin: TenantContext = { ...ctx, source: "idtoken", userId: "u_admin", role: "admin" };
    await saveFieldListChange(admin, "person", { baseRev: 2, change: { op: "add", label: "Notes", type: "text", vizzyReads: true }, by, newFieldId: () => NOTE }, db);
    // Vizzy read their notes cut, so it may never write over them.
    db.seed("contacts", person, { tenantId: "ten_A", email: "alex.moss@example.com", firstName: "Alex", lastName: "Moss", fields: { [NOTE]: "n".repeat(600) } });
    const { items } = await insightFieldsFor(ctx, db as never);
    expect(items.map((f) => f.key)).toContain(NOTE);
    const out = await suggestFromChat(
      ctx,
      {
        signup: { id: "su1", email: "alex.moss@example.com" },
        candidates: [
          { fieldId: NOTE, value: "Wants care tips by email", quote: "send me care tips" },
          { fieldId: SPACE, value: "Balcony", quote: "grow herbs on my balcony" },
        ],
        items,
        by: { type: "system", id: null },
      },
      { db: db as never },
    );
    expect(out).toMatchObject({ ok: true, outcome: "created", fields: 1 });
    if (!out?.ok) throw new Error("not saved");
    expect(out.action.proposal).toEqual({ fields: { [SPACE]: "opt_vvvvvv01" }, why: "" });
  });

  it("makes nothing without a value that fits, or without a person", async () => {
    for (const k of FLAGS) vi.stubEnv(k, "true");
    const { db } = await world();
    const { items } = await insightFieldsFor(ctx, db as never);
    const one = [{ fieldId: SPACE, value: "rooftop", quote: "on my roof" }];
    expect(await suggestFromChat(ctx, { signup: { id: "su1", email: "alex.moss@example.com" }, candidates: one, items, by: { type: "system", id: null } }, { db: db as never })).toBeNull();
    expect(await suggestFromChat(ctx, { signup: { id: "su1" }, candidates: [{ fieldId: SPACE, value: "Balcony", quote: "my balcony" }], items, by: { type: "system", id: null } }, { db: db as never })).toBeNull();
    expect(db.dump("agent_actions")).toEqual([]);
  });
});

describe("where a suggestion came from", () => {
  it("names the launch, or a sign-up page once the sign-up is gone, and says nothing for other suggestions", async () => {
    const db = new FakeFirestore();
    db.seed("campaigns", "spring", { tenantId: "ten_A", waitlistName: "Spring sale", createdAt: "2026-11-01T00:00:00Z" });
    db.seed("campaigns", "nameless", { tenantId: "ten_A", waitlistName: "", createdAt: "2026-11-01T00:00:00Z" });
    db.seed("signups", "su1", { tenantId: "ten_A", campaignId: "spring", createdAt: "2026-11-28T08:00:00Z" });
    db.seed("signups", "su2", { tenantId: "ten_A", campaignId: "nameless", createdAt: "2026-11-28T08:00:00Z" });
    // Another brand's sign-up never names its launch here.
    db.seed("signups", "su3", { tenantId: "ten_B", campaignId: "spring", createdAt: "2026-11-28T08:00:00Z" });
    const sources = await voiceChatSources(
      ctx,
      [
        { id: "aa_1", signals: [{ kind: "voice_chat", ref: "su1" }] },
        { id: "aa_2", signals: [{ kind: "voice_chat", ref: "su2" }] },
        { id: "aa_3", signals: [{ kind: "voice_chat", ref: "su_gone" }] },
        { id: "aa_4", signals: [{ kind: "voice_chat", ref: "su3" }] },
        { id: "aa_5", signals: [{ kind: "field_value", ref: SPACE }] },
      ],
      db as never,
    );
    expect(Object.fromEntries(sources)).toEqual({
      aa_1: "From their voice chat on the Spring sale sign-up page",
      aa_2: "From their voice chat on a sign-up page",
      aa_3: "From their voice chat on a sign-up page",
      aa_4: "From their voice chat on a sign-up page",
    });
  });
});
