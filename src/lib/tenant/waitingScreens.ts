import { randomUUID } from "node:crypto";
import { getStorage } from "firebase-admin/storage";
import { z } from "zod";
import { filesApp, sniffImageMime } from "@/lib/workspace/assetStore";

/**
 * Pictures of a public page that wait for somebody to keep or bin them (PRODUCT_SCREENS_ENABLED), in the
 * files bucket, which is private. Each page asked for has a folder of its own:
 *
 *   waiting-screens/{tenantId}/{readId}/asked      the link, and when
 *   waiting-screens/{tenantId}/{readId}/computer   the picture at a computer's size
 *   waiting-screens/{tenantId}/{readId}/phone      and at a phone's
 *   waiting-screens/{tenantId}/{readId}/result     what the page is called, or why there is no picture
 *
 * The knowledge worker takes the pictures, and has no access to the bucket: it is handed a one-time
 * address to put each file at, and nothing else (createResumableUpload). So what it puts there is read
 * as anyone's words are, and never trusted.
 *
 * Four parts to a key, so the public image address, which takes three, can't reach one. Keeping a
 * picture puts a copy in Brand through the ordinary upload. Nothing here outlives a day (sweepWaitingScreens).
 */
const ROOT = "waiting-screens/";
const folderOf = (tenantId: string, readId = "") => `${ROOT}${tenantId}/${readId && `${readId}/`}`;
const READ_ID = /^[0-9a-f-]{36}$/;

export const SCREEN_SIZES = ["computer", "phone"] as const;
export type ScreenSize = (typeof SCREEN_SIZES)[number];
/** How many of a picture's pixels across make one of the page's, as the worker takes them (workers/knowledge-scraper/src/screens.ts). */
export const SCREEN_DENSITY: Record<ScreenSize, number> = { computer: 2, phone: 3 };

/** A picture waits this long. */
export const WAITS_MS = 24 * 60 * 60 * 1000;
/** The worker is given this long to answer. It needs about one minute. */
export const ANSWERS_WITHIN_MS = 6 * 60 * 1000;
/** How many pages a brand can have waiting at once. */
export const MAX_WAITING = 10;

/** Where the worker puts each file, once. */
export type PutAt = Record<ScreenSize | "result", string>;

/** Why there is no picture: the page couldn't be opened, or its site answered no. */
const ProblemSchema = z.enum(["cant_open", "refused"]);
const ResultSchema = z.object({ title: z.string().transform((title) => title.replace(/\s+/g, " ").trim().slice(0, 200)).catch(""), problem: ProblemSchema.optional() });
const AskedSchema = z.object({ url: z.string().max(2048), at: z.string() });

/** One page somebody asked for. */
export interface WaitingScreen {
  id: string;
  url: string;
  at: string;
  /** What the page calls itself. */
  title: string;
  /** The pictures there are, until they're kept or binned. */
  sizes: ScreenSize[];
  state: "taking" | "taken" | "failed";
  problem?: z.infer<typeof ProblemSchema>;
}

function bucket() {
  const name = process.env.EMAIL_ASSET_BUCKET;
  if (!name) throw new Error("no_asset_bucket");
  return getStorage(filesApp()).bucket(name);
}

const wordsIn = async <T>(schema: z.ZodType<T>, key: string): Promise<T | null> => {
  const [bytes] = await bucket().file(key).download();
  // The worker writes a few words. Anything longer isn't one of its answers.
  if (bytes.length > 10_000) return null;
  const read = schema.safeParse(jsonOf(bytes.toString("utf8")));
  return read.success ? read.data : null;
};
function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Notes what was asked for, and makes the addresses the worker puts its answer at. */
export async function askForScreen(tenantId: string, url: string, now = new Date()): Promise<{ id: string; putAt: PutAt }> {
  const id = randomUUID();
  const folder = folderOf(tenantId, id);
  const words = (contentType: string) => ({ metadata: { contentType, cacheControl: "private, no-store" } });
  await bucket().file(`${folder}asked`).save(JSON.stringify({ url, at: now.toISOString() }), { resumable: false, ...words("application/json") });
  const address = async (name: keyof PutAt, type: string) => (await bucket().file(folder + name).createResumableUpload(words(type)))[0];
  const [computer, phone, result] = await Promise.all([address("computer", "image/png"), address("phone", "image/png"), address("result", "application/json")]);
  return { id, putAt: { computer, phone, result } };
}

