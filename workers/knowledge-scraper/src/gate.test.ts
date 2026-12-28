import http from "node:http";
import net from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openGate, type Gate } from "./gate";
import { ADDRESS_MS } from "./ssrf";

// The headless browser's proxy, spoken to as a browser speaks to one. A small server on this machine
// stands for the inside: it is what a page must never reach. For the one test of a tunnel that opens,
// a stand-in look up says that same server is the public address of fernhill.example.
let reached: string[];
let inside: http.Server;
let port: number;
let gate: Gate | null = null;

beforeEach(async () => {
  reached = [];
  inside = http.createServer((req, res) => {
    reached.push(req.url ?? "");
    res.end("a page from inside");
  });
  await new Promise<void>((up) => inside.listen(0, "127.0.0.1", up));
  port = (inside.address() as net.AddressInfo).port;
});
afterEach(async () => {
  await gate?.close();
  gate = null;
  inside.closeAllConnections();
  await new Promise((down) => inside.close(down));
});

/** Send the gate one request, then `through` once it says its tunnel is open. Resolves with all that came back. */
function ask(to: Gate, request: string, through = ""): Promise<string> {
  return new Promise((done, failed) => {
    const socket = net.connect(Number(new URL(to.url).port), "127.0.0.1", () => socket.write(request));
    let answer = "";
    let sent = false;
    socket.setEncoding("utf8");
    socket.on("data", (part) => {
      answer += part;
      if (through && !sent && answer.startsWith("HTTP/1.1 200")) {
        sent = true;
        socket.write(through);
      }
    });
    socket.on("end", () => done(answer));
    socket.on("error", failed);
  });
}
const connect = (target: string) => `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`;

