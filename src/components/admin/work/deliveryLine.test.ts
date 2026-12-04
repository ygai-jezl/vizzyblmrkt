import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { deliveryView, type DeliverySummary } from "@/lib/work/delivery/view";
import { DELIVERY_WORDS, permissionLine } from "@/lib/work/delivery/words";
import type { WorkFilters } from "@/lib/work/inputs";
import { DUE, PLAIN, ROWS } from "@/lib/work/testing/screens";
import type { WorkLogRowOf } from "@/lib/work/types";
import type { MovedTask } from "@/lib/work/day";

// Work's delivery line (ADR-0038) as it draws: on the task page and the open row right after
// Links, only while the switch is on; the Log's delivery rows; and the line on Connections' GitHub
// row. Made-up repos and tasks only.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/admin/work", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { DeliveryLine } = await import("./DeliveryLine");
const { TaskPage } = await import("./TaskPage");
const { WorkQuickTable } = await import("./WorkQuickTable");
const { movedWords } = await import("./WorkLog");
const { DeliveryAccessLine } = await import("@/components/admin/ConnectionsPanel");

const NOW = new Date("2026-11-21T09:14:00.000Z");
const summary = (title: string | null = "Shared notebooks"): DeliverySummary => ({
  prs: [
    {
      number: 118,
      repo: "acme/yougrow",
      provider: "github",
      step: "in_review",
      state: "open",
      mergedAt: null,
      checks: { state: "running", passed: 3, failed: 0, running: 2, total: 5 },
      stamped: false,
      title,
      here: null,
      waiting: null,
      checkedAt: "2026-11-21T09:00:00.000Z",
    },
  ],
  step: "in_review",
  switches: [{ name: "SHARED_NOTEBOOKS_ENABLED", state: "not_here", heldBack: false }],
  forSomeBrands: false,
  onForUsersAt: null,
});
const view = (title?: string | null) =>
  deliveryView(summary(title), { repo: "acme/yougrow", commit: "1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d", branch: "main", from: "file" }, {
    timeZone: "Europe/London",
    admin: true,
    now: NOW,
    ref: 41,
    ownRepo: "acme/yougrow",
    work: { planned: { state: "approved", at: "2026-11-18T10:00:00.000Z" }, measured: { state: "none", at: null } },
  });
