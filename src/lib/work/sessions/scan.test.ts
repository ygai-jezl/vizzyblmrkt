import { describe, expect, it } from "vitest";
import { MADE_UP, SCAN_VECTORS } from "../../../../sdk/node/test/scan-vectors";
import { ACCESS_TOKEN_PREFIX, newSecret, REFRESH_TOKEN_PREFIX, SIGN_IN_TOKEN_SCAN_PATTERN } from "@/lib/oauth/types";
import { addRemoved, labelsIn, looksRandom, passesIban, passesLuhn, removedLabel, removedTotal, scanText, secretFileName, secretFileOfCall } from "./scan";

// The scan (K's Work slice, decision S11), from the made up vectors the hook's copy reads too.

describe("the scan, from the shared vectors", () => {
  for (const v of SCAN_VECTORS) {
    it(v.name, () => {
      const r = scanText(v.input);
      expect(r.text).toBe(v.output);
      expect(r.removed).toEqual(v.removed);
    });
  }

  it("gives every label the plan names", () => {
    const labels = new Set(SCAN_VECTORS.flatMap((v) => [...v.output.matchAll(/\[removed: ([^\]]+)\]/g)].map((m) => m[1])));
    for (const l of ["private key", "API key", "token", "password", "secret", "email address", "phone number", "card number", "bank account", "image"]) expect(labels, l).toContain(l);
    expect(removedLabel("secret_file", ".env.local")).toBe("[removed: contents of .env.local]");
  });

  it("never leaves a made up secret in what it kept", () => {
    const all = SCAN_VECTORS.map((v) => scanText(v.input).text).join("\n");
    for (const [name, secret] of Object.entries(MADE_UP)) expect(all.includes(secret), name).toBe(false);
  });

  it("scans the same text twice to the same answer, with nothing more removed", () => {
    for (const v of SCAN_VECTORS) {
      const once = scanText(v.input).text;
      expect(scanText(once)).toEqual({ text: once, removed: {} });
    }
  });
});

describe("the checks behind the patterns", () => {
  it("Luhn and IBAN", () => {
    expect(passesLuhn("4111111111111111")).toBe(true);
    expect(passesLuhn("4929123456781234")).toBe(false);
    expect(passesIban("GB82 WEST 1234 5698 7654 32")).toBe(true);
    expect(passesIban("GB82 WEST 1234 5698 7654 33")).toBe(false);
  });

  it("a value looks random only when it is long, mixed and not a word or a reference", () => {
    expect(looksRandom(MADE_UP.envSecret, { password: false })).toBe(true);
    expect(looksRandom("getToken", { password: false })).toBe(false);
    expect(looksRandom("process.env.STRIPE_SECRET", { password: false })).toBe(false);
    expect(looksRandom("your_api_key_here_123", { password: false })).toBe(false);
    expect(looksRandom("SOME_CONSTANT_NAME", { password: false })).toBe(false);
    expect(looksRandom("h4rdT0guess", { password: true })).toBe(true);
  });

  it("counts the labels a text holds, the hook's removals", () => {
    expect(labelsIn("a [removed: API key] b [removed: API key] [removed: contents of .env.local] [removed: nothing known]")).toEqual({ api_key: 2, secret_file: 1 });
    expect(addRemoved({ api_key: 1 }, { api_key: 2, email: 1 })).toEqual({ api_key: 3, email: 1 });
    expect(removedTotal({ api_key: 3, email: 1 })).toBe(4);
  });

  it("knows secret files and the calls that read them", () => {
    for (const f of [".env", ".env.local", ".env.production", "server.pem", "tls.key", "cert.p12", "id_rsa", "id_ed25519", "credentials.json", "credentials-prod.json", "my-service-account.json", ".npmrc", ".netrc"]) {
      expect(secretFileName(`/home/tom/orders-site/${f}`), f).toBe(f);
    }
    for (const f of [".env.example", "id_rsa.pub", "keys.ts", "README.md", "package.json"]) expect(secretFileName(f), f).toBeNull();
    expect(secretFileOfCall("Read", { file_path: "/home/tom/orders-site/.env.local" })).toBe(".env.local");
    expect(secretFileOfCall("Bash", { command: "cat .env.local | head" })).toBe(".env.local");
    expect(secretFileOfCall("Bash", { command: "cat .env.example" })).toBeNull();
    expect(secretFileOfCall("Grep", { pattern: "KEY", path: "config/.env" })).toBe(".env");
  });

  it("gets through a long run of letters and digits quickly", () => {
    const long = "a".repeat(400_000) + "1".repeat(200_000) + "key=" + "b".repeat(300_000);
    const t = Date.now();
    scanText(long);
    expect(Date.now() - t).toBeLessThan(3000);
  });
});

describe("Sign in with YouGrow's tokens (website builder 9)", () => {
  it("are removed as tokens, in the shape the sign in types name", () => {
    const access = newSecret(ACCESS_TOKEN_PREFIX);
    const refresh = newSecret(REFRESH_TOKEN_PREFIX);
    expect(new RegExp(`^${SIGN_IN_TOKEN_SCAN_PATTERN}$`).test(access)).toBe(true);
    const r = scanText(`call with ${access} and refresh with "${refresh}".`);
    expect(r.text).toBe('call with [removed: token] and refresh with "[removed: token]".');
    expect(r.removed).toEqual({ token: 2 });
  });

  it("leaves a word that only starts the same way", () => {
    expect(scanText("see yga_notes and ygr_ for more").text).toBe("see yga_notes and ygr_ for more");
  });
});
