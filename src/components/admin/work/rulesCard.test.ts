import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { RuleRow, RulesView } from "@/lib/work/rules/service";

/** The rules card as it first draws, and what it holds after a change or a fresh read. Made-up rules. */
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/admin/work/log" }));
const { heldAfterChange, heldAfterRead, RulesCard } = await import("./RulesCard");

const row = (n: number, over: Partial<RuleRow> = {}): RuleRow => ({ id: `wr_${"abcdefgh"[n]!.repeat(20)}`, words: `Rule ${n}.`, state: "suggested", asks: null, about: "Offered on 27 Dec by a coding agent.", toRepo: false, rev: "2026-12-27T09:00:00.000Z", ...over });
const kept = (n: number, over: Partial<RuleRow> = {}) => row(n, { state: "kept", about: "Kept on 27 Dec by you. Offered by a coding agent.", ...over });
const view = (over: Partial<RulesView> = {}): RulesView => ({ suggested: [], kept: [], decides: true, unread: false, learned: null, ...over });
const draw = (v: RulesView) => renderToStaticMarkup(createElement(RulesCard, { view: v }));
const text = (html: string) => html.replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1]);

describe("the rules card", () => {
  it("opens while something waits, says nothing counts until it's kept, and offers what an admin can do", () => {
    const html = draw(view({ suggested: [row(1), row(2, { asks: "Your coding agents would stop asking before they push." })], kept: [kept(3)] }));
    expect(html).toContain("<details open");
    expect(text(html)).toBe(
      [
        "Rules for your coding agents · 2 suggested, 1 kept",
        "Every coding agent on a Work key made in this brand reads the kept ones when a chat starts. Optional. Until you keep a rule, no agent reads it.",
        "Suggested, 2",
        "Rule 1. Offered on 27 Dec by a coding agent. Keep Edit Drop",
        "Rule 2. Lets agents act without asking Offered on 27 Dec by a coding agent. Keep… Edit Drop",
        "Kept, 1",
        "Rule 3. Kept on 27 Dec by you. Offered by a coding agent. Edit Drop",
      ]
        .join(" ")
        .replace(/, (\d)/g, ", $1"),
    );
  });

  it("folds to one line with nothing waiting", () => {
    const html = draw(view({ kept: [kept(1), kept(2)] }));
    expect(html).not.toContain("<details open");
    expect(text(html)).toContain("Rules for your coding agents · 2 kept Every coding agent");
    expect(text(html)).not.toContain("Optional.");
    expect(text(draw(view()))).toContain("Rules for your coding agents · none yet");
    expect(text(draw(view()))).toContain("Ask your coding agent to offer the rules it already follows");
  });

  it("gives a member the rules with nothing to press, and says who decides", () => {
    const html = draw(view({ decides: false, suggested: [row(1)], kept: [kept(2)] }));
    expect(buttons(html)).toEqual([]);
    expect(text(html)).toContain("Admins and owners keep, edit and drop rules.");
    expect(text(html)).toContain("Rule 1.");
  });

  it("says it couldn't read them, never that there are none", () => {
    const html = draw(view({ unread: true }));
    expect(html).toContain("<details open");
    expect(text(html)).toContain("Work couldn't read this brand's rules just now.");
    expect(text(html)).not.toContain("none yet");
  });

  it("draws a rule as text, never as markup", () => {
    expect(draw(view({ suggested: [row(1, { words: "Use <b>bold</b>." })] }))).toContain("Use &lt;b&gt;bold&lt;/b&gt;.");
  });
});

describe("the card while rules are learned from chats too", () => {
  const READ = "Read 21 chats on 4 Jan. 13 more had no messages Work could read, so they taught nothing.";
  const learned = { paused: false, read: READ };

  it("says where rules come from and what the newest read came to, with a menu for those who may", () => {
    const html = draw(view({ learned, suggested: [row(1, { about: "Seen in 7 of 21 chats, from 1 person." })] }));
    expect(text(html)).toContain("Offered by your coding agents or learned from your coding sessions, and kept by your team. Every coding agent on a Work key");
    expect(text(html)).toContain("Rule 1. Seen in 7 of 21 chats, from 1 person. Keep Edit Drop");
    expect(text(html).endsWith(READ)).toBe(true);
    expect(html).toContain('aria-label="More for rules for your coding agents"');
    const member = draw(view({ learned: { ...learned, paused: true }, decides: false, kept: [kept(2, { toRepo: true })] }));
    expect(buttons(member)).toEqual([]);
    expect(member).not.toContain("<a ");
    expect(text(member)).toContain("Learning is paused. Kept rules stay in use and nothing new is learned.");
  });

  it("offers a task for the repo on a rule that held, and marks any kept one as in the repo", () => {
    const html = draw(view({ learned, kept: [kept(1, { toRepo: true }), kept(2)] }));
    // Pressed once the task is merged, when the rule may have been said again: so it never leaves with the offer.
    expect(buttons(html).filter((b) => b === "In the repo")).toHaveLength(2);
    expect(buttons(draw(view({ learned, suggested: [row(1)] })))).not.toContain("In the repo");
    expect(html.match(/Suggest a task to put this in the repo/g)).toHaveLength(1);
    expect(html).toContain(`href="/admin/work/new?rule=${row(1).id}"`);
  });

  it("is word for word as without it with the switch off", () => {
    const html = draw(view({ kept: [kept(1)] }));
    expect(text(html)).toBe("Rules for your coding agents · 1 kept Every coding agent on a Work key made in this brand reads the kept ones when a chat starts. Kept, 1 Rule 1. Kept on 27 Dec by you. Offered by a coding agent. Edit Drop");
    expect(html).not.toContain('aria-haspopup="menu"');
  });
});

describe("what the card holds", () => {
  const start = heldAfterRead([], view({ suggested: [row(1), row(2)], kept: [kept(3)] }));
  const places = (h: ReturnType<typeof heldAfterRead>) => h.map((r) => `${r.words} ${r.was}/${r.state}`);

  it("moves a kept rule to Kept, and leaves a dropped one in its place for Undo", () => {
    expect(places(heldAfterChange(start, kept(1)))).toEqual(["Rule 1. kept/kept", "Rule 2. suggested/suggested", "Rule 3. kept/kept"]);
    const dropped = heldAfterChange(start, row(3, { state: "dropped" }));
    expect(places(dropped)).toEqual(["Rule 1. suggested/suggested", "Rule 2. suggested/suggested", "Rule 3. kept/dropped"]);
    expect(places(heldAfterChange(dropped, kept(3)))).toEqual(places(start));
    // One in the repo now stays in its place too, and through the next read.
    const moved = heldAfterChange(start, row(3, { state: "in_repo" }));
    expect(places(moved)).toEqual(["Rule 1. suggested/suggested", "Rule 2. suggested/suggested", "Rule 3. kept/in_repo"]);
    expect(places(heldAfterRead(moved, view()))).toEqual(["Rule 3. kept/in_repo"]);
  });

  it("takes the server's rows on a fresh read and keeps a drop that can still be undone", () => {
    const dropped = heldAfterChange(start, row(1, { state: "dropped" }));
    expect(places(heldAfterRead(dropped, view({ suggested: [row(4)], kept: [kept(3)] })))).toEqual(["Rule 4. suggested/suggested", "Rule 3. kept/kept", "Rule 1. suggested/dropped"]);
    // Someone put it back meanwhile: the server's row wins.
    expect(places(heldAfterRead(dropped, view({ suggested: [row(1)] })))).toEqual(["Rule 1. suggested/suggested"]);
  });
});
