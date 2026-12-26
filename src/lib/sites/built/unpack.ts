import { promisify } from "node:util";
import { inflateRaw } from "node:zlib";
import { zipSync } from "fflate";
import { BUILT_PAGE_LIMITS as LIMITS } from "@/lib/types/builtPage";
import { breath } from "./turns";

/**
 * Opens the zip an editor sent and keeps only what a hosted page may be (Work task 28): web files,
 * within the limits, under plain paths. The zip is untrusted, so:
 *
 * - its own list of files is read first, and everything is refused there, before a byte is unpacked:
 *   the count, each size, the total, the paths and the types. A file then unpacks to exactly the
 *   size its entry gave: one that holds more stops there and is refused, as is one that holds less;
 * - files unpack off the main thread, since even a file that unpacks to nothing can be slow to read,
 *   and everyone else's requests share that thread;
 * - nothing is ever written to a disk by a name from the zip;
 * - what is kept is packed again from the files that passed, so nothing left out (a hidden file, a
 *   note in the zip) reaches storage.
 *
 * Pure: bytes in, files or the reason out.
 */

/** What a hosted page may hold, and the type each is served as: pages, styles, scripts, pictures, fonts and plain data. */
export const PAGE_FILE_TYPES: Readonly<Record<string, string>> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  webmanifest: "application/manifest+json; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  xml: "application/xml; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  svg: "image/svg+xml; charset=utf-8",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
  eot: "application/vnd.ms-fontobject",
};

/** Why a zip was refused. The words are in ./words.ts (UPLOAD_WORDS). */
export const UNPACK_PROBLEMS = ["not_a_zip", "damaged", "empty", "too_many_files", "file_too_big", "page_too_big", "bad_path", "same_file_twice", "project_folder", "file_type", "no_index"] as const;
export type UnpackProblem = (typeof UNPACK_PROBLEMS)[number];

export interface PageFiles {
  /** Path in the page's folder to its bytes, in path order. */
  files: Map<string, Uint8Array>;
  /** Every file together, in bytes. */
  bytes: number;
  /** Files YouGrow left out: hidden ones, source maps, and what a computer adds by itself. */
  leftOut: string[];
}

export type Unpacked = { ok: true; page: PageFiles } | { ok: false; problem: UnpackProblem; name?: string };

class Refused extends Error {
  constructor(
    readonly problem: UnpackProblem,
    readonly fileName?: string,
  ) {
    super(problem);
  }
}

/** The part after the last dot, lower case; "" for a name with none. */
export function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

const PATH_MAX = 200;
/** The most a name may be before its accents are joined to their letters, which only makes it shorter. */
const NAME_MAX = PATH_MAX * 2;
/** A refused name as a message may show it. */
const shown = (name: string) => name.slice(0, NAME_MAX).replace(/[^\x20-\x7e\p{L}\p{N}]/gu, "?").slice(0, 120);
/** One part of a path: letters and digits of any language, and the marks build tools use in file names. */
const PATH_PART = /^[\p{L}\p{M}\p{N}._~@+ ()[\]$!,='-]+$/u;

/**
 * A path as the page's folder has it, or a refusal: no way up and out, no absolute path, no drive,
 * nothing hidden in odd characters. Windows' older zips write `\`, read as `/`.
 */
function cleanPath(name: string): string {
  // Before anything reads it: joining the accents of a name made of thousands takes long.
  if (name.length > NAME_MAX) throw new Refused("bad_path", shown(name));
  const path = name.replace(/\\/g, "/").normalize("NFC");
  const parts = path.split("/");
  if (!path || path.length > PATH_MAX || parts.some((p) => !PATH_PART.test(p) || p === "." || p === ".." || p !== p.trim() || (p.endsWith(".") && p !== "."))) throw new Refused("bad_path", shown(name));
  return path;
}

/** Folders and files only a project has: the person zipped the whole project, which can hold secrets. */
const PROJECT = /(?:^|\/)(?:node_modules\/|\.git\/|\.env(?:\.[^/]*)?$|package\.json$|tsconfig[^/]*\.json$)/i;
/** What a computer or a build adds that no visitor needs. */
const LEFT_OUT = /(?:^|\/)(?:\.[^/]*(?:\/|$)|__MACOSX\/|Thumbs\.db$|desktop\.ini$)|\.map$/i;

/** A file in the zip's own list, before anything is unpacked. */
interface Entry {
  name: string;
  /** Kept as it is (0) or deflated (8). */
  method: number;
  /** Its bytes in the zip, and unpacked. */
  packed: number;
  size: number;
  /** Where its own header starts. */
  at: number;
}

const END_RECORD = 0x06054b50;
const LIST_ENTRY = 0x02014b50;
const FILE_HEADER = 0x04034b50;
/** A size or place of this says the real one is in a zip64 field, which only something over 4 GB needs. */
const ZIP64 = 0xffffffff;

/**
 * A name's bytes as text. Mac and Linux `zip` write UTF-8 without saying so, so it is always read as
 * that; a name in an older tool's own code page is refused, since a guess could match no link.
 */
function nameOf(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Refused("bad_path", shown(Buffer.from(bytes).toString("latin1")));
  }
}

