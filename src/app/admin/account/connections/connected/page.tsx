import { notFound } from "next/navigation";
import { ConnectedView } from "@/components/admin/connectors/ConnectedView";
import { ScreenUnavailable } from "@/components/admin/connectors/Notices";
import { isConnectorsScreenEnabled, isSignalCutoffLearningEnabled } from "@/lib/connectors/flags";
import { loadConnectionsScreen } from "@/lib/connectors/screenLoader";
import { changedCutoffs } from "@/lib/connectors/signals/cutoffs";
import { requireAdminContext } from "@/lib/auth/session";
import { isRaiseBriefEnabled } from "@/lib/raise/brief/flags";
import { findPath, hasInvestorBoard } from "@/lib/raise/find/find";
import { isFindInvestorsEnabled, isFoundFirmsEnabled } from "@/lib/raise/find/flags";
import { isBrandResultEnabled } from "@/lib/results/flags";
import { countedFromConnection } from "@/lib/results/goal";
import { getTenantById } from "@/lib/tenant";
import { DATA_CONNECTION_ID_RE } from "@/lib/types/dataConnection";

export const dynamic = "force-dynamic";

/** The connection the brand's one number is counted from (BRAND_RESULT_ENABLED). A brand that can't be read only leaves the note out. */
async function numberFrom(): Promise<string | null> {
  if (!isBrandResultEnabled()) return null;
  return countedFromConnection(await requireAdminContext().then((ctx) => getTenantById(ctx.tenantId)).catch(() => null));
}

/**
 * Settings › Connections › Connected (NEXT_PUBLIC_CONNECTORS_ENABLED): the brand's connections,
 * their health and, for admins, who may read each one, Check now, Pause, Resume, Disconnect and
 * the recent activity. A connection whose connector is switched off stays listed, reading nothing.
 * `?c=<id>` opens on that connection (a Review row for a data source links here with it).
 * With a person at each firm found on (RAISE_FOUND_FIRMS_ENABLED), or Find investors' own page
 * (RAISE_BRIEF_ENABLED), a tool that finds investors leads to its search on the brand's board: a key
 * pasted a moment ago lands here, with nothing else to do next.
 * With suggestion cut offs learning (SIGNAL_CUTOFF_LEARNING_ENABLED), a Search Console connection shows
 * the numbers an admin changed, each with Put back.
 */
export default async function ConnectedPage({ searchParams }: { searchParams: Promise<{ c?: string | string[] }> }) {
  if (!isConnectorsScreenEnabled()) notFound();
  const screen = await loadConnectionsScreen();
  if (!screen.core || screen.failed) return <ScreenUnavailable screen={screen} />;
  const c = (await searchParams).c;
  const wanted = typeof c === "string" && DATA_CONNECTION_ID_RE.test(c) ? c : null;
  const searchable = isFoundFirmsEnabled() || (isFindInvestorsEnabled() && isRaiseBriefEnabled());
  const finds = searchable && screen.isAdmin && screen.connections.some((x) => x.gives === "firms");
  // A board that can't be read only leaves the link out.
  const searchPath = finds && (await hasInvestorBoard(await requireAdminContext()).catch(() => false)) ? findPath() : null;
  // Numbers that can't be read are left out: they go on being used, and the next visit shows them.
  const cutoffs = screen.isAdmin && isSignalCutoffLearningEnabled() ? await changedCutoffs(await requireAdminContext()).catch(() => []) : [];
  return (
    <ConnectedView
      // A new `c` (a Review link or a search result, opened while already here) selects it afresh.
      key={wanted ?? "none"}
      connections={screen.connections}
      isAdmin={screen.isAdmin}
      uid={screen.uid}
      chat={screen.chat}
      collect={screen.collect}
      planning={screen.planning}
      selected={wanted}
      owner={screen.owner}
      findPath={searchPath}
      cutoffs={cutoffs}
      numberFrom={screen.isAdmin ? await numberFrom() : null}
      now={new Date().toISOString()}
    />
  );
}
