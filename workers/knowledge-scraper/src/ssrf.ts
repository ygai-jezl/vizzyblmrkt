import type { LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { buffer } from "node:stream/consumers";
import { promisify } from "node:util";
import { brotliDecompress, constants, gunzip, inflate, inflateRaw, zstdDecompress } from "node:zlib";

/**
 * Keeps this Job out of the network it runs in: the cloud's metadata server, private ranges, this
 * machine itself. The addresses it reads are typed by a brand, and the pages behind them are written
 * by anybody. The dispatch route in the app already screened literal hosts, but a name can point
 * somewhere else by now, so the name is looked up again here, and one private address among its
 * answers is enough to refuse it.
 */

// Which addresses are private. A copy of the same functions in the app (src/lib/security/ssrf.ts),
// which this package can't import: src/lib/security/ssrf.sync.test.ts fails when the two differ.
function isPrivateV4(ip: string): boolean {
  const o = ip.split(".").map(Number);
  if (o.length !== 4 || o.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = o as [number, number, number, number];
  if (a === 0 || a === 127) return true; // unspecified / loopback (entire /8)
  if (a === 10) return true;
  if (a === 169 && b === 254) return true; // link-local incl. cloud metadata
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
  if (a === 192 && b === 0 && o[2] === 0) return true; // IETF assignments 192.0.0/24 (incl. NAT64 discovery)
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18/15
  if (a >= 224) return true; // multicast + reserved
  return false;
}

/**
 * Expand an IPv6 address — with `::` compression, a trailing dotted IPv4
 * (`::ffff:1.2.3.4`) and/or a zone id (`fe80::1%eth0`) — into its eight 16-bit
 * groups. Null when malformed.
 */
function ipv6Groups(ip: string): number[] | null {
  let v = ip.split("%")[0] ?? "";
  const dotted = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(v);
  if (dotted) {
    const o = dotted[2]!.split(".").map(Number);
    if (o.some((n) => n > 255)) return null;
    v = `${dotted[1]}${((o[0]! << 8) | o[1]!).toString(16)}:${((o[2]! << 8) | o[3]!).toString(16)}`;
  }
  const halves = v.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 2 ? fill < 1 : head.length !== 8) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? fill : 0).fill("0"), ...tail].map(
    (h) => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : NaN),
  );
  return groups.every((g) => Number.isInteger(g)) ? groups : null;
}

/** The IPv4 address carried in two 16-bit groups. */
function embeddedV4(hi: number, lo: number): string {
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

function isPrivateV6(ip: string): boolean {
  const g = ipv6Groups(ip);
  if (!g) return true; // malformed → reject defensively
  const [g0, g1, g2, , , g5, g6, g7] = g as [number, number, number, number, number, number, number, number];
  const zeroes = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  // ::, ::1, and the deprecated IPv4-compatible ::a.b.c.d form.
  if (zeroes(0, 6)) return true;
  // IPv4-mapped ::ffff:a.b.c.d — judge the embedded IPv4.
  if (zeroes(0, 5) && g5 === 0xffff) return isPrivateV4(embeddedV4(g6, g7));
  // NAT64: the well-known prefix 64:ff9b::/96 embeds an IPv4 address; anything
  // else under 64:ff9b (incl. the local-use 64:ff9b:1::/48) is operator-defined.
  if (g0 === 0x64 && g1 === 0xff9b) return zeroes(2, 6) ? isPrivateV4(embeddedV4(g6, g7)) : true;
  // 6to4 2002::/16 embeds an IPv4 address in its next 32 bits.
  if (g0 === 0x2002) return isPrivateV4(embeddedV4(g1, g2));
  if (g0 === 0x2001 && g1 === 0) return true; // Teredo 2001::/32 (tunnelled; never needed)
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

export function isPrivateIp(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^\[|\]$/g, "");
  const fam = isIP(v);
  if (fam === 4) return isPrivateV4(v);
  if (fam === 6) return isPrivateV6(v);
  return true; // not a parseable IP → reject defensively
}

/**
 * A host's addresses, once every one of them is public. Throws for a private name, a name that
 * doesn't resolve, and a name with a private address among its own.
 */
export async function publicAddresses(host: string): Promise<LookupAddress[]> {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  const name = h.replace(/\.$/, "");
  if (!name || name === "localhost" || /\.(localhost|internal|local)$/.test(name)) {
    throw new Error(`host_blocked: ${host}`);
  }
  const addrs = await lookup(h, { all: true });
  if (addrs.length === 0) throw new Error(`host_unresolved: ${host}`);
  for (const a of addrs) {
    if (isPrivateIp(a.address)) throw new Error(`host_private: ${host} -> ${a.address}`);
  }
  return addrs;
}

/** The same screen as a yes or no, for the headless browser's requests (render.ts). */
export async function isHostPublic(host: string): Promise<boolean> {
  return publicAddresses(host).then(
    () => true,
    () => false,
  );
}

/** Screen an address before it is fetched: https only, on a public host. */
export async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`invalid_url: ${raw}`);
  }
  if (url.protocol !== "https:") throw new Error(`scheme_not_https: ${url.protocol}`);
  await publicAddresses(url.hostname);
  return url;
}

