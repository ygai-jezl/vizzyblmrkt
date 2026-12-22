import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { isGoogleFontFamily } from "@/lib/content/create/fontsFromWebsite";
import { humanActor } from "@/lib/connectors/grants";
import { savingCalls } from "@/lib/connectors/manifest";
import { connectorFetch } from "@/lib/connectors/safeFetch";
import { filesSaveAccess, recordSaveSignInEnded, saveTargetFor, type FilesSaveAccess, type SaveTarget, type ServiceDeps, type ServiceResult } from "@/lib/connectors/service";
import type { AdminGate } from "@/lib/connect/admin";
import { originFromHeaders } from "@/lib/http/origin";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { platformOrigin } from "@/lib/platform/origin";
import type { RateLimitConfig } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant/types";
import { DATA_CONNECTION_ID_RE } from "@/lib/types/dataConnection";
import { byLabel, canUseRaiseKit, overLimit, type ApiDeps } from "../adminApi";
import { isConnectorMonthsEnabled } from "@/lib/connectors/flags";
import { isRaiseSlidesExportEnabled } from "../flags";
import { lookTheme } from "../looks";
import { readRaiseDoc, recordDeckExport } from "../store";
import { loadThemeInput } from "../theme";
import { RAISE_MESSAGES, SLIDES_WORDS } from "../words";
import { buildDeck, type BuiltDeck } from "./build";
import { canSealChartTokens, sealChartToken } from "./chartToken";
import { deckLanguageName, scriptFontFor } from "../language";
import { slidesFontFor, type SlidesFont } from "./fonts";
import { sendDeck, type SaveFailure, type SlidesCall } from "./send";

/**
 * Save to Google Slides: POST /api/admin/raise/docs/[docId]/slides. The deck's current version as a
 * new Slides file in the Drive of the admin who signed in to the brand's Google Drive connection,
 * then its link kept on the deck. Checked in this order: the same origin, the switch, signed in, an
 * admin, the brand's plan (the Raise kit's grant, as for the deck: no credits), the brand's limit,
 * the version they see is the current one, a connection they signed in to and the same one the page
 * named (connectionId), its token. YouGrow never changes or deletes the file afterwards.
 */

/** A save is a handful of Slides writes, and Google allows 60 a minute for each person: a few a minute per brand. */
export const SLIDES_LIMIT: RateLimitConfig = { prefix: "raise_slides", burstLimit: 3, hourlyLimit: 30 };

const NO_STORE = { "cache-control": "no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

/** The same origin, the switch, signed in and an admin, in that order. */
export async function slidesAdmin(req: Request): Promise<AdminGate> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isRaiseSlidesExportEnabled()) return { ok: false, response: json({ error: "slides_export_disabled" }, 503) };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: json({ error: "unauthorized" }, 401) };
  if (ctx.role !== "admin") return { ok: false, response: json({ error: "forbidden" }, 403) };
  return { ok: true, ctx };
}

export interface SlidesDeps extends ApiDeps {
  service?: ServiceDeps;
  /** Google's Slides API through the connection (tests pass a stub). */
  slidesCall?: (access: FilesSaveAccess) => SlidesCall;
  saveTarget?: (ctx: TenantContext) => Promise<SaveTarget>;
  /** filesSaveAccess for the connection, for tests. */
  saveAccess?: (ctx: TenantContext, connectionId: string) => Promise<ServiceResult<FilesSaveAccess>>;
  /** recordDeckExport, for tests. */
  record?: typeof recordDeckExport;
  /** recordSaveSignInEnded for the connection, for tests. */
  signInEnded?: (ctx: TenantContext, connectionId: string) => Promise<void>;
  isGoogleFont?: (family: string) => Promise<boolean>;
  /** This copy's public origin; else platformOrigin() or the request's. */
  origin?: string;
  now?: () => Date;
}

/** The version the page shows, and the connection its dialog named: only the deck page saves. */
const Body = z.object({ version: z.number().int().min(1), connectionId: z.string().regex(DATA_CONNECTION_ID_RE) }).strict();

