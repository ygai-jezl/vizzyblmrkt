import { getApps, initializeApp, applicationDefault, type App } from "firebase-admin/app";
import { getStorage } from "firebase-admin/storage";

/**
 * Private storage for the files that come with a brand's skills, in the org's private bucket
 * (EMAIL_ASSET_BUCKET), as brandAssetStore.ts: `brand/{tenantId}/skills/{skillId}/{sha256}`. Files
 * are kept byte for byte and never run. No route serves one: they leave only inside a skill's
 * export, and the public asset proxies match neither the folder nor the file name. Each skill has
 * its own folder, so removing one can't touch another's files.
 */
function adminApp(): App {
  const existing = getApps()[0];
  if (existing) return existing;
  if (process.env.FIRESTORE_EMULATOR_HOST) return initializeApp({ projectId: process.env.GOOGLE_CLOUD_PROJECT ?? "demo-yougrow" });
  return initializeApp({ credential: applicationDefault(), projectId: process.env.GOOGLE_CLOUD_PROJECT });
}

const folderOf = (tenantId: string, skillId: string): string => {
  if (!/^[\w-]+$/.test(tenantId) || !/^bs_[a-z0-9]+$/.test(skillId)) throw new Error("[brandSkillStore] bad folder");
  return `brand/${tenantId}/skills/${skillId}/`;
};
const bucket = () => {
  const name = process.env.EMAIL_ASSET_BUCKET;
  return name ? getStorage(adminApp()).bucket(name) : null;
};

export interface SkillFileStore {
  /** Whether this copy has somewhere to keep files. */
  ready(): boolean;
  put(tenantId: string, skillId: string, hash: string, bytes: Buffer): Promise<void>;
  read(tenantId: string, skillId: string, hash: string): Promise<Buffer>;
  /** Every file of a skill. Throws when one couldn't be removed. */
  removeAll(tenantId: string, skillId: string): Promise<void>;
}

export const skillFileStore: SkillFileStore = {
  ready: () => !!process.env.EMAIL_ASSET_BUCKET,
  async put(tenantId, skillId, hash, bytes) {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("[brandSkillStore] bad hash");
    const b = bucket();
    if (!b) throw new Error("[brandSkillStore] no bucket");
    await b.file(`${folderOf(tenantId, skillId)}${hash}`).save(bytes, { contentType: "application/octet-stream", resumable: false, metadata: { cacheControl: "private, no-store" } });
  },
  async read(tenantId, skillId, hash) {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("[brandSkillStore] bad hash");
    const b = bucket();
    if (!b) throw new Error("[brandSkillStore] no bucket");
    const [bytes] = await b.file(`${folderOf(tenantId, skillId)}${hash}`).download();
    return bytes;
  },
  async removeAll(tenantId, skillId) {
    const prefix = folderOf(tenantId, skillId);
    await bucket()?.deleteFiles({ prefix });
  },
};
