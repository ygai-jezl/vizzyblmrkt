import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isCanvasAuthConfigured, isSignedForPurpose, signForPurpose } from "@/lib/canvas/auth";
import { BUILT_PAGE_LIMITS } from "@/lib/types/builtPage";

/**
 * The pass an editor sends a built page with (Work task 28). save_page_draft hands it out, in
 * the name of the key that asked; the upload door takes it in the Authorization header. It says
 * which brand and which idea, signed by this app, so the upload never takes either from the request
 * as it came. It works for 15 minutes, and once: the page's record keeps the newest pass's
 * fingerprint only, and saving a draft clears it.
 *
 * It can do one thing, save that idea's draft. It can't read, publish or call a tool.
 */

const PURPOSE = "site_draft_upload.v1";
export const UPLOAD_PASS_PREFIX = "ygup_";
/** Far longer than one is: a header past this is refused unread. */
const PASS_MAX = 1000;
const ID = /^[A-Za-z0-9_-]{1,128}$/;

export interface UploadPass {
  tenantId: string;
  campaignId: string;
  /** The Work key, or the sign in, it was given to. */
  keyId: string;
  /** How many times that sign in had been ended by then (signInEnding), 0 for a key: once it ends again, the pass has stopped. */
  ending: number;
  /** Epoch milliseconds. */
  expiresAt: number;
}

/** What is signed, in short names: the header stays small. */
interface Claims {
  t: string;
  c: string;
  k: string;
  e: number;
  x: number;
  /** Random, so no two passes are the same. */
  n: string;
}

/** Whether this copy can give out passes: its signing key is set. */
export const canMakeUploadPass = isCanvasAuthConfigured;

/** A new pass and its fingerprint, the only part of it that is kept. Null when the copy has no signing key. */
export function makeUploadPass(o: Omit<UploadPass, "expiresAt">, now: Date): { pass: string; hash: string; expiresAt: string } | null {
  const x = now.getTime() + BUILT_PAGE_LIMITS.passMs;
  const claims: Claims = { t: o.tenantId, c: o.campaignId, k: o.keyId, e: o.ending, x, n: randomBytes(16).toString("base64url") };
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const sig = signForPurpose(PURPOSE, payload);
  if (!sig) return null;
  const pass = `${UPLOAD_PASS_PREFIX}${payload}.${sig}`;
  return { pass, hash: passHash(pass), expiresAt: new Date(x).toISOString() };
}

/** A pass's fingerprint. */
export function passHash(pass: string): string {
  return createHash("sha256").update(pass).digest("hex");
}

/** Whether two fingerprints are the same, in constant time. */
export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export type ReadPass = { ok: true; pass: UploadPass; hash: string } | { ok: false; why: "missing" | "invalid" | "expired" };

/** An Authorization header to the pass in it: this app's own signature first, then its time. */
export function readUploadPass(authorization: string | null, now: Date): ReadPass {
  const bearer = /^Bearer ([^\s]+)$/i.exec(authorization?.trim() ?? "")?.[1] ?? "";
  if (!bearer) return { ok: false, why: "missing" };
  if (bearer.length > PASS_MAX || !bearer.startsWith(UPLOAD_PASS_PREFIX)) return { ok: false, why: "invalid" };
  const [payload = "", sig = "", ...rest] = bearer.slice(UPLOAD_PASS_PREFIX.length).split(".");
  if (!payload || !sig || rest.length || !isSignedForPurpose(PURPOSE, payload, sig)) return { ok: false, why: "invalid" };
  let c: Partial<Claims>;
  try {
    c = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<Claims>;
  } catch {
    return { ok: false, why: "invalid" };
  }
  if (typeof c?.t !== "string" || typeof c.c !== "string" || typeof c.k !== "string" || typeof c.e !== "number" || typeof c.x !== "number" || !ID.test(c.t) || !ID.test(c.c) || !ID.test(c.k)) return { ok: false, why: "invalid" };
  if (now.getTime() >= c.x) return { ok: false, why: "expired" };
  return { ok: true, pass: { tenantId: c.t, campaignId: c.c, keyId: c.k, ending: c.e, expiresAt: c.x }, hash: passHash(bearer) };
}
