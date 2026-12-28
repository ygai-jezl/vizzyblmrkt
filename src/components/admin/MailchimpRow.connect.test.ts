// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MailchimpConnectionView } from "@/lib/mailchimp/connection";
import { MAILCHIMP_CHECK_WORDS, MAILCHIMP_FIX_BY_RUNNER, MAILCHIMP_UNSUBSCRIBE_WORDS, MAILCHIMP_WORDS as W, mailchimpConnectError } from "@/lib/mailchimp/connectWords";
import { MailchimpRow } from "./MailchimpRow";

/** The Mailchimp row, clicked through: connect, change, disconnect, and what each refusal says. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = "made-up-test-key-us21";
const BIKES = { id: "bikes", name: "Bike shop news", people: 1204 };
const VIP = { id: "vip", name: "VIP riders", people: 1 };
const NONE: MailchimpConnectionView = { configured: true, connected: false, check: null, audience: null, audienceId: null, unsubscribes: null, shared: false };
const ON: MailchimpConnectionView = { ...NONE, connected: true, check: "ok", audience: BIKES, audienceId: "bikes", unsubscribes: "on" };

let root: Root;
let host: HTMLDivElement;
let view: MailchimpConnectionView | null;
let answers: Record<string, { status: number; body: unknown; then?: (sent: { audienceId?: string }) => void }>;
let lost: boolean;
let sent: Array<{ call: string; body: unknown }>;

const text = () => host.textContent ?? "";
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label) ?? null;
const pick = async (id: string) =>
  act(async () => {
    const select = host.querySelector("select")!;
    select.value = id;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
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
  lost = false;
  answers = {
    POST: { status: 200, body: { audiences: [VIP, BIKES], serverPrefix: "us21" } },
    PUT: { status: 200, body: { ok: true, unsubscribes: "on" }, then: (b) => (view = { ...ON, audience: [BIKES, VIP].find((a) => a.id === (b.audienceId ?? "bikes"))!, audienceId: b.audienceId ?? "bikes" }) },
    DELETE: { status: 200, body: { ok: true }, then: () => (view = NONE) },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "GET") return view ? Response.json(view) : Response.json({ error: "unauthorized" }, { status: 401 });
      sent.push({ call: `${method} ${url}`, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const a = answers[method]!;
      if (a.status === 200) a.then?.((sent.at(-1)!.body ?? {}) as { audienceId?: string });
      if (lost) throw new Error("no reply");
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
    expect(document.activeElement).toBe(keyBox());
    await type(` ${KEY} `);
    await click(W.find);
    expect([...host.querySelectorAll("option")].map((o) => o.textContent)).toEqual([W.pick, "VIP riders (1 person)", "Bike shop news (1,204 people)"]);
    expect(text()).toContain(W.whoJoins);
    // Several audiences: nothing is picked for them.
    expect(button(W.save)!.disabled).toBe(true);
    await pick("vip");
    expect(text()).not.toContain(W.leaves);
    await click(W.save);
    expect(sent).toEqual([
      { call: "POST /api/admin/settings/mailchimp/connection", body: { apiKey: KEY } },
      { call: "PUT /api/admin/settings/mailchimp", body: { apiKey: KEY, audienceId: "vip", serverPrefix: "us21" } },
    ]);
    expect(text()).toContain("Connected to VIP riders, 1 person.");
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

  it("warns what leaving an audience means before it is changed", async () => {
    view = ON;
    await mount();
    await click(W.change);
    await click(W.find);
    expect(text()).not.toContain(W.leaves);
    await pick("vip");
    expect(text()).toContain(W.leaves);
  });

  it("renewing an expired key keeps the audience in use picked, and picks no other when the key can't see it", async () => {
    view = { ...ON, check: "key_refused", audience: null, unsubscribes: null };
    await mount();
    await click(W.change);
    await type(KEY);
    await click(W.find);
    expect(host.querySelector("select")!.value).toBe("bikes");
    answers.POST = { status: 200, body: { audiences: [VIP], serverPrefix: "us21" } };
    await type("made-up-newer-key-us9");
    await click(W.find);
    expect(host.querySelector("select")!.value).toBe("");
    expect(text()).toContain(W.notSeen);
    expect(button(W.save)!.disabled).toBe(true);
  });

  it("never points at a button that isn't there when a new key couldn't be kept safe", async () => {
    view = { ...ON, configured: false, check: "key_locked", audience: null, unsubscribes: null };
    await mount();
    expect(button(W.change)).toBeNull();
    expect(text()).toContain(MAILCHIMP_FIX_BY_RUNNER);
    expect(text()).not.toContain("presses Change");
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

  it("doesn't claim nothing was saved when YouGrow's reply was lost, nor show the old lines when it can't read them back", async () => {
    view = ON;
    await mount();
    await click(W.change);
    await click(W.find);
    lost = true;
    await click(W.save);
    expect(host.querySelector("[role=alert]")!.textContent).toBe(mailchimpConnectError("no_reply"));
    lost = false;
    answers.PUT = { status: 200, body: { ok: true }, then: () => (view = null) };
    await click(W.save);
    expect(text()).toContain(W.loadFailed);
    expect(text()).not.toContain("Connected to");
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
