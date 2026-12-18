// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_LOOK_KEYS, type PageLookKey } from "@/lib/looks/keys";
import { KITS } from "@/lib/looks/testing/kits";
import { pageTokens, type PageTokens } from "@/lib/looks/tokens";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import type { PageDraft } from "@/lib/sites/blocks/schema";
import type { SitePageVersionView, SitePageView as View } from "@/lib/sites/pages/admin";
import { SITE_EDITOR_WORDS as W, SITE_PAGE_WORDS, sitePageLine } from "@/lib/sites/words";
import { SitePageView } from "@/components/admin/sites/SitePageView";
import { sitePageError } from "@/components/admin/sites/SitePageCard";
import { versionShortDay } from "@/components/admin/sites/VersionsTab";
import { setField } from "./draftEdits";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

// View a version (SITES_FULL_EDITOR_ENABLED) in a real DOM: the version drawn read only with the
// line that says which, Restore from there (saying first when a picture in it is gone), and Back
// to your draft with the draft as it was.

const kit = KITS[0]![1];
const tokens = Object.fromEntries(PAGE_LOOK_KEYS.map((k) => [k, pageTokens(kit, k)!])) as Record<PageLookKey, PageTokens>;
const idea = { waitlistName: "Plants that tell you when they're thirsty", productName: "Fernhill Sensor", hideCounts: false, configurationStyleJson: {} };
const draft: PageDraft = setField(firstDraft(idea, { tenantName: "Fernhill Plants", look: { key: "paper" } }, "en"), "hero", "heading", "The draft's heading");
const old: PageDraft = setField(draft, "hero", "heading", "Version one's heading");
const API = "/api/admin/campaigns/c1/site-page";
const PUBLISHED = "2026-12-10T09:00:00.000Z";
const versions = [
  { number: 2, publishedAt: "2026-12-12T09:00:00.000Z", publishedBy: null, restoredFrom: null, draftedByVizzy: false },
  { number: 1, publishedAt: PUBLISHED, publishedBy: null, restoredFrom: null, draftedByVizzy: false },
];
const initial: View = { campaignId: "c1", look: "paper", draft, checks: [], draftChanged: false, updatedAt: "2026-12-12T09:00:00.000Z", liveVersion: 2, liveSince: "2026-12-12T09:00:00.000Z", versions, exploring: false, takenDown: false };
const versionOne: SitePageVersionView = { number: 1, publishedAt: PUBLISHED, restoredFrom: null, draftedByVizzy: false, draft: old, pictures: {}, gonePictures: 1 };

type Call = { url: string; method: string; body: unknown };
let calls: Call[];
let root: Root;
let host: HTMLDivElement;

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text) ?? null;
const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
};
const click = async (el: HTMLElement | null) => {
  expect(el).not.toBeNull();
  await act(async () => el!.click());
  await settle();
};

function routes(version: SitePageVersionView | null = versionOne) {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body });
      if (method === "GET" && url === `${API}/versions/1`) return version ? json({ version }) : json({ error: "version_not_found" }, 404);
      if (method === "GET" && url === `${API}/versions/2`) return json({ version: { ...versionOne, number: 2, publishedAt: versions[0]!.publishedAt, draft, gonePictures: 0 } });
      if (method === "POST" && url === `${API}/restore`) {
        const page: View = { ...initial, draft: old, liveVersion: 3, updatedAt: "2026-12-18T09:00:00.000Z", versions: [{ ...versions[0]!, number: 3, restoredFrom: 1 }, ...versions] };
        return json({ page, version: 3 });
      }
      return json({ error: "offline" }, 503);
    }),
  );
}

