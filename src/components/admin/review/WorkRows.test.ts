import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ReviewItem } from "@/lib/review/summary";
import type { WorkReviewPayload } from "@/lib/work/reviewCards";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const { WorkAgentDraftRowView, WorkCheckRowView, WorkHookRow, WorkKeyExpiringRow, WorkPlanAskRowView, WorkReadyRowView, WorkRetroRowView, WorkRow, WorkSuggestionRowView, checkCardButtons, suggestionButtons } = await import("./WorkRows");

// Review's Work rows: Checks due today, Ready to start and Tasks Vizzy suggests. Made-up Lumen.
type Item<K extends WorkReviewPayload["kind"]> = ReviewItem & { work: Extract<WorkReviewPayload, { kind: K }> };
const ID = `aa_${"7".repeat(40)}` as const;
const measureCheck: Item<"check"> = {
  id: "work_check:wt_a",
  kind: "work_check",
  title: "#57 Templates for meeting notes",
  detail: "Lumen Notes · Did it work? Used: note_from_template events, 14 days after it's done. Work counted 212 note_from_template events from Lumen Notes' product since 11 Nov.",
  href: "/admin/work/57",
  action: "Open",
  work: { kind: "check", ref: 57, measure: true, setAt: "2026-11-24T13:00:00.000Z" },
};
const dateCheck: Item<"check"> = { ...measureCheck, id: "work_check:wt_b", title: "#69 Nightly check of search answers", detail: "After last night's runs.", href: "/admin/work/69", work: { kind: "check", ref: 69, measure: false, setAt: "2026-11-23T08:00:00.000Z" } };
const ready: Item<"ready"> = { id: "work_ready:wt_c", kind: "work_ready", title: "#80 Import from other note apps", detail: "1 Idea · Lumen Notes · To do since 18 Nov. Nothing blocks it.", href: "/admin/work/80", action: "Open", work: { kind: "ready", ref: 80, title: "Import from other note apps" } };
const suggestion: Item<"suggestion"> = {
  id: `aa:${ID}`,
  kind: "work_suggestion",
  title: "Answer “Does Lumen work offline?” on your site",
  detail: "From your numbers",
  href: `/admin/work/new?suggestion=${ID}`,
  action: "Edit then add",
  work: {
    kind: "suggestion",
    actionId: ID,
    rev: 1,
    title: "Answer “Does Lumen work offline?” on your site",
    stage: { n: 5, label: "Market" },
    brand: "Lumen Notes",
    ideas: ["Offline mode"],
    from: "From your numbers",
    why: "41 searches asked it last month, and no page of yours answers it.",
    measure: { text: "Moves a number: search clicks up, 28 days after it's done.", why: "It answers a question people search for." },
    editHref: `/admin/work/new?suggestion=${ID}`,
  },
};

/** Each button's and link's words, and whether it waits, in the order drawn. */
function controlsIn(html: string): Array<{ text: string; disabled: boolean }> {
  return [...html.matchAll(/<(button|a)([^>]*)>([^<]*)<\/\1>/g)].map((m) => ({ text: m[3]!, disabled: /\sdisabled=""/.test(m[2]!) || /aria-disabled="true"/.test(m[2]!) }));
}
const words = (html: string) => controlsIn(html).map((c) => c.text);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const draw = (el: (props: any) => unknown, props: Record<string, unknown>) => renderToStaticMarkup(createElement(el as never, props as never));

