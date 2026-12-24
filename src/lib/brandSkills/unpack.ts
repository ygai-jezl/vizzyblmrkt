import { crc32, inflateRawSync } from "node:zlib";
import { withoutHidden } from "./check";

/**
 * Opens what a person brings (BRAND_SKILLS_ENABLED): pasted text, a .md file, or a .zip or .skill.
 * Nothing is written to disk and nothing is run. A .zip is read from its directory of entries, which
 * is where links are marked, and each entry is unpacked with a hard cap, so a false size changes
 * nothing. Anything unsafe refuses the whole file, with no part of it kept.
 */

export const UNPACK_LIMITS = {
  PACKED: 5 * 1024 * 1024,
  UNPACKED: 20 * 1024 * 1024,
  FILES: 200,
  PATH: 200,
} as const;

export interface PackedFile {
  path: string;
  bytes: Buffer;
}

/** One skill found in what was brought: its folder ("" at the top) and its files, SKILL.md apart. */
export interface SkillPackage {
  dir: string;
  skillMd: PackedFile;
  files: PackedFile[];
}

export type UnpackError = "empty" | "too_big" | "too_big_unpacked" | "too_many_files" | "bad_zip" | "locked_zip" | "unsafe_zip" | "no_skill" | "wrong_type";
export type UnpackResult = { ok: true; packages: SkillPackage[]; /** Files outside every skill's folder, left out. */ outside: number } | { ok: false; error: UnpackError };

class Refused extends Error {
  constructor(readonly code: UnpackError) {
    super(code);
  }
}

const isZip = (b: Buffer) => b.length >= 4 && b.readUInt32LE(0) === 0x04034b50;
/** What a computer adds to a .zip by itself. */
const isLitter = (path: string) => /(^|\/)(__MACOSX\/|\.DS_Store$|\._[^/]*$|Icon\r$|Thumbs\.db$|desktop\.ini$)/i.test(path);

/** The path as a list of plain folder names and a file name, or a refusal. */
function safePath(raw: string): string {
  const path = raw.replace(/\\/g, "/");
  const parts = path.split("/");
  if (path.length > UNPACK_LIMITS.PATH || /[\p{Cc}\p{Cf}]/u.test(path) || withoutHidden(path) !== path || /^[a-z]:/i.test(path) || parts.some((p) => p === "" || p === "." || p === "..")) throw new Refused("unsafe_zip");
  return path;
}

/** The letters past ASCII in the code page old Windows tools write names in. */
const CP437 = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00A0";

function nameOf(bytes: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return Array.from(bytes, (b) => (b < 128 ? String.fromCharCode(b) : CP437[b - 128]!)).join("");
  }
}

/** Where the directory of entries starts, and how many it lists. */
function directoryOf(zip: Buffer): { offset: number; count: number } {
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i -= 1) {
    if (zip.readUInt32LE(i) !== 0x06054b50) continue;
    const count = zip.readUInt16LE(i + 10);
    const offset = zip.readUInt32LE(i + 16);
    // Split archives, and the 64 bit form no file this small needs.
    if (zip.readUInt16LE(i + 4) !== 0 || zip.readUInt16LE(i + 8) !== count || count === 0xffff || offset === 0xffffffff) throw new Refused("bad_zip");
    return { offset, count };
  }
  throw new Refused("bad_zip");
}

