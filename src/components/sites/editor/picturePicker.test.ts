// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_LOOK_KEYS, type PageLookKey } from "@/lib/looks/keys";
import { KITS } from "@/lib/looks/testing/kits";
import { pageTokens, type PageTokens } from "@/lib/looks/tokens";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import type { PagePictureChoice } from "@/lib/sites/blocks/pictures";
import type { PageDraft } from "@/lib/sites/blocks/schema";
import { PAGE_PICTURE_WORDS, SITE_EDITOR_WORDS as W, SITE_PAGE_WORDS } from "@/lib/sites/words";
import { SitePageView } from "@/components/admin/sites/SitePageView";
import { IMAGES_API, PICTURES_API, PicturePicker } from "./PicturePicker";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

// The picture picker (SITES_FULL_EDITOR_ENABLED) in a real DOM: picking, uploading (made smaller
// in the browser first), copying from Images after saying the copy is public, deleting, and the
// keyboard; then the picker inside the editor, where a chosen picture is drawn and is an Undo step.

const FERN: PagePictureChoice = { id: "0b4e8a52-3f0e-4b8e-9d55-1c2f3a4b5c6d", title: "Fern on a sill", src: "/api/brand-asset/page/ten_a/fern.jpg", width: 1600, height: 900, byteSize: 240_000, createdAt: "2026-12-01T00:00:00.000Z" };
const LEAF: PagePictureChoice = { ...FERN, id: "7d6c5b4a-3f2e-4d1c-8b0a-9e8f7d6c5b4a", title: "Leaf", src: "/api/brand-asset/page/ten_a/leaf.png" };
const UPLOADED: PagePictureChoice = { ...FERN, id: "5a5a5a5a-1b1b-4c4c-8d8d-9e9e9e9e9e9e", title: "fern", src: "/api/brand-asset/page/ten_a/up.jpg" };

type Call = { url: string; method: string; body: unknown };
let calls: Call[];
let root: Root;
let host: HTMLDivElement;

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text) ?? null;
const said = () => $("[data-yge-picker-say]")?.textContent ?? "";
/** Let the fetches and the state they set finish. */
const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
};
const click = async (el: HTMLElement | null) => {
  expect(el).not.toBeNull();
  await act(async () => el!.click());
  await settle();
};
const key = (el: Element | null, k: string) =>
  act(() => {
    el!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  });
const type = (el: HTMLInputElement | null, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el!.dispatchEvent(new Event("input", { bubbles: true }));
  });

function routes(over: Partial<Record<string, () => Response | Promise<Response>>> = {}) {
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url: input, method, body: init?.body });
      const hit = over[`${method} ${input}`];
      if (hit) return hit();
      if (method === "GET" && input === PICTURES_API) return ok({ pictures: [FERN] });
      if (method === "GET" && input === IMAGES_API) return ok({ images: [{ id: "img1", title: "Fern at dusk", workspaceId: "ws 1", filename: "a.png" }], nextCursor: "c2" });
      if (method === "GET" && input === `${IMAGES_API}?cursor=c2`) return ok({ images: [{ id: "img2", title: "", workspaceId: "ws1", filename: "b.png" }], nextCursor: null });
      // The brand's Images, through the signed in proxy: one there, one deleted since.
      if (method === "GET" && input === "/api/admin/workspace/ws%201/asset/a.png") return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } });
      if (method === "GET" && input === "/api/admin/workspace/ws1/asset/b.png") return new Response("not found", { status: 404 });
      if (method === "POST" && input === PICTURES_API) return ok({ picture: UPLOADED }, 201);
      if (method === "DELETE") return ok({ error: "picture_in_use", message: PAGE_PICTURE_WORDS.inUse }, 409);
      return ok({ error: "offline" }, 503);
    }),
  );
}

