import { LIVE_ID, NAME } from "./store.mjs";

/**
 * What is live now, kept in memory a short while. The names and generations of every host file are
 * listed again once the last list is 30 seconds old, and a request waits for that, so a page
 * published, taken offline or taken down shows as it is now within a minute. When the list can't be
 * read, the last one counts until it is 60 seconds old and then nothing is served: a page that was
 * taken down is never shown because storage is slow.
 *
 * A page's files never change under their live id, so what was read of them is kept while there's
 * room.
 */

export const LIST_MS = 30_000;
export const LIST_MAX_MS = 60_000;
/** A list no older than this isn't read again for a file that wasn't there. */
const JUST_NOW_MS = 1_000;
const LISTS_KEPT = 500;
const FILE_BYTES_KEPT = 64 * 1024 * 1024;

/**
 * @typedef {{ tenant: string, movedTo: string | null, pages: Record<string, string>, expiresAt: number | null }} Host
 * @typedef {Record<string, { type: string, bytes: number }>} FileList
 */

/** A host file as the server reads it, or null when it isn't one. @param {string} text @returns {Host | null} */
export function parseHost(text) {
  try {
    const h = JSON.parse(text);
    if (h?.v !== 1 || typeof h.tenant !== "string" || typeof h.pages !== "object" || h.pages === null) return null;
    const movedTo = h.movedTo ?? null;
    if (movedTo !== null && (typeof movedTo !== "string" || !NAME.test(movedTo))) return null;
    const expiresAt = h.expiresAt === undefined ? null : Date.parse(h.expiresAt);
    // A preview whose end can't be read is over.
    if (Number.isNaN(expiresAt)) return null;
    /** @type {Record<string, string>} */
    const pages = Object.create(null);
    for (const [idea, page] of Object.entries(h.pages)) {
      const live = /** @type {{ live?: unknown } | null} */ (page)?.live;
      if (typeof live === "string" && LIVE_ID.test(live)) pages[idea] = live;
    }
    return { tenant: h.tenant, movedTo, pages, expiresAt };
  } catch {
    return null;
  }
}

/** @param {string} text @returns {FileList | null} */
function parseList(text) {
  try {
    const l = JSON.parse(text);
    if (l?.v !== 1 || typeof l.files !== "object" || l.files === null) return null;
    /** @type {FileList} */
    const files = Object.create(null);
    for (const [path, f] of Object.entries(l.files)) {
      const { type, bytes } = /** @type {{ type?: unknown, bytes?: unknown }} */ (f ?? {});
      // A type goes in a header, so only what a type is made of.
      if (typeof type === "string" && /^[\w.+/;= -]{1,100}$/.test(type) && typeof bytes === "number") files[path] = { type, bytes };
    }
    return files;
  } catch {
    return null;
  }
}

/**
 * @param {{ store: import("./store.mjs").Store, now?: () => number }} deps
 */
export function makeLive({ store, now = Date.now }) {
  /** @type {{ hosts: Map<string, string>, at: number } | null} */
  let list = null;
  /** @type {Promise<void> | null} */
  let listing = null;
  /** @type {Map<string, { generation: string, host: Host | null }>} */
  const hosts = new Map();
  /** @type {Map<string, FileList>} */
  const lists = new Map();
  /** @type {Map<string, Uint8Array>} */
  const files = new Map();
  let kept = 0;
  /** What is being read now, so many asking at once read it once. @type {Map<string, Promise<unknown>>} */
  const reading = new Map();

  /** @template T @param {string} key @param {() => Promise<T>} read @returns {Promise<T>} */
  function once(key, read) {
    const now = /** @type {Promise<T> | undefined} */ (reading.get(key));
    if (now) return now;
    const p = read().finally(() => reading.delete(key));
    reading.set(key, p);
    return p;
  }

  async function newList() {
    // Its age counts from before it was asked for.
    const at = now();
    const read = await store.listHosts();
    list = { hosts: read, at };
    for (const name of hosts.keys()) if (!read.has(name)) hosts.delete(name);
  }

  /** @param {number} olderThan */
  async function listNow(olderThan) {
    if (!list || now() - list.at >= olderThan) {
      listing ??= newList().finally(() => {
        listing = null;
      });
      try {
        await listing;
      } catch (err) {
        if (!list || now() - list.at >= LIST_MAX_MS) throw err;
      }
    }
    return /** @type {{ hosts: Map<string, string>, at: number }} */ (list).hosts;
  }

  return {
    /**
     * What is live at a name's address, or null when nothing is. `again` reads the list once more
     * unless that was just done: a file wasn't there, so the page may have changed since.
     * @param {string} name
     * @param {boolean} [again]
     * @returns {Promise<Host | null>}
     */
    async host(name, again = false) {
      const generation = (await listNow(again ? JUST_NOW_MS : LIST_MS)).get(name);
      if (generation === undefined) return null;
      const had = hosts.get(name);
      if (had?.generation === generation) return had.host;
      return once(`h:${name}:${generation}`, async () => {
        const text = await store.readHost(name);
        const host = text === null ? null : parseHost(text);
        if (text !== null && !host) throw new Error(`the host file of ${name} can't be read`);
        hosts.set(name, { generation, host });
        return host;
      });
    },

    /** The list of a page's files, or null when it isn't there. @param {string} liveId */
    async list(liveId) {
      const had = lists.get(liveId);
      if (had) {
        lists.delete(liveId);
        lists.set(liveId, had);
        return had;
      }
      return once(`m:${liveId}`, async () => {
        const text = await store.readList(liveId);
        const read = text === null ? null : parseList(text);
        if (text !== null && !read) throw new Error(`the list of ${liveId} can't be read`);
        if (read) lists.set(liveId, read);
        for (const old of lists.keys()) if (lists.size > LISTS_KEPT) lists.delete(old);
        return read;
      });
    },

    /** One of a page's files, or null when it isn't there. @param {string} liveId @param {string} path */
    async file(liveId, path) {
      const key = `${liveId}/${path}`;
      const had = files.get(key);
      if (had) {
        files.delete(key);
        files.set(key, had);
        return had;
      }
      return once(`f:${key}`, async () => {
        const data = await store.readFile(liveId, path);
        if (data) {
          files.set(key, data);
          kept += data.length;
          for (const [old, bytes] of files) {
            if (kept <= FILE_BYTES_KEPT) break;
            files.delete(old);
            kept -= bytes.length;
          }
        }
        return data;
      });
    },
  };
}

/** @typedef {ReturnType<typeof makeLive>} Live */