/** The zip's list of files, in order. It is at the end, before a comment of up to 64 KB. */
function* listed(zip: Buffer): Generator<Entry> {
  let end = zip.length - 22;
  const first = Math.max(0, end - 0xffff);
  while (end >= first && zip.readUInt32LE(end) !== END_RECORD) end -= 1;
  if (end < first) throw new Refused("damaged");
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== LIST_ENTRY) throw new Refused("damaged");
    const [nameLength, extra, comment] = [zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32)];
    const next = at + 46 + nameLength + extra + comment;
    if (next > zip.length) throw new Refused("damaged");
    yield { name: nameOf(zip.subarray(at + 46, at + 46 + nameLength)), method: zip.readUInt16LE(at + 10), packed: zip.readUInt32LE(at + 20), size: zip.readUInt32LE(at + 24), at: zip.readUInt32LE(at + 42) };
    at = next;
  }
}

const inflate = promisify(inflateRaw) as (data: Uint8Array, options: { maxOutputLength: number }) => Promise<Buffer>;

/** One file's bytes, exactly as many as its entry says. */
async function open(zip: Buffer, entry: Entry, path: string): Promise<Uint8Array> {
  if (zip.readUInt32LE(entry.at) !== FILE_HEADER) throw new Refused("damaged", path);
  const start = entry.at + 30 + zip.readUInt16LE(entry.at + 26) + zip.readUInt16LE(entry.at + 28);
  const packed = zip.subarray(start, start + entry.packed);
  if (packed.length !== entry.packed) throw new Refused("damaged", path);
  // Copies as plain bytes, so a file kept alone doesn't keep the whole zip in memory.
  const data = entry.method === 0 ? new Uint8Array(packed) : await inflate(packed, { maxOutputLength: Math.max(1, entry.size) }).then((b) => new Uint8Array(b), () => null);
  if (!data || data.length !== entry.size) throw new Refused("damaged", path);
  return data;
}

/** Whether every file sits in one folder that holds the page, as `zip -r page.zip dist` makes: that folder's name with its slash. */
function wrapperOf(paths: readonly string[]): string {
  if (paths.includes("index.html")) return "";
  const first = paths[0]?.split("/")[0];
  const wrapper = first ? `${first}/` : "";
  return wrapper && paths.every((p) => p.startsWith(wrapper)) && paths.includes(`${wrapper}index.html`) ? wrapper : "";
}

export async function unpackPage(sent: Uint8Array): Promise<Unpacked> {
  // Every zip starts with a file's header, or its end record when it holds nothing.
  if (sent.length < 22 || sent[0] !== 0x50 || sent[1] !== 0x4b) return { ok: false, problem: "not_a_zip" };
  const zip = Buffer.from(sent.buffer, sent.byteOffset, sent.byteLength);
  try {
    const entries = new Map<string, Entry>();
    const leftOut: string[] = [];
    let seen = 0;
    let packed = 0;
    let total = 0;
    for (const f of listed(zip)) {
      seen += 1;
      // Far more than a page has, left out files and folders included: stop reading the list.
      if (seen > LIMITS.files * 10) throw new Refused("too_many_files");
      if (seen % 100 === 0) await breath();
      if (/[/\\]$/.test(f.name)) continue;
      const path = cleanPath(f.name);
      if (PROJECT.test(path)) throw new Refused("project_folder", path);
      if (LEFT_OUT.test(path)) {
        leftOut.push(path);
        continue;
      }
      if (entries.has(path)) throw new Refused("same_file_twice", path);
      if (!Object.hasOwn(PAGE_FILE_TYPES, extensionOf(path))) throw new Refused("file_type", path);
      if (f.size > LIMITS.fileBytes) throw new Refused("file_too_big", path);
      // Only the two ways every tool packs a file: as it is, or deflated.
      if (f.method !== 0 && f.method !== 8) throw new Refused("damaged", path);
      if (f.packed === ZIP64 || f.at === ZIP64 || (f.method === 0 && f.packed !== f.size)) throw new Refused("damaged", path);
      packed += f.packed;
      total += f.size;
      if (entries.size + 1 > LIMITS.files) throw new Refused("too_many_files");
      if (total > LIMITS.pageBytes) throw new Refused("page_too_big");
      // Files that share the same packed bytes, to unpack to more than was sent.
      if (packed > zip.length) throw new Refused("damaged", path);
      entries.set(path, f);
    }
    if (!entries.size) throw new Refused("empty");
    const paths = [...entries.keys()].sort();
    const wrapper = wrapperOf(paths);
    if (!paths.includes(`${wrapper}index.html`)) throw new Refused("no_index");
    const files = new Map<string, Uint8Array>();
    for (const path of paths) files.set(path.slice(wrapper.length), await open(zip, entries.get(path)!, path));
    return { ok: true, page: { files, bytes: total, leftOut: leftOut.slice(0, 20) } };
  } catch (err) {
    if (err instanceof Refused) return { ok: false, problem: err.problem, ...(err.fileName ? { name: err.fileName } : {}) };
    // A place in the zip that points outside it.
    if (err instanceof RangeError) return { ok: false, problem: "damaged" };
    throw err;
  }
}

/** The files that passed as one zip, for storage. Not squeezed: most are already, and it is read back whole. */
export function packPage(files: ReadonlyMap<string, Uint8Array>): Uint8Array {
  return zipSync(Object.fromEntries(files), { level: 0, mtime: new Date("2026-01-01T00:00:00Z") });
}
