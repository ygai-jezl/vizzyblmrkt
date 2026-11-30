import { personIdForSignup } from "@/lib/ontology/personRef";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Signup } from "@/lib/types/signup";
import { THEME_SIGNUPS_MAX, voiceThemesDocId, type VoiceThemesDoc } from "@/lib/types/voiceThemes";

/**
 * A launch's voice chat themes as stored (VOICE_INSIGHTS_THEMES_ENABLED, ADR-0032): counting each
 * summary toward the next build, the person's erase and export, and what the launch's card shows.
 * No model call here, so the erase worker, the export and the launch page load none of the AI
 * code (the build is ./themes.ts).
 */

/** A launch is rebuilt after this many new summaries. */
export const THEMES_EVERY = 10;

const blank = (campaignId: string, at: string): Omit<VoiceThemesDoc, "id" | "tenantId"> => ({
  campaignId,
  themes: [],
  chatsRead: 0,
  newSince: 0,
  due: false,
  tries: 0,
  erasures: 0,
  at: null,
  model: null,
  promptVersion: null,
  createdAt: at,
});

/**
 * One more summary on a launch: it counts toward the launch's next build, which is due at
 * THEMES_EVERY. Called once per chat, when its summary is first done. Best effort.
 */
export async function noteSummaryForThemes(ctx: TenantContext, campaignId: string, deps: { db?: FirestoreLike; nowMs?: number } = {}): Promise<void> {
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  await forTenant(ctx, deps.db).voiceThemes.upsert(
    voiceThemesDocId(campaignId),
    () => ({ ...blank(campaignId, at), newSince: 1, due: THEMES_EVERY <= 1 }),
    (cur) => ({ newSince: (cur.newSince ?? 0) + 1, due: cur.due || (cur.newSince ?? 0) + 1 >= THEMES_EVERY }),
  );
}

// --- Erase and export --------------------------------------------------------------------------

/**
 * Take one sign-up out of its launch's themes (the person's erase): each theme loses its id and
 * its count goes down; a theme left with nobody goes. Whatever any switch says. Idempotent. Returns
 * whether the sign-up was in a theme.
 *
 * Each call also counts one more erasure on the record, whether the sign-up was in a theme or not,
 * so a build that read the sign-up before it went checks who is still here before it writes
 * (./themes.ts). The erase worker calls it before the sign-up is deleted, so a retry still finds it,
 * and again after, so a build that checked in between can't keep it.
 */
export async function stripSignupFromThemes(ctx: TenantContext, campaignId: string, signupId: string, db?: FirestoreLike): Promise<boolean> {
  let held = false;
  await forTenant(ctx, db).voiceThemes.claim(voiceThemesDocId(campaignId), (cur) => {
    held = (cur.themes ?? []).some((t) => t.signupIds.includes(signupId));
    const themes = (cur.themes ?? [])
      .map((t) => {
        const signupIds = t.signupIds.filter((id) => id !== signupId);
        return { ...t, signupIds, count: signupIds.length };
      })
      .filter((t) => t.count > 0);
    // chatsRead stays: it says how many summaries the build read, a count of no one.
    return { ...(held ? { themes } : {}), erasures: (cur.erasures ?? 0) + 1 };
  });
  return held;
}

/** The themes that hold each of these sign-ups, by launch, for the person's export. Whatever any switch says. */
export async function themesForExport(
  ctx: TenantContext,
  signups: ReadonlyArray<Pick<Signup, "id" | "campaignId">>,
  db?: FirestoreLike,
): Promise<Array<{ campaignId: string; signupId: string; themes: string[] }>> {
  const repo = forTenant(ctx, db);
  const docs = new Map<string, VoiceThemesDoc | null>();
  const out: Array<{ campaignId: string; signupId: string; themes: string[] }> = [];
  for (const s of signups) {
    if (!docs.has(s.campaignId)) docs.set(s.campaignId, await repo.voiceThemes.getById(voiceThemesDocId(s.campaignId)).catch(() => null));
    const labels = (docs.get(s.campaignId)?.themes ?? []).filter((t) => t.signupIds.includes(s.id)).map((t) => t.label);
    if (labels.length) out.push({ campaignId: s.campaignId, signupId: s.id, themes: labels });
  }
  return out;
}

// --- On the launch page ------------------------------------------------------------------------

/** What the launch's card shows to anyone on the team: labels and counts, never who. */
export interface ThemesView {
  themes: Array<{ id: string; label: string; count: number }>;
  chatsRead: number;
  at: string | null;
  /**
   * How many more summaries until the next build; 0 once it is due. Only summaries made while
   * themes are on count, so a launch with older summaries still waits for this many.
   */
  toNext: number;
}

/** The card before any summary counted toward a launch's themes. */
export const NO_THEMES_YET: ThemesView = { themes: [], chatsRead: 0, at: null, toNext: THEMES_EVERY };

/** A launch's themes for its card, or null before any summary counted toward them. */
export async function themesForLaunch(ctx: TenantContext, campaignId: string, db?: FirestoreLike): Promise<ThemesView | null> {
  const doc = await forTenant(ctx, db).voiceThemes.getById(voiceThemesDocId(campaignId)).catch(() => null);
  if (!doc) return null;
  return {
    themes: (doc.themes ?? []).map(({ id, label, count }) => ({ id, label, count })),
    chatsRead: doc.chatsRead ?? 0,
    at: doc.at ?? null,
    toNext: doc.due ? 0 : Math.max(1, THEMES_EVERY - (doc.newSince ?? 0)),
  };
}

/** One person in a theme, for an admin. */
export interface ThemePerson {
  signupId: string;
  personId: string | null;
  name: string;
  at: string;
}

/** The most people one request reads. */
export const THEME_PEOPLE_MAX = THEME_SIGNUPS_MAX;

/**
 * The people in one of a launch's themes, newest summary first, for an admin. A sign-up erased
 * since the build is left out. Null when there is no such theme.
 */
export async function themePeople(ctx: TenantContext, campaignId: string, themeId: string, limit: number, db?: FirestoreLike): Promise<{ count: number; people: ThemePerson[] } | null> {
  const repo = forTenant(ctx, db);
  const doc = await repo.voiceThemes.getById(voiceThemesDocId(campaignId));
  const theme = doc?.themes.find((t) => t.id === themeId);
  if (!theme) return null;
  const ids = theme.signupIds.slice(0, Math.max(1, Math.min(limit, THEME_PEOPLE_MAX)));
  const people: ThemePerson[] = [];
  for (const id of ids) {
    const s = await repo.signups.getById(id).catch(() => null);
    if (!s || s.campaignId !== campaignId) continue;
    const name = [s.firstName, s.lastName].filter(Boolean).join(" ").trim() || s.email || s.phone || "Someone";
    people.push({ signupId: s.id, personId: personIdForSignup(ctx.tenantId, s), name, at: s.aiConversation?.insight?.at ?? s.aiConversation?.capturedAt ?? s.createdAt });
  }
  return { count: theme.count, people };
}
