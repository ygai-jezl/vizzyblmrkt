import { beforeEach, describe, expect, it, vi } from "vitest";

// A picture of one public page, with the browser stood in for. What the browser may reach is in
// render.test.ts and gate.test.ts; this is what is taken, where it goes, and what is said when there is none.
const openWindow = vi.hoisted(() => vi.fn());
const closeBrowser = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./render", () => ({ openWindow, closeBrowser, NAV_TIMEOUT_MS: 20_000, IDLE_TIMEOUT_MS: 8_000 }));
const assertPublicUrl = vi.hoisted(() => vi.fn());
vi.mock("./ssrf", () => ({ assertPublicUrl }));

/** A wait never ends here, unless the page is stuck, and then it's what ends it. */
const clock = vi.hoisted(() => ({ runsOut: false, waits: [] as number[] }));
vi.mock("node:timers/promises", () => ({
  setTimeout: (ms: number, value: unknown) => {
    clock.waits.push(ms);
    return new Promise((done) => clock.runsOut && done(value));
  },
}));

const { putFile, readScreensEnv, runScreens } = await import("./screens");

const putAt = { computer: "https://storage.googleapis.com/u?c", phone: "https://storage.googleapis.com/u?p", result: "https://storage.googleapis.com/u?r" };
/** How the site behaves, for each window opened in turn. */
let site: { status?: number; url?: string; fails?: string; stuck?: boolean }[];
const closed = vi.fn();
const put = vi.fn(async (_address: string, _file: Buffer | string, _type: string) => {});
const answer = () => JSON.parse(String(put.mock.calls.at(-1)![1]));
const where = () => put.mock.calls.map(([address]) => address.at(-1));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  site = [{}, {}];
  Object.assign(clock, { runsOut: false, waits: [] });
  put.mockImplementation(async () => {});
  assertPublicUrl.mockImplementation(async (url: string) => new URL(url));
  openWindow.mockImplementation(async ({ viewport }: { viewport: { width: number } }) => {
    const here = site.shift()!;
    return {
      newPage: async () => ({
        goto: async () => {
          if (here.fails) throw new Error(here.fails);
          return { status: () => here.status ?? 200 };
        },
        waitForLoadState: async () => Promise.reject(new Error("never quiet")),
        waitForTimeout: async () => {},
        evaluate: async () => (here.stuck ? new Promise(() => {}) : Promise.reject(new Error("no"))),
        url: () => here.url ?? "https://stillpoint.example/",
        title: async () => "Stillpoint Yoga",
        screenshot: async () => Buffer.from(`${viewport.width}`),
      }),
      close: async () => closed(),
    };
  });
});

describe("a picture of a public page", () => {
  it("is taken at a computer's size and a phone's, and the answer goes last", async () => {
    await runScreens({ url: "https://stillpoint.example/#prices", putAt }, put);
    expect(put.mock.calls.map(([address, file, type]) => [address.at(-1), String(file), type])).toEqual([
      ["c", "1440", "image/png"],
      ["p", "390", "image/png"],
      ["r", '{"title":"Stillpoint Yoga"}', "application/json"],
    ]);
    // As the app knows them: SCREEN_DENSITY in src/lib/productScreens/sizes.ts.
    expect(openWindow.mock.calls.map(([options]) => options.deviceScaleFactor)).toEqual([2, 3]);
    for (const [options, leftOut] of openWindow.mock.calls) expect([options.serviceWorkers, options.acceptDownloads, [...leftOut]]).toEqual(["block", false, ["media"]]);
    expect([closed.mock.calls.length, closeBrowser.mock.calls.length]).toEqual([2, 1]);
  });

  it("opens nothing that isn't public, and says so", async () => {
    assertPublicUrl.mockRejectedValue(new Error("host_blocked"));
    await runScreens({ url: "https://inside.example/", putAt }, put);
    expect([openWindow.mock.calls.length, where(), answer()]).toEqual([0, ["r"], { title: "", problem: "cant_open" }]);
  });

  it("keeps the one size that came out, and says why when none did", async () => {
    site = [{ fails: "timeout" }, {}];
    await runScreens({ url: "https://stillpoint.example/", putAt }, put);
    expect([where(), answer()]).toEqual([["p", "r"], { title: "Stillpoint Yoga" }]);

    site = [{ status: 403 }, { fails: "timeout" }];
    await runScreens({ url: "https://stillpoint.example/", putAt }, put);
    expect(answer()).toEqual({ title: "", problem: "refused" });

    for (const [status, problem] of [[429, "refused"], [404, "cant_open"], [500, "cant_open"]] as const) {
      site = [{ status }, { status }];
      await runScreens({ url: "https://stillpoint.example/", putAt }, put);
      expect(answer(), String(status)).toEqual({ title: "", problem });
    }

    site = [{ url: "chrome-error://chromewebdata/" }, { url: "http://stillpoint.example/" }];
    await runScreens({ url: "https://stillpoint.example/", putAt }, put);
    expect(answer()).toEqual({ title: "", problem: "cant_open" });
  });

  it("gives up on a page whose scripts never stop, and on a browser that won't close, and still answers", async () => {
    site = [{ stuck: true }, { stuck: true }];
    clock.runsOut = true;
    closeBrowser.mockReturnValueOnce(new Promise(() => {}));
    await runScreens({ url: "https://stillpoint.example/", putAt }, put);
    expect([where(), answer()]).toEqual([["r"], { title: "", problem: "cant_open" }]);
    // The app stops waiting after 6 minutes: ANSWERS_WITHIN_MS in src/lib/tenant/waitingScreens.ts.
    expect(clock.waits).toEqual([75_000, 75_000, 5_000]);
  });

  it("says there is none when it couldn't be put away", async () => {
    put.mockImplementation(async (address) => (address === putAt.result ? undefined : Promise.reject(new Error("gone"))));
    await runScreens({ url: "https://stillpoint.example/", putAt }, put);
    expect(answer()).toEqual({ title: "", problem: "cant_open" });
  });

  it("knows the page and the addresses, and nothing about whose they are", () => {
    expect(readScreensEnv({ PAGE_URL: "https://stillpoint.example/", PUT_AT: JSON.stringify(putAt) })).toEqual({ url: "https://stillpoint.example/", putAt });
    for (const env of [{}, { PAGE_URL: "https://stillpoint.example/" }, { PAGE_URL: "", PUT_AT: JSON.stringify(putAt) }, { PAGE_URL: "x", PUT_AT: "{}" }]) expect(() => readScreensEnv(env)).toThrow();
  });
});

describe("putting a file away", () => {
  it("sends it to Google Cloud Storage and nowhere else", async () => {
    const fetched = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetched);
    await putFile(putAt.computer, Buffer.from("png"), "image/png");
    expect(fetched).toHaveBeenCalledWith(new URL(putAt.computer), expect.objectContaining({ method: "PUT", redirect: "error" }));
    for (const address of ["http://storage.googleapis.com/u", "https://storage.example/u", "https://googleapis.com.example/u", "https://10.0.0.1/"]) await expect(putFile(address, "x", "image/png")).rejects.toThrow("not an address");
    expect(fetched).toHaveBeenCalledTimes(1);
    fetched.mockResolvedValue(new Response(null, { status: 410 }));
    await expect(putFile(putAt.computer, "x", "image/png")).rejects.toThrow("410");
    vi.unstubAllGlobals();
  });
});
