import ConnectedAccountsHelp from "@/components/help/pages/connected-accounts";
import { helpMetadata } from "@/lib/help/metadata";

export const metadata = helpMetadata("connected-accounts");

/** A page of its own, so Next.js never passes the route's props to the help body. */
export default function Page() {
  return <ConnectedAccountsHelp />;
}
