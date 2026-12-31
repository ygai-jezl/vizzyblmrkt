import { strFromU8, unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHECK_WORDS, EDITOR_WORDS, FILE_WORDS as W } from "@/lib/carousel/words";
import { fileName, makeFiles, pdfOf, picturesOf, saveAs } from "./takeFiles";

const asked = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
beforeEach(() => vi.stubGlobal("fetch", asked));
afterEach(() => {
  vi.unstubAllGlobals();
  asked.mockReset();
});

describe("having a carousel's files made", () => {
  const make = (status: number, body: unknown) => {
    asked.mockResolvedValue(body === undefined ? new Response("<html>", { status }) : Response.json(body, { status }));
    return makeFiles("/api/files", 7);
  };

  it("asks for the version that was saved, and gives its files", async () => {
    expect(await make(200, { pdf: "c.pdf", slides: ["1.png", "2.png"] })).toEqual({ files: { pdf: "c.pdf", slides: ["1.png", "2.png"] } });
    const [url, init] = asked.mock.calls[0]!;
    expect([url, init!.method, init!.body]).toEqual(["/api/files", "POST", `{"version":7}`]);
  });

  it("says in words why it can't", async () => {
    expect(await make(429, { error: "busy" })).toEqual({ say: W.busy });
    expect(await make(409, { error: "font_too_detailed" })).toEqual({ say: EDITOR_WORDS.font });
    expect(await make(409, { error: "no_slides" })).toEqual({ say: W.noSlides });
    expect(await make(409, { error: "pictures_gone", slides: [2, 5] })).toEqual({ say: W.picturesGone([2, 5]) });
    expect(await make(409, { error: "unfinished", name: false, slides: [3] })).toEqual({ say: CHECK_WORDS.slides([3]) });
    expect(await make(409, { error: "unfinished", name: true, slides: [] })).toEqual({ say: CHECK_WORDS.name });
    expect(await make(502, { error: "not_kept" })).toEqual({ say: W.failed });
    expect(await make(504, undefined)).toEqual({ say: W.failed });
    asked.mockRejectedValue(new TypeError("offline"));
    expect(await makeFiles("/api/files", 7)).toEqual({ say: W.failed });
  });

  it("gives back what somebody else saved meanwhile", async () => {
    const theirs = { version: 9, title: "Theirs", slides: [] };
    expect(await make(409, { error: "changed", carousel: theirs })).toEqual({ say: EDITOR_WORDS.changed, theirs });
    expect(await make(409, { error: "changed", carousel: null })).toEqual({ say: EDITOR_WORDS.changed, theirs: null });
  });
});

describe("taking them away", () => {
  const files = { pdf: "c.pdf", slides: ["one.png", "two.jpg"] };
  const kept = (missing?: string) => asked.mockImplementation(async (url) => (url.endsWith(`/${missing}`) ? new Response(null, { status: 404 }) : new Response(`what ${url} holds`)));

  it("reads the PDF from the workspace's own private address", async () => {
    kept();
    const pdf = await pdfOf("ws 1", files);
    expect([pdf.type, await pdf.text()]).toEqual(["application/pdf", "what /api/admin/workspace/ws%201/asset/c.pdf holds"]);
  });

  it("puts every slide in one file, numbered in order, as what it is", async () => {
    kept();
    const zip = await picturesOf("ws_1", files);
    const inside = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    expect([zip.type, Object.entries(inside).map(([name, bytes]) => [name, strFromU8(bytes)])]).toEqual([
      "application/zip",
      [["01.png", "what /api/admin/workspace/ws_1/asset/one.png holds"], ["02.jpg", "what /api/admin/workspace/ws_1/asset/two.jpg holds"]],
    ]);
  });

  it("gives nothing when one of them doesn't come", async () => {
    kept("two.jpg");
    await expect(picturesOf("ws_1", files)).rejects.toThrow("404");
    kept("c.pdf");
    await expect(pdfOf("ws_1", files)).rejects.toThrow("404");
  });
});

it("hands a file to the browser under its name, and lets go of it a minute later", () => {
  vi.useFakeTimers();
  const did: string[] = [];
  const link = { click: () => did.push("click"), remove: () => did.push("remove") };
  vi.stubGlobal("document", { createElement: () => link, body: { append: () => did.push("append") } });
  const free = vi.spyOn(URL, "revokeObjectURL");
  saveAs(new Blob(["x"]), "Bread.pdf");
  const { href, download } = link as typeof link & { href: string; download: string };
  expect([href.startsWith("blob:"), download, did]).toEqual([true, "Bread.pdf", ["append", "click", "remove"]]);
  vi.advanceTimersByTime(59_000);
  expect(free).not.toHaveBeenCalled();
  vi.advanceTimersByTime(2_000);
  expect(free.mock.calls).toEqual([[href]]);
  free.mockRestore();
  vi.useRealTimers();
});

describe("the name of a file somebody downloads", () => {
  it.each([
    ["Why we bake at four", "Why we bake at four"],
    ["  Bread: 50/50?  ", "Bread 50 50"],
    ["Pan de cada día 焼きたて", "Pan de cada día 焼きたて"],
    ["...hidden.", "hidden"],
    ["", "carousel"],
    ["///", "carousel"],
    [`${"a".repeat(79)} b`, "a".repeat(79)],
    ["one\ntwo\u0007", "one two"],
  ])("is the carousel's, as every computer takes it: %j", (title, name) => expect(fileName(title)).toBe(name));
});
