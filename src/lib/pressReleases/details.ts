import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { PressDetailsSchema, type PressContact, type PressDetails } from "@/lib/types/pressDetails";

/**
 * The press contact and the About text, kept once for each brand (`press_details`, in its region),
 * so nobody types them twice and taking the contact out takes it out of every release.
 *
 * Only an admin changes either: the contact by saving it, the About by approving a release that ends
 * with it. The contact is a person's email address and phone number, so it is never stored in a
 * release, and nothing that writes, searches or chats gets it: `pressAbout` is the one they read.
 * `pressDetails` is for the release's own page and for the copies made there.
 */

const idOf = (ctx: TenantContext) => `prd_${encodeURIComponent(ctx.tenantId)}`;

/** Both, for somebody signed in. Nobody named for anything else that asks, Vizzy among them. */
export async function pressDetails(ctx: TenantContext, db?: FirestoreLike): Promise<Pick<PressDetails, "about" | "contact">> {
  const kept = PressDetailsSchema.safeParse(await forTenant(ctx, db).pressDetails.getById(idOf(ctx)));
  if (!kept.success) return { about: "", contact: null };
  return { about: kept.data.about, contact: ctx.source === "idtoken" ? kept.data.contact : null };
}

/** The About alone, for a new release and for the AI that writes one. */
export const pressAbout = async (ctx: TenantContext, db?: FirestoreLike): Promise<string> => (await pressDetails(ctx, db)).about;

async function keep(ctx: TenantContext, change: Partial<Pick<PressDetails, "about" | "contact">>, db?: FirestoreLike, now = new Date()): Promise<void> {
  const updatedAt = now.toISOString();
  await forTenant(ctx, db).pressDetails.upsert(
    idOf(ctx),
    () => ({ about: "", contact: null, ...change, updatedAt }),
    () => ({ ...change, updatedAt }),
  );
}

/** An admin names the press contact, or takes them out (null): out of every release at once, as no release holds one. */
export async function savePressContact(ctx: TenantContext, contact: PressContact | null, db?: FirestoreLike): Promise<void> {
  if (ctx.role !== "admin" || ctx.source !== "idtoken") throw new Error("only an admin changes the press contact");
  await keep(ctx, { contact }, db);
}

/**
 * The About of a release an admin just approved becomes the one the next release starts with. Best
 * effort: the approval has gone through, so a lost write here costs the next one its start, no more.
 */
export async function rememberAbout(ctx: TenantContext, about: string, db?: FirestoreLike): Promise<void> {
  if (!about) return;
  await keep(ctx, { about }, db).catch((err) => console.error("[press releases] keeping the About failed", err));
}
