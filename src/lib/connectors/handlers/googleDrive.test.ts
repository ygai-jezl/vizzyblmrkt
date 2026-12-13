import { describe, expect, it, vi } from "vitest";
import { parseManifest } from "../manifest";
import { googleDriveManifest } from "../manifests/googleDrive";
import { ABOUT_URL, aboutAddress, aboutCheck } from "./googleDrive";
import { VERIFY_HOOKS } from ".";

// Google is never called: the transport is a stub that answers like Drive's about.get.
const manifest = parseManifest(googleDriveManifest);
const TOKEN = "made-up-google-access";
const NOW = new Date("2026-12-13T10:00:00.000Z");
const health = { state: "ok" as const, lastOkAt: null, lastCheckedAt: null, lastErrorCode: null, failures: 0, pausedUntil: null };
const input = (account = "") => ({ manifest, connection: { id: "dcn_aaaaaaaaaaaaaaaaaaaa", tenantId: "ten_a", pausedAt: null, health }, account, token: TOKEN });

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function deps(...responses: Response[]) {
  const transport = vi.fn(async (_url: string, _init: RequestInit) => responses.shift() ?? answer({}, 500));
  return { transport, deps: { transport, limit: async () => false, log: () => {}, now: NOW } };
}
const ABOUT = { user: { emailAddress: "Alex@Example.com" } };

describe("Google Drive's verify hook", () => {
  it("is the manifest's verify request, registered by id", () => {
    expect(manifest.verify.url).toBe(ABOUT_URL);
    expect(VERIFY_HOOKS[manifest.verify.hook]).toBe(aboutCheck);
  });

  it("names the signed in Google account as the account on a first sign in, so there is nothing to pick", async () => {
    const { transport, deps: d } = deps(answer(ABOUT));
    expect(await aboutCheck(input(), d)).toEqual({ ok: true, account: "alex@example.com", label: "alex@example.com" });
    expect(transport.mock.calls[0]![0]).toBe(ABOUT_URL);
    expect(transport.mock.calls[0]![1].method).toBe("GET");
    expect((transport.mock.calls[0]![1].headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("passes for the same Google account and refuses another one", async () => {
    expect(await aboutCheck(input("alex@example.com"), deps(answer(ABOUT)).deps)).toMatchObject({ ok: true, account: "alex@example.com" });
    expect(await aboutCheck(input("sam@example.com"), deps(answer(ABOUT)).deps)).toEqual({ ok: false, code: "account_refused", retryAfterSec: null });
  });

  it("reads an answer with no address as a bad response", async () => {
    expect(await aboutCheck(input(), deps(answer({ user: {} })).deps)).toMatchObject({ ok: false, code: "bad_response" });
    expect(aboutAddress(null)).toBeNull();
    expect(aboutAddress({ user: { emailAddress: 42 } })).toBeNull();
    expect(aboutAddress({ user: { emailAddress: "not-an-address" } })).toBeNull();
  });

  it("maps Google's refusals: a sign in to do again, the Drive API off, and other 403s never as another account", async () => {
    expect(await aboutCheck(input(), deps(answer({ error: { code: 401 } }, 401)).deps)).toMatchObject({ ok: false, code: "signin_refused" });
    const disabled = { error: { code: 403, errors: [{ reason: "accessNotConfigured" }] } };
    expect(await aboutCheck(input(), deps(answer(disabled, 403)).deps)).toMatchObject({ ok: false, code: "signin_unconfigured" });
    expect(await aboutCheck(input("alex@example.com"), deps(answer({ error: { code: 403, errors: [{ reason: "forbidden" }] } }, 403)).deps)).toMatchObject({ ok: false, code: "provider_error" });
  });
});
