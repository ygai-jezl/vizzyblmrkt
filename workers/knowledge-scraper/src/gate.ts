import http from "node:http";
import net from "node:net";
import { ADDRESS_MS, publicAddresses } from "./ssrf";

/**
 * The headless browser's one way out. A page we render runs its own scripts, and Playwright's route
 * handler (render.ts) can't hold them on its own: it is never asked about the next hop of a redirect,
 * a socket, or what a service worker fetches. So the browser gets this as its proxy, for every
 * address there is, and it opens one thing: a tunnel, which is how https and sockets travel, to a
 * host whose every address is public. It connects to the addresses it checked, so a name can't change
 * its answer in between. Plain http reaches nobody: the gate answers it itself.
 */
export interface Gate {
  /** For the browser's proxy setting. */
  url: string;
  /** Stop listening and drop every tunnel. */
  close(): Promise<void>;
}

/** A tunnel that carries nothing for this long is dropped. Longer than a page is given to load. */
const IDLE_MS = 60_000;

export async function openGate(resolve: typeof publicAddresses = publicAddresses, idleMs = IDLE_MS): Promise<Gate> {
  const sockets = new Set<net.Socket>();
  const track = (socket: net.Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.setTimeout(idleMs, () => socket.destroy());
  };

  // Every plain http request the browser makes, whatever its address, arrives here as a request to us.
  const server = http.createServer((_req, res) => {
    res.writeHead(403, { connection: "close" }).end();
  });
  server.on("connection", track);

  // An https one asks for a tunnel to its host and port first.
  server.on("connect", async (req, browser: net.Socket, head: Buffer) => {
    browser.on("error", () => browser.destroy());
    const refuse = (status: string) => browser.end(`HTTP/1.1 ${status}\r\n\r\n`);
    let host: string;
    let port: number;
    let addresses: Awaited<ReturnType<typeof publicAddresses>>;
    try {
      const to = new URL(`https://${req.url}`);
      host = to.hostname.replace(/^\[|\]$/g, "");
      port = Number(to.port || 443);
      addresses = await resolve(host);
    } catch {
      return refuse("403 Forbidden");
    }
    // The gate closed while the name was being looked up.
    if (browser.destroyed) return;

    // The addresses that passed, and no second look at the name. All of them, since this machine may
    // have no way to an IPv6 one.
    const site = net.connect({
      host,
      port,
      autoSelectFamily: true,
      autoSelectFamilyAttemptTimeout: ADDRESS_MS,
      lookup: (_host, _options, done) => done(null, addresses),
    });
    track(site);
    let open = false;
    site.once("connect", () => {
      open = true;
      browser.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) site.write(head);
      site.pipe(browser).pipe(site);
    });
    site.on("error", () => {
      if (!open) refuse("502 Bad Gateway");
    });
    // Whichever side goes, the other goes with it. The browser is ended, not cut, so it gets the last of the page.
    site.once("close", () => browser.end());
    browser.once("close", () => site.destroy());
  });

  await new Promise<void>((listening, failed) => {
    server.once("error", failed);
    server.listen(0, "127.0.0.1", listening);
  });
  return {
    url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`,
    close: () =>
      new Promise((closed) => {
        server.close(() => closed());
        for (const socket of sockets) socket.destroy();
      }),
  };
}
