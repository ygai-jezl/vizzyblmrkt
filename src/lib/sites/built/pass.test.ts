import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signCanvasContext, verifyCanvasContext } from "@/lib/canvas/auth";
import { BUILT_PAGE_LIMITS } from "@/lib/types/builtPage";
import { canMakeUploadPass, makeUploadPass, readUploadPass, UPLOAD_PASS_PREFIX } from "./pass";

const T = new Date("2026-06-01T10:00:00.000Z");
const FOR = { tenantId: "ten_lumen", campaignId: "spring", keyId: "k1", ending: 2 };
const later = (ms: number) => new Date(T.getTime() + ms);

beforeEach(() => vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "a-test-signing-key"));
afterEach(() => vi.unstubAllEnvs());

describe("the upload pass", () => {
  it("says which brand, idea and key it is for, and reads back the same", () => {
    const made = makeUploadPass(FOR, T)!;
    const read = readUploadPass(`Bearer ${made.pass}`, later(60_000));
    expect(read).toEqual({ ok: true, hash: made.hash, pass: { ...FOR, expiresAt: Date.parse(made.expiresAt) } });
    expect(made.pass).not.toContain(made.hash);
    // Two asked for at the same moment are still two passes.
    expect(makeUploadPass(FOR, T)!.pass).not.toBe(made.pass);
  });

  it("stops after 15 minutes", () => {
    const { pass } = makeUploadPass(FOR, T)!;
    expect(BUILT_PAGE_LIMITS.passMs).toBe(15 * 60_000);
    expect(readUploadPass(`Bearer ${pass}`, later(BUILT_PAGE_LIMITS.passMs - 1)).ok).toBe(true);
    expect(readUploadPass(`Bearer ${pass}`, later(BUILT_PAGE_LIMITS.passMs))).toEqual({ ok: false, why: "expired" });
  });

  it("is refused when anything in it was changed, or another key signed it", () => {
    const { pass } = makeUploadPass(FOR, T)!;
    const [payload, sig] = pass.slice(UPLOAD_PASS_PREFIX.length).split(".") as [string, string];
    const other = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url").toString()), t: "ten_other" })).toString("base64url");
    for (const bad of [`${UPLOAD_PASS_PREFIX}${other}.${sig}`, `${UPLOAD_PASS_PREFIX}${payload}.${sig.slice(0, -2)}`, `${UPLOAD_PASS_PREFIX}${payload}`, `${pass}.x`, `${payload}.${sig}`, `${UPLOAD_PASS_PREFIX}${"a".repeat(2000)}.${sig}`]) {
      expect(readUploadPass(`Bearer ${bad}`, T), bad.slice(0, 40)).toEqual({ ok: false, why: "invalid" });
    }
    vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "another-key");
    expect(readUploadPass(`Bearer ${pass}`, T)).toEqual({ ok: false, why: "invalid" });
  });

  it("is never a chat token, nor a chat token a pass, though one key signs both", () => {
    const chat = signCanvasContext({ tenantId: "ten_lumen", region: "us", userId: "uid_nina", role: "admin", source: "idtoken" }, { now: T.getTime() });
    expect(readUploadPass(`Bearer ${chat}`, T).ok).toBe(false);
    expect(readUploadPass(`Bearer ${UPLOAD_PASS_PREFIX}${chat}`, T)).toEqual({ ok: false, why: "invalid" });
    const { pass } = makeUploadPass(FOR, T)!;
    expect(verifyCanvasContext(pass, { now: T.getTime() }).ok).toBe(false);
    expect(verifyCanvasContext(pass.slice(UPLOAD_PASS_PREFIX.length), { now: T.getTime() })).toEqual({ ok: false, error: "bad_signature" });
  });

  it("asks for a pass when the header has none, and can't be made with no signing key", () => {
    for (const none of [null, "", "Basic abc", "Bearer "]) expect(readUploadPass(none, T)).toEqual({ ok: false, why: "missing" });
    vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "");
    vi.stubEnv("CANVAS_ALLOW_INSECURE_LOCAL", "");
    expect(canMakeUploadPass()).toBe(false);
    expect(makeUploadPass(FOR, T)).toBeNull();
  });
});
