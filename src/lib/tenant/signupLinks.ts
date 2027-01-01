import { randomBytes, timingSafeEqual } from "node:crypto";
import { isSignupLinksEnabled } from "@/lib/auth/flags";
import { NewSignupLinkSchema, readSignupLinkToken, SIGNUP_LISTED, SignupLinkSchema, signupLinkState, type NewSignupLink, type SignupLink } from "@/lib/signupLinks/types";
import { getDb } from "./firestore";
import type { DocSnapLike, FirestoreLike, TransactionLike } from "./types";

/**
 * The one reader and writer of sign-up links (Work task 81, SIGNUP_LINKS_ENABLED;
 * src/lib/signupLinks/types.ts says what one is) and of the places used on them. Control plane:
 * whoever opens a link has no brand yet.
 *
 * - `signup_links/{id}`: never deleted, so who made it and who ended it stay on it. One that was
 *   mistyped, ended, is past its day or is full reads the same to whoever opens it: not open. With
 *   the switch off none is.
 * - `signup_places/{account}`: the brand an account made with a link. One each, whichever link, so an
 *   account can't make two. It is how a founder, who is on no list, gets back into their own brand
 *   and no other, and it goes when that brand is deleted.
 */

const LINKS = "signup_links";
const PLACES = "signup_places";
const DAY_MS = 86_400_000;
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

const defaultDb = (): FirestoreLike => getDb() as unknown as FirestoreLike;
const twenty = (): string => Array.from(randomBytes(20), (b) => BASE32[b & 31]).join("");

/** A stored link, or null: one that doesn't read can't be used, and the log says which it is. */
function linkOf(snap: Pick<DocSnapLike, "id" | "data">): SignupLink | null {
  const parsed = SignupLinkSchema.safeParse({ ...(snap.data() ?? {}), id: snap.id });
  if (parsed.success) return parsed.data;
  console.warn(`[signup_links] ${snap.id} doesn't read: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`);
  return null;
}

/** The link an address names, when its key is the right one. */
function keyedLink(snap: DocSnapLike, key: string): SignupLink | null {
  const link = snap.exists ? linkOf(snap) : null;
  return link && timingSafeEqual(Buffer.from(link.key), Buffer.from(key)) ? link : null;
}

/** Make a link. It works until the end of its last day, by UTC, so a day it says is a day it has. */
export async function makeSignupLink(input: NewSignupLink, by: string, db: FirestoreLike = defaultDb(), nowMs: number = Date.now()): Promise<SignupLink> {
  const { name, places, days } = NewSignupLinkSchema.parse(input);
  const lastDay = new Date(nowMs + days * DAY_MS).toISOString().slice(0, 10);
  const link: SignupLink = SignupLinkSchema.parse({
    id: `sul_${twenty()}`,
    name,
    key: twenty(),
    places,
    endsAt: `${lastDay}T23:59:59.999Z`,
    used: 0,
    createdAt: new Date(nowMs).toISOString(),
    createdBy: by,
  });
  const { id, ...row } = link;
  await db.collection(LINKS).doc(id).create(row);
  return link;
}

/** The newest links, for the people who run the copy, and whether there are older ones. */
export async function listSignupLinks(db: FirestoreLike = defaultDb()): Promise<{ links: SignupLink[]; more: boolean }> {
  const { docs } = await db.collection(LINKS).orderBy("createdAt", "desc").limit(SIGNUP_LISTED + 1).get();
  return { links: docs.slice(0, SIGNUP_LISTED).map(linkOf).filter((l): l is SignupLink => l !== null), more: docs.length > SIGNUP_LISTED };
}

/** End a link before its day, for good. The first to end it is the one it names. */
export async function endSignupLink(id: string, by: string, db: FirestoreLike = defaultDb(), nowMs: number = Date.now()): Promise<"ended" | "already" | "missing"> {
  const ref = db.collection(LINKS).doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return "missing";
    if ((snap.data() ?? {}).endedAt) return "already";
    tx.update(ref, { endedAt: new Date(nowMs).toISOString(), endedBy: by });
    return "ended";
  });
}

/** The link an address names, when it can be used now. Throws when that can't be read, which is never a no. */
export async function openSignupLink(token: unknown, db: FirestoreLike = defaultDb(), nowMs: number = Date.now()): Promise<SignupLink | null> {
  const asked = readSignupLinkToken(token);
  if (!asked || !isSignupLinksEnabled()) return null;
  const link = keyedLink(await db.collection(LINKS).doc(asked.id).get(), asked.key);
  return link && signupLinkState(link, nowMs) === "open" ? link : null;
}

/** The brand a place names, or null when there is no place. One that doesn't read throws: that isn't a no either. */
function brandOfPlace(snap: DocSnapLike): string | null {
  if (!snap.exists) return null;
  const { tenantId } = snap.data() ?? {};
  if (typeof tenantId !== "string" || !tenantId) throw new Error(`${PLACES}/${snap.id} names no brand`);
  return tenantId;
}

/** The brand an account made with a sign-up link, by id, or null. The switch doesn't change it: a founder keeps their brand. */
export async function signupBrandIdOf(accountId: string, db: FirestoreLike = defaultDb()): Promise<string | null> {
  return brandOfPlace(await db.collection(PLACES).doc(accountId).get());
}

/** Whether any brand made with a link is still here. */
export async function anySignupBrand(db: FirestoreLike = defaultDb()): Promise<boolean> {
  return !(await db.collection(PLACES).limit(1).get()).empty;
}

/** The newest brands made with a link, by id, for the people who run the copy, and whether there are older ones. */
export async function listSignupBrandIds(db: FirestoreLike = defaultDb()): Promise<{ ids: string[]; more: boolean }> {
  const { docs } = await db.collection(PLACES).orderBy("at", "desc").limit(SIGNUP_LISTED + 1).get();
  return { ids: docs.slice(0, SIGNUP_LISTED).flatMap((d) => (typeof d.data().tenantId === "string" ? [d.data().tenantId as string] : [])), more: docs.length > SIGNUP_LISTED };
}

/** What an account can do with a link, read inside the transaction that makes its brand. */
export interface SignupPlace {
  /** The brand it made before, with this link or another. */
  mine: string | null;
  /** The link, when it is open. `use` takes one of its places for a brand: call it after every read. */
  open: { linkId: string; use(brandId: string): void } | null;
}

export async function signupPlaceIn(tx: TransactionLike, db: FirestoreLike, token: unknown, accountId: string, nowMs: number): Promise<SignupPlace> {
  const placeRef = db.collection(PLACES).doc(accountId);
  const mine = brandOfPlace(await tx.get(placeRef));
  const asked = readSignupLinkToken(token);
  if (!asked || !isSignupLinksEnabled()) return { mine, open: null };
  const ref = db.collection(LINKS).doc(asked.id);
  const link = keyedLink(await tx.get(ref), asked.key);
  if (!link || signupLinkState(link, nowMs) !== "open") return { mine, open: null };
  return {
    mine,
    open: {
      linkId: link.id,
      use: (brandId) => {
        tx.set(placeRef, { tenantId: brandId, at: new Date(nowMs).toISOString() });
        tx.update(ref, { used: link.used + 1 });
      },
    },
  };
}
