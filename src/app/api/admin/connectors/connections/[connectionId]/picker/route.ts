import { integrationsAdmin } from "@/lib/integrations/admin";
import { isConnectorsEnabled, isGoogleDriveConnectorEnabled } from "@/lib/connectors/flags";
import { humanActor } from "@/lib/connectors/grants";
import { connectorsOff, respond } from "@/lib/connectors/http";
import { DRIVE_OFF_MESSAGE } from "@/lib/connectors/picker";
import { pickerAccess } from "@/lib/connectors/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ connectionId: string }> };

/**
 * What the browser needs to open Google's Picker on a Google Drive and Slides connection: a fresh
 * access token for its sign in, the Picker's key and its app id. Admins only, this brand's own
 * connection only. The answer is never cached and the token is never logged.
 */
export async function POST(req: Request, { params }: Params) {
  if (!isConnectorsEnabled()) return connectorsOff();
  const gate = await integrationsAdmin(req, { adminOnly: true });
  if (!gate.ok) return gate.response;
  if (!isGoogleDriveConnectorEnabled()) return respond({ ok: false, status: 503, error: "connector_off", message: DRIVE_OFF_MESSAGE });
  const { connectionId } = await params;
  return respond(await pickerAccess(gate.ctx, humanActor(gate.ctx), connectionId));
}