describe("a check due", () => {
  it("on a measure asks for the read, with what Work counted, and Open", () => {
    const html = draw(WorkCheckRowView, { item: measureCheck, busy: null, error: null, onTap: () => {} });
    expect(html).toContain("Work counted 212 note_from_template events");
    expect(html).toContain("Your read:");
    expect(words(html)).toEqual(["Better", "Same", "Worse", "Too soon to tell", "Open"]);
    expect(html).toContain('href="/admin/work/57"');
  });

  it("on a date has Done and Tomorrow, never a read", () => {
    const html = draw(WorkCheckRowView, { item: dateCheck, busy: null, error: null, onTap: () => {} });
    expect(words(html)).toEqual(["Done", "Tomorrow", "Open"]);
    expect(html).not.toContain("Your read:");
  });

  it("waits while one is sent: that one says so and the others keep their words", () => {
    expect(checkCardButtons(true, "same")).toEqual([
      { key: "better", label: "Better", disabled: true },
      { key: "same", label: "Saving…", disabled: true },
      { key: "worse", label: "Worse", disabled: true },
      { key: "too_soon", label: "Too soon to tell", disabled: true },
    ]);
    expect(checkCardButtons(false, null)).toEqual([
      { key: "checked", label: "Done", disabled: false },
      { key: "look_again", label: "Tomorrow", disabled: false },
    ]);
  });
});

describe("a task ready to start", () => {
  it("has Start and Open", () => {
    const html = draw(WorkReadyRowView, { item: ready, busy: false, error: null, onStart: () => {} });
    expect(words(html)).toEqual(["Start", "Open"]);
    expect(html).toContain("To do since 18 Nov. Nothing blocks it.");
    expect(controlsIn(draw(WorkReadyRowView, { item: ready, busy: true, error: null, onStart: () => {} }))[0]).toEqual({ text: "Starting…", disabled: true });
  });
});

describe("a task Vizzy suggests", () => {
  it("shows its stage, brand, idea, where it came from, why, and how we'll know it worked, with Dismiss, Edit then add and Add to Work", () => {
    const html = draw(WorkSuggestionRowView, { item: suggestion, busy: null, asking: false, error: null, onAdd: () => {}, onDismiss: () => {}, onWhy: () => {}, onCancel: () => {} });
    expect(html).toContain("Market");
    expect(html).toContain("Lumen Notes");
    expect(html).toContain("Offline mode");
    expect(html).toContain("From your numbers");
    expect(html).toContain("41 searches asked it last month");
    expect(html).toContain("How we&#x27;ll know:</span> Moves a number: search clicks up, 28 days after it&#x27;s done. It answers a question people search for.");
    expect(words(html)).toEqual(["Dismiss", "Edit then add", "Add to Work"]);
    expect(html).toContain(`href="/admin/work/new?suggestion=${ID}"`);
  });

  it("asks why on Dismiss, with the four reasons, No reason and Cancel", () => {
    const html = draw(WorkSuggestionRowView, { item: suggestion, busy: null, asking: true, error: null, onAdd: () => {}, onDismiss: () => {}, onWhy: () => {}, onCancel: () => {} });
    expect(html).toContain("Why dismiss it?");
    expect(words(html)).toEqual(["Not now", "Not for us", "Already on it", "Wrong", "No reason", "Cancel"]);
  });

  it("waits while one is sent", () => {
    expect(suggestionButtons("add")).toEqual({ add: { label: "Adding…", disabled: true }, dismiss: { label: "Dismiss", disabled: true } });
    const html = draw(WorkSuggestionRowView, { item: suggestion, busy: "add", asking: false, error: "That suggestion was added or dismissed already. Refresh Review to see what's waiting.", onAdd: () => {}, onDismiss: () => {}, onWhy: () => {}, onCancel: () => {} });
    expect(controlsIn(html)).toEqual([
      { text: "Dismiss", disabled: true },
      { text: "Edit then add", disabled: true },
      { text: "Adding…", disabled: true },
    ]);
    expect(html).toContain('role="alert"');
  });
});

