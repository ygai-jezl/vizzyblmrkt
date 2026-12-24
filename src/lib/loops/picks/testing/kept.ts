import { LOOP_DAYS } from "@/lib/tenant/loops";
import type { FirestoreLike } from "@/lib/tenant/types";

/** For tests only: every document of what people picked, any brand's, with its id. A test that looks for a name in them also checks there is one to look in. */
export async function keptPickDocs(db: FirestoreLike): Promise<Array<{ id: string } & Record<string, unknown>>> {
  const snap = await db.collection(LOOP_DAYS).get();
  return snap.docs.filter((d) => d.id.startsWith("lp:")).map((d) => ({ ...(d.data() ?? {}), id: d.id }));
}