async function render(over: { canEdit?: boolean; startEditing?: boolean } = {}) {
  await act(async () => {
    root.render(
      createElement(SitePageView, {
        initial,
        parts: { tokens, locale: "en", dir: "ltr", brandName: "Fernhill Plants", words: {}, count: "12", notes: [], form: null, status: null, leaderboard: null, footer: { privacyUrl: "https://fernhill.example/privacy", privacyLabel: "Privacy policy", reportHref: null, madeWithHref: null } },
        one: "idea",
        canEdit: over.canEdit ?? true,
        address: "https://fernhill.example/p",
        previewUrl: "https://fernhill.example/preview",
        startEditing: over.startEditing ?? true,
        full: true,
      }),
    );
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = () => {};
  calls = [];
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("versionShortDay", () => {
  it("says the day and month, and the year only when it isn't this year", () => {
    const now = Date.parse("2026-12-18T12:00:00Z");
    expect(versionShortDay(PUBLISHED, now)).toBe("10 Dec");
    expect(versionShortDay("2025-03-02T09:00:00Z", now)).toBe("2 Mar 2025");
  });
});

describe("View a version", () => {
  it("draws the version read only in place of the editor, with the line that says which and the keyboard on it", async () => {
    routes();
    await render();
    expect($('[data-yge-fields="hero"]')).not.toBeNull();
    const view = $('[data-yge-view="1"]')!;
    expect(view.textContent).toBe(W.view);
    expect(view.getAttribute("aria-label")).toBe(W.viewLabel(1));
    // Every version can be looked at, the live one too.
    expect($('[data-yge-view="2"]')).not.toBeNull();
    await click(view);

    expect(calls.at(-1)).toMatchObject({ method: "GET", url: `${API}/versions/1` });
    const shown = $('[data-yge-viewing="1"]')!;
    const line = W.viewingLine(1, versionShortDay(PUBLISHED), true);
    expect(line).toContain("Nothing changes until you restore it.");
    expect(document.activeElement?.textContent).toBe(line);
    expect(shown.textContent).toContain("Version one's heading");
    expect(shown.textContent).not.toContain("The draft's heading");
    // Nothing in it can be changed: no editor, no panel, and Publish waits.
    expect($("[contenteditable]")).toBeNull();
    expect($('[data-yge-fields="hero"]')).toBeNull();
    expect((button(SITE_PAGE_WORDS.publish) as HTMLButtonElement).disabled).toBe(true);
  });

  it("closes an open Publish and the picture picker, so nothing waits behind the version", async () => {
    routes();
    await render();
    await click(button(SITE_PAGE_WORDS.publish));
    const publishTitle = sitePageLine(SITE_PAGE_WORDS.publishTitle, { n: 3 });
    expect(host.textContent).toContain(publishTitle);
    await click($('[data-yge-choose="hero"]'));
    expect($("[data-yge-picker]")).not.toBeNull();
    await click($('[data-yge-view="1"]'));
    expect(host.textContent).not.toContain(publishTitle);
    expect($("[data-yge-picker]")).toBeNull();
    await click(button(W.backToDraft));
    expect($("[data-yge-picker]")).toBeNull();
    expect(host.textContent).not.toContain(publishTitle);
  });

  it("goes Back to the draft as it was, with the keyboard back on View", async () => {
    routes();
    await render();
    await click($('[data-yge-view="1"]'));
    await click(button(W.backToDraft));
    expect($("[data-yge-viewing]")).toBeNull();
    expect($('[data-yge-fields="hero"]')).not.toBeNull();
    expect(host.textContent).toContain("The draft's heading");
    expect(host.textContent).not.toContain("Version one's heading");
    expect(document.activeElement).toBe($('[data-yge-view="1"]'));
    expect((button(SITE_PAGE_WORDS.publish) as HTMLButtonElement).disabled).toBe(false);
    // Looking changed nothing: no save, no restore.
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("restores from View, saying first that a picture in it is gone, and the restored words become the draft", async () => {
    routes();
    await render();
    await click($('[data-yge-view="1"]'));
    await click($('[data-yge-viewing="1"] button'));
    const dialog = $('[data-yge-viewing="1"] [data-yge-restore="1"]')!;
    expect(dialog.textContent).toContain(sitePageLine(SITE_PAGE_WORDS.restoreTitle, { n: 1 }));
    const gone = dialog.querySelector("[data-yge-restore-gone]")!;
    expect(gone.textContent).toBe(W.restoreGone(1));
    // It comes before what Restore does.
    expect(gone.compareDocumentPosition(dialog.querySelector("p:not([data-yge-restore-gone])")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Only one restore dialog: not a second under Versions.
    expect(host.querySelectorAll("[data-yge-restore]")).toHaveLength(1);

    await click(dialog.querySelector<HTMLButtonElement>("button"));
    const sent = calls.find((c) => c.method === "POST")!;
    expect(sent.url).toBe(`${API}/restore`);
    expect(JSON.parse(sent.body as string)).toEqual({ version: 1, expectVersion: 2, expectUpdatedAt: initial.updatedAt });
    expect($("[data-yge-viewing]")).toBeNull();
    expect(host.textContent).toContain(sitePageLine(SITE_PAGE_WORDS.restored, { n: 3 }));
    expect($('[data-yge-fields="hero"]')).not.toBeNull();
    expect(host.textContent).toContain("Version one's heading");
    expect(document.activeElement).toBe($('[data-yge-view="1"]'));
  });

  it("says nothing about pictures when none is gone, and has no Restore for the live version", async () => {
    routes({ ...versionOne, gonePictures: 0 });
    await render();
    await click($('[data-yge-view="1"]'));
    await click($('[data-yge-viewing="1"] button'));
    expect($("[data-yge-restore-gone]")).toBeNull();
    expect($('[data-yge-viewing="1"] [data-yge-restore="1"]')).not.toBeNull();
    // Looking at another version closes the dialog and moves the keyboard to its line.
    await click($('[data-yge-view="2"]'));
    expect($("[data-yge-restore]")).toBeNull();
    // The live version can't be restored, so its line doesn't speak of restoring.
    expect(document.activeElement?.textContent).toBe(W.viewingLine(2, versionShortDay(versions[0]!.publishedAt), false));
    expect(document.activeElement?.textContent).not.toContain("restore");
    expect([...host.querySelectorAll('[data-yge-viewing="2"] button')].map((b) => b.textContent)).toEqual([W.backToDraft]);
  });

  it("says from the Versions list too that a picture in the version is gone, before restoring", async () => {
    routes();
    await render();
    const restore = [...host.querySelectorAll("li button")].find((b) => b.textContent === SITE_PAGE_WORDS.restore) as HTMLButtonElement;
    await click(restore);
    expect(calls.some((c) => c.url === `${API}/versions/1`)).toBe(true);
    const dialog = $('[data-yge-restore="1"]')!;
    expect(dialog.querySelector("[data-yge-restore-gone]")?.textContent).toBe(W.restoreGone(1));
  });

  it("opens no restore dialog when View was pressed while the Versions list's Restore was reading", async () => {
    routes();
    const answer = vi.mocked(fetch).getMockImplementation()!;
    let land: () => void = () => {};
    let first = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method ?? "GET", body: init?.body });
        if (url === `${API}/versions/1` && first) {
          first = false;
          await new Promise<void>((r) => (land = r));
        }
        return answer(url, init);
      }),
    );
    await render();
    const restore = [...host.querySelectorAll("li button")].find((b) => b.textContent === SITE_PAGE_WORDS.restore) as HTMLButtonElement;
    await act(async () => restore.click());
    await click($('[data-yge-view="2"]'));
    land();
    await settle();
    expect($('[data-yge-viewing="2"]')).not.toBeNull();
    expect($("[data-yge-restore]")).toBeNull();
  });

  it("lets go of a View still on its way when Publish is pressed", async () => {
    routes();
    const answer = vi.mocked(fetch).getMockImplementation()!;
    const lands: Array<() => void> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes("/versions/")) await new Promise<void>((r) => lands.push(r));
        return answer(url, init);
      }),
    );
    await render();
    await act(async () => $<HTMLButtonElement>('[data-yge-view="1"]')!.click());
    await click(button(SITE_PAGE_WORDS.publish));
    lands.shift()!();
    await settle();
    expect($("[data-yge-viewing]")).toBeNull();
    expect(host.textContent).toContain(sitePageLine(SITE_PAGE_WORDS.publishTitle, { n: 3 }));
  });

  it("lets a member look, with Back but no Restore", async () => {
    routes();
    await render({ canEdit: false, startEditing: false });
    await click($('[data-yge-view="1"]'));
    expect($('[data-yge-viewing="1"]')).not.toBeNull();
    expect([...host.querySelectorAll('[data-yge-viewing="1"] button')].map((b) => b.textContent)).toEqual([W.backToDraft]);
  });

  it("says so when the version can't be opened, and keeps the draft", async () => {
    routes(null);
    await render();
    const view = $('[data-yge-view="1"]')!;
    view.focus();
    await click(view);
    expect($("[data-yge-viewing]")).toBeNull();
    // Said aloud once, as an alert, with the keyboard left on View to try again.
    expect($("[role=alert]")?.textContent).toBe(W.viewFailed);
    expect($("[data-yge-problem]")?.textContent).toBe(W.viewFailed);
    expect(document.activeElement).toBe(view);
    expect($('[data-yge-fields="hero"]')).not.toBeNull();
  });

  it("says a failed restore aloud, with the keyboard on what went wrong once the dialog has gone", async () => {
    routes();
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => (init?.method === "POST" ? new Response(JSON.stringify({ error: "failed" }), { status: 500 }) : answer(url, init))));
    await render();
    await click($('[data-yge-view="1"]'));
    await click($('[data-yge-viewing="1"] button'));
    const confirm = $<HTMLButtonElement>('[data-yge-viewing="1"] [data-yge-restore="1"] button')!;
    confirm.focus();
    await click(confirm);
    const problem = $("[data-yge-problem]")!;
    expect(problem.textContent).toBe(sitePageError("failed", "idea"));
    expect(document.activeElement).toBe(problem);
    // Said once, by the keyboard landing on it: not by the alert line as well.
    expect($("[role=alert]")?.textContent).toBe("");
    // Still looking at the version.
    expect($('[data-yge-viewing="1"]')).not.toBeNull();
  });
});
