// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WhatsNewDraft } from "@/lib/types/whatsNew";
import { whatsNewDraftRow } from "@/lib/whatsNew/testing/drafts";
import { WHATS_NEW_WORDS as W } from "@/lib/whatsNew/words";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

const { WhatsNewCard } = await import("./WhatsNewCard");

// The What's new card: Approve never approves a section written without a person's ticks (Work task 54).

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pull = whatsNewDraftRow().pulls[0]!;
const DRAFT = whatsNewDraftRow({
  pulls: [pull, { ...pull, key: "acme-example/app#2", number: 2, title: "fix: totals", url: "https://github.com/acme-example/app/pull/2", kind: "fix", written: false }],
});

let container: HTMLDivElement;
let root: Root;
let posts: Array<{ url: string; body: unknown }>;
/** Lets the draft being written finish, with this draft. */
let finish: (next: WhatsNewDraft) => void;

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === text) as HTMLButtonElement;
const tick = (title: string) => container.querySelector<HTMLInputElement>(`input[aria-label="${W.tickLabel(title)}"]`)!;
const kind = () => container.querySelectorAll("select")[1] as HTMLSelectElement;
const press = (el: HTMLElement) => act(async () => el.click());
const pick = (value: string) =>
  act(async () => {
    kind().value = value;
    kind().dispatchEvent(new Event("change", { bubbles: true }));
  });

beforeEach(async () => {
  posts = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      if (init.method !== "POST") return new Response(JSON.stringify({ latest: DRAFT }), { status: 200 });
      posts.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
      const draft = await new Promise<WhatsNewDraft>((r) => (finish = r));
      return new Response(JSON.stringify({ draft }), { status: 201 });
    }),
  );
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(WhatsNewCard, { connectionId: "pcn_app", productName: "Acme", workspaceId: "ws_1", hubs: [], canEdit: true })));
  await flush();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("Approve on the What's new card", () => {
  it("waits while a tick or a kind isn't used yet, says why, and is ready once it is put back", async () => {
    expect(button(W.approve).disabled).toBe(false);
    expect(container.textContent).not.toContain(W.approveWaits);
    for (const [change, back] of [
      [() => press(tick("feat: CSV export")), () => press(tick("feat: CSV export"))],
      [() => pick("improvement"), () => pick("fix")],
    ]) {
      await change!();
      expect(button(W.approve).disabled).toBe(true);
      const why = document.getElementById(button(W.approve).getAttribute("aria-describedby")!);
      expect(why?.textContent).toBe(W.approveWaits);
      await back!();
      expect(button(W.approve).disabled).toBe(false);
      expect(container.textContent).not.toContain(W.approveWaits);
    }
  });

  it("holds the ticks, the kinds and Edit while a draft is being written, so none is lost, and is ready with the new draft", async () => {
    await press(tick("fix: totals"));
    await press(button(W.draftAgain));
    expect(posts).toEqual([{ url: "/api/admin/connections/pcn_app/whats-new", body: { from: "wnd_1", ticks: { "acme-example/app#2": "in" }, kinds: {} } }]);
    const held = [tick("feat: CSV export"), tick("fix: totals"), kind(), button(W.edit), button(W.approve)];
    expect(held.map((el) => el.disabled)).toEqual([true, true, true, true, true]);
    // What the draft being written uses stays on screen.
    expect(tick("fix: totals").checked).toBe(true);
    await act(async () => finish({ ...DRAFT, id: "wnd_2", pulls: DRAFT.pulls.map((p) => ({ ...p, written: true, ticked: p.number === 2 ? "in" : null })) }));
    await flush();
    expect([tick("fix: totals"), kind(), button(W.edit), button(W.approve)].map((el) => el.disabled)).toEqual([false, false, false, false]);
    expect(tick("fix: totals").checked).toBe(true);
  });

  it("still waits while lines are being edited, and with nothing to approve", async () => {
    await press(button(W.edit));
    expect(button(W.approve).disabled).toBe(true);
    await press(button(W.cancel));
    expect(button(W.approve).disabled).toBe(false);
    await press(button(W.draftAgain));
    await act(async () => finish({ ...DRAFT, id: "wnd_2", lines: [], markdown: "" }));
    await flush();
    expect(button(W.approve).disabled).toBe(true);
  });
});

describe("why a pull request is in or out on the What's new card", () => {
  it("says when what was learned from their ticks chose, with what the pull request does", async () => {
    await press(button(W.draftAgain));
    const [csv, totals] = DRAFT.pulls;
    const pulls = [
      { ...csv!, written: false, reason: "learned_out" },
      { ...totals!, written: true, reason: "learned_in", why: "Totals add up again." },
      { ...csv!, key: "acme-example/app#3", number: 3, title: "feat: gift wrapping", reason: "group_off", why: "Wraps gifts.", written: false },
    ];
    await act(async () => finish({ ...DRAFT, id: "wnd_2", pulls }));
    await flush();
    const row = (title: string) => tick(title).closest("li")!.textContent;
    expect(row("feat: CSV export")).toContain(`${W.reasons.learned_out}A new download.`);
    expect(row("fix: totals")).toContain(`${W.reasons.learned_in}Totals add up again.`);
    // Every other reason stands alone, as before.
    expect(row("feat: gift wrapping")).toContain(W.reasons.group_off);
    expect(row("feat: gift wrapping")).not.toContain("Wraps gifts.");
  });
});
