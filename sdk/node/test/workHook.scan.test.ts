import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as appScan from "../../../src/lib/work/sessions/scan";
import { removedLabel, scanText, secretFileName, secretFileOfCall, SCAN_VERSION } from "../src/workHook/scan.js";
import { MADE_UP, SCAN_VECTORS } from "./scan-vectors";

/**
 * The hook's copy of the scan (decision S11): the same table as the app's, held to the same made up
 * vectors, so what the computer removes and what the server removes never drift apart.
 */

const hookFile = fileURLToPath(new URL("../src/workHook/scan.ts", import.meta.url));
const appFile = fileURLToPath(new URL("../../../src/lib/work/sessions/scan.ts", import.meta.url));

/** A file's code after its first comment: the table and its helpers. */
const body = (file: string) => {
  const text = readFileSync(file, "utf8");
  return text.slice(text.indexOf("*/") + 2);
};

describe("the hook's scan", () => {
  it("is the app's scan, line for line, below its first comment", () => {
    expect(body(hookFile)).toBe(body(appFile));
    expect(SCAN_VERSION).toBe(appScan.SCAN_VERSION);
  });

  it.each(SCAN_VECTORS.map((v) => [v.name, v] as const))("%s", (_name, v) => {
    const r = scanText(v.input);
    expect(r.text).toBe(v.output);
    expect(r.removed).toEqual(v.removed);
    expect(appScan.scanText(v.input)).toEqual(r);
  });

  it("removes every made up secret of a known shape on its own, and a second scan finds nothing more", () => {
    const shaped = ["workKey", "github", "googleKey", "googleToken", "aws", "slack", "stripe", "npm", "openai", "anthropic", "jwt", "privateKey", "image"] as const;
    for (const name of shaped) {
      const value = MADE_UP[name];
      const once = scanText(`before ${value} after`);
      expect(once.text, name).not.toContain(value);
      expect(scanText(once.text).removed, name).toEqual({});
    }
  });

  it("names a secret file read by Read, Grep or a Bash command, and keeps .env.example", () => {
    expect(secretFileOfCall("Read", { file_path: "/home/tom/orders-site/.env.local" })).toBe(".env.local");
    expect(secretFileOfCall("Grep", { path: "keys/service-account-hearth.json" })).toBe("service-account-hearth.json");
    expect(secretFileOfCall("Bash", { command: "cat ~/.npmrc | head" })).toBe(".npmrc");
    expect(secretFileOfCall("Read", { file_path: "/home/tom/orders-site/.env.example" })).toBeNull();
    expect(secretFileName("id_ed25519.pub")).toBeNull();
    expect(removedLabel("secret_file", ".env.local")).toBe("[removed: contents of .env.local]");
  });
});
