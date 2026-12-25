import { z } from "zod";
import type { AdminGate } from "@/lib/connect/admin";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { forTenant, getTenantById, isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { Tenant } from "@/lib/types/tenant";
import { listRaiseDocs, readRaiseDoc } from "@/lib/raise/docs/store";
import { RAISE_DOC_ID } from "@/lib/raise/docs/types";
import { isRoomStoryEnabled } from "../flags";
import { readRoomLinks, type LinkDeps } from "../links";
import { roomDocId } from "../store";
import { ROOM_PERSON_ID, RoomDocSchema } from "../types";
import { brandPrivacyUrl, roomChatIncluded, type ChatAccessDeps } from "./access";
import { askTheRoom, type AskDeps, type AskResult } from "./ask";
import { isRoomChatEnabled, isRoomQuestionsEnabled } from "./flags";
import { roomCounts, type RoomCounts } from "./questions";
import { brandLinesAvailable, readRoomPack } from "./pack";
import { changeChatSettings, monthUse, setPersonChat } from "./store";
import { BRAND_LINE_KEYS, ROOM_CHAT_LIMITS as L, type BrandLineKey, type RoomChatSettings } from "./types";

/**
 * Room › Ask the room (ROOM_CHAT_ENABLED), /api/admin/raise/room/chat. Any member reads it; an admin
 * turns it on or off for the brand, ticks the brand map lines it may use, sets the name a hand off
 * gives, turns it off for one investor, and tries it as one of them. Every change needs the plan
 * feature room_chat and the Raise kit, checked live. Turning it on needs a privacy policy to link
 * to. Try it runs exactly what that person's link would, uses credits and the brand's 300 a month,
 * and is never kept as their question. The brand comes from the session, never the body.
 */

export type ApiResult = { status: number; body: unknown };
export const ROOM_CHAT_LIMIT: RateLimitConfig = { prefix: "room_chat_admin", burstLimit: 20, hourlyLimit: 200 };

export interface ChatAdminDeps extends ChatAccessDeps, LinkDeps, Pick<AskDeps, "generate" | "pack" | "log"> {
  loadTenant?: (id: string) => Promise<Tenant | null>;
  rateLimited?: (subject: string) => Promise<boolean>;
}

/** The gate, in the room's order: the switch (off = 404), same origin, a session (401), then admin for a change (403). */
export async function roomChatAdmin(req: Request, opts: { mutate: boolean }): Promise<AdminGate> {
  const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
  if (!isRoomChatEnabled()) return { ok: false, response: json(404, { error: "not_found" }) };
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: json(401, { error: "unauthorized" }) };
  if (opts.mutate && ctx.role !== "admin") return { ok: false, response: json(403, { error: "forbidden" }) };
  return { ok: true, ctx };
}

export interface ChatLinkRow {
  personId: string;
  name: string;
  on: boolean;
}

export interface RoomChatRead {
  /** The plan feature and the Raise kit. */
  included: boolean;
  /** The brand has a privacy policy the box can link to. */
  privacy: boolean;
  settings: { on: boolean; lines: BrandLineKey[]; name: string; deckId: string | null };
  /** The brand's decks, for the choice of deck for anyone not sent one. */
  decks: Array<{ id: string; title: string; kind: string }>;
  /** Brand map lines with words to give. */
  available: BrandLineKey[];
  /** `story`: only on a copy that has Your story (RAISE_ROOM_STORY_ENABLED), which it answers from while investors see it. */
  knows: { deck: { id: string; title: string; n: number } | null; slides: number; story?: true; faqAnswers: number; faqDrafts: number; roomItems: number; brandLines: number };
  used: number;
  /** This month's questions by how they ended, and the team's Right and Wrong (ROOM_QUESTIONS_ENABLED; null when off). */
  counts: RoomCounts | null;
  /** The team reads the questions in YouGrow (ROOM_QUESTIONS_ENABLED), so the panel's words say questions are passed on. */
  questions: boolean;
  links: ChatLinkRow[];
  /** Links not listed (past the newest 50). */
  more: number;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

async function readChatRoom(ctx: TenantContext, deps: ChatAdminDeps) {
  const p = RoomDocSchema.safeParse(await forTenant(ctx, deps.db).raiseDocs.getById(roomDocId(ctx.tenantId)).catch(() => null));
  return p.success ? p.data : null;
}

/** What the panel shows: settings, what it knows, this month's use and the newest links. */
export async function roomChatRead(ctx: TenantContext, deps: ChatAdminDeps = {}): Promise<ApiResult> {
  const [inc, room, tenant] = await Promise.all([roomChatIncluded(ctx, deps), readChatRoom(ctx, deps), (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null)]);
  const settings = { on: !!room?.chat?.on, lines: room?.chat?.lines ?? [], name: room?.chat?.name ?? "", deckId: room?.chat?.deckId ?? null };
  const [pack, available, decks] = await Promise.all([
    readRoomPack(ctx, { personId: null, lines: settings.lines, deckId: settings.deckId, brand: tenant?.tenantName ?? "" }, { db: deps.db }),
    brandLinesAvailable(ctx, { db: deps.db }),
    listRaiseDocs(ctx, { db: deps.db }).catch(() => []),
  ]);
  const all = Object.entries(room?.links ?? {}).sort((a, b) => b[1].at.localeCompare(a[1].at));
  const off = new Set(room?.chat?.off ?? []);
  const shown = all.slice(0, L.panelLinks);
  const repo = forTenant(ctx, deps.db);
  const links = await Promise.all(
    shown.map(async ([personId]) => {
      const p = (await repo.contacts.getById(personId).catch(() => null)) as unknown as Record<string, unknown> | null;
      const name = p ? [str(p.firstName), str(p.lastName)].filter(Boolean).join(" ") || str(p.email) || personId : personId;
      return { personId, name, on: !off.has(personId) };
    }),
  );
  const body: RoomChatRead = {
    included: inc.kit && inc.chat,
    privacy: !!brandPrivacyUrl(tenant),
    settings,
    decks: decks.map((d) => ({ id: d.id, title: d.title, kind: d.fund ? `${d.kindLabel}, ${d.fund}` : d.kindLabel })),
    available,
    knows: { deck: pack.deck ? { id: pack.deck.docId, title: pack.deck.title, n: pack.deck.n } : null, slides: pack.deck?.slides ?? 0, ...(isRoomStoryEnabled() ? { story: true as const } : {}), faqAnswers: pack.faqAnswers, faqDrafts: pack.faqDrafts, roomItems: pack.roomItems, brandLines: pack.brandLines },
    used: await monthUse(ctx, deps),
    counts: isRoomQuestionsEnabled() ? await roomCounts(ctx, { db: deps.db, ...(deps.now ? { now: deps.now } : {}) }).catch(() => null) : null,
    questions: isRoomQuestionsEnabled(),
    links,
    more: Math.max(0, all.length - shown.length),
  };
  return { status: 200, body };
}

const Body = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("settings"),
      on: z.boolean().optional(),
      lines: z.array(z.enum(BRAND_LINE_KEYS)).max(BRAND_LINE_KEYS.length).optional(),
      name: z.string().max(L.name * 2).optional(),
      /** The deck for anyone not sent one; null: None. */
      deckId: z.string().regex(RAISE_DOC_ID).nullable().optional(),
    })
    .strict(),
  z.object({ op: z.literal("link"), personId: z.string().regex(ROOM_PERSON_ID), on: z.boolean() }).strict(),
  z.object({ op: z.literal("try"), personId: z.string().regex(ROOM_PERSON_ID).nullable(), question: z.string().max(4000) }).strict(),
]);