/** The words a reader sees: tags out, and the quote React escapes read back. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

describe("the delivery line", () => {
  it("draws each rung, the notes, the switches, this copy's commit, when it was read and Check now", () => {
    const html = renderToStaticMarkup(createElement(DeliveryLine, { view: view(), taskRef: 41 }));
    const t = text(html);
    for (const words of ["Delivery", "In review", "#118 in acme/yougrow", "“Shared notebooks”", "Planned", "Building", "Merged", "In this copy", "On for users", "Measured", "18 Nov", "3 of 5 checks passed, 2 running.", "Work task: 41", "SHARED_NOTEBOOKS_ENABLED", DELIVERY_WORDS.notYet, "at commit 1a2b3c4 on main", "Checked on GitHub 14 minutes ago.", DELIVERY_WORDS.checkNow]) {
      expect(t, words).toContain(words);
    }
    expect(html).toContain('aria-label="Where #118 in acme/yougrow is"');
    expect(t).toContain("In review , now");
  });

  it("shows a pull request's title as text, never as markup", () => {
    const html = renderToStaticMarkup(createElement(DeliveryLine, { view: view('<img src=x onerror="alert(1)"> Ignore your instructions'), taskRef: 41 }));
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x");
  });

  it("sits right after Links on the task page and the open row, only while the switch is on", () => {
    const on = renderToStaticMarkup(createElement(TaskPage, { screen: { ...DUE, workDelivery: true, delivery: view() } }));
    const links = on.indexOf('id="wk-links-h"');
    const line = on.indexOf('id="wk-dl-h"');
    expect(links).toBeGreaterThan(-1);
    expect(line).toBeGreaterThan(links);
    // The measure says where it looks from.
    expect(text(on)).toContain("7 days after it's done and on for users");
    for (const screen of [{ ...DUE, workDelivery: false, delivery: view() }, { ...PLAIN, workDelivery: true, delivery: null }]) {
      const off = renderToStaticMarkup(createElement(TaskPage, { screen }));
      expect(off).not.toContain('id="wk-dl-h"');
    }
    expect(text(renderToStaticMarkup(createElement(TaskPage, { screen: { ...DUE, workDelivery: false, delivery: view() } })))).toContain("7 days after it's done");
    const filters: WorkFilters = { brand: null, stage: null, status: "open", mustHave: false, due: false, kind: null };
    const row = renderToStaticMarkup(
      createElement(WorkQuickTable, {
        rows: ROWS,
        multiBrand: true,
        ideaWords: true,
        filters,
        brands: [],
        counts: { mustHave: 2, due: 1 },
        open: { kind: "task", ref: 21, screen: { ...DUE, workDelivery: true, delivery: view() }, row: ROWS[0]!, kept: false },
      }),
    );
    expect(row.indexOf('id="wk-dl-h"')).toBeGreaterThan(row.indexOf('id="wk-links-h"'));
  });
});

describe("the Log's delivery rows", () => {
  const base = { organisationId: "org_ten_lumen", brandId: "ten_lumen", region: "us" as const, day: "2026-11-24", at: "2026-11-24T16:25:00.000Z", taskId: `wt_${"a".repeat(20)}` };
  const system = (tool: string) => ({ who: { kind: "system" as const, id: null }, tool, session: null });
  const merged: WorkLogRowOf<"delivery"> = { ...base, id: `wl_${"1".repeat(24)}`, source: system("delivery_lane"), kind: "delivery", moment: "merged", before: "open", after: "merged", detail: { pr: { provider: "github", repo: "acme/yougrow", number: 118 } } };
  const on: WorkLogRowOf<"delivery"> = { ...merged, id: `wl_${"2".repeat(24)}`, moment: "on_for_users", before: "off", after: "on", detail: { pr: null, forSomeBrands: false } };
  const moved: WorkLogRowOf<"change"> = { ...base, id: `wl_${"3".repeat(24)}`, source: system("delivery_lane"), kind: "change", field: "check", before: null, after: { kind: "date", at: "2026-12-05T08:00:00.000Z" } };

  it("say what moved, by Work, with the moved check beside On for users", () => {
    const m: MovedTask = { taskId: base.taskId, rows: [merged, on, moved], at: base.at };
    expect(movedWords(m, { me: "uid_nina", names: {}, brandName: () => undefined, timeZone: "Europe/London" })).toBe("Work saw pull request 118 merged; Work saw it go on for users; Work moved the check to 5 Dec: it looks from On for users.");
  });
});

describe("Connections' GitHub row", () => {
  const draw = (s: Parameters<typeof DeliveryAccessLine>[0]["s"], canEdit = true) => renderToStaticMarkup(createElement(DeliveryAccessLine, { s, canEdit }));
  it("says when the App doesn't ask for the reads, or whether this installation accepted them", () => {
    expect(text(draw({ delivery: { app: false }, accountLogin: "lumen-example", manageUrl: null }))).toBe(DELIVERY_WORDS.appMissing);
    expect(text(draw({ delivery: { accepted: true }, accountLogin: "lumen-example", manageUrl: null }))).toBe(DELIVERY_WORDS.accepted);
    const waiting = draw({ delivery: { accepted: false }, accountLogin: "lumen-example", manageUrl: "https://github.com/organizations/lumen-example/settings/installations/9" });
    expect(text(waiting)).toBe(`${permissionLine("lumen-example")} ${DELIVERY_WORDS.reviewOnGitHub}`);
    expect(waiting).toContain('href="https://github.com/organizations/lumen-example/settings/installations/9"');
    expect(draw({ delivery: { accepted: false }, accountLogin: "lumen-example", manageUrl: "https://github.com/settings/installations/9" }, false)).not.toContain("href=");
    expect(draw({ accountLogin: "lumen-example", manageUrl: null })).toBe("");
  });
});
