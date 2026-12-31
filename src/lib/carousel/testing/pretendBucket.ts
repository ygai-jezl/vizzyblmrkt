/**
 * The bucket pictures and files are kept in, in memory, for tests over the real routes:
 *   vi.mock("firebase-admin/app", async () => (await import("@/lib/carousel/testing/pretendBucket")).app);
 *   vi.mock("firebase-admin/storage", async () => (await import("@/lib/carousel/testing/pretendBucket")).storage);
 * The stores that use it do nothing until EMAIL_ASSET_BUCKET has a name in it.
 */
export const bucket = {
  files: new Map<string, Buffer>(),
  /** What the bucket can't do right now. */
  fails: null as "save" | "delete" | null,
  /** What happens while the next file is on its way in. */
  onSave: null as (() => Promise<unknown>) | null,
  /** What happens while the next file is on its way out. */
  onRead: null as (() => Promise<unknown>) | null,
  /** Every file read, by its key, in order. */
  reads: [] as string[],
  empty() {
    bucket.files.clear();
    bucket.fails = bucket.onSave = bucket.onRead = null;
    bucket.reads = [];
  },
  /** The names of the files whose key starts like this. */
  names: (folder: string) => [...bucket.files.keys()].filter((key) => key.startsWith(folder)).map((key) => key.slice(folder.length)),
};

const unavailable = () => Promise.reject(new Error("unavailable"));

export const app = { getApps: () => [{}], initializeApp: () => ({}), applicationDefault: () => ({}) };
export const storage = {
  getStorage: () => ({
    bucket: () => ({
      file: (key: string) => ({
        save: async (bytes: Buffer) => {
          const meanwhile = bucket.onSave;
          bucket.onSave = null;
          await meanwhile?.();
          return bucket.fails === "save" ? unavailable() : void bucket.files.set(key, bytes);
        },
        download: async () => {
          bucket.reads.push(key);
          const meanwhile = bucket.onRead;
          bucket.onRead = null;
          await meanwhile?.();
          return bucket.files.has(key) ? [bucket.files.get(key)] : Promise.reject(new Error("No such object"));
        },
        delete: async () => (bucket.fails === "delete" ? unavailable() : void bucket.files.delete(key)),
      }),
    }),
  }),
};
