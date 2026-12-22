import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { roomView, type RoomFileCheck, type RoomDoc } from "@/lib/raise/room/types";
import { ROOM_DRIVE_WORDS as DW, ROOM_MESSAGES, agoWords, fileKind } from "@/lib/raise/room/words";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { RoomView, afterAnswer, pickLabel, capLinesByItem, loadCapLines } = await import("./RoomView");

// The Room tab with Pick from Drive: what an admin and a member see under an item with a picked
// file, and the Pick from Drive buttons. Made-up brand, people and files.

const NOW = "2026-12-14T12:00:00.000Z";
const HOUR = 3_600_000;
const at = (hoursAgo: number) => new Date(Date.parse(NOW) - hoursAgo * HOUR).toISOString();

function roomWith(check: Partial<RoomFileCheck> = {}): Pick<RoomDoc, "kit" | "items" | "custom" | "updatedAt"> {
  return {
    kit: "investor",
    custom: [],
    updatedAt: at(48),
    items: {
      s_cap_table: {
        status: "ready",
        link: "https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUv/edit",
        where: "google_drive",
        at: at(48),
        by: "usr_admin",
        file: {
          connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa",
          fileId: "1AbCdEfGhIjKlMnOpQrStUv",
          name: "Seed deck v7",
          mimeType: "application/vnd.google-apps.presentation",
          modifiedTime: at(50),
          check: { at: at(3), state: "ok", anyone: "link", ...check },
        },
      },
    },
  };
}

const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const draw = (opts: { check?: Partial<RoomFileCheck>; isAdmin?: boolean; mine?: { id: string; label: string }[]; drive?: boolean } = {}) => {
  const html = renderToStaticMarkup(
    createElement(RoomView, {
      initial: roomView(roomWith(opts.check), undefined, { files: opts.drive !== false }),
      granted: true,
      isAdmin: opts.isAdmin ?? true,
      drive: opts.drive === false ? undefined : { mine: opts.mine ?? [{ id: "dcn_aaaaaaaaaaaaaaaaaaaa", label: "alex@example.com" }], now: NOW },
    }),
  );
  return { html, text: textOf(html) };
};

describe("the Room tab with Pick from Drive", () => {
  it("shows the file's name, kind and edit date, when it was checked, and its warning", () => {
    const { text, html } = draw();
    expect(text).toContain("Seed deck v7 (Google Slides), edited 2 days ago");
    expect(text).toContain("Checked 3 hours ago.");
    expect(text).toContain(DW.checkAgain);
    expect(text).toContain(DW.link);
    expect(text).toContain(DW.pick);
    // Never the file's ids.
    expect(html).not.toContain("dcn_aaaaaaaaaaaaaaaaaaaa\"");
  });

  it("gives a member the lines but no Check again or Pick from Drive", () => {
    const { text } = draw({ isAdmin: false, mine: [] });
    expect(text).toContain("Seed deck v7 (Google Slides)");
    expect(text).toContain(DW.link);
    expect(text).not.toContain(DW.checkAgain);
    expect(text).not.toContain(DW.pick);
    expect(text).not.toContain(DW.connectOwnLead);
  });

  it("tells an admin with no Drive connection of their own where to connect one", () => {
    const { text, html } = draw({ mine: [] });
    expect(text).not.toContain(DW.pick);
    expect(text).toContain(`${DW.connectOwnLead} ${DW.connectOwnPage} .`);
    expect(html).toContain('href="/admin/account/connections/browse"');
  });

  it("names the account on each button only when there is more than one", () => {
    expect(pickLabel([{ label: "alex@example.com" }], "alex@example.com")).toBe("Pick from Drive");
    const { text } = draw({ mine: [{ id: "dcn_aaaaaaaaaaaaaaaaaaaa", label: "alex@example.com" }, { id: "dcn_bbbbbbbbbbbbbbbbbbbb", label: "alex@work.example.com" }] });
    expect(text).toContain("Pick from Drive (alex@example.com)");
    expect(text).toContain("Pick from Drive (alex@work.example.com)");
  });

  it("says what each check found", () => {
    const line = (check: Partial<RoomFileCheck>) => draw({ check }).text;
    expect(line({ anyone: "public" })).toContain(DW.public);
    expect(line({ anyone: "domain" })).toContain(DW.domain);
    expect(line({ anyone: "people" })).toContain(DW.people);
    expect(line({ state: "trashed" })).toContain(DW.trashed);
    expect(line({ state: "gone" })).toContain(DW.gone);
    expect(line({ state: "no_access" })).toContain(DW.noAccess);
    // Unknown: no line about who can open it.
    const unknown = line({ anyone: "unknown" });
    for (const w of [DW.public, DW.link, DW.domain, DW.people]) expect(unknown).not.toContain(w);
  });

  it("never says Checked when the connection couldn't be used", () => {
    for (const [state, words] of [
      ["paused", DW.paused],
      ["disconnected", DW.disconnected],
      ["signin_ended", DW.signinEnded],
    ] as const) {
      const { text } = draw({ check: { state } });
      expect(text).toContain(words);
      expect(text).not.toContain("Checked ");
    }
  });

  it("is the room as before with Drive off", () => {
    const { text } = draw({ drive: false });
    expect(text).not.toContain("Seed deck v7");
    expect(text).not.toContain(DW.pick);
    expect(text).not.toContain(DW.checkAgain);
  });
});

