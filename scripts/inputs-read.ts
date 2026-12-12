/**
 * inputs-read.ts: what went into one Vizzy answer or one article draft (STAMP_INPUTS_ENABLED), by
 * its pack: the envelope's refs, each part a tool read and its refs, and the replies with no part,
 * each ref marked same, changed, gone or unknown as of now (readInputs in src/lib/agents/inputs.ts).
 * Ids and hashes only: the inputs hold no words. READ ONLY: it never writes.
 *
 * Meant for the local emulators (`npm run local` sets FIRESTORE_EMULATOR_HOST for its shell):
 *   npx tsx scripts/inputs-read.ts --tenant <tenantId> --pack <12 hex>
 * The pack is on a Vizzy stamp (`pack`), a draft's stamp (`made.pack`) or its AI original (`pack`).
 * On a real project it needs GOOGLE_CLOUD_PROJECT and Application Default Credentials, and reads
 * that brand's regional database only.
 */

import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { isH12, readInputs } from "@/lib/agents/inputs";

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const tenantId = flag("tenant");
  const pack = flag("pack");
  if (!tenantId || !pack || !isH12(pack)) {
    console.error("Usage: npx tsx scripts/inputs-read.ts --tenant <tenantId> --pack <12 lower case hex digits>");
    process.exit(1);
  }
  if (!process.env.FIRESTORE_EMULATOR_HOST && !process.env.GOOGLE_CLOUD_PROJECT) {
    console.error("Set FIRESTORE_EMULATOR_HOST (npm run local) or GOOGLE_CLOUD_PROJECT first.");
    process.exit(1);
  }
  const tenant = await getTenantById(tenantId);
  if (!tenant) {
    console.error(`[inputs] no brand ${tenantId}`);
    process.exit(1);
  }
  const ctx: TenantContext = { tenantId: tenant.id, region: tenant.region, source: "system" };
  const read = await readInputs(ctx, pack);
  console.log(JSON.stringify(read, null, 2));
  if (!read.found) console.error(`[inputs] no list for ${pack} in ${tenantId} (never kept, or past its time to live)`);
}

main().catch((err) => {
  console.error("[inputs] failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
