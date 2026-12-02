import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { originFromHeaders } from "@/lib/http/origin";
import { isWorkKeysEnabled } from "@/lib/work/flags";
import { keysScreen } from "@/lib/work/keys/screen";
import { opensMakeDialog } from "@/lib/work/keys/screenWords";
import { screenScope } from "@/lib/work/screens";
import { KeysPage } from "@/components/admin/work/keys/KeysPage";
import { WorkUnavailable } from "@/components/admin/work/WorkTabs";

export const dynamic = "force-dynamic";

/**
 * Work keys (WORK_KEYS_ENABLED, K's Work slice): a person's keys for their coding agent or a
 * script, and the keys of others they may revoke. Its static `keys` segment wins over a task's
 * `[ref]`, which takes digits only. Off, the page isn't there. The lines to connect an app name
 * the address this page was opened on, so they reach this copy. ?make=1, where a fresh sign in
 * for a key comes back to, opens the make dialog.
 */
export default async function WorkKeysRoute({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {}) {
  if (!isWorkKeysEnabled()) notFound();
  const ctx = await requireAdminContext();
  const gate = await screenScope(ctx);
  if (!gate.ok) return <WorkUnavailable message={gate.message} />;
  const screen = await keysScreen(gate.scope, { origin: originFromHeaders(await headers()) });
  return (
    <div className="mx-auto max-w-4xl">
      <KeysPage screen={screen} openMake={opensMakeDialog(await searchParams)} />
    </div>
  );
}
