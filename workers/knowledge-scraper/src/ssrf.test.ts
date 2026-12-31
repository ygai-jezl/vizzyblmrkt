import type { AddressInfo, LookupFunction } from "node:net";
import http from "node:http";
import { brotliCompressSync, deflateRawSync, deflateSync, gzipSync, zstdCompressSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What a brand types, and where its pages point, may name this machine, the network this Job runs in
// or the cloud's metadata server. None of them may ever be reached.
const dns = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("node:dns/promises", () => dns);

// https is stood in for by plain http to a small server on this machine, which stands for every site.
// It still connects the way https does: the host is looked up by the reader's own agent, and
// `connected` keeps the addresses that gave, and `agent` how it was told to connect.
const site = vi.hoisted(() => ({ port: 0, connected: [] as string[][], agent: null as unknown }));
vi.mock("node:https", async () => {
  const plain = (await vi.importActual<{ default: typeof http }>("node:http")).default;
  class Agent {
    constructor(readonly options: { lookup: LookupFunction }) {
      site.agent = options;
    }
  }
  const get = (url: URL, { agent, ...options }: { agent: Agent; headers: Record<string, string>; signal: AbortSignal }, answered: (res: http.IncomingMessage) => void) => {
    const lookup: LookupFunction = (host, how, done) =>
      agent.options.lookup(host, how, (err, found) => {
        if (err) return done(err, []);
        site.connected.push((found as { address: string }[]).map((a) => a.address));
        done(null, [{ address: "127.0.0.1", family: 4 }]);
      });
    return plain.get({ host: url.hostname, port: site.port, path: url.pathname, agent: false, autoSelectFamily: true, lookup, ...options } as http.RequestOptions, answered);
  };
  return { default: { Agent, get } };
});

const { ADDRESS_MS, assertPublicUrl, fetchHtml, isHostPublic, publicAddresses } = await import("./ssrf");

const at = (...addresses: string[]) => addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

let server: http.Server;
let answer: http.RequestListener;
let asked: string[];
beforeEach(async () => {
  dns.lookup.mockReset();
  dns.lookup.mockResolvedValue(at("93.184.216.34"));
  asked = [];
  site.connected = [];
  server = http.createServer((req, res) => {
    asked.push(`${req.headers.host}${req.url}`);
    answer(req, res);
  });
  await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
  site.port = (server.address() as AddressInfo).port;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((down) => server.close(down));
});

describe("where the reader may go", () => {
  it("gives back a host's addresses when every one is public", async () => {
    dns.lookup.mockResolvedValue(at("93.184.216.34", "2606:2800:220:1::1"));
    expect(await publicAddresses("fernhill.example")).toEqual(at("93.184.216.34", "2606:2800:220:1::1"));
    expect(await isHostPublic("fernhill.example")).toBe(true);
  });

  it("refuses a host with one private address among its own, in every range the app refuses", async () => {
    for (const inside of [
      "127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "0.0.0.0", "169.254.169.254",
      "100.64.0.1", "192.0.0.170", "198.18.0.1", "224.0.0.1", "255.255.255.255",
      "::1", "::", "fd20:ce::254", "fe80::1", "ff02::1", "::ffff:10.0.0.1", "::ffff:a9fe:a9fe", "64:ff9b::a9fe:a9fe", "2002:7f00:1::",
    ]) {
      dns.lookup.mockResolvedValue(at("93.184.216.34", inside));
      await expect(publicAddresses("fernhill.example"), inside).rejects.toThrow("host_private");
      expect(await isHostPublic("fernhill.example"), inside).toBe(false);
    }
  });

  it("refuses a private name without looking it up, and one that doesn't resolve", async () => {
    for (const name of ["localhost", "LOCALHOST.", "db.localhost", "metadata.google.internal", "metadata.google.internal.", "printer.local", ""]) {
      await expect(publicAddresses(name), name).rejects.toThrow("host_blocked");
    }
    expect(dns.lookup).not.toHaveBeenCalled();
    dns.lookup.mockResolvedValue([]);
    await expect(publicAddresses("nowhere.example")).rejects.toThrow("host_unresolved");
    dns.lookup.mockRejectedValue(new Error("ENOTFOUND"));
    expect(await isHostPublic("nowhere.example")).toBe(false);
  });

  it("opens https only", async () => {
    await expect(assertPublicUrl("http://fernhill.example/")).rejects.toThrow("scheme_not_https");
    await expect(assertPublicUrl("not an address")).rejects.toThrow("invalid_url");
    expect((await assertPublicUrl("https://fernhill.example/a")).href).toBe("https://fernhill.example/a");
  });
});

describe("reading a page", () => {
  const PAGE = "<main>Bread, baked at five every morning. \u00a34.</main>";
  const html = { "content-type": "text/html; charset=utf-8" };
  const read = (url = "https://fernhill.example/", options = {}) => fetchHtml(url, { "User-Agent": "Reader/1.0" }, options);

  it("gives back its HTML, packed or plain, with the reader's name on the request", async () => {
    const sent: http.IncomingHttpHeaders[] = [];
    for (const [encoding, body] of [
      [null, PAGE],
      ["identity", PAGE],
      ["gzip", gzipSync(PAGE)],
      ["GZIP", gzipSync(PAGE)],
      ["gzip", gzipSync(PAGE).subarray(0, -8)], // cut short of its checksum, which browsers let pass
      // Only gzip is asked for. These are what servers send all the same.
      ["x-gzip", gzipSync(PAGE)],
      ["deflate", deflateSync(PAGE)],
      ["deflate", deflateRawSync(PAGE)],
      ["br", brotliCompressSync(PAGE)],
      ["zstd", zstdCompressSync(PAGE)],
      ["gzip, br", brotliCompressSync(gzipSync(PAGE))],
      // And these say nothing about packing: the page comes as it is.
      ["none", PAGE],
      ["utf-8", PAGE],
      ["gzip, none", PAGE],
      ["", PAGE],
    ] as const) {
      answer = (req, res) => {
        sent.push(req.headers);
        res.writeHead(200, { ...html, ...(encoding === null ? {} : { "content-encoding": encoding }) }).end(body);
      };
      expect(await read(), `${encoding}`).toBe(PAGE);
    }
    expect(sent[0]).toMatchObject({ "user-agent": "Reader/1.0", "accept-encoding": "gzip" });
  });

  it("gives back nothing at all for an empty page, and fails on one that isn't packed as it says", async () => {
    answer = (_req, res) => void res.writeHead(200, { ...html, "content-encoding": "br" }).end();
    expect(await read()).toBe("");
    answer = (_req, res) => void res.writeHead(200, { ...html, "content-encoding": "gzip" }).end(PAGE);
    await expect(read()).rejects.toThrow();
  });

  it("gives back nothing for an address that answers with anything but a page", async () => {
    for (const [status, type] of [[404, "text/html"], [500, "text/html"], [304, "text/html"], [200, "application/pdf"], [200, ""]] as const) {
      answer = (_req, res) => void res.writeHead(status, type ? { "content-type": type } : {}).end("x");
      expect(await read(), `${status} ${type}`).toBeNull();
    }
  });

  it("hangs up on what it won't read, however much of it is still to come", async () => {
    for (const head of [{ "content-type": "video/mp4" }, { location: "https://fernhill.example/page" }]) {
      let left: () => void;
      const hungUp = new Promise<void>((r) => (left = r));
      answer = (req, res) => {
        if (req.url === "/page") return void res.writeHead(200, html).end(PAGE);
        req.socket.once("close", () => left());
        res.writeHead("location" in head ? 302 : 200, head as http.OutgoingHttpHeaders).write("and on it goes");
      };
      expect(await read()).toBe("location" in head ? PAGE : null);
      await hungUp;
    }
  });

  it("follows a redirect one step at a time, and screens each like the first", async () => {
    const to = (location: string): http.RequestListener => (req, res) => (req.url === "/new" ? res.writeHead(200, html).end(PAGE) : res.writeHead(302, { location }).end());
    answer = to("/new");
    expect(await read()).toBe(PAGE);
    answer = to("http://fernhill.example/new");
    await expect(read()).rejects.toThrow("scheme_not_https");
    dns.lookup.mockImplementation(async (host: string) => (host === "inside.example" ? at("10.0.0.1") : at("93.184.216.34")));
    answer = to("https://inside.example/new");
    await expect(read()).rejects.toThrow("host_private");
    answer = to("/again");
    await expect(read("https://fernhill.example/", { maxRedirects: 2 })).rejects.toThrow("too_many_redirects");
    expect(asked.filter((a) => a.startsWith("inside.example"))).toEqual([]);
    expect(asked).toHaveLength(2 + 1 + 1 + 3);
  });

  it("connects to the addresses that were screened, and to none when the name answers otherwise by then", async () => {
    answer = (_req, res) => void res.writeHead(200, html).end(PAGE);
    dns.lookup.mockResolvedValue(at("93.184.216.34", "2606:2800:220:1::1"));
    await read();
    expect(site.connected).toEqual([["93.184.216.34", "2606:2800:220:1::1"]]);
    // It tries each of them, and gives a slow one time to answer (see ADDRESS_MS).
    expect(site.agent).toMatchObject({ autoSelectFamily: true, autoSelectFamilyAttemptTimeout: ADDRESS_MS, keepAlive: false });
    asked = [];
    dns.lookup.mockResolvedValueOnce(at("93.184.216.34")).mockResolvedValue(at("169.254.169.254"));
    await expect(read()).rejects.toThrow("host_private");
    expect(asked).toEqual([]);
  });

  it("gives up on a site that stops answering, before its page or halfway through it, and hangs up", async () => {
    for (const start of ["", "<main>Bread, bak"]) {
      let left: () => void;
      const hungUp = new Promise<void>((r) => (left = r));
      answer = (req, res) => {
        req.socket.once("close", () => left());
        if (start) res.writeHead(200, html).write(start);
      };
      await expect(read("https://fernhill.example/", { timeoutMs: 100 }), start).rejects.toThrow();
      await hungUp;
    }
  });
});