// From your coding agents (WORK_KEYS_ENABLED, K's Work slice). Made up Lumen.
const shortAsk: Item<"plan_ask"> = {
  id: "work_plan_ask:wt_d:plan",
  kind: "work_agent",
  title: "Approve the plan: #81 Rename the Sync button",
  detail: "Plan v1, 4 lines, from Claude Code, with Leo's key",
  href: "/admin/work/81/plans/plan?v=1",
  action: "Read the plan",
  work: {
    kind: "plan_ask",
    ref: 81,
    step: "plan",
    version: "v1",
    approves: { planId: "wp_aaaaaaaaaaaaaaaaaaab", version: "1" },
    text: "# Rename the Sync button\n\n- Call it Save to cloud.\n- Keep the icon <b>as is</b>.",
    readHref: "/admin/work/81/plans/plan?v=1",
  },
};
const longAsk: Item<"plan_ask"> = {
  ...shortAsk,
  id: "work_plan_ask:wt_e:build",
  title: "Approve the build plan: #76 Export notes as Markdown",
  detail: "Build plan v1, 412 lines, from Claude Code, with your key",
  href: "/admin/work/76/plans/build?v=1",
  work: { ...shortAsk.work, ref: 76, step: "build", text: null, readHref: "/admin/work/76/plans/build?v=1" },
};
const draft: Item<"agent_draft"> = {
  id: `aa:${ID}`,
  kind: "work_agent",
  title: "Which format do tables use?",
  detail: "#76 Export notes as Markdown · from Claude Code, with your key",
  href: `/admin/work/76?decision=${ID}#decisions`,
  action: "Open",
  work: {
    kind: "agent_draft",
    actionId: ID,
    rev: 1,
    ref: 76,
    question: "Which format do tables use?",
    options: [
      { id: "a", label: "GitHub tables" },
      { id: "b", label: "HTML tables" },
      { id: "c", label: "Plain text" },
    ],
    pick: { option: "a", line: "Claude Code's pick: GitHub tables. They open in most editors and match how notes show tables today." },
    openHref: `/admin/work/76?decision=${ID}#decisions`,
  },
};
const expiring: Item<"key_expiring"> = {
  id: "work_key:wk_weeklyreportaaaaaaaaa",
  kind: "work_agent",
  title: "Your key Weekly report stops on 2 Dec. Make a new one.",
  detail: "A script · Read only",
  href: "/admin/work/keys",
  action: "Open Work keys",
  work: { kind: "key_expiring", keyId: "wk_weeklyreportaaaaaaaaa", href: "/admin/work/keys" },
};
const hookOld: Item<"hook_old"> = {
  id: "work_hook:wk_laptopaaaaaaaaaaaaaa",
  kind: "work_agent",
  title: "Your hook on Laptop is out of date, so its transcripts stopped on 2 Dec.",
  detail: "Update it in your own terminal: npx -y @yougrowai/node@0.7.0 work-hook install https://app.hearth.example",
  href: "/admin/work/keys",
  action: "Open Work keys",
  work: { kind: "hook_old", keyId: "wk_laptopaaaaaaaaaaaaaa", line: "npx -y @yougrowai/node@0.7.0 work-hook install https://app.hearth.example", href: "/admin/work/keys" },
};
const agentSuggestion: Item<"suggestion"> = {
  ...suggestion,
  kind: "work_agent",
  title: "Fix the flaky export test",
  work: {
    ...suggestion.work,
    title: "Fix the flaky export test",
    stage: { n: 4, label: "Build" },
    ideas: [],
    from: "From the task's log",
    why: "",
    measure: { text: "Runs better.", why: "The export test failed 3 times this week on main.", kindOnly: true },
    agent: { words: "Claude Code, with your key", app: "Claude Code" },
  },
};
const askProps = (item: Item<"plan_ask">, over: Record<string, unknown> = {}) => ({ item, busy: null, changing: false, why: "", error: null, onChoose: () => {}, onChange: () => {}, onWhy: () => {}, ...over });

