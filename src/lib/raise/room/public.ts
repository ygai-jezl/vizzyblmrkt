import { readFieldList } from "@/lib/audience/fieldList";
import { getPrimaryLogo } from "@/lib/admin/brandLogos";
import { brandLogoPublicUrl } from "@/lib/content/brandKit";
import { vizzyChatDays } from "@/lib/agents/flags";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { forTenant, getRoomLink, getTenantById, isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { brandPrivacyUrl, roomChatAllowed, type ChatAccessDeps } from "./chat/access";
import { askTheRoom, type AskDeps } from "./chat/ask";
import { readLinkQuestions, roomLinkIdOf } from "./chat/store";
import type { SourceKind } from "./chat/types";
import { isRoomQuestionsEnabled } from "./chat/flags";
import { answeredByLabel, handoffName, roomAskNote, sourceLabel } from "./chat/words";
import { isRaiseRoomLinksEnabled, isRoomDriveEnabled, isRoomStoryEnabled } from "./flags";
import { roomTokenHash, tokenMatchesHash } from "./links";
import { roomBusyHtml, roomGoneHtml, roomPageHtml } from "./pageHtml";
import { roomPageView, type RoomAskView } from "./pageView";
import { roomDocId } from "./store";
import { storyShown } from "./story/types";
import { storyPageView } from "./story/view";
import { ROOM_TOKEN, RoomDocSchema, type RoomDoc, type RoomLink } from "./types";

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
 *
 * With Your story (RAISE_ROOM_STORY_ENABLED) on, the brand's own short introduction sits above the
 * files, the same on every link (src/lib/raise/room/story/).
 *
 * With Ask the room (ROOM_CHAT_ENABLED) on for the brand and for this link, the page also has a box:
 * the link's own questions and replies, newest last, and a plain form that posts a question to the
 * same address (roomAsk), which answers, keeps it and sends the page back to the box. No script.
 */

export const ROOM_VIEW_LIMIT: RateLimitConfig = { prefix: "room_view", burstLimit: 30, hourlyLimit: 300 };
/** Per link, whatever the visitor's address: generous for one investor and their team. */
export const ROOM_LINK_VIEW_LIMIT: RateLimitConfig = { prefix: "room_link_view", burstLimit: 60, hourlyLimit: 600 };

export interface RoomPageResult {
  status: number;
  html: string;
  /** A question post's answer: where the page goes back to (303). */
  location?: string;
}

export interface RoomPageDeps extends ChatAccessDeps, Pick<AskDeps, "generate" | "pack" | "log"> {
  db?: FirestoreLike;
  controlDb?: FirestoreLike;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  /** The brand's logo address, or null (tests pass their own). */
  logo?: (ctx: TenantContext) => Promise<string | null>;
  rateLimited?: (subject: string) => Promise<boolean>;
  now?: () => Date;
}

const GONE: RoomPageResult = { status: 404, html: "" };
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const gone = (): RoomPageResult => ({ ...GONE, html: roomGoneHtml() });
const busy = (): RoomPageResult => ({ status: 429, html: roomBusyHtml() });

async function primaryLogoUrl(ctx: TenantContext): Promise<string | null> {
  const logo = await getPrimaryLogo(ctx).catch(() => null);
  return logo ? brandLogoPublicUrl(ctx.tenantId, logo.filename) : null;
}

interface Visit {
  ctx: TenantContext;
  room: RoomDoc;
  link: RoomLink;
  personId: string;
  person: Record<string, unknown>;
  tenant: Tenant;
}

/** Everything a visit checks before the page, or a post to it, is answered; the same for GET and POST. */
async function visitOf(token: string, req: { ip: string }, deps: RoomPageDeps): Promise<{ ok: false; result: RoomPageResult } | { ok: true; visit: Visit }> {
  const no = (result: RoomPageResult) => ({ ok: false as const, result });
  if (!isRaiseRoomLinksEnabled()) return no(gone());
  const limited = deps.rateLimited ?? ((subject: string) => isRateLimited(subject, subject.startsWith("room:") ? ROOM_LINK_VIEW_LIMIT : ROOM_VIEW_LIMIT, { db: deps.db }));
  if (await limited(`ip:${req.ip}`)) return no(busy());

  // One routing read for every token, well formed or not.
  const hash = roomTokenHash(token);
  const rec = await getRoomLink(hash, deps.controlDb ?? deps.db).catch(() => null);
  if (!ROOM_TOKEN.test(token) || !rec) return no(gone());
  if (await limited(`room:${hash}`)) return no(busy());

  const ctx: TenantContext = { tenantId: rec.tenantId, region: rec.region, source: "system" };
  const granted = await (deps.granted ?? ((c) => brandCanUse(c, "raise_kit")))(ctx).catch(() => false);
  if (!granted) return no(gone());
  const repo = forTenant(ctx, deps.db);
  const room = RoomDocSchema.safeParse(await repo.raiseDocs.getById(roomDocId(ctx.tenantId)).catch(() => null));
  const link = room.success ? room.data.links?.[rec.personId] : undefined;
  if (!room.success || !link || !tokenMatchesHash(link.token, hash)) return no(gone());
  const person = (await repo.contacts.getById(rec.personId).catch(() => null)) as unknown as Record<string, unknown> | null;
  if (!person) return no(gone());
  const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
  // A suspended brand is not found, as on every other public page (src/lib/tenant/context.ts).
  if (!tenant || tenant.status === "suspended") return no(gone());
  return { ok: true, visit: { ctx, room: room.data, link, personId: rec.personId, person, tenant } };
}

/**
 * Whether this link shows Ask the room: the switch, the plan feature and the Raise kit, the brand's
 * own setting, this link's, and a privacy policy to link to. The brand's privacy policy, or null.
 */
async function askOpen(v: Visit, deps: RoomPageDeps): Promise<{ privacy: string } | null> {
  if (!v.room.chat?.on || v.room.chat.off?.includes(v.personId)) return null;
  const privacy = brandPrivacyUrl(v.tenant);
  if (!privacy) return null;
  // The kit was checked by the visit already.
  return (await roomChatAllowed(v.ctx, { granted: async () => true, chatGranted: deps.chatGranted })) ? { privacy } : null;
}

/** What /room/<token> answers for one visit. `note`: the code a question post sent the page back with. */
export async function roomPage(token: string, req: { ip: string; note?: string | null }, deps: RoomPageDeps = {}): Promise<RoomPageResult> {
  const checked = await visitOf(token, req, deps);
  if (!checked.ok) return checked.result;
  const v = checked.visit;
  const { ctx, person, tenant } = v;

  const [list, logo, open] = await Promise.all([
    readFieldList(ctx, "person", deps.db).catch(() => null),
    (deps.logo ?? primaryLogoUrl)(ctx).catch(() => null),
    askOpen(v, deps).catch(() => null),
  ]);
  const firmField = list ? raiseFieldsOf(list.items).byPreset["raise.firm"] : undefined;
  const values = (person.fields ?? {}) as Record<string, unknown>;
  let firm = firmField ? str(values[firmField.key]) : null;
  if (!firm && str(person.companyId)) firm = str((await forTenant(ctx, deps.db).companies.getById(String(person.companyId)).catch(() => null))?.name);
  const name = [str(person.firstName), str(person.lastName)].filter(Boolean).join(" ") || null;
  const view = roomPageView({ kit: v.room.kit, items: v.room.items, custom: v.room.custom, updatedAt: v.room.updatedAt }, { brand: tenant.tenantName, logo, name, firm }, { files: isRoomDriveEnabled() });

  // The brand's own introduction, the same for every investor (RAISE_ROOM_STORY_ENABLED).
  const told = isRoomStoryEnabled() ? storyShown(v.room) : null;
  const story = told ? storyPageView(told, tenant.tenantName, deps.now?.() ?? new Date()) : null;

  let ask: RoomAskView | null = null;
  if (open) {
    const brand = tenant.tenantName;
    const rows = await readLinkQuestions(ctx, roomLinkIdOf(token), { db: deps.db }).catch(() => []);
    const who = handoffName(brand, v.room.chat?.name);
    // ROOM_QUESTIONS_ENABLED: the team reads the questions, and its own answers show here.
    const passOn = isRoomQuestionsEnabled();
    ask = {
      brand,
      action: `/room/${token}`,
      privacy: open.privacy,
      days: vizzyChatDays(),
      note: roomAskNote(req.note),
      thread: rows.map((r) => ({ question: r.question, outcome: r.outcome, parts: threadParts(r, brand, passOn ? who : null) })),
      who,
      passOn,
    };
  }
  return { status: 200, html: roomPageHtml({ ...view, ask, story }) };
}

/**
 * What the page shows under a question: an answer's sentences, each with its source, or the one reply.
 * With `who` (ROOM_QUESTIONS_ENABLED), a team member's own answer follows, labelled "<who> answered".
 */
export function threadParts(
  r: { reply: string; outcome: string; sources: Array<{ kind: SourceKind; slide?: number }>; answer?: { text: string } | null },
  brand: string,
  who: string | null = null,
): Array<{ text: string; label: string | null; own?: boolean }> {
  const parts =
    r.outcome !== "answered"
      ? [{ text: r.reply, label: null }]
      : r.reply.split("\n").map((text, i) => {
          const s = r.sources[i];
          return { text, label: s ? sourceLabel(s.kind, brand, s.slide) : null };
        });
  const own = who && r.answer?.text?.trim();
  return own ? [...parts, { text: own, label: answeredByLabel(who), own: true }] : parts;
}

/**
 * Whether a question post came from the room page itself. The page sends no Referer, so a browser
 * sends `Origin: null` with its form; Fetch Metadata says where it came from. An Origin that names a
 * host must be this one. With neither, it is refused.
 */
export function roomPostAllowed(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = headers.get("origin");
  if (!origin || origin === "null") return false;
  try {
    return new URL(origin).host === (headers.get("x-forwarded-host") ?? headers.get("host"));
  } catch {
    return false;
  }
}

/**
 * A question posted from the room page (POST /room/<token>): checked like a visit, answered, kept,
 * and the page sent back to the box (303). A link that isn't live gets the same page as a visit. A
 * post while the box isn't offered keeps nothing.
 */
export async function roomAsk(token: string, form: { question: string }, req: { ip: string; sameOrigin: boolean }, deps: RoomPageDeps = {}): Promise<RoomPageResult> {
  const checked = await visitOf(token, req, deps);
  if (!checked.ok) return checked.result;
  const v = checked.visit;
  const back = (note?: string): RoomPageResult => ({ status: 303, html: "", location: `/room/${token}${note ? `?asked=${note}` : ""}#ask` });
  if (!(await askOpen(v, deps).catch(() => null))) return back();
  if (!req.sameOrigin) return back("failed");
  const r = await askTheRoom(
    v.ctx,
    { question: form.question, personId: v.personId, roomLinkId: roomLinkIdOf(token), brand: v.tenant.tenantName, settings: { lines: v.room.chat?.lines ?? [], name: v.room.chat?.name, deckId: v.room.chat?.deckId }, keep: true },
    { db: deps.db, ...(deps.now ? { now: deps.now } : {}), ...(deps.generate ? { generate: deps.generate } : {}), ...(deps.pack ? { pack: deps.pack } : {}), ...(deps.log ? { log: deps.log } : {}) },
  ).catch((err: unknown) => {
    console.warn(`[raise] room question failed tenant=${v.ctx.tenantId}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    return null;
  });
  if (!r) return back("failed");
  if (!r.ok) return back(r.error === "long" ? "long" : undefined);
  return back();
}
