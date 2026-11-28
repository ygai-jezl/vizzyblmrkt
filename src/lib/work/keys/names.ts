import { getWorkKey } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { KeyWho } from "../screenWords";
import { mapLimit } from "../scope";
import { WORK_KEY_ID } from "../types";

/**
 * Which app and person each Work key is, by key id, so a coding agent's rows read "Claude Code,
 * with Nina's key" (src/lib/work/screenWords.ts). One read by id a key, at most 30 keys a read,
 * read live from the control plane; a key that can't be read is left out, and its rows read "A
 * coding agent". Never the key's hash or its secret: only its app and person.
 */

/** The most keys one read names. */
export const KEY_NAMES_MAX = 30;

export async function keyWhoOf(keyIds: ReadonlyArray<string | null | undefined>, db?: FirestoreLike): Promise<Record<string, KeyWho>> {
  const ids = [...new Set(keyIds.filter((id): id is string => typeof id === "string" && WORK_KEY_ID.test(id)))].slice(0, KEY_NAMES_MAX);
  const out: Record<string, KeyWho> = {};
  await mapLimit(ids, 5, async (id) => {
    try {
      const key = await getWorkKey(id, db);
      if (key) out[id] = { app: key.app, userId: key.userId };
    } catch {
      // Unread: its rows read "A coding agent".
    }
  });
  return out;
}

/** The key ids a set of writers names: the coding agents among them. */
export function agentKeyIds(whos: ReadonlyArray<{ kind: string; id: string | null } | null | undefined>): string[] {
  return whos.flatMap((w) => (w && w.kind === "coding_agent" && w.id ? [w.id] : []));
}