function readZip(zip: Buffer): PackedFile[] {
  const { offset, count } = directoryOf(zip);
  // Folders and litter count too, but a file with this many entries was not made by hand.
  if (count > UNPACK_LIMITS.FILES * 5) throw new Refused("too_many_files");
  const files: PackedFile[] = [];
  const seen = new Set<string>();
  let at = offset;
  let left: number = UNPACK_LIMITS.UNPACKED;
  for (let n = 0; n < count; n += 1) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Refused("bad_zip");
    const flags = zip.readUInt16LE(at + 8);
    const method = zip.readUInt16LE(at + 10);
    const crc = zip.readUInt32LE(at + 16);
    const packed = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const mode = zip.readUInt32LE(at + 38) >>> 16;
    const local = zip.readUInt32LE(at + 42);
    // Some tools write every name from "./".
    const name = nameOf(zip.subarray(at + 46, at + 46 + nameLength)).replace(/^(?:\.[\\/])+/, "");
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);

    // Links, devices and the like: only plain files and folders are taken.
    const type = mode & 0xf000;
    if (type !== 0 && type !== 0x8000 && type !== 0x4000) throw new Refused("unsafe_zip");
    if (!name && nameLength) continue;
    if (isLitter(name)) continue;
    if (/[\\/]$/.test(name)) {
      safePath(name.slice(0, -1));
      continue;
    }
    const path = safePath(name);
    if (flags & 1) throw new Refused("locked_zip");
    if (files.length >= UNPACK_LIMITS.FILES) throw new Refused("too_many_files");
    // Two entries that land on one file would hide one of them.
    const key = path.normalize("NFC").toLowerCase();
    if (seen.has(key)) throw new Refused("unsafe_zip");
    seen.add(key);

    if (zip.readUInt32LE(local) !== 0x04034b50) throw new Refused("bad_zip");
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    if (start + packed > zip.length) throw new Refused("bad_zip");
    const body = zip.subarray(start, start + packed);
    let bytes: Buffer;
    if (method === 0) bytes = Buffer.from(body);
    else if (method === 8) {
      try {
        bytes = inflateRawSync(body, { maxOutputLength: Math.max(1, left) });
      } catch (err) {
        throw new Refused((err as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? "too_big_unpacked" : "bad_zip");
      }
    } else throw new Refused("bad_zip");
    if (bytes.length > left) throw new Refused("too_big_unpacked");
    if (crc32(bytes) !== crc) throw new Refused("bad_zip");
    left -= bytes.length;
    files.push({ path, bytes });
  }
  return files;
}

/** Every folder that holds a SKILL.md, with the files under it. */
function packagesOf(files: PackedFile[]): { packages: SkillPackage[]; outside: number } {
  const heads = files.filter((f) => /(^|\/)SKILL\.md$/i.test(f.path));
  const taken = new Set<PackedFile>();
  const packages = heads.map((skillMd) => {
    const dir = skillMd.path.includes("/") ? skillMd.path.slice(0, skillMd.path.lastIndexOf("/")) : "";
    const inside = files.filter((f) => !dir || f.path.startsWith(`${dir}/`));
    inside.forEach((f) => taken.add(f));
    const local = (f: PackedFile): PackedFile => ({ path: dir ? f.path.slice(dir.length + 1) : f.path, bytes: f.bytes });
    return { dir, skillMd: local(skillMd), files: inside.filter((f) => f !== skillMd).map(local) };
  });
  return { packages, outside: files.length - taken.size };
}

/** Open an uploaded file. Its first bytes say whether it is a .zip, never its name. */
export function unpack(bytes: Buffer, filename: string): UnpackResult {
  if (!bytes.length) return { ok: false, error: "empty" };
  if (bytes.length > UNPACK_LIMITS.PACKED) return { ok: false, error: "too_big" };
  if (!isZip(bytes)) {
    if (!/\.(md|markdown|txt)$/i.test(filename)) return { ok: false, error: "wrong_type" };
    return { ok: true, packages: [{ dir: "", skillMd: { path: "SKILL.md", bytes }, files: [] }], outside: 0 };
  }
  try {
    const { packages, outside } = packagesOf(readZip(bytes));
    return packages.length ? { ok: true, packages, outside } : { ok: false, error: "no_skill" };
  } catch (err) {
    // A read past the end of a broken file throws a RangeError.
    if (err instanceof Refused) return { ok: false, error: err.code };
    if (err instanceof RangeError) return { ok: false, error: "bad_zip" };
    throw err;
  }
}
