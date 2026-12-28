import { beforeEach, describe, expect, it, vi } from "vitest";

// The headless browser's setup, with Playwright stood in for: what it is launched with, what its route
// handler lets through, and that nothing is left running. The gate itself is in gate.test.ts.
const gate = vi.hoisted(() => ({ url: "http://127.0.0.1:4567", close: vi.fn(async () => {}) }));
const openGate = vi.hoisted(() => vi.fn());
vi.mock("./gate", () => ({ openGate }));
const isHostPublic = vi.hoisted(() => vi.fn());
vi.mock("./ssrf", () => ({ isHostPublic }));

const browser = vi.hoisted(() => ({
  launch: vi.fn(),
  close: vi.fn(async () => {}),
  handler: null as null | ((route: unknown) => Promise<unknown>),
  url: "https://fernhill.example/",
  /** A script on the page never stops, so nothing can be read from it, and the wait for it runs out. */
  stuck: false,
}));
vi.mock("playwright", () => ({ chromium: { launch: browser.launch } }));
const waits = vi.hoisted(() => [] as number[]);
vi.mock("node:timers/promises", () => ({
  setTimeout: (ms: number, value: unknown) => {
    waits.push(ms);
    return new Promise((r) => browser.stuck && r(value));
  },
}));

const { closeBrowser, renderPage } = await import("./render");

const page = {
  goto: async () => {},
  waitForLoadState: async () => {},
  waitForTimeout: async () => {},
  url: () => browser.url,
  content: () => new Promise((r) => !browser.stuck && r("<main>written by a script</main>")),
};
const context = {
  route: async (_pattern: string, handler: (route: unknown) => Promise<unknown>) => {
    browser.handler = handler;
  },
  newPage: async () => page,
  close: vi.fn(async () => {}),
};

beforeEach(async () => {
  await closeBrowser();
  vi.clearAllMocks();
  browser.url = "https://fernhill.example/";
  browser.stuck = false;
  openGate.mockResolvedValue(gate);
  isHostPublic.mockImplementation(async (host: string) => host.endsWith("fernhill.example"));
  browser.launch.mockResolvedValue({ newContext: async () => context, close: browser.close });
});

describe("the headless browser", () => {
  it("goes out through the gate and no other way, and both close together", async () => {
    expect(await renderPage("https://fernhill.example/")).toContain("written by a script");
    await renderPage("https://fernhill.example/two");
    expect(browser.launch).toHaveBeenCalledTimes(1);
    // Without the bypass rule Chromium goes straight to this machine and to the metadata server.
    expect(browser.launch.mock.calls[0]![0]).toMatchObject({ proxy: { server: gate.url, bypass: "<-loopback>" } });
    expect(browser.launch.mock.calls[0]![0].args).toContain("--force-webrtc-ip-handling-policy=disable_non_proxied_udp");
    await closeBrowser();
    expect(browser.close).toHaveBeenCalledTimes(1);
    expect(gate.close).toHaveBeenCalledTimes(1);
    await closeBrowser();
    expect(gate.close).toHaveBeenCalledTimes(1);
  });

  it("never starts without the gate, leaves none behind when it can't start, and says so once a crawl", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    openGate.mockRejectedValue(new Error("no port"));
    expect(await renderPage("https://fernhill.example/")).toBeNull();
    expect(await renderPage("https://fernhill.example/two")).toBeNull();
    expect(browser.launch).not.toHaveBeenCalled();
    expect(warn.mock.calls).toEqual([[expect.stringContaining("pages written by scripts are skipped"), "no port"]]);
    await closeBrowser();
    openGate.mockResolvedValue(gate);
    browser.launch.mockRejectedValue(new Error("no chromium"));
    expect(await renderPage("https://fernhill.example/")).toBeNull();
    expect(gate.close).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("gives up on a page whose scripts never stop, and closes it", async () => {
    browser.stuck = true;
    expect(await renderPage("https://fernhill.example/")).toBeNull();
    expect(waits.at(-1)).toBe(10_000);
    expect(context.close).toHaveBeenCalledTimes(1);
  });

  it("lets a page ask for https from public hosts, and nothing else", async () => {
    await renderPage("https://fernhill.example/");
    const ask = async (url: string, type = "script") => {
      let did = "";
      await browser.handler!({ request: () => ({ url: () => url, resourceType: () => type }), abort: () => (did = "refused"), continue: () => (did = "let through") });
      return did;
    };
    expect(await ask("https://fernhill.example/app.js")).toBe("let through");
    expect(await ask("https://cdn.fernhill.example/data.json", "fetch")).toBe("let through");
    for (const url of ["http://fernhill.example/app.js", "https://127.0.0.1/", "https://inside.example/", "ftp://fernhill.example/", "file:///etc/hosts", "nonsense"]) {
      expect(await ask(url), url).toBe("refused");
    }
    for (const type of ["image", "media", "font", "stylesheet"]) expect(await ask("https://fernhill.example/x", type), type).toBe("refused");
    isHostPublic.mockRejectedValue(new Error("dns"));
    expect(await ask("https://fernhill.example/app.js")).toBe("refused");
  });

  it("reads nothing when the page led itself anywhere but https", async () => {
    for (const url of ["http://fernhill.example/", "chrome-error://chromewebdata/", "about:blank"]) {
      browser.url = url;
      expect(await renderPage("https://fernhill.example/"), url).toBeNull();
    }
  });
});