/**
 * How long one of a host's addresses gets to answer before the next is tried. Node's own quarter of
 * a second gives up on a slow site as soon as it has a second address, even a dead one.
 */
export const ADDRESS_MS = 3_000;

/** Looks a name up as it connects and refuses a private answer, so it can't change after it was screened. */
const agent = new https.Agent({
  // A connection a page. Many sites hang up between two pages without saying so, and the next page
  // asked for on that connection would be lost.
  keepAlive: false,
  autoSelectFamily: true,
  autoSelectFamilyAttemptTimeout: ADDRESS_MS,
  lookup: (host, _options, done) => {
    publicAddresses(host).then(
      (addresses) => done(null, addresses),
      (err: Error) => done(err, []),
    );
  },
});

function get(url: URL, headers: Record<string, string>, timeoutMs: number): Promise<IncomingMessage> {
  return new Promise((answered, failed) => {
    https
      .get(url, { agent, headers: { accept: "*/*", "accept-encoding": "gzip", ...headers }, signal: AbortSignal.timeout(timeoutMs) }, answered)
      .on("error", failed);
  });
}

/** As lenient about how the packing ends as browsers are. */
const LENIENT = { flush: constants.Z_SYNC_FLUSH, finishFlush: constants.Z_SYNC_FLUSH };
const gzip = (packed: Buffer) => promisify(gunzip)(packed, LENIENT);
/** How to open each packing. Only gzip is asked for, but some servers send what they like. */
const UNPACK: Record<string, (packed: Buffer) => Promise<Buffer>> = {
  gzip,
  "x-gzip": gzip,
  // Some servers leave off the header that comes with it.
  deflate: (packed) => promisify((packed[0]! & 0x0f) === 8 ? inflate : inflateRaw)(packed, LENIENT),
  br: (packed) => promisify(brotliDecompress)(packed),
  zstd: (packed) => promisify(zstdDecompress)(packed),
};

/**
 * What was sent, out of whatever it was packed in. Some servers put a word there that is no packing,
 * such as "utf-8" or "none": then it is read as it came.
 */
async function wordsOf(res: IncomingMessage): Promise<string> {
  const labels = (res.headers["content-encoding"] ?? "").toLowerCase().split(",").map((label) => label.trim());
  let body: Buffer = await buffer(res);
  if (body.length > 0 && labels.every((label) => Object.hasOwn(UNPACK, label))) {
    for (const label of labels.reverse()) body = await UNPACK[label]!(body);
  }
  return new TextDecoder().decode(body);
}

/**
 * A page's HTML, or null when its address answers with anything else. Redirects are followed one at
 * a time and each step is screened like the first, so a public page can't lead to a private host.
 */
export async function fetchHtml(
  raw: string,
  headers: Record<string, string>,
  { maxRedirects = 4, timeoutMs = 20_000 }: { maxRedirects?: number; timeoutMs?: number } = {},
): Promise<string | null> {
  let current = raw;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const url = await assertPublicUrl(current);
    const res = await get(url, headers, timeoutMs);
    try {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        current = new URL(res.headers.location, url).toString();
        continue;
      }
      if (status < 200 || status >= 300 || !res.headers["content-type"]?.includes("text/html")) return null;
      return await wordsOf(res);
    } finally {
      res.destroy();
    }
  }
  throw new Error("too_many_redirects");
}
