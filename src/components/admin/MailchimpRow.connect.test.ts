// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MailchimpConnectionView } from "@/lib/mailchimp/connection";
import { MAILCHIMP_CHECK_WORDS, MAILCHIMP_UNSUBSCRIBE_WORDS, MAILCHIMP_WORDS as W, mailchimpConnectError } from "@/lib/mailchimp/connectWords";
import { MailchimpRow } from "./MailchimpRow";

/** The Mailchimp row, clicked through: connect, change, disconnect, and what each refusal says. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = "made-up-test-key-us21";
const BIKES = { id: "bikes", name: "Bike shop news", people: 1204 };
const VIP = { id: "vip", name: "VIP riders", people: 1 };
const NONE: MailchimpConnectionView = { configured: true, connected: false, check: null, audience: null, unsubscribes: null, shared: false };
const ON: MailchimpConnectionView = { ...NONE, connected: true, check: "ok", audience: BIKES, unsubscribes: "on" };

let root: Root;
let host: HTMLDivElement;
let view: MailchimpConnectionView | null;
let answers: Record<string, { status: number; body: unknown; then?: () => void }>;
let sent: Array<{ call: string; body: unknown }>;

const text = () => host.textContent ?? "";
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label) ?? null;
const click = async (label: string) => act(async () => button(label)!.click());
const keyBox = () => host.querySelector<HTMLInputElement>("input[type=password]");
async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(keyBox()!, value);
    keyBox()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function mount(canEdit = true) {
  await act(async () => root.render(createElement(MailchimpRow, { canEdit, mark: null })));
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  view = NONE;
  sent = [];
  answers = {
    POST: { status: 200, body: { audiences: [VIP, BIKES], serverPrefix: "us21" } },
    PUT: { status: 200, body: { ok: true, unsubscribes: "on" }, then: () => (view = ON) },
    DELETE: { status: 200, body: { ok: true }, then: () => (view = NONE) },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "GET") return view ? Response.json(view) : Response.json({ error: "unauthorized" }, { status: 401 });
      sent.push({ call: `${method} ${url}`, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const a = answers[method]!;
      if (a.status === 200) a.then?.();
      return Response.json(a.body, { status: a.status });
    }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("connecting", () => {
  it("finds the pasted key's audiences, saves the one picked with the key's data centre, and forgets the key", async () => {
    await mount();
    expect(text()).toContain(W.notConnected);
    await click(W.connect);
    expect(button(W.find)!.disabled).toBe(true);
    await type(` ${KEY} `);
    await click(W.find);
    expect([...host.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["VIP riders (1 person)", "Bike shop news (1,204 people)"]);
    expect(text()).toContain(W.whoJoins);
    await click(W.save);
    expect(sent).toEqual([
      { call: "POST /api/admin/settings/mailchimp/connection", body: { apiKey: KEY } },
      { call: "PUT /api/admin/settings/mailchimp", body: { apiKey: KEY, audienceId: "vip", serverPrefix: "us21" } },
    ]);
    expect(text()).toContain("Connected to Bike shop news, 1,204 people.");
    expect(keyBox()).toBeNull();
    expect(host.innerHTML).not.toContain(KEY);
  });

  it("says what was wrong and keeps the form open, and looks again after a new key", async () => {
    await mount();
    await click(W.connect);
    await type("made-up-wrong-key-us21");
    answers.POST = { status: 400, body: { error: "key_refused" } };
    await click(W.find);
    expect(host.querySelector("[role=alert]")!.textContent).toBe(mailchimpConnectError("key_refused"));
    answers.POST = { status: 200, body: { audiences: [], serverPrefix: "us21" } };
    await click(W.find);
    expect(host.querySelector("[role=alert]")!.textContent).toBe(W.noAudiences);
    answers.POST = { status: 200, body: { audiences: [BIKES], serverPrefix: "us21" } };
    await click(W.find);
    answers.PUT = { status: 409, body: { error: "audience_in_use" } };
    await click(W.save);
    expect(host.querySelector("[role=alert]")!.textContent).toBe(mailchimpConnectError("audience_in_use"));
    // Another key means other audiences: the picked one goes.
    await type(KEY);
    expect(host.querySelector("select")).toBeNull();
    expect(button(W.find)).not.toBeNull();
  });
});

describe("a connected account", () => {
  it("changes the audience with the saved key, starting from the one in use", async () => {
    view = ON;
    await mount();
    await click(W.change);
    expect(text()).toContain(W.keyKept);
    await click(W.find);
    expect(host.querySelector("select")!.value).toBe("bikes");
    await click(W.save);
    expect(sent.map((s) => s.body)).toEqual([{}, { audienceId: "bikes", serverPrefix: "us21" }]);
  });

  it("needs a new key when Mailchimp no longer takes the old one", async () => {
    view = { ...ON, check: "key_refused", audience: null, unsubscribes: null };
    await mount();
    expect(text()).toContain(MAILCHIMP_CHECK_WORDS.key_refused);
    await click(W.change);
    expect(text()).not.toContain(W.keyKept);
    expect(button(W.find)!.disabled).toBe(true);
  });

  it("asks before it disconnects, and says so when it couldn't", async () => {
    view = ON;
    await mount();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await click(W.disconnect);
    expect(confirm).toHaveBeenCalledWith(W.confirmDisconnect(false));
    expect(sent).toEqual([]);
    confirm.mockReturnValue(true);
    answers.DELETE = { status: 401, body: { error: "unauthorized" } };
    await click(W.disconnect);
    expect(host.querySelector("[role=alert]")!.textContent).toBe(mailchimpConnectError("unauthorized"));
    answers.DELETE = { status: 200, body: { ok: true }, then: () => (view = NONE) };
    await click(W.disconnect);
    expect(sent.at(-1)!.call).toBe("DELETE /api/admin/settings/mailchimp/connection");
    expect(text()).toContain(W.notConnected);
    expect(button(W.connect)).not.toBeNull();
  });

  it("asks Mailchimp about unsubscribes again without changing anything", async () => {
    view = { ...ON, unsubscribes: "off" };
    await mount();
    expect(text()).toContain(MAILCHIMP_UNSUBSCRIBE_WORDS.off);
    await click(W.tryAgain);
    expect(sent).toEqual([{ call: "PUT /api/admin/settings/mailchimp", body: {} }]);
    expect(text()).toContain(W.hears);
    expect(button(W.tryAgain)).toBeNull();
  });
});

describe("who can do what", () => {
  it("shows a member the connection with nothing to press", async () => {
    view = { ...ON, unsubscribes: "off" };
    await mount(false);
    expect(text()).toContain("Connected to Bike shop news");
    expect(host.querySelectorAll("button")).toHaveLength(0);
  });

  it("offers no key box where a key can't be kept safe, and says when the status didn't load", async () => {
    view = { ...NONE, configured: false };
    await mount();
    expect(text()).toContain(W.notSetUp);
    expect(host.querySelectorAll("button")).toHaveLength(0);
    act(() => root.unmount());
    root = createRoot(host);
    view = null;
    await mount();
    expect(text()).toContain(W.loadFailed);
  });
});
