import { randomUUID } from "node:crypto";
import { getStorage } from "firebase-admin/storage";
import { z } from "zod";
import { SCREEN_SIZES, type ScreenSize, type WaitingScreen } from "@/lib/productScreens/sizes";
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
/** The worker writes a few words. Anything longer isn't one of its answers, and no picture is this big. */
const MOST_WORDS = 10_000;
const MOST_PICTURE = 40_000_000;
const AskedSchema = z.object({ url: z.string().max(2048), at: z.string() });

function bucket() {
  const name = process.env.EMAIL_ASSET_BUCKET;
  if (!name) throw new Error("no_asset_bucket");
  return getStorage(filesApp()).bucket(name);
}

type File = ReturnType<ReturnType<typeof bucket>["file"]>;
/** Null for anything that isn't an answer, and undefined once it's gone: somebody may bin one while it's read. */
const wordsIn = async <T>(schema: z.ZodType<T>, file: File): Promise<T | null | undefined> => {
  if (Number(file.metadata.size) > MOST_WORDS) return null;
  const found = await file
    .download()
    .catch((err: { code?: unknown }) => (err.code === 404 ? null : Promise.reject(err)));
  if (!found) return undefined;
  const read = schema.safeParse(jsonOf(found[0].toString("utf8")));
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
  const address = async (name: keyof PutAt, type: string) => (await bucket().file(folder + name).createResumableUpload(words(type)))[0];
  const [computer, phone, result] = await Promise.all([address("computer", "image/png"), address("phone", "image/png"), address("result", "application/json")]);
  // Last, as from here on it's on the brand's list.
  await bucket().file(`${folder}asked`).save(JSON.stringify({ url, at: now.toISOString() }), { resumable: false, ...words("application/json") });
  return { id, putAt: { computer, phone, result } };
}

/** What a brand has waiting, newest first. */
export async function listWaitingScreens(tenantId: string, now = new Date()): Promise<WaitingScreen[]> {
  const root = folderOf(tenantId);
  const [files] = await bucket().getFiles({ prefix: root });
  const reads = new Map<string, Map<string, File>>();
  for (const file of files) {
    const [id = "", name = ""] = file.name.slice(root.length).split("/");
    if (READ_ID.test(id)) reads.set(id, (reads.get(id) ?? new Map<string, File>()).set(name, file));
  }
  const all = await Promise.all(
    [...reads].map(async ([id, put]): Promise<WaitingScreen | null> => {
      // Without the note of what was asked, it is something the worker finished after it was binned.
      const asked = put.has("asked") ? await wordsIn(AskedSchema, put.get("asked")!) : null;
      if (!asked || now.getTime() - Date.parse(asked.at) >= WAITS_MS) return null;
      if (!put.has("result")) {
        const late = now.getTime() - Date.parse(asked.at) >= ANSWERS_WITHIN_MS;
        return { id, ...asked, title: "", sizes: [], ...(late ? { state: "failed", problem: "no_answer" } : { state: "taking" }) };
      }
      // The answer is put there last, so the pictures are all in once it is.
      const result = await wordsIn(ResultSchema, put.get("result")!);
      if (result === undefined) return null;
      const sizes = SCREEN_SIZES.filter((size) => put.has(size));
      if (sizes.length) return { id, ...asked, title: result?.title ?? "", sizes, state: "taken" };
      // With nothing wrong and no picture left, somebody is dealing with the last one right now.
      const problem = result ? result.problem : "cant_open";
      return problem ? { id, ...asked, title: result?.title ?? "", sizes, state: "failed", problem } : null;
    }),
  );
  return all.filter((read) => read !== null).sort((a, b) => b.at.localeCompare(a.at));
}

/** One of a brand's waiting pictures, when it is a picture. */
export async function readWaitingScreen(tenantId: string, readId: string, size: ScreenSize): Promise<{ bytes: Buffer; contentType: string } | null> {
  if (!READ_ID.test(readId)) return null;
  const file = bucket().file(folderOf(tenantId, readId) + size);
  const found = await file
    .getMetadata()
    .then(([{ size: bytes }]) => (Number(bytes) > MOST_PICTURE ? null : file.download()))
    .catch((err: { code?: unknown }) => (err.code === 404 ? null : Promise.reject(err)));
  const contentType = found && sniffImageMime(found[0]);
  return found && contentType ? { bytes: found[0], contentType } : null;
}

/** Takes away one picture, kept or binned, and the rest of its page's folder with the last of them. Without a size, all of it. */
export async function forgetWaitingScreen(tenantId: string, readId: string, size?: ScreenSize): Promise<void> {
  if (!READ_ID.test(readId)) return;
  const folder = folderOf(tenantId, readId);
  const [files] = await bucket().getFiles({ prefix: folder });
  const only = size && files.some(({ name }) => SCREEN_SIZES.some((other) => other !== size && name === folder + other));
  // What was asked goes first: without it the page isn't on anybody's list, however much is left of it.
  const going = files.filter(({ name }) => !only || name === folder + size).sort((a, b) => Number(b.name === `${folder}asked`) - Number(a.name === `${folder}asked`));
  for (const file of going) await file.delete({ ignoreNotFound: true });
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