/** What a brand has waiting, newest first. */
export async function listWaitingScreens(tenantId: string, now = new Date()): Promise<WaitingScreen[]> {
  const root = folderOf(tenantId);
  const [files] = await bucket().getFiles({ prefix: root });
  const reads = new Map<string, Set<string>>();
  for (const { name } of files) {
    const [id = "", file = ""] = name.slice(root.length).split("/");
    if (READ_ID.test(id)) reads.set(id, (reads.get(id) ?? new Set()).add(file));
  }
  const all = await Promise.all(
    [...reads].map(async ([id, names]): Promise<WaitingScreen | null> => {
      // Without the note of what was asked, it is something the worker finished after it was binned.
      const asked = names.has("asked") ? await wordsIn(AskedSchema, `${root}${id}/asked`) : null;
      if (!asked || now.getTime() - Date.parse(asked.at) >= WAITS_MS) return null;
      const result = names.has("result") ? ((await wordsIn(ResultSchema, `${root}${id}/result`)) ?? { title: "", problem: "cant_open" as const }) : null;
      const sizes = SCREEN_SIZES.filter((size) => names.has(size));
      const late = now.getTime() - Date.parse(asked.at) >= ANSWERS_WITHIN_MS;
      // The answer is put there last, so the pictures are all in once it is.
      const state = result ? (sizes.length ? "taken" : "failed") : late ? "failed" : "taking";
      return { id, ...asked, title: result?.title ?? "", sizes: state === "taken" ? sizes : [], state, ...(state === "failed" ? { problem: result?.problem ?? "cant_open" } : {}) };
    }),
  );
  return all.filter((read) => read !== null).sort((a, b) => b.at.localeCompare(a.at));
}

/** One of a brand's waiting pictures, when it is a picture. */
export async function readWaitingScreen(tenantId: string, readId: string, size: ScreenSize): Promise<{ bytes: Buffer; contentType: string } | null> {
  if (!READ_ID.test(readId)) return null;
  const found = await bucket()
    .file(folderOf(tenantId, readId) + size)
    .download()
    .catch(() => null);
  const contentType = found && sniffImageMime(found[0]);
  return found && contentType ? { bytes: found[0], contentType } : null;
}

/** Takes away one picture, kept or binned, and the rest of its page's folder with the last of them. Without a size, all of it. */
export async function forgetWaitingScreen(tenantId: string, readId: string, size?: ScreenSize): Promise<void> {
  if (!READ_ID.test(readId)) return;
  const folder = folderOf(tenantId, readId);
  if (size) {
    await bucket().file(folder + size).delete({ ignoreNotFound: true });
    const [files] = await bucket().getFiles({ prefix: folder });
    if (files.some(({ name }) => SCREEN_SIZES.some((other) => name === folder + other))) return;
  }
  const [left] = await bucket().getFiles({ prefix: folder });
  await Promise.all(left.map((file) => file.delete({ ignoreNotFound: true })));
}

/** Deletes every brand's waiting pictures that are a day old, and whatever else is left in their folders. Says how many files went. */
export async function sweepWaitingScreens({ now = new Date(), deadlineMs = Infinity }: { now?: Date; deadlineMs?: number } = {}): Promise<number> {
  const [files] = await bucket().getFiles({ prefix: ROOT });
  let gone = 0;
  for (const file of files) {
    if (Date.now() >= deadlineMs) break;
    if (!(now.getTime() - Date.parse(file.metadata.timeCreated ?? "") >= WAITS_MS)) continue;
    await file.delete({ ignoreNotFound: true });
    gone += 1;
  }
  return gone;
}
