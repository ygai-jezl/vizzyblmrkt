import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { listValueText } from "@/lib/lists/display";
import { LIST_WORDS } from "@/lib/lists/words";
import type { RecordField } from "@/lib/types/recordField";
import type { BoardAnswer } from "./listsApi";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { BoardColumns } = await import("../boards/BoardView");
const { boardColumns, withMove } = await import("./ListBoard");
const { cardLine } = await import("./ListsIndex");
const { optionsFrom } = await import("./ListSettings");

// Made-up cafes a made-up bakery supplies.
const row = (id: string, stage: string, name: string) => ({ entryId: id, recordId: `co_${id}`, name, sub: null, gone: false, stage, stageAt: "2026-11-01T09:00:00.000Z", addedAt: "2026-11-01T09:00:00.000Z", how: "hand", values: {} });
const board = (): BoardAnswer => ({
  list: {} as never,
  columns: [
    { id: "opt_lead0001", label: "Lead", role: "open", count: 2, stale: 1, rows: [row("le_1", "opt_lead0001", "Juniper Cafe"), row("le_2", "opt_lead0001", "Hartley Deli")], next: null },
    { id: "opt_regu0001", label: "Regular", role: "won", count: 0, stale: null, rows: [], next: null },
    { id: "archived", label: "", role: "archived", count: 1, stale: null, rows: [row("le_3", "opt_gone0001", "Pebble Coffee Co")], next: null },
  ],
  total: 3,
  stale: 1,
  canMove: true,
  today: "2026-12-04",
});

describe("a list's board", () => {
  it("draws a column per stage and No longer in use, never a drop target or a Move to target", () => {
    const cols = boardColumns(board());
    expect(cols.map((c) => [c.label, c.live])).toEqual([
      ["Lead", true],
      ["Regular", true],
      [LIST_WORDS.noLongerInUse, false],
    ]);
    expect(cols[0]!.note).toBe(LIST_WORDS.staleAny(1));
    const html = renderToStaticMarkup(
      createElement(BoardColumns, {
        columns: cols,
        canMove: true,
        stageOf: (c: { stage: string }) => c.stage,
        emptyText: LIST_WORDS.emptyColumn,
        renderCard: (c: { id: string; name: string | null }, o: { drag: { draggable: boolean } }) => createElement("li", { key: c.id, draggable: o.drag.draggable }, c.name),
      } as never),
    );
    expect(html).toContain('aria-label="Lead"');
    expect(html).toContain(LIST_WORDS.emptyColumn);
    expect(html).toContain('draggable="true"');
  });

  it("moves a card before the server answers: out of its column, into the new one", () => {
    const moved = withMove(board(), "le_1", "opt_regu0001", "2026-12-04T10:00:00.000Z");
    expect(moved.columns[0]!.rows.map((r) => r.entryId)).toEqual(["le_2"]);
    expect(moved.columns[0]!.count).toBe(1);
    expect(moved.columns[1]!.rows.map((r) => [r.entryId, r.stage])).toEqual([["le_1", "opt_regu0001"]]);
    expect(moved.columns[1]!.count).toBe(1);
  });
});

describe("Lists' cards and settings", () => {
  it("say what a list holds and its stalest stage", () => {
    expect(cardLine({ object: "person", stale: 4, stages: [{ id: "a", label: "Invited", role: "open", count: 9, stale: 1 }, { id: "b", label: "Gave feedback", role: "active", count: 4, stale: 4 }] })).toBe(
      "People · 4 in Gave feedback for 14 days or more",
    );
    expect(cardLine({ object: "company", stale: 0, stages: [] })).toBe("Companies");
  });

  it("turn typed options into options with ids, once each", () => {
    let n = 0;
    const ids = () => `opt_${String((n += 1)).padStart(8, "0")}`;
    expect(optionsFrom("Sourdough, Rye\nRye,  Focaccia ", ids)).toEqual([
      { id: "opt_00000001", label: "Sourdough" },
      { id: "opt_00000002", label: "Rye" },
      { id: "opt_00000003", label: "Focaccia" },
    ]);
  });

  it("show a value in words", () => {
    const field = (over: Partial<RecordField>) => ({ key: "fld_000000000001", label: "x", object: "company", archivedAt: null, createdAt: "2026-11-01T00:00:00.000Z", createdBy: null, ...over }) as RecordField;
    expect(listValueText(field({ type: "currency", currency: "GBP" }), 24000)).toBe("240.00 GBP");
    expect(listValueText(field({ type: "multi_select", options: [{ id: "opt_00000001", label: "Rye" }] }), ["opt_00000001"])).toBe("Rye");
    expect(listValueText(field({ type: "team_member" }), "u_maya", [{ id: "u_maya", name: "Maya" }])).toBe("Maya");
    expect(listValueText(field({ type: "date" }), "2026-12-09")).toBe("9 Dec 2026");
    expect(listValueText(field({ type: "text" }), null)).toBeNull();
  });
});
