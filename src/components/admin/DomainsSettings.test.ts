// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DomainsSettings } from "./DomainsSettings";

/** Settings › Sending, for a verified domain the email provider last couldn't confirm. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SURE = {
  domain: "mail.harbourkiln.example",
  status: "verified",
  dkimValid: true,
  spfValid: true,
  addedAt: "2026-12-01T09:00:00.000Z",
  verifyTxtKey: "KEY",
  records: [{ type: "CNAME", host: "mte1._domainkey.mail.harbourkiln.example", value: "dkim1.provider.example", valid: true }],
};
const DOUBTED = { ...SURE, dkimValid: false, doubtedAt: "2026-12-30T12:00:00.000Z", records: [{ ...SURE.records[0], valid: false }] };

let root: Root;
let host: HTMLDivElement;
let domains: unknown[];
let checks: unknown[];
let server: { providerConfigured: boolean; recordChecks: boolean };
const text = () => host.textContent ?? "";
const buttons = () => [...host.querySelectorAll("button")].map((b) => b.textContent);

async function mount(first: unknown) {
  domains = [first];
  await act(async () => root.render(createElement(DomainsSettings)));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  checks = [];
  server = { providerConfigured: true, recordChecks: false };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/verify")) checks.push(JSON.parse(String(init!.body)));
      return Response.json({ ok: true, senderName: "", fromLocalPart: "", fromDomain: "", replyTo: "", privacyPolicyUrl: "", domains, ...server });
    }),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const LOOK = 30_000;

describe("a verified domain that couldn't be confirmed", () => {
  it.each([false, true])("says what happens next, shows the record it couldn't find, and offers another look (record checks: %s)", async (recordChecks) => {
    server.recordChecks = recordChecks;
    await mount(DOUBTED);
    expect(text()).toContain("Verified");
    expect(text()).toContain("The last time we looked, we couldn't confirm this domain. We look again by ourselves in a few minutes, with this page open or not. If the answer is the same, it goes back to Pending.");
    // If its records are really gone, its emails are being refused.
    expect(text()).not.toMatch(/still sends|ready to send/);
    expect(text()).toContain("mte1._domainkey.mail.harbourkiln.example");
    expect(buttons()).toContain("Check again");
  });

  it("promises no look with no email provider to ask", async () => {
    server.providerConfigured = false;
    await mount(DOUBTED);
    expect(text()).toContain("The last time we looked, we couldn't confirm this domain.");
    expect(text()).not.toContain("look again");
    await wait(4 * LOOK);
    expect(checks).toEqual([]);
  });

  it("says it couldn't find a DMARC record only when it looked for one", async () => {
    await mount(DOUBTED);
    expect(text()).toContain("Apart from DMARC, a record without a tick is one we couldn't find.");
    await act(async () => root.unmount());
    root = createRoot(host);
    server.recordChecks = true;
    await mount(DOUBTED);
    expect(text()).toContain("A record without a tick is one we couldn't find.");
  });

  it("stops looking after 40 looks, and starts the count again when the domain is doubted", async () => {
    server.recordChecks = true;
    const dmarcToAdd = { ...SURE, records: [...SURE.records, { type: "TXT", host: "_dmarc.mail.harbourkiln.example", value: "v=DMARC1; p=none;", valid: false }] };
    await mount(dmarcToAdd);
    for (let i = 0; i < 39; i += 1) await wait(LOOK);
    expect(checks).toHaveLength(39);
    // The last look it would take is the one that can't confirm the domain.
    domains = [{ ...dmarcToAdd, doubtedAt: "2026-12-30T12:19:30.000Z" }];
    await wait(LOOK);
    expect(checks).toHaveLength(40);
    for (let i = 0; i < 10; i += 1) await wait(LOOK);
    expect(checks).toHaveLength(50);
    for (let i = 0; i < 40; i += 1) await wait(LOOK);
    expect(checks).toHaveLength(80);
  });

  it("looks again by itself, and the note goes once the provider confirms it", async () => {
    await mount(DOUBTED);
    expect(checks).toEqual([]);
    domains = [SURE];
    await wait(LOOK);
    expect(checks).toEqual([{ domain: "mail.harbourkiln.example", background: true }]);
    expect(text()).not.toContain("we couldn't confirm");
    // Nothing more to look for.
    await wait(4 * LOOK);
    expect(checks).toHaveLength(1);
  });

  it("a verified domain nobody doubts is left alone", async () => {
    await mount(SURE);
    expect(text()).toContain("This domain is verified and ready to use as an email sender.");
    expect(buttons()).not.toContain("Check again");
    await wait(4 * LOOK);
    expect(checks).toEqual([]);
  });
});
