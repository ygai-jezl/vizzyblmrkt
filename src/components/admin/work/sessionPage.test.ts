import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SessionPageView } from "@/lib/work/sessions/page";
import { SESSION_COPY, sessionRow, type SessionCan } from "@/lib/work/sessions/view";
import { aNote, aSession } from "@/lib/work/testing/sessions";

// A coding session's own page (K's Work slice, plan screen 9) as it draws, on made up Hearth Bakery:
// Priya, an owner, reads a session of Tom's with three compaction summaries and a progress note.

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/admin/work/sessions" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { SessionPage } = await import("./SessionPage");

const TOM_KEY = `wk_${"tomstudiomac".padEnd(20, "a")}`;
const CAN: SessionCan = { remove: true, close: true, link: true, unlink: true, openTranscript: false, removeNoteText: true };
const session = aSession({ keyId: TOM_KEY, organisationId: "org_ten_hearth", brandId: "ten_hearth", region: "asia", userId: "uid_tom" });
const notes = [
  aNote(session, { n: 1, kind: "compaction", trigger: "auto", text: "Oldest summary: read the checkout route." }),
  aNote(session, { n: 2, kind: "compaction", trigger: "auto", text: "Second summary: added the cut-off." }),
  aNote(session, { n: 3, kind: "progress", text: "Tests pass for the cut-off." }),
  aNote(session, { n: 4, kind: "compaction", trigger: "manual", text: "Newest summary: the shop's time zone." }),
];

function view(can: SessionCan, o: { title?: string | null; titles?: boolean } = {}): SessionPageView {
  const row = sessionRow(
    { session: { ...session, title: o.title ?? null }, keyName: "Studio Mac", notes, tasks: [], can, transcriptLine: "Only Tom, Hearth Bakery's admins and its owners can open this transcript." },
    { me: "uid_priya", names: { uid_tom: "Tom" }, now: new Date("2026-11-26T10:00:00.000Z"), timeZone: "Asia/Singapore", titles: o.titles ?? true, status: true },
  );
  return { id: session.id, row, tasks: [], facts: [], openers: row.transcriptLine, transcript: { kind: "none", line: SESSION_COPY.noTranscript } };
}

const count = (html: string, text: string) => html.split(text.replace(/'/g, "&#x27;")).length - 1;

describe("the session page's notes", () => {
  it("offers Remove this note's text on every note to an admin or owner, the oldest summary included", () => {
    const html = renderToStaticMarkup(createElement(SessionPage, { view: view(CAN) }));
    expect(count(html, SESSION_COPY.removeNoteText)).toBe(4);
    const oldest = html.indexOf("Oldest summary: read the checkout route.");
    expect(oldest).toBeGreaterThan(-1);
    expect(html.indexOf(SESSION_COPY.removeNoteText.replace(/'/g, "&#x27;"), oldest)).toBeGreaterThan(oldest);
  });

  it("offers it to nobody else, and not on a note whose text is gone", () => {
    expect(count(renderToStaticMarkup(createElement(SessionPage, { view: view({ ...CAN, removeNoteText: false }) })), SESSION_COPY.removeNoteText)).toBe(0);
    const removed = view(CAN);
    removed.row.notes = removed.row.notes.map((n, i) => (i === 0 ? { ...n, text: null, removed: "Text removed by Priya on 26 Nov.", canRemoveText: false } : n));
    const html = renderToStaticMarkup(createElement(SessionPage, { view: removed }));
    expect(count(html, SESSION_COPY.removeNoteText)).toBe(3);
    expect(html).toContain("Text removed by Priya on 26 Nov.");
  });
});

describe("the session page's name", () => {
  const h1 = (html: string) => /<h1[^>]*>([^<]*)<\/h1>/.exec(html)?.[1];

  it("is its chat's name, with who ran it under it, while names are on", () => {
    const html = renderToStaticMarkup(createElement(SessionPage, { view: view(CAN, { title: "Order cut-off time" }) }));
    expect(h1(html)).toBe("Order cut-off time");
    expect(html).toContain("<span>Claude Code, with Tom&#x27;s key Studio Mac</span>");
  });

  it("is who ran it with no name, or with names off", () => {
    expect(h1(renderToStaticMarkup(createElement(SessionPage, { view: view(CAN) })))).toBe("Claude Code, with Tom&#x27;s key Studio Mac");
    const off = renderToStaticMarkup(createElement(SessionPage, { view: view(CAN, { title: "Order cut-off time", titles: false }) }));
    expect(h1(off)).toBe("Claude Code, with Tom&#x27;s key Studio Mac");
    expect(off).not.toContain("Order cut-off time");
  });
});

describe("the session page's status", () => {
  it("says what the chat is doing now in place of last active while it is fresh, and last active after", () => {
    const fresh = view(CAN);
    fresh.row = sessionRow(
      { session: { ...session, activity: { status: "needs_you", why: "permission", at: "2026-11-26T09:55:00.000Z" } }, keyName: "Studio Mac", notes, tasks: [], can: CAN, transcriptLine: "" },
      { me: "uid_priya", names: { uid_tom: "Tom" }, now: new Date("2026-11-26T10:00:00.000Z"), timeZone: "Asia/Singapore", titles: true, status: true },
    );
    const html = renderToStaticMarkup(createElement(SessionPage, { view: fresh }));
    expect(html).toContain("<span>Needs Tom: permission</span>");
    expect(html).not.toContain("last active");
    expect(renderToStaticMarkup(createElement(SessionPage, { view: view(CAN) }))).toContain("<span>last active");
  });
});

describe("the session page's lock line", () => {
  const OPENERS = "Only Tom, Hearth Bakery's admins and its owners can open this transcript.";

  it("names who may open a transcript only when there is one, so with none kept it says only that", () => {
    const none: SessionPageView = { ...view(CAN), openers: OPENERS, transcript: { kind: "none", line: SESSION_COPY.noTranscript } };
    const html = renderToStaticMarkup(createElement(SessionPage, { view: none }));
    expect(count(html, OPENERS)).toBe(0);
    expect(count(html, SESSION_COPY.noTranscript)).toBe(1);
  });

  it("names them once on a transcript this reader can't open", () => {
    const closed: SessionPageView = { ...view(CAN), openers: OPENERS, transcript: { kind: "closed", line: OPENERS } };
    const html = renderToStaticMarkup(createElement(SessionPage, { view: closed }));
    expect(count(html, OPENERS)).toBe(1);
    expect(count(html, SESSION_COPY.noTranscript)).toBe(0);
  });
});

describe("what a chat found but didn't do (WORK_SIGNALS_ENABLED)", () => {
  const page = (found: string[] | null | undefined) => {
    const v = view(CAN);
    v.row.notes = v.row.notes.map((n, i) => (i === 0 && found !== undefined ? { ...n, found } : n));
    return renderToStaticMarkup(createElement(SessionPage, { view: v }));
  };

  it("lists the lines, says when nothing was left over, and says when it wasn't collected", () => {
    expect(page(["The export has no tests for images"])).toMatch(/Found, not done.*<li[^>]*>The export has no tests for images/);
    expect(page([])).toContain("Nothing was left over.");
    expect(page(null)).toContain("Not collected. This chat closed without saying, so Work can&#x27;t learn from what it left.");
    expect(page(undefined)).not.toContain("Found, not done");
  });
});