/** A browser that can draw: each picture loads 3000 by 2000, and every encoding is `bytes` long. */
function canDraw(bytes: number) {
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 3000;
      naturalHeight = 2000;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
  // jsdom has no object URLs.
  Object.assign(URL, { createObjectURL: () => "blob:picked", revokeObjectURL: () => {} });
  const drawn: Array<[number, number]> = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return {
      drawImage: () => drawn.push([this.width, this.height]),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
    } as unknown as CanvasRenderingContext2D;
  } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb: BlobCallback, mime?: string) => cb(new Blob([new Uint8Array(bytes)], { type: mime })));
  return drawn;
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
  delete (URL as { createObjectURL?: unknown }).createObjectURL;
  delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the picture picker", () => {
  const onUse = vi.fn();
  const onClose = vi.fn();
  const onTakeOff = vi.fn();
  const onDeleted = vi.fn();
  const open = async (current: { id: string; description: string } | null = null, held: string[] = []) => {
    onUse.mockReset();
    onClose.mockReset();
    onTakeOff.mockReset();
    onDeleted.mockReset();
    await act(async () => root.render(createElement(PicturePicker, { blockName: "Hero", current, held, onUse, onTakeOff: current ? onTakeOff : null, onClose, onDeleted })));
    await settle();
  };

  it("opens on Page pictures with the keyboard on its heading, and uses a picked picture with its description", async () => {
    routes();
    await open();
    expect(document.activeElement?.textContent).toBe(W.pickerTitle("Hero"));
    expect($("[data-yge-picker] [role=tab][aria-selected=true]")?.textContent).toBe(W.pickerPageTab);
    expect(host.textContent).toContain(W.pickerDetails);
    // Nothing picked yet: Use this picture waits, and there's nothing to take off.
    expect(($("[data-yge-use]") as HTMLButtonElement).disabled).toBe(true);
    expect(button(W.pickerTakeOff)).toBeNull();
    await click($<HTMLInputElement>(`input[type=radio][value="${FERN.id}"]`));
    await type($<HTMLInputElement>("[data-yge-picker] input:not([type])"), "A fern on a sill");
    await click($("[data-yge-use]"));
    expect(onUse).toHaveBeenCalledWith({ id: FERN.id, description: "A fern on a sill" }, FERN);
  });

  it("starts from the block's own picture and description, and can take it off", async () => {
    routes();
    await open({ id: FERN.id, description: "A fern" });
    expect($<HTMLInputElement>(`input[type=radio][value="${FERN.id}"]`)!.checked).toBe(true);
    expect($<HTMLInputElement>("[data-yge-picker] input:not([type])")!.value).toBe("A fern");
    await click(button(W.pickerTakeOff));
    expect(onTakeOff).toHaveBeenCalledOnce();
  });

  it("moves between its tabs with the arrow keys, and Escape closes it", async () => {
    routes();
    await open();
    const pageTab = $("[role=tab][aria-selected=true]")!;
    pageTab.focus();
    await key(pageTab, "ArrowRight");
    await settle();
    expect(document.activeElement?.textContent).toBe(W.pickerImagesTab);
    expect(document.activeElement?.getAttribute("aria-selected")).toBe("true");
    await key(document.activeElement, "ArrowLeft");
    expect(document.activeElement?.textContent).toBe(W.pickerPageTab);
    await key(document.activeElement, "Escape");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("starts the description empty for another picture, and the block's own for its own", async () => {
    routes({ [`GET ${PICTURES_API}`]: () => new Response(JSON.stringify({ pictures: [FERN, LEAF] }), { status: 200 }) });
    await open({ id: FERN.id, description: "A fern" });
    const description = () => $<HTMLInputElement>("[data-yge-picker] input:not([type])")!;
    await click($<HTMLInputElement>(`input[type=radio][value="${LEAF.id}"]`));
    expect(description().value).toBe("");
    await type(description(), "A leaf");
    await click($<HTMLInputElement>(`input[type=radio][value="${FERN.id}"]`));
    expect(description().value).toBe("A fern");
  });

  it("loads Images once, however quickly the tabs are switched", async () => {
    let answer: (r: Response) => void = () => {};
    routes({ [`GET ${IMAGES_API}`]: () => new Promise<Response>((r) => (answer = r)) });
    await open();
    await act(async () => button(W.pickerImagesTab)!.click());
    await act(async () => button(W.pickerPageTab)!.click());
    await act(async () => button(W.pickerImagesTab)!.click());
    answer(new Response(JSON.stringify({ images: [{ id: "img1", title: "Fern at dusk", workspaceId: "ws 1", filename: "a.png" }], nextCursor: null }), { status: 200 }));
    await settle();
    expect(calls.filter((c) => c.url === IMAGES_API)).toHaveLength(1);
    expect(host.querySelectorAll('[data-yge-copy="img1"]')).toHaveLength(1);
  });

  it("says a copy from Images is public before anything is copied, then copies one and picks it", async () => {
    routes();
    const drawn = canDraw(300_000);
    await open();
    await click(button(W.pickerImagesTab));
    const panel = $("[role=tabpanel]")!;
    const publicLine = panel.querySelector("[data-yge-public]")!;
    expect(publicLine.textContent).toBe(W.pickerPublic);
    // The line comes before the first Copy, so it is read first.
    const copyButton = panel.querySelector<HTMLButtonElement>('[data-yge-copy="img1"]')!;
    expect(publicLine.compareDocumentPosition(copyButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(copyButton.getAttribute("aria-label")).toBe(W.pickerCopy("Fern at dusk"));
    expect(copyButton.textContent).toBe(W.pickerCopyShort);
    // Shown through the signed in proxy, never a public address.
    expect(panel.querySelector("img")!.getAttribute("src")).toBe("/api/admin/workspace/ws%201/asset/a.png");
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    // More images, an untitled one named as such. Show more goes after the last page, and the
    // keyboard moves to the first image it brought rather than falling out of the picker.
    const more = button(W.pickerMore)!;
    more.focus();
    await click(more);
    expect($('[data-yge-copy="img2"]')!.getAttribute("aria-label")).toBe(W.pickerCopy(W.pickerUntitled));
    expect(button(W.pickerMore)).toBeNull();
    expect(document.activeElement).toBe($('[data-yge-copy="img2"]'));

    // An image that can't be read (deleted from Images since, or the read failed): it says so,
    // and stays listed to try again.
    await click($('[data-yge-copy="img2"]'));
    expect(said()).toBe(PAGE_PICTURE_WORDS.imageGone);
    expect($('[data-yge-copy="img2"]')).not.toBeNull();

    await click($('[data-yge-copy="img1"]'));
    // Read privately, drawn again here (so a phone photo turns the right way up), then sent as an upload.
    expect(calls.some((c) => c.url === "/api/admin/workspace/ws%201/asset/a.png")).toBe(true);
    expect(drawn[0]).toEqual([2000, 1333]);
    const sent = calls.find((c) => c.method === "POST" && c.url === PICTURES_API)!.body as FormData;
    expect((sent.get("file") as File).name).toBe("Fern at dusk.jpg");
    expect((sent.get("file") as File).size).toBe(300_000);
    // Back on Page pictures, with the copy picked and the keyboard on the tab.
    expect(document.activeElement?.textContent).toBe(W.pickerPageTab);
    expect(said()).toBe(W.pickerCopied);
    expect($<HTMLInputElement>(`input[type=radio][value="${UPLOADED.id}"]`)!.checked).toBe(true);
    await click($("[data-yge-use]"));
    expect(onUse).toHaveBeenCalledWith({ id: UPLOADED.id, description: "" }, UPLOADED);
  });

  it("leaves the keyboard where it went while a copy was on its way", async () => {
    let answer: (r: Response) => void = () => {};
    routes({ [`POST ${PICTURES_API}`]: () => new Promise<Response>((r) => (answer = r)) });
    canDraw(300_000);
    await open();
    await click(button(W.pickerImagesTab));
    await click($('[data-yge-copy="img1"]'));
    const description = $<HTMLInputElement>("[data-yge-picker] input:not([type])")!;
    description.focus();
    answer(new Response(JSON.stringify({ picture: UPLOADED }), { status: 201 }));
    await settle();
    expect(said()).toBe(W.pickerCopied);
    expect(document.activeElement).toBe(description);
  });

  it("won't delete a picture the draft holds before it has saved, and tells the page when one is deleted", async () => {
    routes({ [`DELETE ${PICTURES_API}/${FERN.id}`]: () => new Response(JSON.stringify({ ok: true }), { status: 200 }) });
    await open(null, [FERN.id]);
    await click($(`[data-yge-delete="${FERN.id}"]`));
    expect(said()).toBe(PAGE_PICTURE_WORDS.inUse);
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await open(null, []);
    await click($(`[data-yge-delete="${FERN.id}"]`));
    expect(onDeleted).toHaveBeenCalledWith(FERN.id);
  });

  it("says why a picture can't be deleted while a page uses it, in the route's own words", async () => {
    routes();
    await open();
    const del = $(`[data-yge-delete="${FERN.id}"]`)!;
    expect(del.getAttribute("aria-label")).toBe(W.pickerDelete(FERN.title));
    expect(del.textContent).toBe(W.pickerDeleteShort);
    del.focus();
    await click(del);
    // The keyboard stays on Delete: it never turns off under it while the delete is on its way.
    expect(document.activeElement).toBe(del);
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", url: `${PICTURES_API}/${FERN.id}` });
    expect(said()).toBe(PAGE_PICTURE_WORDS.inUse);
    expect($(`input[type=radio][value="${FERN.id}"]`)).not.toBeNull();
  });

  it("says a list that couldn't load didn't work, never that there are no pictures", async () => {
    let imagesUp = false;
    routes({
      [`GET ${PICTURES_API}`]: () => new Response(JSON.stringify({ error: "list_failed" }), { status: 502 }),
      [`GET ${IMAGES_API}`]: () => (imagesUp ? new Response(JSON.stringify({ images: [], nextCursor: null }), { status: 200 }) : new Response("{}", { status: 503 })),
    });
    await open();
    expect(said()).toBe(W.pickerFailed);
    expect(host.textContent).not.toContain(W.pickerNone);
    await click(button(W.pickerImagesTab));
    expect(host.textContent).not.toContain(W.pickerImagesNone);
    // Opening the tab again tries again. Images works now, but Page pictures still doesn't, so
    // the line that says so stays.
    imagesUp = true;
    await click(button(W.pickerPageTab));
    await click(button(W.pickerImagesTab));
    expect(calls.filter((c) => c.url === IMAGES_API)).toHaveLength(2);
    expect(host.textContent).toContain(W.pickerImagesNone);
    expect(said()).toBe(W.pickerFailed);
  });

  it("keeps saying Page pictures didn't load while Images works, and tries again when the tab is shown", async () => {
    let up = false;
    routes({ [`GET ${PICTURES_API}`]: () => (up ? new Response(JSON.stringify({ pictures: [FERN] }), { status: 200 }) : new Response(JSON.stringify({ error: "list_failed" }), { status: 502 })) });
    await open();
    expect(said()).toBe(W.pickerFailed);
    await click(button(W.pickerImagesTab));
    expect($('[data-yge-copy="img1"]')).not.toBeNull();
    expect(said()).toBe(W.pickerFailed);
    up = true;
    await click(button(W.pickerPageTab));
    expect($(`input[type=radio][value="${FERN.id}"]`)).not.toBeNull();
    expect(said()).toBe("");
    expect(calls.filter((c) => c.url === PICTURES_API && c.method === "GET")).toHaveLength(2);
  });

  it("keeps the keyboard in the picker when Try again works, and clears the failure", async () => {
    let up = false;
    routes({ [`GET ${PICTURES_API}`]: () => (up ? new Response(JSON.stringify({ pictures: [FERN] }), { status: 200 }) : new Response(JSON.stringify({ error: "list_failed" }), { status: 502 })) });
    await open();
    up = true;
    const retry = button(W.pickerRetry)!;
    retry.focus();
    await click(retry);
    expect(calls.filter((c) => c.url === PICTURES_API && c.method === "GET")).toHaveLength(2);
    expect($("[data-yge-list-failed]")).toBeNull();
    expect(said()).toBe("");
    expect(document.activeElement?.textContent).toBe(W.pickerTitle("Hero"));
  });

  it("keeps an upload's line when the list it reloads fails again", async () => {
    routes({ [`GET ${PICTURES_API}`]: () => new Response(JSON.stringify({ error: "list_failed" }), { status: 502 }) });
    canDraw(400_000);
    await open();
    await act(async () => {
      const input = $<HTMLInputElement>("[data-yge-upload]")!;
      Object.defineProperty(input, "files", { value: [new File([new Uint8Array(10)], "fern.jpg", { type: "image/jpeg" })], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
    expect(calls.filter((c) => c.url === PICTURES_API && c.method === "GET")).toHaveLength(2);
    expect(said()).toBe(W.pickerUploaded);
    expect($("[data-yge-list-failed]")).not.toBeNull();
  });

  it("never calls a picture deleted on a not found, which may only mean another brand was chosen", async () => {
    routes({ [`DELETE ${PICTURES_API}/${FERN.id}`]: () => new Response(JSON.stringify({ error: "not_found" }), { status: 404 }) });
    await open();
    await click($(`[data-yge-delete="${FERN.id}"]`));
    expect($(`input[type=radio][value="${FERN.id}"]`)).not.toBeNull();
    expect(said()).toBe(W.pickerNotFound);
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("keeps a picture uploaded while a slow list was on its way, when the list lands without it", async () => {
    let land: (r: Response) => void = () => {};
    routes({ [`GET ${PICTURES_API}`]: () => new Promise<Response>((r) => (land = r)) });
    canDraw(400_000);
    await open();
    await act(async () => {
      const input = $<HTMLInputElement>("[data-yge-upload]")!;
      Object.defineProperty(input, "files", { value: [new File([new Uint8Array(10)], "fern.jpg", { type: "image/jpeg" })], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
    land(new Response(JSON.stringify({ pictures: [FERN] }), { status: 200 }));
    await settle();
    expect($<HTMLInputElement>(`input[type=radio][value="${UPLOADED.id}"]`)!.checked).toBe(true);
    expect($(`input[type=radio][value="${FERN.id}"]`)).not.toBeNull();
    expect(($("[data-yge-use]") as HTMLButtonElement).disabled).toBe(false);
  });

  it("says to fix the draft when it couldn't save and the server still holds the picture", async () => {
    routes({ [`DELETE ${PICTURES_API}/${FERN.id}`]: () => new Response(JSON.stringify({ error: "picture_in_use", message: PAGE_PICTURE_WORDS.inUse }), { status: 409 }) });
    await act(async () => root.render(createElement(PicturePicker, { blockName: "Hero", current: null, held: [], onUse: () => {}, onTakeOff: null, onClose: () => {}, saveFirst: async () => "invalid" })));
    await settle();
    await click($(`[data-yge-delete="${FERN.id}"]`));
    // The server's own reason, and that the draft hasn't saved, as either may be why.
    expect(said()).toBe(`${PAGE_PICTURE_WORDS.inUse} ${W.pickerSaveFirst}`);
  });

  it("saves the draft before a delete, and deletes however the save ends: the server checks its saved draft", async () => {
    routes({ [`DELETE ${PICTURES_API}/${FERN.id}`]: () => new Response(JSON.stringify({ ok: true }), { status: 200 }) });
    const saveFirst = vi.fn(async () => "invalid");
    await act(async () => root.render(createElement(PicturePicker, { blockName: "Hero", current: null, held: [], onUse: () => {}, onTakeOff: null, onClose: () => {}, saveFirst })));
    await settle();
    await click($(`[data-yge-delete="${FERN.id}"]`));
    expect(saveFirst).toHaveBeenCalledOnce();
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
    expect(said()).toBe(W.pickerDeleted);
  });

  it("says some pictures may be missing until the list loads, with Try again, and loads it after an upload", async () => {
    let up = false;
    routes({ [`GET ${PICTURES_API}`]: () => (up ? new Response(JSON.stringify({ pictures: [UPLOADED, FERN] }), { status: 200 }) : new Response(JSON.stringify({ error: "list_failed" }), { status: 502 })) });
    canDraw(400_000);
    await open();
    expect($("[data-yge-list-failed]")?.textContent).toContain(W.pickerListFailed);
    // Try again that fails again keeps saying so.
    await click(button(W.pickerRetry));
    expect($("[data-yge-list-failed]")).not.toBeNull();
    // An upload: the new picture is picked, and the list loads again with the rest.
    up = true;
    await act(async () => {
      const input = $<HTMLInputElement>("[data-yge-upload]")!;
      Object.defineProperty(input, "files", { value: [new File([new Uint8Array(10)], "fern.jpg", { type: "image/jpeg" })], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
    expect($("[data-yge-list-failed]")).toBeNull();
    expect($<HTMLInputElement>(`input[type=radio][value="${UPLOADED.id}"]`)!.checked).toBe(true);
    expect($(`input[type=radio][value="${FERN.id}"]`)).not.toBeNull();
  });

  it("says the same line again when it happens again", async () => {
    routes();
    await open(null, [FERN.id]);
    await click($(`[data-yge-delete="${FERN.id}"]`));
    const first = $("[data-yge-picker-say] span");
    expect(first?.textContent).toBe(PAGE_PICTURE_WORDS.inUse);
    await click($(`[data-yge-delete="${FERN.id}"]`));
    const second = $("[data-yge-picker-say] span");
    expect(second?.textContent).toBe(PAGE_PICTURE_WORDS.inUse);
    // A new line, so a screen reader says it again.
    expect(second).not.toBe(first);
  });

  it("keeps a picture picked while a delete was on its way, and its description", async () => {
    let answer: (r: Response) => void = () => {};
    routes({ [`GET ${PICTURES_API}`]: () => new Response(JSON.stringify({ pictures: [FERN, LEAF] }), { status: 200 }), [`DELETE ${PICTURES_API}/${FERN.id}`]: () => new Promise<Response>((r) => (answer = r)) });
    await open({ id: FERN.id, description: "" });
    await click($(`[data-yge-delete="${FERN.id}"]`));
    await click($<HTMLInputElement>(`input[type=radio][value="${LEAF.id}"]`));
    await type($<HTMLInputElement>("[data-yge-picker] input:not([type])"), "A leaf");
    answer(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await settle();
    expect($(`input[type=radio][value="${FERN.id}"]`)).toBeNull();
    expect($<HTMLInputElement>(`input[type=radio][value="${LEAF.id}"]`)!.checked).toBe(true);
    expect($<HTMLInputElement>("[data-yge-picker] input:not([type])")!.value).toBe("A leaf");
  });

  it("takes a deleted picture out of the list, with the keyboard kept in the picker", async () => {
    routes({ [`DELETE ${PICTURES_API}/${FERN.id}`]: () => new Response(JSON.stringify({ ok: true }), { status: 200 }) });
    await open({ id: FERN.id, description: "" });
    const del = $(`[data-yge-delete="${FERN.id}"]`)!;
    del.focus();
    await click(del);
    expect($(`input[type=radio][value="${FERN.id}"]`)).toBeNull();
    expect(said()).toBe(W.pickerDeleted);
    // Delete went with its picture: the keyboard lands on the heading, so Escape still closes.
    expect(document.activeElement?.textContent).toBe(W.pickerTitle("Hero"));
    await key(document.activeElement, "Escape");
    expect(onClose).toHaveBeenCalledOnce();
    expect(host.textContent).toContain(W.pickerNone);
    expect(($("[data-yge-use]") as HTMLButtonElement).disabled).toBe(true);
  });

  describe("uploading", () => {
    const pick = (file: File) =>
      act(async () => {
        const input = $<HTMLInputElement>("[data-yge-upload]")!;
        Object.defineProperty(input, "files", { value: [file], configurable: true });
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });

    it("draws a photo again at most 2,000 pixels wide, uploads it, and picks it", async () => {
      routes();
      const drawn = canDraw(400_000);
      await open();
      await pick(new File([new Uint8Array(3_000_000)], "fern.HEIC.jpg", { type: "image/jpeg" }));
      await settle();
      expect(drawn[0]).toEqual([2000, 1333]);
      const sent = calls.find((c) => c.method === "POST" && c.url === PICTURES_API)!.body as FormData;
      const file = sent.get("file") as File;
      expect(file.name).toBe("fern.HEIC.jpg");
      expect(file.type).toBe("image/jpeg");
      expect(file.size).toBe(400_000);
      expect($<HTMLInputElement>(`input[type=radio][value="${UPLOADED.id}"]`)!.checked).toBe(true);
      // Said aloud, so someone who can't see the list knows it's done and picked.
      expect(said()).toBe(W.pickerUploaded);
    });

    it("keeps words typed while the upload was on its way, for the new picture", async () => {
      let answer: (r: Response) => void = () => {};
      routes({ [`POST ${PICTURES_API}`]: () => new Promise<Response>((r) => (answer = r)) });
      canDraw(400_000);
      await open();
      await pick(new File([new Uint8Array(10)], "fern.jpg", { type: "image/jpeg" }));
      await settle();
      await type($<HTMLInputElement>("[data-yge-picker] input:not([type])"), "A fern on a sill");
      answer(new Response(JSON.stringify({ picture: UPLOADED }), { status: 201 }));
      await settle();
      expect($<HTMLInputElement>(`input[type=radio][value="${UPLOADED.id}"]`)!.checked).toBe(true);
      expect($<HTMLInputElement>("[data-yge-picker] input:not([type])")!.value).toBe("A fern on a sill");
      expect(said()).toBe(W.pickerUploaded);
    });

    it("leaves a picture picked while the upload was on its way picked", async () => {
      let answer: (r: Response) => void = () => {};
      routes({ [`POST ${PICTURES_API}`]: () => new Promise<Response>((r) => (answer = r)) });
      canDraw(400_000);
      await open();
      await pick(new File([new Uint8Array(10)], "fern.jpg", { type: "image/jpeg" }));
      await settle();
      await click($<HTMLInputElement>(`input[type=radio][value="${FERN.id}"]`));
      await type($<HTMLInputElement>("[data-yge-picker] input:not([type])"), "A fern");
      answer(new Response(JSON.stringify({ picture: UPLOADED }), { status: 201 }));
      await settle();
      expect($<HTMLInputElement>(`input[type=radio][value="${UPLOADED.id}"]`)!.checked).toBe(false);
      expect($<HTMLInputElement>(`input[type=radio][value="${FERN.id}"]`)!.checked).toBe(true);
      expect($<HTMLInputElement>("[data-yge-picker] input:not([type])")!.value).toBe("A fern");
      expect(said()).toBe(W.pickerAdded);
    });

    it("says to wait when a file is picked while another is on its way, and sends only the first", async () => {
      let answer: (r: Response) => void = () => {};
      routes({ [`POST ${PICTURES_API}`]: () => new Promise<Response>((r) => (answer = r)) });
      canDraw(400_000);
      await open();
      await pick(new File([new Uint8Array(10)], "fern.jpg", { type: "image/jpeg" }));
      await settle();
      expect(said()).toBe(W.pickerWorking);
      await pick(new File([new Uint8Array(10)], "leaf.jpg", { type: "image/jpeg" }));
      await settle();
      expect(said()).toBe(W.pickerWait);
      answer(new Response(JSON.stringify({ picture: UPLOADED }), { status: 201 }));
      await settle();
      expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
      expect($<HTMLInputElement>(`input[type=radio][value="${UPLOADED.id}"]`)!.checked).toBe(true);
    });

    it("says what to do when a picture can't be read, is still too big, or the route refuses it", async () => {
      routes({ [`POST ${PICTURES_API}`]: () => new Response(JSON.stringify({ error: "limit_reached", message: PAGE_PICTURE_WORDS.limit }), { status: 409 }) });
      canDraw(5 * 1024 * 1024);
      await open();
      await pick(new File(["GIF89a"], "moving.gif", { type: "image/gif" }));
      await settle();
      expect(said()).toBe(W.pickerCantRead);
      await pick(new File([new Uint8Array(10)], "huge.jpg", { type: "image/jpeg" }));
      await settle();
      expect(said()).toBe(W.pickerTooBig);
      expect(calls.some((c) => c.method === "POST")).toBe(false);

      vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((cb: BlobCallback, mime?: string) => cb(new Blob([new Uint8Array(1000)], { type: mime })));
      await pick(new File([new Uint8Array(10)], "fern.jpg", { type: "image/jpeg" }));
      await settle();
      expect(said()).toBe(PAGE_PICTURE_WORDS.limit);
    });
  });
});

describe("the picture picker in the full editor", () => {
  const kit = KITS[0]![1];
  const tokens = Object.fromEntries(PAGE_LOOK_KEYS.map((k) => [k, pageTokens(kit, k)!])) as Record<PageLookKey, PageTokens>;
  const idea = { waitlistName: "Plants that tell you when they're thirsty", productName: "Fernhill Sensor", hideCounts: false, configurationStyleJson: {} };
  const draft: PageDraft = firstDraft(idea, { tenantName: "Fernhill Plants", look: { key: "paper" } }, "en");
  const words: Record<string, string> = { "page.count.line": "{count} people have joined" };

  const withPicture = { ...draft, blocks: draft.blocks.map((b) => (b.kind === "hero" ? { ...b, picture: { id: FERN.id, description: "A fern" } } : b)) } as PageDraft;
  const show = (key: string, over: { draft?: PageDraft; pictures?: Record<string, never>; gonePictures?: string[] } = {}) =>
    act(async () => {
      root.render(
        createElement(SitePageView, {
          key,
          initial: { campaignId: "c1", look: "paper", draft, checks: [], draftChanged: false, updatedAt: "2026-12-01T00:00:00.000Z", liveVersion: null, liveSince: null, versions: [], exploring: false, takenDown: false, ...over },
          parts: { tokens, locale: "en", dir: "ltr", brandName: "Fernhill Plants", words, count: "12", notes: [], form: null, status: null, leaderboard: null, footer: { privacyUrl: "https://fernhill.example/privacy", privacyLabel: "Privacy policy", reportHref: null, madeWithHref: null } },
          one: "idea",
          canEdit: true,
          address: "https://fernhill.example/p",
          previewUrl: "https://fernhill.example/preview",
          startEditing: true,
          full: true,
        }),
      );
    });

  beforeEach(async () => {
    routes();
    await show("first");
  });

  it("calls a picture deleted only when the server says it surely is, not when its read failed", async () => {
    await show("gone", { draft: withPicture, pictures: {}, gonePictures: [FERN.id] });
    expect($('[data-yge-fields="hero"] [data-yge-picture-gone]')!.textContent).toBe(W.pictureGone);
    await show("unread", { draft: withPicture, pictures: {} });
    expect($('[data-yge-fields="hero"] [data-yge-picture-gone]')).toBeNull();
  });

  it("closes while a publish is on its way, and stays closed after", async () => {
    let answer: (r: Response) => void = () => {};
    const list = vi.mocked(fetch).getMockImplementation()!;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => (init?.method === "POST" && url.endsWith("/publish") ? new Promise<Response>((r) => (answer = r)) : list(url, init))));
    await click($('[data-yge-choose="hero"]'));
    expect($("[data-yge-picker]")).not.toBeNull();
    await click(button(SITE_PAGE_WORDS.publish));
    await click($('[role=dialog][aria-labelledby="publish-title"] button'));
    expect($("[data-yge-picker]")).toBeNull();
    answer(new Response(JSON.stringify({ error: "failed" }), { status: 500 }));
    await settle();
    expect($("[data-yge-picker]")).toBeNull();
    // Editing is back, and so is Choose a picture.
    await click($('[data-yge-choose="hero"]'));
    expect($("[data-yge-picker]")).not.toBeNull();
  });

  it("learns from a save's checks that the Hero's picture was deleted, and stops drawing it", async () => {
    await show("held", { draft: withPicture, pictures: { [FERN.id]: { src: FERN.src, width: FERN.width, height: FERN.height, byteSize: FERN.byteSize } } as unknown as Record<string, never> });
    expect($("img.ygp-hero-picture")).not.toBeNull();
    const list = vi.mocked(fetch).getMockImplementation()!;
    const goneCheck = { code: "picture_gone", blockId: "hero", stops: false, message: "The Hero's picture was deleted, so visitors see none. Choose another picture, or take it off." };
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => (init?.method === "PUT" ? new Response(JSON.stringify({ saved: { updatedAt: "2026-12-02T00:00:00.000Z", checks: [goneCheck], draftChanged: true } }), { status: 200 }) : list(url, init))));
    const field = $("[contenteditable]")!;
    await act(async () => {
      field.textContent = "A new heading";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1500));
    });
    await settle();
    expect($("img.ygp-hero-picture")).toBeNull();
    expect($('[data-yge-fields="hero"] [data-yge-picture-gone]')?.textContent).toBe(W.pictureGone);
    expect($('[data-yge-choose="hero"]')?.textContent).toBe(W.choosePicture);
  });

  it("closes on a save conflict, with the keyboard on Reload", async () => {
    const list = vi.mocked(fetch).getMockImplementation()!;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => (init?.method === "PUT" ? new Response(JSON.stringify({ error: "draft_changed" }), { status: 409 }) : list(url, init))));
    const field = $("[contenteditable]")!;
    await act(async () => {
      field.textContent = "A new heading";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click($('[data-yge-choose="hero"]'));
    $<HTMLInputElement>("[data-yge-picker] input:not([type])")!.focus();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1500));
    });
    await settle();
    expect($("[data-yge-picker]")).toBeNull();
    expect(document.activeElement).toBe($("[data-yge-reload]"));
  });

  it("closes when its block is hidden, with the keyboard on the block's Show on the page", async () => {
    const blocks = [...draft.blocks];
    blocks.splice(blocks.length - 1, 0, { id: "image_band", kind: "image_band", hidden: false, picture: null, caption: "" } as PageDraft["blocks"][number]);
    await show("band", { draft: { ...draft, blocks } as PageDraft });
    await click($('[data-yge-choose="image_band"]'));
    expect($("[data-yge-picker]")).not.toBeNull();
    $<HTMLInputElement>("[data-yge-picker] input:not([type])")!.focus();
    await click($('[data-yge-fields="image_band"] input[type=checkbox]'));
    expect($("[data-yge-picker]")).toBeNull();
    expect(document.activeElement).toBe($('[data-yge-fields="image_band"] input[type=checkbox]'));
  });

  it("puts the chosen picture in the Hero at once, as one Undo step, with the keyboard back on Change the picture", async () => {
    const choose = $('[data-yge-choose="hero"]')!;
    expect(choose.textContent).toBe(W.choosePicture);
    await click(choose);
    expect($("[data-yge-picker]")).not.toBeNull();
    expect(document.activeElement?.textContent).toBe(W.pickerTitle(W.blocks.hero));
    await click($<HTMLInputElement>(`input[type=radio][value="${FERN.id}"]`));
    await type($<HTMLInputElement>("[data-yge-picker] input:not([type])"), "A fern on a sill");
    await click($("[data-yge-use]"));

    expect($("[data-yge-picker]")).toBeNull();
    const img = $<HTMLImageElement>("img.ygp-hero-picture")!;
    expect(img.getAttribute("src")).toBe(FERN.src);
    expect(img.getAttribute("alt")).toBe("A fern on a sill");
    expect(document.activeElement).toBe($('[data-yge-choose="hero"]'));
    expect(document.activeElement?.textContent).toBe(W.changePicture);

    await click(button(W.undo));
    expect($("img.ygp-hero-picture")).toBeNull();
    await click(button(W.redo));
    expect($("img.ygp-hero-picture")).not.toBeNull();

    // Take it off from the picker.
    await click($('[data-yge-choose="hero"]'));
    await click(button(W.pickerTakeOff));
    expect($("img.ygp-hero-picture")).toBeNull();
    expect(document.activeElement?.textContent).toBe(W.choosePicture);
  });

  it("keeps Ctrl Z in its description to the field, so the page's Undo doesn't run behind it", async () => {
    await click($('[data-yge-choose="hero"]'));
    await click($<HTMLInputElement>(`input[type=radio][value="${FERN.id}"]`));
    await click($("[data-yge-use]"));
    expect($("img.ygp-hero-picture")).not.toBeNull();
    await click($('[data-yge-choose="hero"]'));
    const description = $<HTMLInputElement>("[data-yge-picker] input:not([type])")!;
    description.focus();
    await act(async () => {
      description.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect($("[data-yge-picker]")).not.toBeNull();
    expect($("img.ygp-hero-picture")).not.toBeNull();
  });

  it("stops drawing a picture deleted in the picker, saving the draft first so the server sees it taken off", async () => {
    const order: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method) order.push(init.method);
        if ((init?.method ?? "GET") === "GET" && url === PICTURES_API) return new Response(JSON.stringify({ pictures: [FERN] }), { status: 200 });
        if (init?.method === "PUT") return new Response(JSON.stringify({ saved: { updatedAt: `2026-12-02T00:00:0${order.length % 10}.000Z`, checks: [], draftChanged: true } }), { status: 200 });
        if (init?.method === "DELETE") return new Response(JSON.stringify({ ok: true }), { status: 200 });
        return new Response(JSON.stringify({ error: "offline" }), { status: 503 });
      }),
    );
    await click($('[data-yge-choose="hero"]'));
    await click($<HTMLInputElement>(`input[type=radio][value="${FERN.id}"]`));
    await click($("[data-yge-use]"));
    await click($('[data-yge-choose="hero"]'));
    await click(button(W.pickerTakeOff));
    await click($('[data-yge-choose="hero"]'));
    await click($(`[data-yge-delete="${FERN.id}"]`));
    // Taken off moments ago: the draft saved before the delete went.
    expect(order.at(-1)).toBe("DELETE");
    expect(order.at(-2)).toBe("PUT");
    await click(button(W.pickerCancel));
    // Undo brings the deleted picture's id back: the page draws none, and the panel says why.
    await click(button(W.undo));
    expect($("img.ygp-hero-picture")).toBeNull();
    expect($('[data-yge-choose="hero"]')!.textContent).toBe(W.choosePicture);
    expect($('[data-yge-fields="hero"] [data-yge-picture-gone]')!.textContent).toBe(W.pictureGone);
  });

  it("has one field for the description while the picker is open: the picker's", async () => {
    const labelled = () => [...host.querySelectorAll("label")].filter((l) => l.textContent?.startsWith(W.fields.pictureDescription));
    await click($('[data-yge-choose="hero"]'));
    await click($<HTMLInputElement>(`input[type=radio][value="${FERN.id}"]`));
    await click($("[data-yge-use]"));
    expect(labelled()).toHaveLength(1);
    await click($('[data-yge-choose="hero"]'));
    expect(labelled()).toHaveLength(1);
    expect(labelled()[0]!.closest("[data-yge-picker]")).not.toBeNull();
    await click(button(W.pickerCancel));
    expect(labelled()).toHaveLength(1);
    expect(labelled()[0]!.closest("[data-yge-fields]")).not.toBeNull();
  });

  it("closes on Cancel without changing the page", async () => {
    await click($('[data-yge-choose="hero"]'));
    await click(button(W.pickerCancel));
    expect($("[data-yge-picker]")).toBeNull();
    expect($("img.ygp-hero-picture")).toBeNull();
    expect(button(W.undo)?.hasAttribute("disabled")).toBe(true);
    expect(document.activeElement).toBe($('[data-yge-choose="hero"]'));
  });
});
