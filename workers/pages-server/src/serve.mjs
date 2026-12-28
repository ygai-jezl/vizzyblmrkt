import { promisify } from "node:util";
import { gzip as gzipLater } from "node:zlib";
import { safetyHeaders } from "./headers.mjs";
import { NAME } from "./store.mjs";

const gzip = promisify(gzipLater);

/**
 * What a visitor gets (Work task 28, SITES_HOSTING_ENABLED). `<name>.<pages host>/<idea>/…` is a
 * file of the page that is live there now; anything else is the same plain Not found, so an address
 * says nothing about which brands, ideas or drafts exist. It answers GET and HEAD, reads no body and
 * no cookie but the old analytics ones it clears, and keeps nothing about anyone.
 */

/** Goes up when what is added to a page changes, so browsers ask for the page again. */
const SERVED = 1;
const PATH_MAX = 2_000;
/** Bigger text than this is zipped the quick way: zipping one well takes a tenth of a second, and it may be asked for often. */
const ZIP_WELL_BYTES = 1_000_000;
const TEXT = /^(?:text\/|application\/(?:json|xml|manifest\+json)|image\/svg)/;

/**
 * @typedef {{ status: number, headers: Record<string, string | string[]>, body: Uint8Array | string | null }} Answer
 * @typedef {{ method: string, url: string, headers: Record<string, string | string[] | undefined> }} Asked
 */

/** @param {string} title @param {string} line */
const plainPage = (title, line) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:20vh auto;max-width:28rem;padding:0 1rem;color:#222}h1{font-size:1.25rem}@media(prefers-color-scheme:dark){body{background:#111;color:#eee}}</style></head><body><h1>${title}</h1><p>${line}</p></body></html>`;
const NOT_FOUND = plainPage("Page not found", "There's no page at this address. Check the link, or ask whoever sent it.");
const NOT_NOW = plainPage("This page can't be shown right now", "Try again in a minute.");

/** @param {string} text */
const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The line at the end of every page: visitors can tell the people who run this copy about it. */
function reportLine(/** @type {string} */ appOrigin, /** @type {string} */ idea, /** @type {string} */ tenant) {
  const href = escapeHtml(`${appOrigin}/report?idea=${encodeURIComponent(idea)}&t=${encodeURIComponent(tenant)}&from=page`);
  return `\n<p style="margin:0;padding:12px;text-align:center;font:12px/1.4 system-ui,sans-serif;color:#555;background:#fff"><a href="${href}" target="_blank" rel="nofollow noopener noreferrer" style="color:inherit">Report this page</a></p>\n`;
}

/**
 * The parts of a path, each as it is written once decoded, or null when it isn't one a page can have.
 * @param {string} url
 * @returns {{ parts: string[], query: string } | null}
 */
export function readPath(url) {
  if (!url.startsWith("/") || url.length > PATH_MAX) return null;
  const at = url.indexOf("?");
  const path = at < 0 ? url : url.slice(0, at);
  try {
    const parts = path.slice(1).split("/").map((p) => decodeURIComponent(p).normalize("NFC"));
    // eslint-disable-next-line no-control-regex
    if (parts.some((p, i) => p === "." || p === ".." || (p === "" && i < parts.length - 1) || /[/\\\u0000-\u001f\u007f]/.test(p))) return null;
    return { parts, query: at < 0 ? "" : url.slice(at) };
  } catch {
    return null;
  }
}

/**
 * Which of a page's files a path is: the file itself, a folder's index.html, or a folder asked for
 * without its last slash, which its files are found beside.
 * @param {import("./live.mjs").FileList} files
 * @param {string} path
 * @returns {{ file: string } | { folder: true } | null}
 */
export function findFile(files, path) {
  const has = (/** @type {string} */ p) => Object.hasOwn(files, p);
  if (path === "" || path.endsWith("/")) return has(`${path}index.html`) ? { file: `${path}index.html` } : null;
  if (has(path)) return { file: path };
  return has(`${path}/index.html`) ? { folder: true } : null;
}

/**
 * @param {{ config: import("./config.mjs").Config, live: import("./live.mjs").Live, now?: () => number, log?: (line: Record<string, unknown>) => void }} deps
 * @returns {(asked: Asked) => Promise<Answer>}
 */