/** A name as kept: one line, no email address or link, cut to length. */
const cleanName = (raw: string) =>
  raw
    .replace(/\S+@\S+\.\S+/g, "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, L.name);

/** One change from the panel. Admins only. */
export async function roomChatChange(ctx: TenantContext, raw: unknown, deps: ChatAdminDeps = {}): Promise<ApiResult> {
  if (ctx.role !== "admin") return { status: 403, body: { error: "forbidden" } };
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return { status: 400, body: { error: "invalid_input" } };
  const body = parsed.data;
  const inc = await roomChatIncluded(ctx, deps);
  if (!inc.kit || !inc.chat) return { status: 403, body: { error: "not_included" } };
  const limited = deps.rateLimited ?? ((s: string) => isRateLimited(s, ROOM_CHAT_LIMIT, { db: deps.db }));
  if (await limited(`tenant:${ctx.tenantId}`)) return { status: 429, body: { error: "rate_limited" } };

  if (body.op === "settings") {
    if (body.on === true) {
      const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
      if (!brandPrivacyUrl(tenant)) return { status: 409, body: { error: "no_privacy" } };
    }
    if (body.deckId && !(await readRaiseDoc(ctx, body.deckId, { db: deps.db }).catch(() => null))) return { status: 404, body: { error: "deck_gone" } };
    const at = (deps.now?.() ?? new Date()).toISOString();
    const r = await changeChatSettings(
      ctx,
      (current): RoomChatSettings => {
        const name = body.name !== undefined ? cleanName(body.name) : (current?.name ?? "");
        const deckId = body.deckId !== undefined ? body.deckId : (current?.deckId ?? null);
        return {
          ...(deckId ? { deckId } : {}),
          ...(current?.off?.length ? { off: current.off } : {}),
          on: body.on ?? current?.on ?? false,
          lines: body.lines ? BRAND_LINE_KEYS.filter((k) => body.lines!.includes(k)) : (current?.lines ?? []),
          ...(name ? { name } : {}),
          at,
          ...(ctx.userId ? { by: ctx.userId } : {}),
        };
      },
      deps,
    );
    if (!r.ok) return { status: 409, body: { error: "room_unreadable" } };
    return roomChatRead(ctx, deps);
  }

  if (body.op === "link") {
    if (!(await readRoomLinks(ctx, deps.db))[body.personId]) return { status: 404, body: { error: "none" } };
    const r = await setPersonChat(ctx, body.personId, body.on, deps);
    if (!r.ok) return { status: 409, body: { error: r.error === "refused" ? "off_full" : "room_unreadable" } };
    return roomChatRead(ctx, deps);
  }

  // Try it as one investor (or nobody: the main deck): exactly what their link would see, never kept.
  if (body.personId && !(await readRoomLinks(ctx, deps.db))[body.personId]) return { status: 404, body: { error: "none" } };
  const room = await readChatRoom(ctx, deps);
  const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
  const r = await askTheRoom(
    ctx,
    { question: body.question, personId: body.personId, roomLinkId: null, brand: tenant?.tenantName ?? "", settings: { lines: room?.chat?.lines ?? [], name: room?.chat?.name, deckId: room?.chat?.deckId }, keep: false },
    { db: deps.db, ...(deps.now ? { now: deps.now } : {}), ...(deps.generate ? { generate: deps.generate } : {}), ...(deps.pack ? { pack: deps.pack } : {}), ...(deps.log ? { log: deps.log } : {}) },
  );
  if (!r.ok) return { status: 400, body: { error: r.error } };
  const result: Omit<AskResult, "trick" | "sources"> = { question: r.result.question, outcome: r.result.outcome, reply: r.result.reply, labels: r.result.labels, ...(r.result.declineKind ? { declineKind: r.result.declineKind } : {}) };
  return { status: 200, body: { result } };
}
