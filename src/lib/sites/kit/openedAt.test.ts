// @vitest-environment jsdom
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { SITES_KIT_JS } from "./generated";
import type { KitSettings } from "./kit";

/**
 * The served parts on a site made with React, Lovable or Base44, where a link changes the address
 * without loading another page. The tag on the link somebody came by is only on the first address, so
 * the parts keep it for as long as that page is open.
 */
const TAGGED = "?utm_source=linkedin&utm_medium=social&utm_campaign=glaze&utm_content=yg-7k2m9qab";
const CAME_BY = { source: "linkedin", medium: "social", campaign: "glaze", content: "yg-7k2m9qab" };
const settings: KitSettings = {
  launch: "spring", name: "Spring list", closed: false, hideCounts: true, count: null, contact: "EMAIL", names: false, questions: [],
  joinLabel: null, leaderboard: false, consent: null, locale: "en", dir: "ltr", messages: {}, recaptchaSiteKey: null, test: false,
};
let sent: Array<Record<string, unknown>> = [];

/** Goes to an address inside the page, as a router's link does, and signs up with the part there. */
async function joinsAt(...addresses: string[]): Promise<Record<string, unknown>> {
  for (const address of addresses) window.history.pushState({}, "", address);
  const part = document.createElement("yg-waitlist");
  part.setAttribute("page-key", "ygp_kiln");
  document.body.replaceChildren(part);
  const form = await vi.waitFor(() => {
    const found = part.shadowRoot?.querySelector("form");
    if (!found) throw new Error("the form isn't there yet");
    return found;
  });
  (form.elements.namedItem("email") as HTMLInputElement).value = "maya@example.com";
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  return sent[0]!;
}

// The parts can be put on a page once, so every case is of one page that was opened by a tagged link.
beforeAll(() => {
  window.fetch = vi.fn(async (href: unknown, init?: RequestInit) => {
    if (String(href).includes("/signup?")) sent.push(JSON.parse(String(init!.body)) as Record<string, unknown>);
    return Response.json(String(href).includes("/api/sites/form") ? settings : { needsVerification: true });
  }) as never;
  window.history.replaceState({}, "", `/${TAGGED}`);
  new Function(SITES_KIT_JS)();
});
beforeEach(() => {
  sent = [];
});

it("send the tag from the address somebody signs up at", async () => {
  expect(await joinsAt()).toMatchObject({ utm: CAME_BY, pageUrl: `${window.location.origin}/` });
});

it("still send it once somebody has gone on inside the page, with the page they are on now", async () => {
  expect(await joinsAt("/prices")).toMatchObject({ utm: CAME_BY, pageUrl: `${window.location.origin}/prices` });
});

it("still send it when they look round and come back", async () => {
  expect(await joinsAt("/prices", "/about", "/")).toMatchObject({ utm: CAME_BY, pageUrl: `${window.location.origin}/` });
});

it("send the tag of the address they are at now, when it has one of its own", async () => {
  expect((await joinsAt("/join?utm_source=flyer&utm_campaign=spring-fair")).utm).toEqual({ source: "flyer", campaign: "spring-fair" });
});