export function makeServe({ config, live, now = Date.now, log = () => {} }) {
  const safety = safetyHeaders(config);
  /** A file as it is sent, whole and zipped, for as long as the file itself is kept. @type {WeakMap<Uint8Array, { whole: Uint8Array, zipped: Promise<Uint8Array> | null }>} */
  const made = new WeakMap();
  const scheme = config.local ? "http" : "https";
  const one = (/** @type {string | string[] | undefined} */ v) => (Array.isArray(v) ? v[0] : v) ?? "";

  /** @param {number} status @param {string} page @param {Record<string, string>} [more] @returns {Answer} */
  const plain = (status, page, more = {}) => ({ status, headers: { ...safety, "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex", ...more }, body: page });
  const notFound = () => plain(404, NOT_FOUND);
  /** @param {number} status @param {string} to @returns {Answer} */
  const goTo = (status, to) => ({ status, headers: { ...safety, location: to, "cache-control": "no-store" }, body: null });

  /** The name in front of the pages host, or null for any other host. @param {string} host */
  function nameOf(host) {
    const h = host.toLowerCase();
    if (!h.endsWith(`.${config.pagesHost}`)) return null;
    const name = h.slice(0, -config.pagesHost.length - 1);
    return name.length <= 64 && NAME.test(name) ? name : null;
  }

  /**
   * Old analytics cookies the app's whole domain was given before it kept them to its own host. They
   * would be sent here, and a page's script could read them, so they are cleared.
   * @param {string} cookies
   */
  function clearOld(cookies) {
    if (!config.oldCookieDomain) return [];
    const names = new Set(cookies.split(";").map((c) => c.split("=")[0]?.trim() ?? "").filter((n) => /^_ga(?:_[A-Za-z0-9]{1,30})?$/.test(n)));
    return [...names].slice(0, 20).map((n) => `${n}=; Domain=${config.oldCookieDomain}; Path=/; Max-Age=0; Secure; SameSite=Lax`);
  }

  /** @param {Asked} asked @param {string} name @param {{ parts: string[], query: string }} path @param {boolean} again @returns {Promise<Answer | "changed">} */
  async function find(asked, name, path, again) {
    const host = await live.host(name, again);
    if (!host || (host.expiresAt !== null && host.expiresAt <= now())) return notFound();
    // Not for good: the brand may go back to this name.
    if (host.movedTo) return goTo(302, `${scheme}://${host.movedTo}.${config.pagesHost}${asked.url}`);
    const idea = path.parts[0] ?? "";
    const liveId = Object.hasOwn(host.pages, idea) ? host.pages[idea] : undefined;
    if (liveId === undefined) return notFound();
    const at = `/${path.parts.map(encodeURIComponent).join("/")}`;
    if (path.parts.length === 1) return goTo(308, `${at}/${path.query}`);
    const files = await live.list(liveId);
    if (!files) return "changed";
    const found = findFile(files, path.parts.slice(1).join("/"));
    if (!found) return notFound();
    if ("folder" in found) return goTo(308, `${at}/${path.query}`);

    const type = files[found.file]?.type ?? "application/octet-stream";
    const html = type.startsWith("text/html");
    const zipped = TEXT.test(type) && /(?:^|,)\s*gzip\s*(?:,|;(?!\s*q=0(?:\.0*)?\s*(?:,|$))|$)/i.test(one(asked.headers["accept-encoding"]));
    const tag = `"${liveId}-${SERVED}${zipped ? "-gz" : ""}"`;
    /** @type {Record<string, string | string[]>} */
    const headers = {
      ...safety,
      "content-type": type,
      // Asked about each time, so a page taken down is gone from a browser too, and unchanged files cost one short answer.
      "cache-control": "no-cache",
      etag: tag,
      ...(TEXT.test(type) ? { vary: "accept-encoding" } : {}),
      // A preview's address is its only lock, so a link on it never tells another site where it was followed from.
      ...(host.expiresAt !== null ? { "x-robots-tag": "noindex, nofollow", "referrer-policy": "same-origin" } : {}),
    };
    const old = clearOld(one(asked.headers.cookie));
    if (old.length) headers["set-cookie"] = old;
    if (one(asked.headers["if-none-match"]).split(",").some((t) => t.trim().replace(/^W\//, "") === tag)) return { status: 304, headers, body: null };
    const data = await live.file(liveId, found.file);
    if (!data) return "changed";
    const sent = made.get(data) ?? { whole: html ? Buffer.concat([data, Buffer.from(reportLine(config.appOrigin, idea, host.tenant))]) : data, zipped: null };
    made.set(data, sent);
    const body = zipped ? await (sent.zipped ??= gzip(sent.whole, sent.whole.length > ZIP_WELL_BYTES ? { level: 1 } : {})) : sent.whole;
    if (zipped) headers["content-encoding"] = "gzip";
    headers["content-length"] = String(body.length);
    return { status: 200, headers, body: asked.method === "HEAD" ? null : body };
  }

  return async (asked) => {
    if (asked.method !== "GET" && asked.method !== "HEAD") return plain(405, NOT_FOUND, { allow: "GET, HEAD" });
    const name = nameOf(one(asked.headers.host));
    const path = readPath(asked.url);
    if (!name || !path) return notFound();
    try {
      const first = await find(asked, name, path, false);
      // The page's files went while it was being read, since another version is live by now: once more.
      const answer = first === "changed" ? await find(asked, name, path, true) : first;
      if (answer !== "changed") return answer;
      throw new Error(`files of the page live at ${name} are missing`);
    } catch (err) {
      log({ severity: "ERROR", message: "[pages-server] a page couldn't be served", name, error: err instanceof Error ? err.message.slice(0, 200) : "error" });
      return plain(503, NOT_NOW, { "retry-after": "30" });
    }
  };
}
