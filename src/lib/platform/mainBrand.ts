/**
 * The brand this copy was set up with: the one its own admins join (ADMIN_BOOTSTRAP_TENANT_ID,
 * src/lib/auth/session.ts). Things that belong to the copy itself, such as its own Git token and its
 * own domains, are this brand's to use and no other's. With the variable unset no brand is the main
 * one, so nothing of the copy's is handed out.
 */
export function mainBrandId(): string | null {
  return process.env.ADMIN_BOOTSTRAP_TENANT_ID?.trim() || null;
}

/** Whether `tenantId` is that brand. Always false when the copy names none. */
export function isMainBrand(tenantId: string): boolean {
  const main = mainBrandId();
  return main !== null && main === tenantId;
}
