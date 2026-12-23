#!/usr/bin/env node
// npm run plugin:pack -- --origin https://app.example.com --out ~/yougrow-plugin
//
// Makes the YouGrow plugin for one copy of YouGrow, for Antigravity's listing or to install by hand:
// plugins/yougrow with both servers named at that address and no key, so it signs in with YouGrow
// (MCP_SIGN_IN_ENABLED on that copy). Nothing it makes belongs in this repo, so the folder must be
// outside it. It checks the folder with `agy plugin validate --strict` where Antigravity is installed.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makePack, validatePack } from "./lib/plugin-pack.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function arg(name) {
  const args = process.argv.slice(2);
  const i = args.indexOf(`--${name}`);
  if (i >= 0) return args[i + 1];
  const eq = args.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : undefined;
}

const made = makePack({ root, origin: arg("origin"), out: arg("out") });
if (!made.ok) {
  console.error(`plugin:pack: ${made.why}`);
  console.error("Usage: npm run plugin:pack -- --origin https://app.example.com --out ~/yougrow-plugin");
  process.exit(1);
}
console.log(`Made the YouGrow plugin for ${made.origin} in ${made.out}`);

const checked = validatePack(made.out);
if (checked === null) {
  console.log("Not checked: Antigravity's agy isn't installed here. Run agy plugin validate on the folder before you send it.");
} else {
  if (checked.output) console.log(checked.output);
  if (!checked.ok) {
    console.error("plugin:pack: agy plugin validate found problems. Fix them before you send the folder.");
    process.exit(1);
  }
  console.log("agy plugin validate --strict passed.");
}
console.log("Listing it also needs a square logo; the folder has assets/logo.svg.");
