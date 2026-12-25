import { unzipSync, zipSync, type UnzipFileInfo } from "fflate";
import { BUILT_PAGE_LIMITS as LIMITS } from "@/lib/types/builtPage";

/**
 * Opens the zip an editor sent and keeps only what a hosted page may be (Work task 28): web files,
 * within the limits, under plain paths. The zip is untrusted, so:
 *
 * - its own list of files is read first, and everything is refused there, before a byte is unpacked:
 *   the count, each size, the total, the paths and the types. Each file unpacks into a space of the
 *   size its entry gave, so one that says less than it holds is cut there and can never grow past
 *   what was counted, and one that says more is refused;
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
/** A refused name as a message may show it. */
const shown = (name: string) => name.replace(/[^\x20-\x7e\p{L}\p{N}]/gu, "?").slice(0, 120);
/** One part of a path: letters and digits of any language, and the marks build tools use in file names. */
const PATH_PART = /^[\p{L}\p{M}\p{N}._~@+ ()[\]$!,='-]+$/u;

/**
 * A path as the page's folder has it, or a refusal: no way up and out, no absolute path, no drive,
 * nothing hidden in odd characters. Windows' older zips write `\`, read as `/`.
 */
function cleanPath(name: string): string {
  const path = name.replace(/\\/g, "/").normalize("NFC");
  const parts = path.split("/");
  if (!path || path.length > PATH_MAX || parts.some((p) => !PATH_PART.test(p) || p === "." || p === ".." || p !== p.trim() || (p.endsWith(".") && p !== "."))) throw new Refused("bad_path", shown(name));
  return path;
}

/** Folders and files only a project has: the person zipped the whole project, which can hold secrets. */
const PROJECT = /(?:^|\/)(?:node_modules\/|\.git\/|\.env(?:\.[^/]*)?$|package\.json$|tsconfig[^/]*\.json$)/i;
/** What a computer or a build adds that no visitor needs. */
const LEFT_OUT = /(?:^|\/)(?:\.[^/]*(?:\/|$)|__MACOSX\/|Thumbs\.db$|desktop\.ini$)|\.map$/i;

/** What the zip's list of files says, checked before anything is unpacked. */
interface Entry {
  path: string;
  size: number;
}

/** Whether every file sits in one folder that holds the page, as `zip -r page.zip dist` makes: that folder's name with its slash. */
function wrapperOf(paths: readonly string[]): string {
  if (paths.includes("index.html")) return "";
  const first = paths[0]?.split("/")[0];
  const wrapper = first ? `${first}/` : "";
  return wrapper && paths.every((p) => p.startsWith(wrapper)) && paths.includes(`${wrapper}index.html`) ? wrapper : "";
}

export function unpackPage(zip: Uint8Array): Unpacked {
  // Every zip starts with a file's header, or its end record when it holds nothing.
  if (zip.length < 22 || zip[0] !== 0x50 || zip[1] !== 0x4b) return { ok: false, problem: "not_a_zip" };
  try {
    const entries = new Map<string, Entry>();
    const leftOut: string[] = [];
    let listed = 0;
    let packed = 0;
    let total = 0;
    const wanted = (f: UnzipFileInfo): boolean => {
      listed += 1;
      // Far more than a page has, left out files and folders included: stop reading the list.
      if (listed > LIMITS.files * 10) throw new Refused("too_many_files");
      if (/[/\\]$/.test(f.name)) return false;
      const path = cleanPath(f.name);
      if (PROJECT.test(path)) throw new Refused("project_folder", path);
      if (LEFT_OUT.test(path)) {
        leftOut.push(path);
        return false;
      }
      if (entries.has(path)) throw new Refused("same_file_twice", path);
      if (!(extensionOf(path) in PAGE_FILE_TYPES)) throw new Refused("file_type", path);
      // Only the two ways every tool packs a file: as it is, or deflated.
      if (f.compression !== 0 && f.compression !== 8) throw new Refused("damaged", path);
      if (f.compression === 0 && f.size !== f.originalSize) throw new Refused("damaged", path);
      if (f.originalSize > LIMITS.fileBytes) throw new Refused("file_too_big", path);
      packed += f.size;
      total += f.originalSize;
      if (entries.size + 1 > LIMITS.files) throw new Refused("too_many_files");
      if (total > LIMITS.pageBytes) throw new Refused("page_too_big");
      // Files that share the same packed bytes, to unpack to more than was sent.
      if (packed > zip.length) throw new Refused("damaged", path);
      entries.set(path, { path: f.name, size: f.originalSize });
      return true;
    };
    const unzipped = unzipSync(zip, { filter: wanted });
    if (!entries.size) throw new Refused("empty");
    const paths = [...entries.keys()].sort();
    const wrapper = wrapperOf(paths);
    if (!paths.includes(`${wrapper}index.html`)) throw new Refused("no_index");
    const files = new Map<string, Uint8Array>();
    let bytes = 0;
    for (const path of paths) {
      const entry = entries.get(path)!;
      const data = unzipped[entry.path];
      // Shorter than its entry said: cut short on the way, or made to mislead.
      if (!data || data.length !== entry.size) throw new Refused("damaged", path);
      files.set(path.slice(wrapper.length), data);
      bytes += data.length;
    }
    return { ok: true, page: { files, bytes, leftOut: leftOut.slice(0, 20) } };
  } catch (err) {
    if (err instanceof Refused) return { ok: false, problem: err.problem, ...(err.fileName ? { name: err.fileName } : {}) };
    // The zip reader's own errors: no end record, a broken entry, bytes that don't unpack.
    return { ok: false, problem: "damaged" };
  }
}

/** The files that passed as one zip, for storage. Not squeezed: most are already, and it is read back whole. */
export function packPage(files: ReadonlyMap<string, Uint8Array>): Uint8Array {
  return zipSync(Object.fromEntries(files), { level: 0, mtime: new Date("2026-01-01T00:00:00Z") });
}
