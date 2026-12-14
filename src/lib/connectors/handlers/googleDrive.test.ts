import { describe, expect, it, vi } from "vitest";
import { parseManifest } from "../manifest";
import { googleDriveManifest } from "../manifests/googleDrive";
import { ABOUT_URL, aboutCheck, aboutUser } from "./googleDrive";
import { VERIFY_HOOKS } from ".";

// Google is never called: the transport is a stub that answers like Drive's about.get.
const manifest = parseManifest(googleDriveManifest);
const TOKEN = "made-up-google-access";
const NOW = new Date("2026-12-13T10:00:00.000Z");
const ID = "01234567890123456789";
const health = { state: "ok" as const, lastOkAt: null, lastCheckedAt: null, lastErrorCode: null, failures: 0, pausedUntil: null };
const input = (account = "") => ({ manifest, connection: { id: "dcn_aaaaaaaaaaaaaaaaaaaa", tenantId: "ten_a", pausedAt: null, health }, account, token: TOKEN });

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function deps(...responses: Response[]) {
  const transport = vi.fn(async (_url: string, _init: RequestInit) => responses.shift() ?? answer({}, 500));
  return { transport, deps: { transport, limit: async () => false, log: () => {}, now: NOW } };
}
const about = (emailAddress: string | undefined = "Alex@Example.com", permissionId: string | undefined = ID) => answer({ user: { emailAddress, permissionId } });

describe("Google Drive's verify hook", () => {
  it("is the manifest's verify request, registered by id, asking for the address and the stable id", () => {
    expect(manifest.verify.url).toBe(ABOUT_URL);
    expect(ABOUT_URL).toContain("fields=user(emailAddress,permissionId)");
    expect(VERIFY_HOOKS[manifest.verify.hook]).toBe(aboutCheck);
  });

  it("names the Google account's stable id as the account and its address as the label on a first sign in", async () => {
    const { transport, deps: d } = deps(about());
    expect(await aboutCheck(input(), d)).toEqual({ ok: true, account: ID, label: "alex@example.com" });
    expect(transport.mock.calls[0]![0]).toBe(ABOUT_URL);
    expect(transport.mock.calls[0]![1].method).toBe("GET");
    expect((transport.mock.calls[0]![1].headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("compares on the stable id, so a renamed address is still the same account and another account is refused", async () => {
    expect(await aboutCheck(input(ID), deps(about("alex.new@example.com")).deps)).toEqual({ ok: true, account: ID, label: "alex.new@example.com" });
    expect(await aboutCheck(input(ID), deps(about("alex@example.com", "98765432109876543210")).deps)).toEqual({ ok: false, code: "account_refused", retryAfterSec: null });
    // The address alone never proves the account: the same address with another id is another account.
    expect(await aboutCheck(input("alex@example.com"), deps(about()).deps)).toMatchObject({ ok: false, code: "account_refused" });
  });

  it("needs the stable id, and goes on without an address", async () => {
    expect(await aboutCheck(input(), deps(answer({ user: { emailAddress: "alex@example.com" } })).deps)).toMatchObject({ ok: false, code: "bad_response" });
    expect(await aboutCheck(input(), deps(answer({ user: { permissionId: ID } })).deps)).toEqual({ ok: true, account: ID });
    expect(aboutUser(null)).toBeNull();
    expect(aboutUser({ user: { permissionId: 42 } })).toBeNull();
    expect(aboutUser({ user: { permissionId: "a b" } })).toBeNull();
    expect(aboutUser({ user: { permissionId: ID, emailAddress: "not-an-address" } })).toEqual({ id: ID, address: null });
  });

  it("maps Google's refusals: a sign in to do again, the Drive API off, and other 403s never as another account", async () => {
    expect(await aboutCheck(input(), deps(answer({ error: { code: 401 } }, 401)).deps)).toMatchObject({ ok: false, code: "signin_refused" });
    const disabled = { error: { code: 403, errors: [{ reason: "accessNotConfigured" }] } };
    expect(await aboutCheck(input(), deps(answer(disabled, 403)).deps)).toMatchObject({ ok: false, code: "signin_unconfigured" });
    expect(await aboutCheck(input(ID), deps(answer({ error: { code: 403, errors: [{ reason: "forbidden" }] } }, 403)).deps)).toMatchObject({ ok: false, code: "provider_error" });
  });
});