describe("the file line's words", () => {
  it("says how long ago, and what kind of file", () => {
    const now = Date.parse(NOW);
    expect(agoWords(at(0), now)).toBe("just now");
    expect(agoWords(at(0.5), now)).toBe("30 minutes ago");
    expect(agoWords(at(1), now)).toBe("1 hour ago");
    expect(agoWords(at(30), now)).toBe("yesterday");
    expect(agoWords(at(24 * 5), now)).toBe("5 days ago");
    expect(agoWords(at(24 * 40), now)).toBe("on 4 Nov");
    expect(agoWords(null, now)).toBe("");
    expect(fileKind("application/pdf")).toBe("PDF");
    expect(fileKind("image/png")).toBe("Image");
    expect(fileKind("application/x-made-up")).toBe("File");
  });
});

describe("an answer to a change on the Room tab", () => {
  it("shows the room a refusal comes with, and still the refusal's message under its item", () => {
    const room = roomView(roomWith(), undefined, { files: true });
    // A Check again that couldn't finish: the room with its try, and why.
    expect(afterAnswer({ ok: false, room, error: "views_later" }, "s_cap_table")).toEqual({ room, error: { text: ROOM_MESSAGES.views_later, itemId: "s_cap_table" } });
    // A suggestion set aside as stale: the room as it is now, and why.
    expect(afterAnswer({ ok: false, room, error: "suggestion_stale" }, "s_cap_table")).toEqual({ room, error: { text: ROOM_MESSAGES.suggestion_stale, itemId: "s_cap_table" } });
    // A refusal with no room keeps what the tab shows.
    expect(afterAnswer({ ok: false, error: "room_unreadable" }, null)).toEqual({ room: null, error: { text: ROOM_MESSAGES.room_unreadable, itemId: null } });
    expect(afterAnswer({ ok: true, room }, "s_cap_table")).toEqual({ room, error: null });
  });
});

describe("the cap table's lines on the Room tab", () => {
  it("sit under the starter item each names", () => {
    expect(capLinesByItem({ cap_table: "From Ledgerly: 10,000,000 fully diluted.", option_pool: "From Ledgerly: 1,000,000 reserved." })).toEqual({
      s_cap_table: "From Ledgerly: 10,000,000 fully diluted.",
      s_option_pool: "From Ledgerly: 1,000,000 reserved.",
    });
  });

  it("are asked for from the cap table route after the tab opens, none while it is off, and a line when the ask fails", async () => {
    const answer = (status: number, body: unknown) => vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
    const ok = answer(200, { state: "read", lines: { earlier_rounds: "From Ledgerly: Priced round, 3 Mar 2026, $2,000,000 raised." } });
    expect(await loadCapLines(ok as unknown as typeof fetch)).toEqual({ s_earlier_rounds: "From Ledgerly: Priced round, 3 Mar 2026, $2,000,000 raised." });
    expect(ok.mock.calls[0]![0]).toBe("/api/admin/raise/room/cap-table");
    expect(await loadCapLines(answer(403, { error: "not_included" }) as unknown as typeof fetch)).toEqual({});
    expect(await loadCapLines(answer(404, { error: "not_found" }) as unknown as typeof fetch)).toEqual({});
    expect(await loadCapLines(answer(200, { state: "off" }) as unknown as typeof fetch)).toEqual({});
    // Round 7 security: the Room is never silent when the ask fails.
    const lost = { s_cap_table: "Your cap table couldn't be read just now. Open the Room tab again later." };
    expect(await loadCapLines((async () => Promise.reject(new Error("offline"))) as unknown as typeof fetch)).toEqual(lost);
    expect(await loadCapLines(answer(500, { error: "internal" }) as unknown as typeof fetch)).toEqual(lost);
    expect(await loadCapLines((async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch)).toEqual(lost);
  });
});
