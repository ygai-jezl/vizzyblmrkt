import { promises as fsp } from "node:fs";
import { join } from "node:path";

/**
 * Where published pages are read from. It reads three kinds of name and nothing else, laid out by
 * the app (src/lib/tenant/livePageStore.ts):
 *
 * - `h/<name>.json`: what is live at a name's address;
 * - `m/<live id>.json`: the list of a page's files, with the type each is served as;
 * - `f/<live id>/<path>`: the files.
 *
 * It can't write, and it has no way to name a draft: those are in other buckets this server's
 * identity can't open.
 */

/**
 * @typedef {object} Store
 * @property {() => Promise<Map<string, string>>} listHosts Every name with a host file, and its generation.
 * @property {(name: string) => Promise<string | null>} readHost
 * @property {(liveId: string) => Promise<string | null>} readList
 * @property {(liveId: string, path: string) => Promise<Uint8Array | null>} readFile
 */

export const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const LIVE_ID = /^lp_[a-z2-7]{28}$/;
const READ_MS = 10_000;

/** @param {string} liveId */
const checkId = (liveId) => {
  if (!LIVE_ID.test(liveId)) throw new Error("bad live id");
  return liveId;
};
/** @param {string} name */
const checkName = (name) => {
  if (name.length > 64 || !NAME.test(name)) throw new Error("bad name");
  return name;
};
/** A path on a page's own list, held to the page's folder all the same. @param {string} path */
const checkPath = (path) => {
  if (!path || path.startsWith("/") || path.includes("\\") || path.includes("\0") || path.split("/").some((p) => p === "" || p === "." || p === "..")) throw new Error("bad path");
  return path;
};

/**
 * The files in Cloud Storage, read with the service's own identity.
 * @param {string} bucket
 * @param {{ fetch?: typeof fetch, now?: () => number }} [deps]
 * @returns {Store}
 */
export function bucketStore(bucket, deps = {}) {
  const ask = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  /** @type {{ value: string, until: number } | null} */
  let token = null;
  /** @type {Promise<string> | null} */
  let asking = null;

  async function newToken() {
    const res = await ask("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", { headers: { "metadata-flavor": "Google" }, signal: AbortSignal.timeout(READ_MS) });
    if (!res.ok) throw new Error(`no token: ${res.status}`);
    const got = await res.json();
    token = { value: String(got.access_token), until: now() + (Number(got.expires_in) - 120) * 1000 };
    return token.value;
  }
  async function tokenNow() {
    if (token && token.until > now()) return token.value;
    asking ??= newToken().finally(() => {
      asking = null;
    });
    return asking;
  }
  /** @param {string} rest */
  async function get(rest) {
    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o${rest}`;
    const res = await ask(url, { headers: { authorization: `Bearer ${await tokenNow()}` }, signal: AbortSignal.timeout(READ_MS) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`storage answered ${res.status}`);
    return res;
  }
  /** @param {string} name */
  const read = (name) => get(`/${encodeURIComponent(name)}?alt=media`);

  return {
    async listHosts() {
      const hosts = new Map();
      let page = "";
      do {
        const res = await get(`?prefix=${encodeURIComponent("h/")}&maxResults=1000&fields=${encodeURIComponent("items(name,generation),nextPageToken")}${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`);
        // A bucket that isn't there is not the same as one with nothing in it.
        if (!res) throw new Error("the bucket isn't there");
        const got = await res.json();
        for (const o of got.items ?? []) {
          const name = /^h\/([a-z0-9-]{1,64})\.json$/.exec(o.name)?.[1];
          if (name) hosts.set(name, String(o.generation));
        }
        page = got.nextPageToken ?? "";
      } while (page);
      return hosts;
    },
    readHost: async (name) => (await read(`h/${checkName(name)}.json`))?.text() ?? null,
    readList: async (liveId) => (await read(`m/${checkId(liveId)}.json`))?.text() ?? null,
    async readFile(liveId, path) {
      const res = await read(`f/${checkId(liveId)}/${checkPath(path)}`);
      return res && new Uint8Array(await res.arrayBuffer());
    },
  };
}

/** @param {unknown} err */
const gone = (err) => /** @type {{ code?: string } | null} */ (err)?.code === "ENOENT" || /** @type {{ code?: string } | null} */ (err)?.code === "EISDIR";

/**
 * The same files in a folder, for npm run local.
 * @param {string} root
 * @returns {Store}
 */
export function folderStore(root) {
  const read = (/** @type {string} */ name) => fsp.readFile(join(root, name)).catch((err) => (gone(err) ? null : Promise.reject(err)));
  return {
    async listHosts() {
      const names = await fsp.readdir(join(root, "h")).catch((err) => (gone(err) ? [] : Promise.reject(err)));
      const hosts = new Map();
      for (const file of names) {
        const name = /^([a-z0-9-]{1,64})\.json$/.exec(file)?.[1];
        const at = name && (await fsp.stat(join(root, "h", file)).catch(() => null));
        if (name && at) hosts.set(name, `${at.mtimeMs}-${at.ino}`);
      }
      return hosts;
    },
    readHost: async (name) => (await read(`h/${checkName(name)}.json`))?.toString("utf8") ?? null,
    readList: async (liveId) => (await read(`m/${checkId(liveId)}.json`))?.toString("utf8") ?? null,
    readFile: async (liveId, path) => read(`f/${checkId(liveId)}/${checkPath(path)}`),
  };
}