describe("the browser's one way out", () => {
  it("answers a plain http request itself, wherever it was going", async () => {
    gate = await openGate();
    for (const url of [`http://127.0.0.1:${port}/`, "http://169.254.169.254/computeMetadata/v1/", "http://fernhill.example/"]) {
      expect(await ask(gate, `GET ${url} HTTP/1.1\r\nHost: x\r\nMetadata-Flavor: Google\r\n\r\n`), url).toMatch(/^HTTP\/1\.1 403 /);
    }
    expect(reached).toEqual([]);
  });

  it("opens no tunnel to this machine or the network it is in, by address or by name", async () => {
    gate = await openGate();
    for (const target of [
      `127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, `[::ffff:127.0.0.1]:${port}`, `2130706433:${port}`, `0x7f.1:${port}`,
      "169.254.169.254:80", "[fd20:ce::254]:80", "metadata.google.internal:80", "10.0.0.1:443", "", "/", "%:443", "a b:443", "fernhill.example:99999",
    ]) {
      expect(await ask(gate, connect(target)), target).toMatch(/^HTTP\/1\.1 4\d\d /);
    }
    expect(reached).toEqual([]);
  });

  it("opens one to a public host, at the address that was checked, and passes everything on", async () => {
    const resolve = vi.fn(async () => [{ address: "127.0.0.1", family: 4 }]);
    gate = await openGate(resolve);
    const answer = await ask(gate, connect(`fernhill.example:${port}`), "GET /page HTTP/1.1\r\nHost: fernhill.example\r\nConnection: close\r\n\r\n");
    expect(answer).toMatch(/^HTTP\/1\.1 200 Connection Established\r\n\r\nHTTP\/1\.1 200 OK/);
    expect(answer).toContain("a page from inside");
    expect(reached).toEqual(["/page"]);
    // Looked up once: a second answer could have been another address.
    expect(resolve.mock.calls).toEqual([["fernhill.example"]]);
  });

  it("passes on what came with the request for the tunnel, before it was open", async () => {
    gate = await openGate(async () => [{ address: "127.0.0.1", family: 4 }]);
    const early = "GET /early HTTP/1.1\r\nHost: fernhill.example\r\nConnection: close\r\n\r\n";
    expect(await ask(gate, connect(`fernhill.example:${port}`) + early)).toContain("a page from inside");
    expect(reached).toEqual(["/early"]);
  });

  it("tries every address of a host, and gives a slow one time to answer", async () => {
    const dial = vi.spyOn(net, "connect");
    // Nothing listens on the first one here, as on a machine with no way to an IPv6 address.
    gate = await openGate(async () => [{ address: "::1", family: 6 }, { address: "127.0.0.1", family: 4 }]);
    expect(await ask(gate, connect(`fernhill.example:${port}`), "GET /second HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")).toContain("a page from inside");
    // Node's own quarter of a second is too short for a slow site beside a dead address.
    expect(dial.mock.calls.flat()).toContainEqual(expect.objectContaining({ host: "fernhill.example", autoSelectFamily: true, autoSelectFamilyAttemptTimeout: ADDRESS_MS }));
    dial.mockRestore();
  });

  it("goes nowhere once it has closed, not even for a name it was still looking up", async () => {
    let found: (addresses: { address: string; family: number }[]) => void;
    let lookedUp: () => void;
    const looking = new Promise<void>((r) => (lookedUp = r));
    const mine = await openGate(() => {
      lookedUp();
      return new Promise((r) => (found = r));
    });
    const dial = vi.spyOn(net, "connect");
    const answer = ask(mine, connect(`fernhill.example:${port}`)).catch(() => "");
    await looking;
    await mine.close();
    found!([{ address: "127.0.0.1", family: 4 }]);
    expect(await answer).toBe("");
    await new Promise((later) => setImmediate(later));
    // Only the browser's own connection to the gate.
    expect(dial).toHaveBeenCalledTimes(1);
    dial.mockRestore();
  });

  it("drops a tunnel that carries nothing for a while, on both sides", async () => {
    let gone: () => void;
    const siteLeft = new Promise<void>((r) => (gone = r));
    const quiet = net.createServer((s) => void s.on("close", () => gone()).on("error", () => {}));
    await new Promise<void>((up) => quiet.listen(0, "127.0.0.1", up));
    gate = await openGate(async () => [{ address: "127.0.0.1", family: 4 }], 60);
    // ask() resolves once the gate hangs up on the browser.
    expect(await ask(gate, connect(`fernhill.example:${(quiet.address() as net.AddressInfo).port}`))).toBe("HTTP/1.1 200 Connection Established\r\n\r\n");
    await siteLeft;
    await new Promise((down) => quiet.close(down));
  });

  it("loses nothing of a page when the site hangs up right after it, however slowly the browser reads", async () => {
    const site = net.createServer((s) => s.end(Buffer.alloc(2_000_000, "x")));
    await new Promise<void>((up) => site.listen(0, "127.0.0.1", up));
    gate = await openGate(async () => [{ address: "127.0.0.1", family: 4 }]);
    const browser = net.connect(Number(new URL(gate.url).port), "127.0.0.1", () => browser.write(connect(`fernhill.example:${(site.address() as net.AddressInfo).port}`)));
    let got = 0;
    for await (const part of browser) {
      got += (part as Buffer).length;
      await new Promise((later) => setTimeout(later, 1));
    }
    expect(got).toBe(2_000_000 + "HTTP/1.1 200 Connection Established\r\n\r\n".length);
    await new Promise((down) => site.close(down));
  });

  it("hangs up on the site when the browser goes", async () => {
    let gone: () => void;
    const siteLeft = new Promise<void>((r) => (gone = r));
    const site = net.createServer((s) => {
      s.on("close", () => gone());
      s.on("error", () => {});
      s.write("still talking");
    });
    await new Promise<void>((up) => site.listen(0, "127.0.0.1", up));
    gate = await openGate(async () => [{ address: "127.0.0.1", family: 4 }]);
    const browser = net.connect(Number(new URL(gate.url).port), "127.0.0.1", () => browser.write(connect(`fernhill.example:${(site.address() as net.AddressInfo).port}`)));
    await new Promise((open) => browser.once("data", open));
    browser.resetAndDestroy();
    await siteLeft;
    await new Promise((down) => site.close(down));
  });

  it("says so when the site can't be reached, and keeps going", async () => {
    const shut = net.createServer();
    await new Promise<void>((up) => shut.listen(0, "127.0.0.1", up));
    const nobody = (shut.address() as net.AddressInfo).port;
    await new Promise((down) => shut.close(down));
    gate = await openGate(async () => [{ address: "127.0.0.1", family: 4 }]);
    expect(await ask(gate, connect(`fernhill.example:${nobody}`))).toMatch(/^HTTP\/1\.1 502 /);
    expect(await ask(gate, "GET http://fernhill.example/ HTTP/1.1\r\nHost: x\r\n\r\n")).toMatch(/^HTTP\/1\.1 403 /);
  });

  it("drops its open tunnels when it closes, so the Job can end", async () => {
    const mine = await openGate(async () => [{ address: "127.0.0.1", family: 4 }]);
    const socket = net.connect(Number(new URL(mine.url).port), "127.0.0.1", () => socket.write(connect(`fernhill.example:${port}`)));
    await new Promise((open) => socket.once("data", open));
    const dropped = new Promise((gone) => socket.once("close", gone));
    socket.on("error", () => {});
    await mine.close();
    await dropped;
    await expect(ask(mine, "GET http://fernhill.example/ HTTP/1.1\r\n\r\n")).rejects.toThrow("ECONNREFUSED");
  });
});