describe("a plan a coding agent asked about", () => {
  it("shows a short plan whole, as text, with Not now, Change it and Approve", () => {
    const html = draw(WorkPlanAskRowView, askProps(shortAsk));
    expect(html).toContain("Plan v1, 4 lines, from Claude Code, with Leo&#x27;s key");
    expect(html).toContain("Call it Save to cloud.");
    // Raw HTML in a plan stays text.
    expect(html).not.toContain("<b>");
    expect(words(html)).toEqual(["Not now", "Change it", "Approve"]);
  });

  it("puts a long one behind Read the plan, with no Approve on the card", () => {
    const html = draw(WorkPlanAskRowView, askProps(longAsk));
    expect(words(html)).toEqual(["Not now", "Change it", "Read the plan"]);
    expect(html).toContain('href="/admin/work/76/plans/build?v=1"');
    expect(html).not.toContain(">Approve<");
  });

  it("asks what should change on Change it, and sends it only with words", () => {
    const html = draw(WorkPlanAskRowView, askProps(shortAsk, { changing: true }));
    expect(html).toContain("What should change?");
    expect(controlsIn(html)).toEqual([
      { text: "Send Change it", disabled: true },
      { text: "Cancel", disabled: false },
    ]);
    expect(controlsIn(draw(WorkPlanAskRowView, askProps(shortAsk, { changing: true, why: "Keep each export under 5 MB." })))[0]).toEqual({ text: "Send Change it", disabled: false });
    expect(controlsIn(draw(WorkPlanAskRowView, askProps(shortAsk, { busy: "a" })))).toEqual([
      { text: "Not now", disabled: true },
      { text: "Change it", disabled: true },
      { text: "Saving…", disabled: true },
    ]);
  });
});

describe("why a plan is approved, on its card (WORK_SIGNALS_ENABLED)", () => {
  const asking = (item: Item<"plan_ask">): Item<"plan_ask"> => ({ ...item, work: { ...item.work, askWhy: true } });

  it("offers the reasons and a note, says what a skip costs, and never holds Approve back", () => {
    const html = draw(WorkPlanAskRowView, askProps(asking(shortAsk)));
    expect(controlsIn(html)).toEqual([
      { text: "As written", disabled: false },
      { text: "After changes in chat", disabled: false },
      { text: "Good enough to start", disabled: false },
      { text: "Not now", disabled: false },
      { text: "Change it", disabled: false },
      { text: "Approve", disabled: false },
    ]);
    expect(html).toContain("Or say it in a note");
    expect(html).toContain("Optional. Without a reason, Work can&#x27;t learn what made this plan right.");
  });

  it("shows only where Approve does: not on a long plan's card, nor while asking what should change, nor with the switch off", () => {
    for (const html of [draw(WorkPlanAskRowView, askProps(asking(longAsk))), draw(WorkPlanAskRowView, askProps(asking(shortAsk), { changing: true })), draw(WorkPlanAskRowView, askProps(shortAsk))]) {
      expect(html).not.toContain("As written");
      expect(html).not.toContain("Optional. Without a reason");
    }
  });
});

describe("a decision a coding agent drafted", () => {
  it("shows its pick and why, the options to choose from, Dismiss and Open", () => {
    const html = draw(WorkAgentDraftRowView, { item: draft, busy: null, error: null, onChoose: () => {}, onDismiss: () => {} });
    expect(html).toContain("Claude Code&#x27;s pick: GitHub tables. They open in most editors");
    expect(words(html)).toEqual(["GitHub tables", "HTML tables", "Plain text", "Dismiss", "Open"]);
    expect(html).toContain(`href="/admin/work/76?decision=${ID}#decisions"`);
    expect(controlsIn(draw(WorkAgentDraftRowView, { item: draft, busy: "dismiss", error: null, onChoose: () => {}, onDismiss: () => {} }))[3]).toEqual({ text: "Dismissing…", disabled: true });
  });
});

