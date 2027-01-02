// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IdeaCount } from "@/lib/types/campaign";
import { IdeaCounts, type IdeaCountsProps } from "./IdeaCounts";

// Counts typed by hand, as an admin and a member use them (IDEA_SIGNALS_ENABLED, Work task 87).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const YEAR = new Date().getUTCFullYear();
const MARKET: IdeaCount = { id: "ic_aaaaaaaa", what: "Saturday market", n: 14, of: "boxes", on: `${YEAR}-01-01`, at: `${YEAR}-01-01T12:00:00.000Z`, by: "usr_wren" };

let root: Root;
let host: HTMLDivElement;
let sent: Array<{ url: string; method: string; body: unknown }>;
let answer: () => Response;
const text = () => (host.textContent ?? "").replace(/\s+/g, " ");
const show = (over: Partial<IdeaCountsProps> = {}) => act(async () => root.render(createElement(IdeaCounts, { campaignId: "dog-biscuits", counts: [], canEdit: true, viewerId: "usr_wren", names: {}, ...over })));
const button = (words: RegExp) => [...host.querySelectorAll("button")].find((b) => words.test(b.textContent ?? ""))!;
const press = (words: RegExp) => act(async () => button(words).click());
const type = (label: string, value: string) =>
  act(async () => {
    const el = [...host.querySelectorAll("label")].find((l) => l.textContent === label)!.querySelector("input")!;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  sent = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    sent.push({ url, method: init.method!, body: JSON.parse(String(init.body)) });
    return answer();
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("adds a count once every box is filled, and shows who typed it", async () => {
  await show();
  expect(text()).toContain("They stay here, and are never added to any other number.");
  await press(/Add a count/);
  const save = () => button(/Save it/).disabled;
  expect(save()).toBe(true);
  await type("Where or what was it?", "Saturday market");
  await type("Of what?", "boxes");
  for (const bad of ["", "1.5", "-3", "lots", "1000001"]) {
    await type("How many?", bad);
    expect(save(), bad).toBe(true);
  }
  await type("How many?", "1,200");
  expect(save()).toBe(false);
  await type("How many?", "14");
  await type("Which day?", MARKET.on);
  answer = () => Response.json({ ok: true, counts: [MARKET] });
  await press(/Save it/);
  expect(sent).toEqual([{ url: "/api/admin/campaigns/dog-biscuits/idea/counts", method: "POST", body: { what: "Saturday market", n: 14, of: "boxes", on: MARKET.on } }]);
  expect(text()).toContain("Saturday market, 1 Jan: 14 boxesTyped by you on 1 Jan.");
  expect(button(/Save it/)).toBeUndefined();
});

it("keeps what was typed when it doesn't save, and says why", async () => {
  await show();
  await press(/Add a count/);
  await type("Where or what was it?", "Fair");
  await type("How many?", "1,200");
  await type("Of what?", "boxes");
  answer = () => Response.json({ error: "counts_full" }, { status: 400 });
  await press(/Save it/);
  expect(text()).toContain("An idea keeps up to 50 counts. Remove one to add another.");
  expect([...host.querySelectorAll("input")].map((i) => i.value).slice(0, 3)).toEqual(["Fair", "1,200", "boxes"]);
  expect(sent[0]!.body).toMatchObject({ what: "Fair", n: 1200, of: "boxes" });
});

it("removes one, and gives a teammate's new count no wrong name", async () => {
  await show({ counts: [MARKET] });
  answer = () => Response.json({ ok: true, counts: [{ ...MARKET, id: "ic_bbbbbbbb", what: "Fair", by: "usr_ivy" }] });
  await press(/Remove/);
  expect(sent[0]).toMatchObject({ method: "DELETE", body: { id: "ic_aaaaaaaa" } });
  expect(text()).toContain("Fair, 1 Jan: 14 boxesTyped on 1 Jan.");
  expect(text()).not.toContain("Saturday market, ");
});

it("lets a member read them and change nothing, and shows nothing when there are none", async () => {
  await show({ counts: [MARKET], canEdit: false, viewerId: "usr_ivy", names: { usr_wren: "Wren" } });
  expect(text()).toContain("Typed by Wren on 1 Jan.");
  expect(host.querySelectorAll("button")).toHaveLength(0);
  await act(async () => root.unmount());
  root = createRoot(host);
  await show({ canEdit: false });
  expect(text()).toBe("");
});
