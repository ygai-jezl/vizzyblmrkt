import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { BuiltCard, BuiltHosting } from "@/lib/sites/built/card";
import { BUILT_CARD_WORDS as W, BUILT_ERRORS, builtLine, CHECKS_OLD_WORDS, checksCount } from "@/lib/sites/built/words";

// Page from your editor: nothing saved yet, a draft with its checks, what it says when it can't tell,
// and what an admin and a member may press once the brand can publish.

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const { BuiltPageCard } = await import("./BuiltPageCard");

const check = (code: string, result: string, message: string) => ({ code, result, message }) as never;
const passed = check("title", "passed", "The page has a title.");
const advice = check("picture_description", "advice", "These pictures have no description.");
const unchecked = check("contrast", "unchecked", "YouGrow can't tell whether the text is easy to read.");
const stops = check("own_form", "stops", "The page asks for people's details itself.");
const draft = (checks: never[]): BuiltCard["draft"] => ({ id: "bp_a", files: 14, bytes: 1_100_000, savedAt: "2026-06-01T10:00:00.000Z", editor: "Claude Code", checks });
const hosting = (more: Partial<BuiltHosting> = {}): BuiltHosting => ({
  open: true,
  host: "pages.example.com",
  address: { name: "fernhill", origin: "https://fernhill.pages.example.com" },
  suggested: "",
  url: "https://fernhill.pages.example.com/spring/",
  live: null,
  draftIsLive: false,
  behind: false,
  takenDown: false,
  preview: null,
  versions: [],
  exploring: false,
  ...more,
});
const live: Partial<BuiltHosting> = {
  live: { number: 3, since: "2026-06-01T10:00:00.000Z" },
  versions: [3, 2, 1].map((number) => ({ number, files: 2, bytes: 1000, publishedAt: "2026-06-01T10:00:00.000Z", restoredFrom: null, editor: null })),
};
const esc = (t: string) => t.replace(/'/g, "&#x27;");
const props = (card: BuiltCard, more: Record<string, unknown> = {}) => ({ campaignId: "spring", one: "idea", name: "Rare plant box", card, canEdit: true, help: "/help/build-in-your-editor#save", publishHelp: "/help/publish-a-built-page", ...more });
const html = (card: BuiltCard, help: string | null = "/help/build-in-your-editor#save") => renderToStaticMarkup(createElement(BuiltPageCard, props(card, { help })));
const withHosting = (h: Partial<BuiltHosting>, more: Record<string, unknown> = {}, checks = [passed]) => renderToStaticMarkup(createElement(BuiltPageCard, props({ draft: draft(checks as never[]), problem: null, hosting: hosting(h) }, more)));
/** The buttons drawn, each with whether it can be pressed. */
const buttons = (out: string) => Object.fromEntries([...out.matchAll(/<button([^>]*)>([^<]+)/g)].map(([, attrs, words]) => [words, !/ disabled=/.test(attrs!)]));

describe("BuiltPageCard", () => {
  it("gives the line to ask the editor with while nothing is saved", () => {
    const out = html({ draft: null, problem: null, hosting: null });
    expect(out).toContain(W.none);
    expect(out).toContain("Save the page for my YouGrow idea “Rare plant box” to YouGrow");
    expect(out).toContain(esc("Build this idea's page in your own editor"));
    expect(out).toContain('href="/help/build-in-your-editor#save"');
    expect(out).not.toContain(`>${W.draft}<`);
    expect(html({ draft: null, problem: null, hosting: null }, null)).not.toContain("/help/");
  });

  it("says where the draft came from, its size and how the checks came out, with what passed behind See all", () => {
    const out = html({ draft: draft([advice, unchecked, passed] as never[]), problem: null, hosting: null });
    expect(out).toContain("Saved from Claude Code · 14 files · 1.1 MB");
    expect(out).toContain(W.clear);
    expect(out).toContain(esc("1 passed, 1 to look at, 1 we couldn't check."));
    for (const shown of [">Advice<", ">Not checked<", ">See all<"]) expect(out).toContain(shown);
    expect(out).not.toContain("The page has a title.");
    expect(out).not.toContain(W.stops);
    expect(out).not.toContain(W.askLabel);
  });

  it("says what stops it, and gives the line to have the editor fix it", () => {
    const out = html({ draft: draft([stops, passed] as never[]), problem: null, hosting: null });
    expect(out).toContain(W.stops);
    expect(out).toContain(">Stops Publish<");
    expect(out).toContain("1 to fix, 1 passed.");
    expect(out).toContain("Check the page for my YouGrow idea “Rare plant box”, fix what stops it, then save it again");
  });

  it("never says nothing is saved when it couldn't read the draft, and says when checks may be old", () => {
    const unread = html({ draft: null, problem: W.unreadable, hosting: null });
    expect(unread).toContain(esc(W.unreadable));
    expect(unread).not.toContain(W.none);
    expect(unread).not.toContain(W.askLabel);
    expect(html({ draft: draft([passed] as never[]), problem: CHECKS_OLD_WORDS.files_gone, hosting: null })).toContain(esc(CHECKS_OLD_WORDS.files_gone));
  });

  it("has nothing to publish with in a copy that has nowhere to publish to", () => {
    expect(html({ draft: draft([passed] as never[]), problem: null, hosting: null })).not.toMatch(/<button[^>]*>(Publish|Preview|Take offline)/);
  });

  it("offers a first address, and Publish waits for it while Preview doesn't", () => {
    const out = withHosting({ address: null, url: null, suggested: "fernhill-plants" });
    expect(out).toContain('value="fernhill-plants"');
    expect(out).toContain(".pages.example.com");
    expect(out).toContain(esc(W.addressKept));
    expect(out).toContain(esc(BUILT_ERRORS.no_address));
    expect(buttons(out)).toMatchObject({ [W.publish]: false, [W.preview]: true, [W.addressSave]: true });
  });

  it("lets an admin publish, preview and change the address of a draft nothing stops", () => {
    const out = withHosting({});
    expect(buttons(out)).toMatchObject({ [W.publish]: true, [W.preview]: true, [W.addressChange]: true });
    expect(out).not.toContain(`>${W.offline}<`);
    expect(out).toContain(`>${W.draft}<`);
    expect(out).toContain('href="/help/publish-a-built-page"');
    expect(out).toContain(esc(builtLine(W.introOpen, { one: "idea" })));
  });

  it("keeps Publish off while a check stops it, and Preview too when the page isn't safe to show", () => {
    expect(buttons(withHosting({}, {}, [stops]))).toMatchObject({ [W.publish]: false, [W.preview]: false });
    expect(buttons(withHosting({}, {}, [check("title", "stops", "The page has no title.")]))).toMatchObject({ [W.publish]: false, [W.preview]: true });
  });

  it("says what's live, links to it, and offers Take offline and the versions", () => {
    const out = withHosting(live);
    expect(out).toContain(">Live version 3<");
    expect(out).toContain(`>${W.draftWaits}<`);
    expect(out).toContain('href="https://fernhill.pages.example.com/spring/"');
    expect(buttons(out)).toMatchObject({ [W.publish]: true, [W.offline]: true, "Versions (3)": true });
    const same = withHosting({ ...live, draftIsLive: true });
    expect(same).toContain(esc(W.draftIsLive));
    expect(same).not.toContain(`>${W.draftWaits}<`);
    expect(buttons(same)[W.publish]).toBe(false);
  });

  it("shows an open preview with its link and Close, and says when it's of an earlier draft", () => {
    const preview = { url: "https://preview-abc.pages.example.com/spring/", expiresAt: "2026-06-02T10:00:00.000Z", ofDraft: true };
    const out = withHosting({ preview });
    expect(out).toContain(preview.url);
    expect(buttons(out)).toMatchObject({ [W.previewClose]: true });
    expect(buttons(out)).not.toHaveProperty(W.preview);
    const old = withHosting({ preview: { ...preview, ofDraft: false } });
    expect(old).toContain(esc(W.previewOld));
    expect(buttons(old)[W.preview]).toBe(true);
  });

  it("says when the address hasn't caught up, with Try again", () => {
    const out = withHosting({ ...live, behind: true });
    expect(out).toContain(esc(BUILT_ERRORS.behind));
    expect(buttons(out)[W.tryAgain]).toBe(true);
  });

  it("never calls a page live once it's taken down, and leaves only Take offline to press", () => {
    const out = withHosting({ ...live, takenDown: true });
    expect(out).toContain(esc(BUILT_ERRORS.taken_down));
    expect(out).not.toContain("Live version");
    expect(out).not.toContain('href="https://fernhill.pages.example.com/spring/"');
    expect(buttons(out)).toMatchObject({ [W.publish]: false, [W.preview]: false });
    expect(buttons(out)[W.offline]).toBe(true);
    expect(buttons(withHosting({ takenDown: true }))).not.toHaveProperty(W.offline);
  });

  it("leaves a brand that may no longer publish only Take offline", () => {
    const out = withHosting({ ...live, open: false });
    expect(out).toContain(esc(W.closed));
    expect(buttons(out)[W.offline]).toBe(true);
    for (const gone of [W.publish, W.preview, W.addressChange]) expect(buttons(out)).not.toHaveProperty(gone);
  });

  it("shows a member all of it and nothing to press but See all and Versions", () => {
    const preview = { url: "https://preview-abc.pages.example.com/spring/", expiresAt: "2026-06-02T10:00:00.000Z", ofDraft: true };
    const out = withHosting({ ...live, preview, behind: true }, { canEdit: false });
    expect(out).toContain(">Live version 3<");
    expect(out).toContain(preview.url);
    expect(out).toContain(esc(W.memberNote));
    expect(Object.keys(buttons(out)).sort()).toEqual([W.seeAll, "Versions (3)"].sort());
    expect(withHosting({ address: null, url: null }, { canEdit: false })).toContain(esc(W.addressMember));
  });

  it("counts nothing as nothing", () => {
    expect(checksCount([])).toBe("");
  });
});
