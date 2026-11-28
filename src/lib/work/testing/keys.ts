import { createWorkKey } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { newWorkKey, workKeyHash, workKeyHint } from "../keys/token";
import type { WorkKey } from "../keys/types";
import { T0 } from "./world";

/**
 * A made up Work key for tests, stored as the store keeps it, with the header that carries it. The
 * key is made by the code (newWorkKey), so no whole key is ever written out in a file.
 */
export async function storedKey(
  db: FirestoreLike,
  userId: string,
  brandId: string,
  over: Partial<WorkKey> = {},
): Promise<{ header: string; key: WorkKey; token: string }> {
  const made = newWorkKey();
  const key = await createWorkKey(
    {
      id: made.keyId,
      userId,
      brandId,
      name: "Laptop",
      app: "claude_code",
      access: "read_write",
      hash: workKeyHash(made.keyId, made.secret),
      hint: workKeyHint(made.secret),
      createdAt: T0,
      expiresAt: "2027-02-18T09:00:00.000Z",
      lastUsedAt: null,
      lastTool: null,
      today: null,
      revokedAt: null,
      revokedBy: null,
      revokedWhy: null,
      revokedMark: null,
      ...over,
    },
    db,
  );
  return { header: `Bearer ${made.token}`, key, token: made.token };
}
