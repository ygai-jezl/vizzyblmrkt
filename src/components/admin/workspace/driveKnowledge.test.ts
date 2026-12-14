import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IngestionTicket } from "@/lib/types/ingestionTicket";
import { KNOWLEDGE_DRIVE_MESSAGES, KNOWLEDGE_DRIVE_WORDS as DW, type KnowledgeDriveView } from "@/lib/knowledge/driveSource";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { SourceCard } = await import("./SourceCard");
const { IngestBar } = await import("./IngestBar");

// Google Drive files in a programme's Knowledge: the Google Drive choice, and what a Drive source's
// card says to an admin and a member. Made-up brand, people and files.

const NOW = "2026-12-14T12:00:00.000Z";
const HOUR = 3_600_000;
const at = (hoursAgo: number) => new Date(Date.parse(NOW) - hoursAgo * HOUR).toISOString();
const CONN = "dcn_aaaaaaaaaaaaaaaaaaaa";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => vi.useRealTimers());

function driveTicket(over: Partial<IngestionTicket> = {}): IngestionTicket {
  return {
    id: "ing_drive",
    tenantId: "ten_example",
    ownerKind: "workspace",
    ownerId: "ws_example",
    source: "google_drive",
    sourceUri: "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUv",
    tags: [],
    status: "done",
    pagesProcessed: 1,
    chunksWritten: 4,
    attempts: 1,
    createdAt: at(30),
    startedAt: at(3),
    finishedAt: at(3),
    driveFile: { connectionId: CONN, fileId: "1AbCdEfGhIjKlMnOpQrStUv", name: "Pricing notes", mimeType: "application/vnd.google-apps.document", modifiedTime: at(40) },
    ...over,
  } as IngestionTicket;
}

const view = (over: Partial<KnowledgeDriveView> = {}): KnowledgeDriveView => ({ mine: [{ id: CONN, label: "alex@example.com" }], live: [CONN], admin: true, ...over });
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const card = (source: IngestionTicket, drive?: KnowledgeDriveView) =>
  textOf(renderToStaticMarkup(createElement(SourceCard, { source, workspaceId: "ws_example", onChanged: () => {}, onBrowse: () => {}, drive })));

describe("a Google Drive source's card", () => {
  it("shows the file's name, when it was read, and Refresh for an admin, never Re-ingest", () => {
    const text = card(driveTicket(), view());
    expect(text).toContain(DW.label);
    expect(text).toContain("Pricing notes");
    expect(text).toContain("4 chunks");
    expect(text).toContain(DW.read("3 hours ago"));
    expect(text).toContain(DW.refresh);
    expect(text).not.toContain("Re-ingest");
    expect(text).not.toContain(DW.disconnected);
  });

  it("gives a member no Refresh", () => {
    const text = card(driveTicket(), view({ admin: false, mine: [] }));
    expect(text).toContain("Pricing notes");
    expect(text).not.toContain(DW.refresh);
    expect(text).not.toContain("Re-ingest");
  });

  it("says so when the Google account it came from is disconnected, and keeps its text", () => {
    const html = renderToStaticMarkup(createElement(SourceCard, { source: driveTicket(), workspaceId: "ws_example", onChanged: () => {}, onBrowse: () => {}, drive: view({ live: [] }) }));
    expect(textOf(html)).toContain(DW.disconnected);
    expect(textOf(html)).toContain("4 chunks");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Refresh<\/button>/);
  });

  it("counts a read still running after 15 minutes as failed", () => {
    const text = card(driveTicket({ status: "running", startedAt: at(1), finishedAt: null }), view());
    expect(text).toContain("failed");
    expect(text).toContain(DW.stale);
  });

  it("is reading while a read is under 15 minutes old", () => {
    const html = renderToStaticMarkup(
      createElement(SourceCard, { source: driveTicket({ status: "embedding", startedAt: new Date(Date.parse(NOW) - 60_000).toISOString(), finishedAt: null }), workspaceId: "ws_example", onChanged: () => {}, onBrowse: () => {}, drive: view() }),
    );
    expect(textOf(html)).toContain("embedding…");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Refresh<\/button>/);
  });

  it("says why a read failed in its own words", () => {
    const text = card(driveTicket({ status: "failed", lastError: "drive_store_failed" }), view());
    expect(text).toContain(KNOWLEDGE_DRIVE_MESSAGES.drive_store_failed);
    expect(text).not.toContain("drive_store_failed");
  });

  it("with Google Drive off, still shows the file's text but offers neither Refresh nor Re-ingest", () => {
    const text = card(driveTicket());
    expect(text).toContain("Pricing notes");
    expect(text).not.toContain(DW.refresh);
    expect(text).not.toContain("Re-ingest");
  });

  it("leaves a website source as it was", () => {
    const text = card(driveTicket({ source: "website", sourceUri: "https://docs.example.com/guide", driveFile: undefined }), view());
    expect(text).toContain("docs.example.com/guide");
    expect(text).toContain("Re-ingest");
    expect(text).not.toContain(DW.refresh);
  });
});

describe("the Google Drive choice", () => {
  const bar = (drive?: KnowledgeDriveView) => renderToStaticMarkup(createElement(IngestBar, { workspaceId: "ws_example", onIngested: () => {}, drive }));

  it("is there only with Google Drive on", () => {
    expect(bar(view())).toContain(`<option value="google_drive">${DW.tab}</option>`);
    expect(bar()).not.toContain("google_drive");
  });
});
