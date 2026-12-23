import { describe, expect, it } from "vitest";
import { isTabActive, tabsFor } from "./programmeTabs";

const labels = (opts: Parameters<typeof tabsFor>[1]) => tabsFor("ws_1", opts).map((t) => t.label);

describe("a programme's tabs", () => {
  it("are the pipeline tabs for a programme, as before", () => {
    expect(labels({ phase3: true })).toEqual(["Overview", "Scrapbook", "Templates", "Drafts", "Calendar", "Knowledge", "Settings"]);
    expect(labels({ phase3: false })).toEqual(["Curate", "Templatize", "Create", "Distribute", "Weekly", "Settings"]);
  });

  it("call Drafts Issues for the brand's newsletter, on the same route, with This week its own tab", () => {
    expect(labels({ phase3: true, newsletter: true })).toEqual(["Overview", "This week", "Scrapbook", "Templates", "Issues", "Calendar", "Knowledge", "Settings"]);
    expect(labels({ phase3: false, newsletter: true })).toEqual(["Curate", "Templatize", "Issues", "Distribute", "This week", "Settings"]);
    const tabs = tabsFor("ws_1", { phase3: true, newsletter: true });
    expect(tabs[4]!.href).toBe("/admin/workspace/ws_1/create");
    expect(tabs.filter((t) => isTabActive(t, "/admin/workspace/ws_1/weekly")).map((t) => t.label)).toEqual(["This week"]);
  });

  it("mark the open tab", () => {
    const tabs = tabsFor("ws_1", { phase3: true });
    const open = (path: string) => tabs.filter((t) => isTabActive(t, path)).map((t) => t.label);
    expect(open("/admin/workspace/ws_1")).toEqual(["Overview"]);
    expect(open("/admin/workspace/ws_1/curate/grounding")).toEqual(["Knowledge"]);
    expect(open("/admin/workspace/ws_1/curate/clippings")).toEqual(["Scrapbook"]);
    expect(open("/admin/workspace/ws_1/weekly")).toEqual(["Calendar"]);
  });
});
