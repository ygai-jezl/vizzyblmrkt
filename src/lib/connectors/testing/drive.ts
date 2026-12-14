import { vi } from "vitest";
import { createDataConnection, type TenantContext } from "@/lib/tenant";
import type { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { DataConnection } from "@/lib/types/dataConnection";
import { healthyAt } from "../health";
import { ACCESS_SLOT, REFRESH_SLOT } from "../tokenKeeper";
import { sealConnectorSecret } from "../vault";

/**
 * A made-up Google Drive and Slides connection for tests of the features that read a picked file:
 * signed in with Google, its tokens sealed as the sign in seals them, and a Drive stub answering
 * files.get and files.export by file id through the connectors' transport, so nothing reaches
 * Google. Every account and file is made up.
 */

export const DRIVE_TEST_VAULT_KEY = "drive-files-test-vault-root-0123456789ab";

/** The settings a Drive call needs: connectors, the Drive switch, the vault and this copy's Google client. */
export function stubDriveEnv(): void {
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "true");
  vi.stubEnv("CONNECTORS_VAULT_KEY", DRIVE_TEST_VAULT_KEY);
  vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_ID", "made-up-client.example.test");
  vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_SECRET", "made-up-client-secret");
}

/** Seed a connected Drive connection, signed in by `ownerUid`, whose access token works for half an hour from `now` (or `tokenValidMs`). */
export async function seedDriveConnection(
  ctx: TenantContext,
  db: FakeFirestore,
  over: { id: string; ownerUid?: string; label?: string; now: Date; status?: DataConnection["status"]; pausedAt?: string | null; account?: string; tokenValidMs?: number },
): Promise<void> {
  const at = new Date(over.now.getTime() - 3_600_000);
  await createDataConnection(
    ctx,
    {
      id: over.id,
      connectorId: "google-drive",
      method: "oauth_pkce",
      label: over.label ?? "alex@example.com",
      account: over.account ?? "01234567890123456789",
      ownerUid: over.ownerUid ?? "usr_admin",
      grants: [],
      secrets: {
        [ACCESS_SLOT]: sealConnectorSecret(ctx.tenantId, over.id, ACCESS_SLOT, "made-up-drive-access", at),
        [REFRESH_SLOT]: sealConnectorSecret(ctx.tenantId, over.id, REFRESH_SLOT, "made-up-drive-refresh", at),
      },
      tokenExpiresAt: new Date(over.now.getTime() + (over.tokenValidMs ?? 30 * 60_000)).toISOString(),
      refresh: { leaseId: null, leaseUntil: null },
      health: healthyAt(at),
      pausedAt: over.pausedAt ?? null,
      pausedBy: over.pausedAt ? (over.ownerUid ?? "usr_admin") : null,
      status: over.status ?? "connected",
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
      disconnectedAt: over.status === "disconnected" ? at.toISOString() : null,
    },
    [{ kind: "connected", by: over.ownerUid ?? "usr_admin", at: at.toISOString() }],
    db,
  );
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A Google error body, as Drive sends one. */
export const driveError = (status: number, reason: string) => json({ error: { code: status, message: reason, errors: [{ domain: "global", reason, message: reason }] } }, status);

/** What a made-up Drive file answers to files.get. */
export function driveFile(fileId: string, over: Partial<{ name: string; mimeType: string; modifiedTime: string; trashed: boolean; permissions: unknown }> = {}) {
  return {
    id: fileId,
    name: over.name ?? "Seed deck v7",
    mimeType: over.mimeType ?? "application/vnd.google-apps.presentation",
    webViewLink: `https://docs.google.com/presentation/d/${fileId}/edit?usp=drivesdk`,
    modifiedTime: over.modifiedTime ?? "2026-12-12T09:30:00.000Z",
    trashed: over.trashed ?? false,
    ...(over.permissions === undefined ? { permissions: [{ type: "user" }] } : over.permissions === null ? {} : { permissions: over.permissions }),
  };
}

/** What a file's export answers: its text, or a function of the format asked for giving the text or a Response. */
export type DriveExportAnswer = string | ((as: string) => string | Response);

/**
 * A Drive transport stub: files.get answers from `files` by id (a Response for a failure), and
 * files.export from `exports` by id, as text of the format asked for; 404 for anything else.
 */
export function driveTransport(files: Record<string, ReturnType<typeof driveFile> | (() => Response)>, exports: Record<string, DriveExportAnswer> = {}) {
  return vi.fn(async (url: string, _init?: RequestInit) => {
    const ex = /^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([^/?]+)\/export\?mimeType=([^&]+)$/.exec(url);
    if (ex) {
      const answer = exports[decodeURIComponent(ex[1]!)];
      if (answer === undefined) return driveError(404, "notFound");
      const as = decodeURIComponent(ex[2]!);
      const out = typeof answer === "function" ? answer(as) : answer;
      return typeof out === "string" ? new Response(out, { status: 200, headers: { "content-type": `${as}; charset=utf-8` } }) : out;
    }
    const m = /^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([^?]+)\?/.exec(url);
    if (!m) return json({}, 404);
    const f = files[decodeURIComponent(m[1]!)];
    if (!f) return driveError(404, "notFound");
    return typeof f === "function" ? f() : json(f);
  });
}