describe("a choice made in chat, on its card (WORK_SIGNALS_ENABLED)", () => {
  const chatted = (mine: boolean): Item<"agent_draft"> => ({ ...draft, work: { ...draft.work, pick: null, chat: { option: "a", label: "GitHub tables", why: null, mine, line: "Claude Code says you chose “GitHub tables” in chat." } } });
  const card = (mine: boolean) => draw(WorkAgentDraftRowView, { item: chatted(mine), busy: null, error: null, onChoose: () => {}, onDismiss: () => {} });

  it("leads with Record it for its person, keeps the other options, and offers everyone else the plain choice", () => {
    expect(card(true)).toContain("Claude Code says you chose “GitHub tables” in chat.");
    expect(words(card(true))).toEqual(["Record it", "HTML tables", "Plain text", "Dismiss", "Open"]);
    expect(card(true)).toContain("Or choose:");
    expect(words(card(false))).toEqual(["GitHub tables", "HTML tables", "Plain text", "Dismiss", "Open"]);
  });
});

describe("a coding agent's suggestion and a key about to expire", () => {
  it("names who sent the suggestion and what it suggests, with Vizzy's buttons", () => {
    const html = draw(WorkSuggestionRowView, { item: agentSuggestion, busy: null, asking: false, error: null, onAdd: () => {}, onDismiss: () => {}, onWhy: () => {}, onCancel: () => {} });
    expect(html).toContain("From Claude Code, with your key");
    expect(html).toContain("Claude Code suggests:</span> Runs better.");
    expect(html).not.toContain("Vizzy suggests");
    expect(words(html)).toEqual(["Dismiss", "Edit then add", "Add to Work"]);
  });

  it("says when the key stops, with Open Work keys", () => {
    const html = draw(WorkKeyExpiringRow, { item: expiring });
    expect(html).toContain("Your key Weekly report stops on 2 Dec. Make a new one.");
    expect(words(html)).toEqual(["Open Work keys"]);
    expect(html).toContain('href="/admin/work/keys"');
  });

  it("says the hook is out of date, with the line that updates it and Open Work keys", () => {
    const html = draw(WorkHookRow, { item: hookOld });
    expect(html).toContain("Your hook on Laptop is out of date, so its transcripts stopped on 2 Dec.");
    expect(html).toContain("<code");
    expect(html).toContain("npx -y @yougrowai/node@0.7.0 work-hook install https://app.hearth.example");
    expect(words(html)).toEqual(["Open Work keys"]);
  });
});

describe("WorkRow", () => {
  it("draws each kind by its payload, starting with nothing sent", () => {
    expect(words(draw(WorkRow, { item: measureCheck }))).toEqual(["Better", "Same", "Worse", "Too soon to tell", "Open"]);
    expect(words(draw(WorkRow, { item: ready }))).toEqual(["Start", "Open"]);
    expect(words(draw(WorkRow, { item: suggestion }))).toEqual(["Dismiss", "Edit then add", "Add to Work"]);
    expect(words(draw(WorkRow, { item: shortAsk }))).toEqual(["Not now", "Change it", "Approve"]);
    expect(words(draw(WorkRow, { item: longAsk }))).toEqual(["Not now", "Change it", "Read the plan"]);
    expect(words(draw(WorkRow, { item: draft }))).toEqual(["GitHub tables", "HTML tables", "Plain text", "Dismiss", "Open"]);
    expect(words(draw(WorkRow, { item: expiring }))).toEqual(["Open Work keys"]);
    expect(words(draw(WorkRow, { item: hookOld }))).toEqual(["Open Work keys"]);
    expect(words(draw(WorkRow, { item: agentSuggestion }))).toEqual(["Dismiss", "Edit then add", "Add to Work"]);
  });
});

// --- From the weekly retro (learning loops step 6), for the people who run the copy. Made-up Acme. ---

