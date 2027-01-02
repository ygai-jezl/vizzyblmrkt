// The Chrome add-on for one copy of YouGrow (Work task 90): addons/chrome with that copy's address in
// it, as the only one allowed to open a line to it. scripts/build-addon.mjs runs it; the parts are here
// for scripts/lib/addon-pack.test.ts.
import { createHash, generateKeyPairSync } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { zipSync } from "fflate";
import sharp from "sharp";
import { packOrigin } from "./plugin-pack.mjs";

const ICON_SIZES = [16, 32, 48, 128];
/** What's in the folder that Chrome has no use for. */
const NOT_SHIPPED = /\.test\.ts$|\.md$|^check$/;

/**
 * The id Chrome gives an add-on with this public key: the start of its SHA-256, written in the letters a
 * to p. Null when it isn't a public key.
 */
export function addonIdOf(key) {
  const der = Buffer.from(String(key ?? "").replace(/-----[^-]+-----|\s/g, ""), "base64");
  // Every RSA public key starts as a sequence.
  if (der.length < 100 || der[0] !== 0x30) return null;
  return [...createHash("sha256").update(der).digest("hex").slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
}

/** A public key to go by until the add-on is in the store, so its id stays the same. Nothing is ever signed with the other half. */
export const makeKey = () => generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "der" }, privateKeyEncoding: { type: "pkcs8", format: "der" } }).publicKey.toString("base64");

/** The manifest for one copy: only pages at its address can open a line to the add-on. */
export const addonManifest = (manifest, origin, key) => ({ ...manifest, ...(key ? { key } : {}), externally_connectable: { matches: [`${origin}/*`] } });

export const addonAddress = (source, origin) => source.replace(/APP = "[^"]*"/, () => `APP = ${JSON.stringify(origin)}`);

/** YouGrow's mark in white on black, as Chrome's own bar can be either. */
export function addonIcon(svg, size) {
  const mark = svg.replace(/<style>.*?<\/style>/s, "<style>.s{stroke:#fff}.f{fill:#fff}</style>").replace("<svg ", '<svg x="16" y="16" width="96" height="96" ');
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="${size}" height="${size}"><rect width="128" height="128" rx="28" fill="#0b0b0c"/>${mark}</svg>`), { density: 300 }).resize(size, size).png().toBuffer();
}

/**
 * Makes two things in `.local/`, which git never sees: chrome-addon, a folder to load into Chrome by
 * hand, and chrome-addon.zip, for the Chrome Web Store, which refuses one with a key in it. `key` is the
 * store's public key for the add-on, once it has one. Until then one is made here and kept. `into` is
 * another folder, for a check that mustn't take the place of the one somebody uses.
 */
export async function makeAddon({ root, app, key: given, into: local = join(root, ".local") }) {
  const origin = packOrigin(app);
  if (!origin.ok) return origin;
  // Chrome would read a star as every address there is under that one.
  if (origin.origin.includes("*")) return { ok: false, why: "Give one address, such as https://app.example.com." };
  const [out, zip, kept] = ["chrome-addon", "chrome-addon.zip", "chrome-addon-key.txt"].map((name) => join(local, name));
  mkdirSync(local, { recursive: true });
  const key = (given ?? (existsSync(kept) ? readFileSync(kept, "utf8") : makeKey())).replace(/-----[^-]+-----|\s/g, "");
  const id = addonIdOf(key);
  if (!id) return { ok: false, why: given ? "That isn't a public key. Copy it from the add-on's Package page in the Chrome Web Store." : `${kept} isn't a public key. Delete it, then run this again.` };
  if (!given) writeFileSync(kept, `${key}\n`);

  const from = join(root, "addons", "chrome");
  const files = readdirSync(from).filter((name) => !NOT_SHIPPED.test(name));
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, "icons"), { recursive: true });
  for (const name of files) cpSync(join(from, name), join(out, name));
  writeFileSync(join(out, "app.js"), addonAddress(readFileSync(join(from, "app.js"), "utf8"), origin.origin));
  const manifest = JSON.parse(readFileSync(join(from, "manifest.json"), "utf8"));
  const svg = readFileSync(join(root, "src", "app", "icon.svg"), "utf8");
  for (const size of ICON_SIZES) writeFileSync(join(out, "icons", `${size}.png`), await addonIcon(svg, size));

  const written = (k) => `${JSON.stringify(addonManifest(manifest, origin.origin, k), null, 2)}\n`;
  writeFileSync(join(out, "manifest.json"), written(key));
  const packed = Object.fromEntries([...files, ...ICON_SIZES.map((size) => `icons/${size}.png`)].map((name) => [name, new Uint8Array(readFileSync(join(out, name)))]));
  writeFileSync(zip, zipSync({ ...packed, "manifest.json": new TextEncoder().encode(written()) }));
  return { ok: true, origin: origin.origin, id, out, zip };
}
