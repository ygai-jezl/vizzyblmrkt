import { requireAdminContext } from "@/lib/auth/session";
import { DomainsSettings } from "@/components/admin/DomainsSettings";
import { ConsentWordingCard } from "@/components/admin/ConsentWordingCard";
import { isConsentWordingEnabled } from "@/lib/consent/flags";

export const dynamic = "force-dynamic";

/**
 * Domains tab (default) of Account Settings, Sending with nav v2. While CONSENT_WORDING_ENABLED is
 * on (piece F3) it also holds What people agree to, beside the privacy policy it links to.
 */
export default async function AccountDomainsPage() {
  await requireAdminContext();
  if (!isConsentWordingEnabled()) return <DomainsSettings />;
  return (
    <div className="space-y-8">
      <DomainsSettings />
      <ConsentWordingCard />
    </div>
  );
}