const RETRO_ID = `aa_${"9".repeat(40)}` as const;
const retroCard = (over: Partial<Item<"retro">["work"]> = {}): Item<"retro"> => ({
  id: `aa:${RETRO_ID}`,
  kind: "work_retro",
  title: "Check a learning stall in the Loops section",
  detail: "from the weekly retro of 3 May",
  href: `/admin/work/new?suggestion=${RETRO_ID}`,
  action: "Edit then add",
  work: {
    kind: "retro",
    actionId: RETRO_ID,
    rev: 1,
    title: "Check a learning stall in the Loops section",
    description: "To read the check: the learning stall the Loops section shows, which only the people who run this copy see.",
    intent: "fix",
    brand: "Whole business",
    week: "2027-W18",
    measureWords: "Runs better, 28 days after it's done. The weekly retro counts the organisations stuck.",
    evidence: {
      lines: ["Edit mode, Pro: every organisation that reached Signalled is stuck there, none Learning for 28 days. Top reason: not in the brand's plan. Fewer than 10 organisations, so the counts show only in the Loops section. Week of 3 May."],
      loopsHref: "/admin/account/loops",
    },
    notice: "Once added, everyone who sees Acme's whole Work sees the title and description. The evidence from counts across brands stays with you.",
    editHref: `/admin/work/new?suggestion=${RETRO_ID}`,
    ...over,
  },
});
const retroProps = { busy: null, asking: false, error: null, onAdd: () => {}, onDismiss: () => {}, onWhy: () => {}, onCancel: () => {} };

describe("a card from the weekly retro", () => {
  it("shows its intent, brand and week, its description, why the retro suggests it, how we'll know and who sees it once added", () => {
    const html = draw(WorkRetroRowView, { item: retroCard(), ...retroProps });
    for (const text of [
      "Check a learning stall in the Loops section",
      ">Fix<",
      "Whole business",
      "From the weekly retro of 3 May",
      "To read the check: the learning stall the Loops section shows",
      "Why the retro suggests it",
      "Fewer than 10 organisations, so the counts show only in the Loops section.",
      "How we&#x27;ll know:",
      "Runs better, 28 days after it&#x27;s done. The weekly retro counts the organisations stuck.",
      "Once added, everyone who sees Acme&#x27;s whole Work sees the title and description. The evidence from counts across brands stays with you.",
    ]) {
      expect(html, text).toContain(text);
    }
    expect(words(html)).toEqual(["Open the Loops section", "Dismiss", "Edit then add", "Add to Work"]);
    expect(html).toContain(`href="/admin/work/new?suggestion=${RETRO_ID}"`);
    // Work's Log links its row here.
    expect(html).toContain(`id="rv-aa-${RETRO_ID}"`);
  });

  it("a follow up is Enhance for the original's brand, and a repo card carries its evidence in the description alone", () => {
    const follow = draw(WorkRetroRowView, { item: retroCard({ intent: "enhance", brand: "Acme", evidence: { lines: ["Nina read #104 Worse on 6 May."], loopsHref: null } }), ...retroProps });
    expect(follow).toContain(">Enhance<");
    expect(follow).toContain(">Acme<");
    expect(words(follow)).toEqual(["Dismiss", "Edit then add", "Add to Work"]);
    const repo = draw(WorkRetroRowView, { item: retroCard({ evidence: { lines: [], loopsHref: null } }), ...retroProps });
    expect(repo).not.toContain("Why the retro suggests it");
  });

  it("asks why on Dismiss, with the four reasons, No reason and Cancel, and waits while one is sent", () => {
    expect(words(draw(WorkRetroRowView, { item: retroCard(), ...retroProps, asking: true }))).toEqual(["Open the Loops section", "Not now", "Not for us", "Already on it", "Wrong", "No reason", "Cancel"]);
    const sending = controlsIn(draw(WorkRetroRowView, { item: retroCard(), ...retroProps, busy: "add" }));
    expect(sending.slice(1)).toEqual([
      { text: "Dismiss", disabled: true },
      { text: "Edit then add", disabled: true },
      { text: "Adding…", disabled: true },
    ]);
  });

  it("is drawn by WorkRow from its payload", () => {
    expect(words(draw(WorkRow, { item: retroCard() }))).toEqual(["Open the Loops section", "Dismiss", "Edit then add", "Add to Work"]);
  });
});
