#!/usr/bin/env node
// npm run addon:build -- --app https://app.example.com [--key <public key>]
//
// Builds the Chrome add-on for one copy of YouGrow (addons/chrome/README.md). It makes a folder to load
// into Chrome by hand and a zip for the Chrome Web Store, both in .local/, and prints the add-on's id,
// which that copy needs as CHROME_ADDON_ID. Without --app it's for npm run local.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { makeAddon } from "./lib/addon-pack.mjs";

const { values } = parseArgs({ options: { app: { type: "string", default: "http://localhost:3002" }, key: { type: "string" } } });
const made = await makeAddon({ root: join(dirname(fileURLToPath(import.meta.url)), ".."), ...values });
if (!made.ok) {
  console.error(`addon:build: ${made.why}`);
  console.error("Usage: npm run addon:build -- --app https://app.example.com [--key <public key>]");
  process.exit(1);
}
console.log(`Made the Chrome add-on for ${made.origin}`);
console.log(`  To load by hand:    ${made.out}`);
console.log(`  For the store:      ${made.zip}`);
console.log(`  Set on that copy:   CHROME_ADDON_ID=${made.id}`);
