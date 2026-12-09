import { readFieldList } from "@/lib/audience/fieldList";
import { getPrimaryLogo } from "@/lib/admin/brandLogos";
import { brandLogoPublicUrl } from "@/lib/content/brandKit";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { forTenant, getRoomLink, getTenantById, isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { isRaiseRoomLinksEnabled } from "./flags";
import { roomTokenHash, tokenMatchesHash } from "./links";
import { roomBusyHtml, roomGoneHtml, roomPageHtml } from "./pageHtml";
import { roomPageView } from "./pageView";
import { roomDocId } from "./store";
import { ROOM_TOKEN, RoomDocSchema } from "./types";

/**
 * The investor's room page (RAISE_ROOM_LINKS_ENABLED), /room/<token>: no sign in. The token's hash
 * finds its brand, region and person in the routing table; the page is shown only while the switch
 * is on, the brand still has the Raise kit, its room still names this token for that person, and
 * that person is still in its People. Every other case (an unknown token, one switched off or
 * replaced, another brand's, a brand that lost the Raise kit or is suspended, a person erased) gets
 * the same page and the same status, after the same routing read, so the answer says nothing about
 * why.
 *
 * Rate limited per visitor address before anything is read. The visitor's address can be made up
 * while TRUSTED_CLIENT_IP_ENABLED is off, so a real link also has its own cap, whatever the address:
 * checked only once the routing table knows the link, so an unknown token never learns from it.
 */

export const ROOM_VIEW_LIMIT: RateLimitConfig = { prefix: "room_view", burstLimit: 30, hourlyLimit: 300 };
/** Per link, whatever the visitor's address: generous for one investor and their team. */
export const ROOM_LINK_VIEW_LIMIT: RateLimitConfig = { prefix: "room_link_view", burstLimit: 60, hourlyLimit: 600 };

export interface RoomPageResult {
  status: number;
  html: string;
}

export interface RoomPageDeps {
  db?: FirestoreLike;
  controlDb?: FirestoreLike;
  granted?: (ctx: TenantContext) => Promise<boolean>;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  /** The brand's logo address, or null (tests pass their own). */
  logo?: (ctx: TenantContext) => Promise<string | null>;
  rateLimited?: (subject: string) => Promise<boolean>;
}

const GONE: RoomPageResult = { status: 404, html: "" };
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

async function primaryLogoUrl(ctx: TenantContext): Promise<string | null> {
  const logo = await getPrimaryLogo(ctx).catch(() => null);
  return logo ? brandLogoPublicUrl(ctx.tenantId, logo.filename) : null;
}

/** What /room/<token> answers for one visit. */
export async function roomPage(token: string, req: { ip: string }, deps: RoomPageDeps = {}): Promise<RoomPageResult> {
  const gone = (): RoomPageResult => ({ ...GONE, html: roomGoneHtml() });
  if (!isRaiseRoomLinksEnabled()) return gone();
  const limited = deps.rateLimited ?? ((subject: string) => isRateLimited(subject, subject.startsWith("room:") ? ROOM_LINK_VIEW_LIMIT : ROOM_VIEW_LIMIT, { db: deps.db }));
  const busy = (): RoomPageResult => ({ status: 429, html: roomBusyHtml() });
  if (await limited(`ip:${req.ip}`)) return busy();

  // One routing read for every token, well formed or not.
  const hash = roomTokenHash(token);
  const rec = await getRoomLink(hash, deps.controlDb ?? deps.db).catch(() => null);
  if (!ROOM_TOKEN.test(token) || !rec) return gone();
  if (await limited(`room:${hash}`)) return busy();

  const ctx: TenantContext = { tenantId: rec.tenantId, region: rec.region, source: "system" };
  const granted = await (deps.granted ?? ((c) => brandCanUse(c, "raise_kit")))(ctx).catch(() => false);
  if (!granted) return gone();
  const repo = forTenant(ctx, deps.db);
  const room = RoomDocSchema.safeParse(await repo.raiseDocs.getById(roomDocId(ctx.tenantId)).catch(() => null));
  const link = room.success ? room.data.links?.[rec.personId] : undefined;
  if (!room.success || !link || !tokenMatchesHash(link.token, hash)) return gone();
  const person = (await repo.contacts.getById(rec.personId).catch(() => null)) as unknown as Record<string, unknown> | null;
  if (!person) return gone();

  const [tenant, list, logo] = await Promise.all([
    (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null),
    readFieldList(ctx, "person", deps.db).catch(() => null),
    (deps.logo ?? primaryLogoUrl)(ctx).catch(() => null),
  ]);
  // A suspended brand is not found, as on every other public page (src/lib/tenant/context.ts).
  if (!tenant || tenant.status === "suspended") return gone();
  const firmField = list ? raiseFieldsOf(list.items).byPreset["raise.firm"] : undefined;
  const values = (person.fields ?? {}) as Record<string, unknown>;
  let firm = firmField ? str(values[firmField.key]) : null;
  if (!firm && str(person.companyId)) firm = str((await repo.companies.getById(String(person.companyId)).catch(() => null))?.name);
  const name = [str(person.firstName), str(person.lastName)].filter(Boolean).join(" ") || null;
  const view = roomPageView({ kit: room.data.kit, items: room.data.items, custom: room.data.custom, updatedAt: room.data.updatedAt }, { brand: tenant.tenantName, logo, name, firm });
  return { status: 200, html: roomPageHtml(view) };
}
