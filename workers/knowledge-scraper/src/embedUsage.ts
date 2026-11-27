import type { Firestore } from "firebase-admin/firestore";
import { EMBEDDING_MODEL, type EmbedSpend } from "./embed";
import { FieldValue } from "./firestore";
import { USAGE_METERS } from "./productMap/usage";

/**
 * The app's usage meter (src/lib/plans/meter.ts): a scrape job adds the embedding tokens its
 * chunks took to the brand's `usage_meters/um_<tenantId>_<YYYY-MM>` doc, as Search vectors
 * (`embedding_tokens`) by "knowledge", once per job, never once a request. Only when the app
 * passed USAGE_METER_ENABLED=true with the run, so an app without the meter sees nothing new. The
 * doc shape must match `UsageMeterDoc` (src/lib/types/usageMeter.ts), as productMap/usage.ts does.
 */
const RESOURCE = "embedding_tokens";
const PURPOSE = "knowledge";

/** One job's embedding spend in one merged write of increments. A failed write never fails the job. */
export async function recordEmbeddingSpend(db: Firestore, o: { tenantId: string; spend: EmbedSpend; now: Date }): Promise<void> {
  const { spend } = o;
  if (spend.calls === 0) return;
  const inc = (n: number) => FieldValue.increment(n);
  const month = o.now.toISOString().slice(0, 7);
  try {
    await db
      .collection(USAGE_METERS)
      .doc(`um_${o.tenantId}_${month}`)
      .set(
        {
          tenantId: o.tenantId,
          month,
          updatedAt: o.now.toISOString(),
          meters: {
            [RESOURCE]: {
              total: inc(spend.tokens),
              calls: inc(spend.calls),
              lostCalls: inc(spend.lostCalls),
              byPurpose: { [PURPOSE]: inc(spend.tokens) },
              byModel: { [EMBEDDING_MODEL]: inc(spend.tokens) },
            },
          },
        },
        { merge: true },
      );
    console.info(`[usage] ${o.tenantId} ${RESOURCE} ${PURPOSE} ${spend.tokens} ${EMBEDDING_MODEL} ${spend.calls} calls`);
  } catch (err) {
    console.warn(`[usage] ${o.tenantId} ${RESOURCE} record failed:`, err instanceof Error ? err.message.slice(0, 200) : "error");
  }
}