const FAILED: Record<SaveFailure, { status: number; error: string; message: string }> = {
  sign_in: { status: 409, error: "google_sign_in", message: SLIDES_WORDS.signInRefused },
  api_off: { status: 503, error: "slides_api_off", message: SLIDES_WORDS.apiOff },
  drive_full: { status: 409, error: "google_drive_full", message: SLIDES_WORDS.driveFull },
  refused: { status: 502, error: "google_refused", message: SLIDES_WORDS.refused },
  // The message names the file (below).
  maybe_made: { status: 504, error: "google_no_answer", message: "" },
  busy: { status: 429, error: "google_busy", message: SLIDES_WORDS.busy },
  failed: { status: 502, error: "google_failed", message: SLIDES_WORDS.failed },
};

/** The Slides API through connectorFetch: the connection's hosts, limits, timeout and byte cap. */
const viaConnection =
  (access: FilesSaveAccess, deps: ServiceDeps): SlidesCall =>
  (c) =>
    connectorFetch({ manifest: savingCalls(access.manifest), connection: access.connection, token: access.token, url: c.url, method: c.method, ...(c.json !== undefined ? { json: c.json } : {}) }, deps);

export async function saveSlidesFromRequest(ctx: TenantContext, req: Request, docId: string, body: unknown, deps: SlidesDeps = {}): Promise<Response> {
  const parsed = Body.safeParse(body);
  if (!parsed.success) return json({ error: "invalid_input" }, 400);
  if (!(await canUseRaiseKit(ctx, deps).catch(() => false))) return json({ error: "not_included" }, 403);
  if (await overLimit(ctx, SLIDES_LIMIT, deps)) return json({ error: "rate_limited", message: SLIDES_WORDS.rateLimited }, 429);
  const doc = await readRaiseDoc(ctx, docId, deps);
  if (!doc) return json({ error: "not_found" }, 404);
  if (doc.version !== parsed.data.version) return json({ error: "stale_version", version: doc.version, message: RAISE_MESSAGES.stale }, 409);
  const version = doc.versions.find((v) => v.n === doc.version);
  if (!version) return json({ error: "not_found" }, 404);

  const actor = humanActor(ctx);
  const target = await (deps.saveTarget ?? ((c: TenantContext) => saveTargetFor(c, actor, { db: deps.db, ...deps.service })))(ctx);
  if (target.state === "none") return json({ error: "no_connection", message: SLIDES_WORDS.connectFirst }, 409);
  if (target.state === "not_signer") return json({ error: "not_signer", message: SLIDES_WORDS.notSigner }, 403);
  // The dialog named one Google account; an account connected since (in another tab) would get the file.
  if (target.connectionId !== parsed.data.connectionId) return json({ error: "accounts_changed", message: SLIDES_WORDS.accountsChanged }, 409);
  const access = await (deps.saveAccess ?? ((c: TenantContext, id: string) => filesSaveAccess(c, actor, id, { db: deps.db, ...deps.service })))(ctx, target.connectionId);
  if (!access.ok) return json({ error: access.error, ...(access.message ? { message: access.message } : {}) }, access.status);

  const now = deps.now?.() ?? new Date();
  const { tenant: _t, ...input } = await loadThemeInput(ctx, deps.theme);
  const theme = lookTheme(version.look, input);
  const isGoogle = deps.isGoogleFont ?? isGoogleFontFamily;
  // A deck in Japanese, Arabic, Hindi and the like uses the Noto family for its letters, headings and body both.
  const scriptFont = scriptFontFor(doc.language);
  const [heading, bodyFont]: [SlidesFont, SlidesFont] = scriptFont
    ? [{ family: scriptFont, swappedFrom: null }, { family: scriptFont, swappedFrom: null }]
    : await Promise.all([slidesFontFor(theme.headingFont, isGoogle), slidesFontFor(theme.bodyFont, isGoogle)]);
  const notes: string[] = scriptFont ? [SLIDES_WORDS.scriptFont(deckLanguageName(doc.language), scriptFont)] : [];
  for (const f of [heading, bodyFont]) {
    const line = f.swappedFrom ? SLIDES_WORDS.fontSwap(f.swappedFrom, f.family) : null;
    if (line && !notes.includes(line)) notes.push(line);
  }

  // Google fetches pictures from this copy itself, so only over https and with a key to seal links.
  const origin = (deps.origin ?? (platformOrigin() || originFromHeaders(req.headers))).replace(/\/+$/, "");
  const pictures = origin.startsWith("https://") && canSealChartTokens();
  const webp = !!theme.logoUrl && /\.webp$/i.test(theme.logoUrl);
  if (webp) notes.push(SLIDES_WORDS.webpLogo);
  // A PNG or JPG logo this copy can't hand Google: the corner has the brand's name instead, and the page says so.
  else if (theme.logoUrl && !pictures) notes.push(SLIDES_WORDS.logoOff);
  const logoUrl = pictures && theme.logoUrl && !webp ? `${origin}${theme.logoUrl}` : null;
  const chartUrl = pictures
    ? (slide: { id: string }, block: { id: string }, size: { width: number; height: number }) =>
        `${origin}/api/raise/slides-chart/${sealChartToken({ tenantId: ctx.tenantId, region: ctx.region, docId: doc.id, version: version.n, slideId: slide.id, blockId: block.id, width: size.width, height: size.height }, now)}`
    : null;

  let built: BuiltDeck | null = null;
  const result = await sendDeck(
    {
      title: SLIDES_WORDS.fileName(doc.title, version.n, doc.language),
      build: (page) =>
        (built = buildDeck({
          deckTitle: doc.title,
          audience: doc.audience,
          stage: doc.stage,
          version: { n: version.n, at: version.at, slides: version.slides },
          theme: webp ? { ...theme, logoUrl: null } : theme,
          fonts: { heading: heading.family, body: bodyFont.family },
          logoUrl,
          chartUrl,
          page,
          monthRows: isConnectorMonthsEnabled(),
          now,
          language: doc.language,
          languageWords: doc.languageWords ?? null,
        })),
    },
    (deps.slidesCall ?? ((a) => viaConnection(a, { ...deps.service })))(access.value),
  );
  if (!result.ok) {
    // Google ended the sign in: the connection says so, and its card shows Reconnect.
    if (result.why === "sign_in") await (deps.signInEnded ?? ((c: TenantContext, id: string) => recordSaveSignInEnded(c, actor, id, { db: deps.db, ...deps.service })))(ctx, target.connectionId).catch(() => undefined);
    if (result.made) return json({ error: "not_filled", message: SLIDES_WORDS.notFilled, url: result.url }, 502);
    const f = FAILED[result.why];
    const message = result.why === "maybe_made" ? SLIDES_WORDS.maybeMade(SLIDES_WORDS.fileName(doc.title, version.n, doc.language)) : f.message;
    return json({ error: f.error, message }, f.status);
  }
  const charted = (built as BuiltDeck | null)?.charted ?? 0;
  const { charts: chartsOut, logo } = result.leftOut;
  if ((!pictures && charted > 0) || (chartsOut > 0 && chartsOut >= charted)) notes.push(SLIDES_WORDS.noPictures);
  else if (chartsOut > 0) notes.push(SLIDES_WORDS.chartsSome(chartsOut));
  if (logo === "named") notes.push(SLIDES_WORDS.logoNamed);
  if (logo === "missing") notes.push(SLIDES_WORDS.logoMissing);
  const entry = { kind: "google_slides" as const, fileId: result.fileId, url: result.url, version: version.n, at: now.toISOString(), by: ctx.userId ?? "unknown" };
  // The file is in their Drive either way. If its line can't be written (the deck deleted meanwhile,
  // or the database refusing), the save still answers with its link, so no one saves a second copy to
  // get one, and leaves the deck's list as it was.
  const recorded = await (deps.record ?? recordDeckExport)(ctx, doc.id, entry, deps).catch(() => null);
  if (!recorded?.ok) notes.push(SLIDES_WORDS.notListed);
  return json({
    saved: { version: version.n, url: result.url, message: SLIDES_WORDS.saved(version.n) },
    notes,
    ...(recorded?.ok ? { copies: (recorded.value.exports ?? []).map((e) => ({ version: e.version, at: e.at, by: byLabel(e.by, ctx), url: e.url })) } : {}),
  });
}
