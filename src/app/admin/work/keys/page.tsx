import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { originFromHeaders } from "@/lib/http/origin";
import { isWorkKeysEnabled } from "@/lib/work/flags";
import { keysScreen } from "@/lib/work/keys/screen";
import { screenScope } from "@/lib/work/screens";
import { KeysPage } from "@/components/admin/work/keys/KeysPage";
import { WorkUnavailable } from "@/components/admin/work/WorkTabs";

export const dynamic = "force-dynamic";

/**
 * Work keys (WORK_KEYS_ENABLED, K's Work slice): a person's keys for their coding agent or a
 * script, and the keys of others they may revoke. Its static `keys` segment wins over a task's
 * `[ref]`, which takes digits only. Off, the page isn't there. The lines to connect an app name
 * the address this page was opened on, so they reach this copy.
 */
export default async function WorkKeysRoute() {
  if (!isWorkKeysEnabled()) notFound();
  const ctx = await requireAdminContext();
  const gate = await screenScope(ctx);
  if (!gate.ok) return <WorkUnavailable message={gate.message} />;
  const screen = await keysScreen(gate.scope, { origin: originFromHeaders(await headers()) });
  return (
    <div className="mx-auto max-w-4xl">
      <KeysPage screen={screen} />
    </div>
  );
}
