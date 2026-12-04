import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { LIST_TEMPLATE_KEYS, ListDefinitionSchema, listProblems } from "@/lib/types/list";
import { LIST_TEMPLATES, listFromTemplate } from "./templates";
import { TEMPLATE_HINT } from "./words";

const at = "2026-12-01T09:00:00.000Z";

describe("New list's starting points", () => {
  it("are the five with fixed keys, Blank first", () => {
    expect(LIST_TEMPLATES.map((t) => t.key)).toEqual([...LIST_TEMPLATE_KEYS]);
    expect(LIST_TEMPLATES[0]!.key).toBe("blank");
    expect(LIST_TEMPLATES.find((t) => t.key === "wholesale_accounts")?.object).toBe("company");
    expect(LIST_TEMPLATES.find((t) => t.key === "beta_testers")?.object).toBe("person");
  });

  it.each(LIST_TEMPLATE_KEYS.map((k) => [k]))("%s makes a list that passes the caps", (key) => {
    const made = listFromTemplate({ template: key, currency: "GBP", key: "lst_made00000001", nowIso: at, by: "u_admin", object: "company" });
    expect(listProblems(made)).toEqual([]);
    expect(ListDefinitionSchema.safeParse(made).success).toBe(true);
    expect(made.template).toBe(key);
    expect(made.version).toBe(1);
    for (const f of made.fields) {
      expect(f.object).toBe(made.object);
      if (f.type === "currency") expect(f.currency).toBe("GBP");
    }
    // Every stage and option its own id.
    const ids = [...made.stage.options.map((s) => s.id), ...made.fields.flatMap((f) => (f.options ?? []).map((o) => o.id))];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("starts Blank with New, In progress and Done, on what the person picked", () => {
    const blank = listFromTemplate({ template: "blank", label: "  Supper club guests ", currency: "GBP", key: "lst_blank0000001", nowIso: at, by: null, object: "person" });
    expect(blank.stage.options.map((s) => `${s.label}:${s.role}`)).toEqual(["New:open", "In progress:active", "Done:won"]);
    expect(blank.label).toBe("Supper club guests");
    expect(blank.object).toBe("person");
    // A template's own object wins over the pick.
    expect(listFromTemplate({ template: "wholesale_accounts", currency: "GBP", key: "lst_ws0000000001", nowIso: at, by: null, object: "person" }).object).toBe("company");
  });

  it("keeps every word to house style", () => {
    const words = LIST_TEMPLATES.flatMap((t) => [t.label, ...t.stages.map((s) => s.label), ...t.fields.flatMap((f) => [f.label, ...(f.options ?? [])])]);
    for (const w of [...words, ...Object.values(TEMPLATE_HINT)]) expect([...dashesIn(w), ...aiTellsIn(w)], w).toEqual([]);
  });
});
