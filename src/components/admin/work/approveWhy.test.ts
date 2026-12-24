import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { PlanScreen } from "@/lib/work/planScreen";
import { APPROVE_REASON_LABEL, choiceTail, SIGNAL_COPY } from "@/lib/work/words";

// Why a person approves a plan (WORK_SIGNALS_ENABLED), on the plan page and the task page. Made-up Lumen Notes.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/admin/work/1" }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
const { approveWhyBody } = await import("./ApproveWhy");
const { ApprovePlan, decisionView } = await import("./Decisions");
const { Decide } = await import("./PlanView");

const SCREEN = { ref: 1, canDecide: true, approves: { planId: "wp_x", version: "1" } } as unknown as PlanScreen;
const SKIP = "Optional. Without a reason, Work can&#x27;t learn what made this plan right.";
const plan = (o: { askWhy?: boolean }) => renderToStaticMarkup(createElement(ApprovePlan, { taskRef: 1, approves: { planId: "wp_x", version: "1" }, onClose: () => {}, ...o }));

describe("why a plan is approved", () => {
  it("is asked on the plan page and the task page while the switch is on, with Approve ready at once", () => {
    for (const html of [renderToStaticMarkup(createElement(Decide, { screen: { ...SCREEN, askWhy: true } })), plan({ askWhy: true })]) {
      for (const label of Object.values(APPROVE_REASON_LABEL)) expect(html).toContain(label);
      expect(html).toContain(SKIP);
      expect(html).toMatch(/<button(?![^>]*disabled="")[^>]*>Approve<\/button>/);
    }
  });

  it("is not asked with the switch off", () => {
    for (const html of [renderToStaticMarkup(createElement(Decide, { screen: SCREEN })), plan({})]) {
      expect(html).not.toContain("As written");
      expect(html).not.toContain("Optional. Without");
    }
  });

  it("sends only what the person gave", () => {
    expect(approveWhyBody({ reason: null, note: "  " })).toEqual({});
    expect(approveWhyBody({ reason: "good_enough", note: " Start small " })).toEqual({ approveReason: "good_enough", why: "Start small" });
  });

  it("reads back in the choice's sentence and on the decision", () => {
    expect([choiceTail({ why: null }), choiceTail({ why: "Yes" }), choiceTail({ why: null, approveReason: "good_enough" })]).toEqual([".", ": “Yes”", ", good enough to start."]);
    const row = {
      id: "wl_1",
      at: "2026-11-26T14:58:00.000Z",
      decision: { question: "Approve the plan", options: [{ id: "a", label: "Approve" }], recommended: null, chosen: { option: "a", by: "u" }, agreed: null, why: "Go", replaces: null, plan: { planId: "wp_x", version: "1" }, approveReason: "as_written" },
    } as unknown as Parameters<typeof decisionView>[0];
    expect(decisionView(row, { me: "u", names: {}, timeZone: "UTC", today: "2026-11-26", typedLinks: [], replacedIds: new Set() }).choice!.why).toBe("As written. Go");
  });

  it("is said in the house style", () => {
    const said = [...Object.values(APPROVE_REASON_LABEL), ...Object.values(SIGNAL_COPY)].join("\n");
    expect([...dashesIn(said), ...aiTellsIn(said)]).toEqual([]);
  });
});
