// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StyleOffer } from "@/lib/content/imageStyle/offers";
import type { StoredImageStyle } from "@/lib/types/imageStyle";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const { ImageStyleCard } = await import("./ImageStyleCard");

/**
 * A style the team keeps picking for a channel, offered on Brand › Image style (Work task 54): the
 * style a person set stays until an admin presses the button, and pressing it changes nothing else.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SAVED = { defaultStyleId: "illustration", channels: { linkedin: "natural_photo", x: "line_art" }, accentHex: "#5b4fe6", logoOnSocial: false } as StoredImageStyle;
const LINKEDIN: StyleOffer = { channel: "linkedin", styleId: "soft_3d", now: "natural_photo", times: 4, of: 5 };
const EMAIL: StyleOffer = { channel: "launchEmail", styleId: "paper_collage", now: null, times: 5, of: 5 };

let container: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; method: string; body: unknown }>;
let answer: () => Response;

const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const channelMenu = (label: string) => [...container.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))!.querySelector("select")!;
const press = (el: HTMLElement) => act(async () => el.click());
async function draw(props: Partial<Parameters<typeof ImageStyleCard>[0]> = {}) {
  await act(async () => root.render(createElement(ImageStyleCard, { initial: SAVED, suggestion: null, palette: ["#5b4fe6"], canEdit: true, offers: [LINKEDIN], ...props })));
}

beforeEach(() => {
  refresh.mockClear();
  calls = [];
  answer = () => new Response(JSON.stringify({ ok: true }), { status: 200 });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null });
      return answer();
    }),
  );
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("a style offered for a channel", () => {
  it("says which, how often it was picked and what is there now, and changes nothing by itself", async () => {
    await draw({ offers: [LINKEDIN, EMAIL] });
    expect(container.textContent).toContain("Use Soft 3D for LinkedIn? Your team picked it 4 of the last 5 times it chose a style for LinkedIn.");
    expect(container.textContent).toContain("Use Paper collage for launch email heroes?");
    expect(button("Keep Natural photo")).toBeDefined();
    expect(button("Keep today's presets")).toBeDefined();
    expect(channelMenu("LinkedIn").value).toBe("natural_photo");
    expect(calls).toEqual([]);
  });

  it("Use asks for that channel alone, and leaves what the person has changed below unsaved", async () => {
    await draw();
    // A change below the person hasn't saved.
    await act(async () => {
      const x = channelMenu("X");
      x.value = "soft_3d";
      x.dispatchEvent(new Event("change", { bubbles: true }));
    });
    answer = () => new Response(JSON.stringify({ imageStyle: { ...SAVED, channels: { ...SAVED.channels, linkedin: "soft_3d" } } }), { status: 200 });
    await press(button("Use Soft 3D")!);
    expect(calls).toEqual([{ url: "/api/admin/brand-kit/image-style/offer", method: "POST", body: { channel: "linkedin", styleId: "soft_3d" } }]);
    expect(container.textContent).toContain("Saved. New images for LinkedIn start from Soft 3D. Any image can still switch when it's made.");
    expect(button("Use Soft 3D")).toBeUndefined();
    expect([channelMenu("LinkedIn").value, channelMenu("X").value]).toEqual(["soft_3d", "soft_3d"]);
  });

  it("says what became of it where it was pressed, above the styles, and what became of a Save beside Save", async () => {
    const above = (text: string) => {
      const line = [...container.querySelectorAll("p")].filter((p) => p.textContent?.includes(text));
      expect(line, text).toHaveLength(1);
      return !!(line[0]!.compareDocumentPosition([...container.querySelectorAll("h2")].find((h) => h.textContent === "Default style")!) & Node.DOCUMENT_POSITION_FOLLOWING);
    };
    await draw({ offers: [LINKEDIN, EMAIL] });
    answer = () => new Response(JSON.stringify({ imageStyle: { ...SAVED, channels: { ...SAVED.channels, linkedin: "soft_3d" } } }), { status: 200 });
    await press(button("Use Soft 3D")!);
    expect(above("Saved. New images for LinkedIn start from Soft 3D.")).toBe(true);
    await press(button("Save")!);
    expect(above("Saved. New images start from this style.")).toBe(false);
    answer = () => new Response("{}", { status: 503 });
    await press(button("Keep today's presets")!);
    expect(above("Couldn't keep that. Try again.")).toBe(true);
  });

  it("gives a brand with no style one to Reset, and says its painted images carry no logo or headline until the page is saved", async () => {
    const line = "Images made by the image model carry neither until this page is saved.";
    await draw({ initial: null, offers: [EMAIL] });
    expect(button("Reset")).toBeUndefined();
    expect(container.textContent).not.toContain(line);
    answer = () => new Response(JSON.stringify({ imageStyle: { defaultStyleId: null, channels: { launchEmail: "paper_collage" }, bareArt: true } }), { status: 200 });
    await press(button("Use Paper collage")!);
    expect(button("Reset")).toBeDefined();
    expect(container.textContent).toContain(line);
    answer = () => new Response(JSON.stringify({ imageStyle: { defaultStyleId: null, channels: { launchEmail: "paper_collage" }, logoOnSocial: true, headlineOnSocial: true } }), { status: 200 });
    await press(button("Save")!);
    expect(container.textContent).not.toContain(line);
  });

  it("takes one after another, each for its own channel", async () => {
    await draw({ offers: [LINKEDIN, EMAIL] });
    answer = () => new Response(JSON.stringify({ imageStyle: { ...SAVED, channels: { ...SAVED.channels, linkedin: "soft_3d" } } }), { status: 200 });
    await press(button("Use Soft 3D")!);
    answer = () => new Response(JSON.stringify({ imageStyle: { ...SAVED, channels: { ...SAVED.channels, linkedin: "soft_3d", launchEmail: "paper_collage" } } }), { status: 200 });
    await press(button("Use Paper collage")!);
    expect(calls.map((c) => c.body)).toEqual([
      { channel: "linkedin", styleId: "soft_3d" },
      { channel: "launchEmail", styleId: "paper_collage" },
    ]);
    expect([channelMenu("LinkedIn").value, channelMenu("Launch email hero").value]).toEqual(["soft_3d", "paper_collage"]);
    expect(container.textContent).not.toContain("Use Paper collage for launch email heroes?");
  });

  it("takes no other press while one is being saved", async () => {
    await draw({ offers: [LINKEDIN, EMAIL] });
    let done: (r: Response) => void = () => undefined;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((ok) => (done = ok))));
    await press(button("Use Soft 3D")!);
    for (const label of ["Use Soft 3D", "Keep Natural photo", "Use Paper collage", "Keep today's presets", "Save", "Reset"]) expect((button(label) as HTMLButtonElement).disabled, label).toBe(true);
    await act(async () => done(new Response(JSON.stringify({ imageStyle: SAVED }), { status: 200 })));
    expect((button("Use Paper collage") as HTMLButtonElement).disabled).toBe(false);
  });

  it("Keep leaves the style as it is and says how long it stays away", async () => {
    await draw({ offers: [LINKEDIN, EMAIL] });
    await press(button("Keep Natural photo")!);
    expect(calls).toEqual([{ url: "/api/admin/brand-kit/image-style/offer", method: "DELETE", body: { channel: "linkedin" } }]);
    expect(container.textContent).toContain("Kept as it is. YouGrow won't ask about LinkedIn again for 30 days.");
    expect(channelMenu("LinkedIn").value).toBe("natural_photo");
    // Only that one goes.
    expect(button("Use Soft 3D")).toBeUndefined();
    expect(button("Use Paper collage")).toBeDefined();
  });

  it("stays, and says so, when either can't be saved", async () => {
    await draw();
    answer = () => new Response("{}", { status: 503 });
    await press(button("Use Soft 3D")!);
    expect(container.textContent).toContain("Couldn't save. Try again.");
    await press(button("Keep Natural photo")!);
    expect(container.textContent).toContain("Couldn't keep that. Try again.");
    expect(button("Use Soft 3D")).toBeDefined();
    expect(channelMenu("LinkedIn").value).toBe("natural_photo");
  });

  it("shows a member what is offered, with nothing to press", async () => {
    await draw({ canEdit: false });
    expect(container.textContent).toContain("Use Soft 3D for LinkedIn?");
    expect([button("Use Soft 3D"), button("Keep Natural photo")]).toEqual([undefined, undefined]);
  });

  it("reads the page again after a Save, as an offer is made over the style a channel has", async () => {
    answer = () => new Response(JSON.stringify({ imageStyle: SAVED }), { status: 200 });
    await draw();
    await press(button("Save")!);
    expect(refresh).toHaveBeenCalledTimes(1);
    await draw({ offers: [] });
    await press(button("Save")!);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("reads it again after a Reset too", async () => {
    vi.stubGlobal("confirm", () => true);
    await draw();
    await press(button("Reset")!);
    expect(calls).toEqual([{ url: "/api/admin/brand-kit/image-style", method: "DELETE", body: null }]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
