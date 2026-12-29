import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { BlogHeroSchema, type BlogHero, type ContentNode } from "@/lib/types/contentPlan";
import { updateBlogHero } from "@/lib/tenant/workspaceContent";
import { storeWorkspaceImage } from "@/lib/workspace/assetStore";
import { newImageAssetId, recordImageAsset } from "@/lib/admin/brandKit";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import {
  generateImageWithDeadline,
  generateTextWithDeadline,
  generateTextWithImage,
  isUsageLimited,
  type AiUsage,
  type GeneratedImage,
  type UsageLimited,
} from "@/lib/agents/gemini";
import { aiUsage } from "@/lib/plans/meter";
import { resolveImageModel } from "@/lib/agents/modelConfig";
import { styleForImage } from "@/lib/content/imageStyle/forImage";
import { canonicalStyleId } from "@/lib/content/imageStyle/catalogue";
import { keepStylePick } from "@/lib/content/imageStyle/picks";
import { learnedDirectiveFor } from "@/lib/content/imageStyle/learning";
import { formatTemplate, renderStyleImage, templateFor, type StyleImageRequest, type StyleImageResult } from "@/lib/content/imageStyle/render/styleImage";
import { withoutOwnNumbers } from "@/lib/brandFigures/stated";
import { chartFromCopy, figureFromCopy, type CopyText } from "@/lib/content/imageStyle/chartFromCopy";
import { paintFormatScene, type SceneRequest } from "@/lib/content/imageStyle/formatScene";
import { seedFor } from "@/lib/content/imageStyle/render/templates/lineArt";
import type { BlogBrief } from "@/lib/types/contentPlan";
import type { Chart, Figure, FormatInputs, ImageFormatId } from "@/lib/types/imageStyle";
import { countLostStamp, countMade } from "@/lib/loops/count";
import { isPicksKeptEnabled } from "@/lib/loops/picks/flags";
import { imageScopeOf, learnedFor } from "@/lib/loops/read";
import { readRemake, recordRemake, remakeUsage } from "@/lib/loops/remake";
import { settleStamp, type StampUse } from "@/lib/loops/stamp";
import { heroTitle } from "./heroTitle";
import { inBrandLanguage, withWritingLanguage, writingLanguageOf } from "@/lib/i18n/writingLanguage";

export { heroTitle };

/**
 * Every blog article gets a hero image (BLOG_HERO_ENABLED), made here:
 *  1. One run at a time: a transaction marks the hero `pending`; another request within
 *     150 s is told it's running (409 hero_running). The old image stays visible meanwhile.
 *  2. The style: the article's own pick, else the brand's blog hero style, else its default,
 *     else the Headline card.
 *  3. A template style is drawn straight away. A painted style gets a picture brief from the
 *     title, description and opening, then Nano Banana 2 at 16:9 and 2K: a 40 s try, and one
 *     more if time allows. The 1600x900 hero is the art cropped to size; the 1200x630 share
 *     card lays the title over it.
 *  4. If painting fails, the title card is drawn with the bundled fonts, which can't fail,
 *     and the hero says `fallback`. `failed` only when the files can't be stored.
 *  5. Alt text: a vision pass (up to 12 s, when time allows), else the title.
 *  6. Saved only if this run still holds the hero, so a newer run is never overwritten.
 */

export const HERO_LEASE_MS = 150_000;
// Measured on dev Vertex, 2026-10-19 (three painted styles at 2K): the picture brief took 6 to
// 8 s, painting 16 to 18 s, the alt text 6 to 9 s, and drawing the hero and share card about 1 s each.
const MODEL_TRY_MS = 40_000;
/** A painting try shorter than this can't finish, so it isn't started. */
const MIN_TRY_MS = 12_000;
const BRIEF_MS = 12_000;
const ALT_MS = 12_000;
/** Kept back from the budget for the title card, storage and the final write. */
const RESERVE_MS = 6_000;

export interface HeroDeps {
  now: () => number;
  render: (req: StyleImageRequest) => Promise<StyleImageResult | null>;
  brief: (prompt: string, timeoutMs: number, usage: AiUsage) => Promise<string | null>;
  paint: (prompt: string, timeoutMs: number, usage: AiUsage) => Promise<GeneratedImage | UsageLimited | null>;
  alt: (prompt: string, image: GeneratedImage, timeoutMs: number, usage: AiUsage) => Promise<string | null>;
  store: typeof storeWorkspaceImage;
  record: typeof recordImageAsset;
  update: typeof updateBlogHero;
  /** Data story's numbers from the article (checked in code). */
  chart: (copy: CopyText, usage: AiUsage) => Promise<Chart | null>;
  /** A format's painted scene. */
  scene: (req: SceneRequest) => Promise<GeneratedImage | null>;
  /** The brand's regional database for the learning loops' reads and counts (tests); the default otherwise. */
  db?: FirestoreLike;
}

const defaultDeps: HeroDeps = {
  now: () => Date.now(),
  render: renderStyleImage,
  brief: (prompt, timeoutMs, usage) => generateTextWithDeadline(prompt, { timeoutMs, usage }),
  paint: (prompt, timeoutMs, usage) =>
    generateImageWithDeadline({ prompt, aspectRatio: "16:9", imageSize: "2K", model: resolveImageModel("full"), timeoutMs, usage }),
  alt: (prompt, image, timeoutMs, usage) =>
    Promise.race([
      generateTextWithImage(prompt, image.bytes.toString("base64"), image.mimeType, { usage }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]),
  store: storeWorkspaceImage,
  record: recordImageAsset,
  update: updateBlogHero,
  chart: (copy, usage) => chartFromCopy(copy, usage),
  scene: (req) => paintFormatScene(req),
};

export interface MakeHeroInput {
  ctx: TenantContext;
  tenant: Tenant | null;
  workspaceId: string;
  planId: string;
  nodeId: string;
  /** Absent = keep the article's pick; null = back to the brand's; a style id = this article's own. */
  styleOverride?: string | null;
  /** How long the whole run may take (the route: 150 s; Vizzy: what its turn has left). */
  budgetMs: number;
  /** One more painting try when the first fails and time allows (Vizzy: no). */
  retry: boolean;
  /** The brand context for the picture brief, given what was learned for the hero's style
   *  (learnedFor; with image style versions off, undefined until any style has learned: then the
   *  brand's older learned look). Vizzy's canvas hero passes one too. */
  brandContextFor?: (learned: string | null | undefined) => string;
  /** A format for the hero; absent = keep the article's. */
  format?: ImageFormatId;
  /** What the format draws; absent = keep the article's. */
  formatInputs?: FormatInputs;
  /** The plan's brief: the author and integrations pre-fill formats; checked facts feed charts. */
  brief?: BlogBrief | null;
}

export type MakeHeroResult =
  | { ok: true; node: ContentNode; hero: BlogHero }
  | { ok: false; status: 400 | 404 | 409 | 502; error: "not_found" | "no_article" | "hero_running" | "store_failed" };

/** The article's opening as plain text, for the picture brief. */
function opening(markdown: string): string {
  return markdown
    .replace(/^#.*$/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`>#|]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
}

/** Alt text as one clean line: no quotes around it, no dashes, at most 250 characters. */
export function cleanAlt(raw: string | null, fallback: string): string {
  const line = (raw ?? "")
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean)
    ?.replace(/^["'“”]+|["'“”]+$/g, "")
    .replace(/\s+[—–-]\s+/g, ", ")
    .replace(/[—–]/g, ", ")
    .trim();
  return (line || fallback).slice(0, 250);
}

/**
 * Who picked the article's own style, for the hero to keep (PICKS_KEPT_ENABLED, Work task 54): the
 * asker for a pick sent now, else whoever made the one it already has. Resending the same pick
 * doesn't make it the asker's, so a style Vizzy set never becomes a person's. With picks not kept
 * nobody is named, and a name from before goes with the pick it was for.
 */
function styleByFor(input: Pick<MakeHeroInput, "ctx" | "styleOverride">, stored: BlogHero | null | undefined): Pick<BlogHero, "styleBy"> {
  if (input.styleOverride === undefined) return {};
  if (!isPicksKeptEnabled()) return stored?.styleBy && stored.styleOverride !== input.styleOverride ? { styleBy: null } : {};
  if (!input.styleOverride) return { styleBy: null };
  if (stored?.styleOverride === input.styleOverride) return {};
  return { styleBy: input.ctx.source === "idtoken" ? "person" : "vizzy" };
}

const isBlogArticle = (n: ContentNode) => n.type === "hub" && n.channel === "blog" && n.body.trim().length > 0;

export async function makeBlogHero(input: MakeHeroInput, deps: HeroDeps = defaultDeps): Promise<MakeHeroResult> {
  const { ctx, tenant, workspaceId, planId, nodeId } = input;
  const started = deps.now();
  const runId = new Date(started).toISOString();
  const left = () => input.budgetMs - (deps.now() - started);

  // 1. The lease.
  let article = true;
  /** Whether the run before this one saved no image, so a style picked for it isn't kept yet. */
  let unsaved = false;
  const claim = await deps.update(ctx, workspaceId, planId, nodeId, (stored, node) => {
    unsaved = stored?.status === "failed" || stored?.status === "pending";
    if (!isBlogArticle(node)) {
      article = false;
      return "keep";
    }
    if (stored?.status === "pending" && stored.startedAt && started - Date.parse(stored.startedAt) < HERO_LEASE_MS) return "keep";
    return BlogHeroSchema.parse({
      ...(stored ?? {}),
      status: "pending",
      styleOverride: input.styleOverride === undefined ? (stored?.styleOverride ?? null) : input.styleOverride,
      ...styleByFor(input, stored),
      ...(input.format !== undefined ? { format: input.format } : {}),
      ...(input.formatInputs !== undefined ? { formatInputs: input.formatInputs } : {}),
      attempts: 0,
      error: null,
      startedAt: runId,
      updatedAt: runId,
    });
  });
  if (!claim) return { ok: false, status: 404, error: "not_found" };
  if (!article) return { ok: false, status: 400, error: "no_article" };
  if (!claim.wrote) return { ok: false, status: 409, error: "hero_running" };

  const node = claim.node;
  const title = heroTitle(node);
  // Learning loops step 4: Make again puts a new hero in place of the one before, a remake read
  // before it is made (decision 12), which picks the meter: the first remake of a held back image
  // is loop_learn's. With image style versions off: blog_hero, as before.
  const loopsDeps = { db: deps.db, now: new Date(started) };
  const remake = await readRemake(ctx, "blog_hero", claim.hero?.heroRef ?? null, loopsDeps);
  const usage = remakeUsage(ctx, remake, { tenant });
  const footer = tenant?.rootDomain?.replace(/^https?:\/\//, "").replace(/\/.*$/, "") || null;

  // 2. The style.
  const choice = styleForImage({ surface: "blogHero", tenant, override: claim.hero?.styleOverride ?? null, pickedBy: claim.hero?.styleBy ?? null });
  const resolved = choice.resolved;

  let made: { hero: Buffer; share: Buffer; styleId: string; status: "ready" | "fallback"; alt: string; prompt?: string; note?: BlogHero["note"]; art?: GeneratedImage; chart?: Chart } | null = null;
  let attempts = 0;
  let prompt: string | undefined;
  let note: BlogHero["note"] = undefined;
  // What was learned for the hero's style (learnedFor): with image style versions off, today's
  // look from the brand record, exactly as before. The id is minted first, for the holdback's hash.
  // A format draws a card around its scene and never learns, so it is never held back.
  const format = resolved.engine !== "legacy" ? formatTemplate(claim.hero?.format) : null;
  const assetId = newImageAssetId();
  const heroStyle = canonicalStyleId(resolved.engine === "legacy" ? null : resolved.id);
  const learned = await learnedFor(
    ctx,
    "blog_hero",
    {
      scope: imageScopeOf(heroStyle),
      ...(format ? {} : { outputId: assetId }),
      legacy: learnedDirectiveFor(tenant?.imageStyle, heroStyle),
      promptId: "content.blog_hero_brief",
    },
    loopsDeps,
  );
  const lookUsed = typeof learned.block.look === "string" && learned.block.look.trim().length > 0;
  /** What reached the image, for its stamp: set with the branch that made it. */
  let stampUse: StampUse = { lookUsed: false };
  const brandContext = () => input.brandContextFor?.(learned.block.look) ?? "";

  // What a chart or a big number may be drawn from: the article and the brief's checked facts,
  // never a figure the fact check flagged.
  const facts = (input.brief?.sources ?? []).filter((x) => x.status === "verified" || x.status === "operator").map((x) => x.fact).filter(Boolean);
  // Nor one of the brand's own figures: an image can't say whose number it is or for when, and doesn't change when the figure does.
  const said = withoutOwnNumbers(node.body, node.blog?.ownFigures, node.blog?.language || "en");
  const copy: CopyText = { text: [said, ...facts].join("\n"), excluded: node.blog?.unsupportedFigures ?? [] };

  /** A picture brief, then the image model, with one retry if time allows. */
  const paintArt = async (direction: { label: string; keywords: string }): Promise<GeneratedImage | null> => {
    prompt =
      (await deps.brief(
        renderPrompt("content.blog_hero_brief", {
          title,
          description: node.blog?.metaDescription || "(none)",
          excerpt: opening(said) || "(none)",
          style_label: direction.label,
          style_keywords: direction.keywords,
          brand_context: brandContext(),
        }),
        // Leave enough for one painting try: in a short Vizzy turn the brief gives way first.
        Math.min(BRIEF_MS, Math.max(3_000, left() - RESERVE_MS - 20_000)),
        usage,
      ))?.trim() || `${title}. Visual style: ${direction.keywords}.`;
    let art: GeneratedImage | null = null;
    for (let i = 0; i < (input.retry ? 2 : 1) && !art; i++) {
      const timeout = Math.min(MODEL_TRY_MS, left() - RESERVE_MS);
      if (timeout < MIN_TRY_MS) break;
      attempts++;
      const painted = await deps.paint(prompt, timeout, usage);
      // The brand has used its images for the month: no second try, and no art (as when painting fails).
      if (isUsageLimited(painted)) break;
      art = painted;
    }
    return art;
  };
  const draw = async (req: Omit<StyleImageRequest, "ctx" | "tenant" | "size" | "headline"> & { headline?: string }) => {
    const base = { ctx, tenant, headline: title, footer, showLogo: true, ...req } as StyleImageRequest;
    const hero = await deps.render({ ...base, size: "hero" });
    const share = hero ? await deps.render({ ...base, size: "share" }) : null;
    return hero && share ? { hero: hero.png, share: share.png, note: hero.note } : null;
  };

  // 3f. A format: pre-filled from the brief, drawn in the style's skin
  // around a painted scene (portrait and partner always; a report cover in a painted style).
  if (format && resolved.engine !== "legacy") {
    const fi = claim.hero?.formatInputs ?? {};
    const partner = fi.partner || input.brief?.entities?.find((e) => e.relation === "integration")?.name || "";
    const inputs: FormatInputs =
      format === "portrait"
        ? { ...fi, ...(fi.name || input.brief?.author ? { name: fi.name || input.brief?.author } : {}), ...(fi.role || input.brief?.authorRole ? { role: fi.role || input.brief?.authorRole } : {}) }
        : format === "partner"
          ? { ...fi, partner, line: fi.line || title }
          : { ...fi, title: fi.title || title, subtitle: fi.subtitle || node.blog?.metaDescription || "", ...(fi.figure || figureFromCopy(copy) ? { figure: fi.figure ?? figureFromCopy(copy)! } : {}) };
    const usable = format === "portrait" ? Boolean(inputs.quote?.trim()) : format === "partner" ? Boolean(inputs.partner?.trim()) : true;
    if (usable) {
      const direction = choice.model.direction ?? { label: resolved.label, keywords: "" };
      const scene =
        format !== "report_cover" || resolved.engine === "model"
          ? await deps
              .scene({ format, inputs, headline: title, direction, brandContext: brandContext(), aspectRatio: "16:9", timeoutMs: Math.min(60_000, left() - RESERVE_MS), usage })
              .catch(() => null)
          : null;
      const drawn = await draw({ template: format, formatInputs: inputs, skin: resolved.id, ...(scene ? { art: scene.bytes } : {}) });
      const altText =
        format === "portrait"
          ? `${inputs.name ? `${inputs.name}: ` : ""}${inputs.quote?.replace(/\*/g, "")}`
          : format === "partner"
            ? `${tenant?.tenantName ?? "Our brand"} and ${inputs.partner}: ${(inputs.line ?? "").replace(/\*/g, "")}`
            : [inputs.title, inputs.subtitle].filter(Boolean).join(". ");
      if (drawn) {
        made = { hero: drawn.hero, share: drawn.share, styleId: resolved.id, status: "ready", alt: cleanAlt(altText, title) };
        stampUse = { lookUsed: Boolean(scene) && lookUsed, notLearning: true };
      }
    }
  }

  // 3a. A drawn style. Data story steps down to Type poster, then the Headline card, when the
  // article doesn't hold enough checked numbers; Split card paints its photo first.
  if (!made && resolved.engine === "template") {
    let tpl: string = resolved.id;
    let chart: Chart | null = null;
    let figure: Figure | null = null;
    if (tpl === "data_story") {
      chart = claim.hero?.chart ?? (await deps.chart(copy, usage).catch(() => null));
      if (!chart) {
        note = "no_numbers";
        tpl = "type_poster";
      }
    }
    if (tpl === "type_poster") {
      figure = claim.hero?.formatInputs?.figure ?? figureFromCopy(copy);
      if (!figure && note === "no_numbers") tpl = "headline_card";
    }
    const art = tpl === "split_card" ? await paintArt(choice.model.direction ?? { label: resolved.label, keywords: "" }) : null;
    const drawn = await draw({
      template: templateFor(tpl)!,
      chart,
      figure,
      ...(tpl === "line_art" ? { seed: seedFor(title, started) } : {}),
      ...(art ? { art: art.bytes } : {}),
    });
    if (drawn) {
      made = { hero: drawn.hero, share: drawn.share, styleId: tpl, status: "ready", alt: title, ...(prompt ? { prompt } : {}), ...(chart ? { chart } : {}) };
      // A drawn style never learns (its scope reads no look): arm none.
      stampUse = { lookUsed: Boolean(art) && lookUsed, notLearning: true };
      const n = note ?? drawn.note;
      if (n) made.note = n;
    }
  }

  // 3b. A painted style: the art cropped to the hero, the title over the share card.
  if (!made && resolved.engine === "model") {
    const art = await paintArt(choice.model.direction ?? { label: resolved.label, keywords: resolved.keywords });
    if (art) {
      const hero = await deps.render({ ctx, tenant, template: "art_overlay", size: "hero", headline: "", art: art.bytes, showHeadline: false, showLogo: false });
      const share = await deps.render({ ctx, tenant, template: "art_overlay", size: "share", headline: title, art: art.bytes, showLogo: true });
      if (hero && share) {
        made = { hero: hero.png, share: share.png, styleId: resolved.id, status: "ready", alt: title, prompt, art };
        stampUse = { lookUsed };
      }
    }
  }

  // 4. The title card: bundled fonts, nothing fetched, can't fail.
  if (!made) {
    const base = { ctx, tenant, template: "title_card", headline: title, showLogo: true } as const;
    const hero = await deps.render({ ...base, size: "hero" });
    const share = hero ? await deps.render({ ...base, size: "share" }) : null;
    if (hero && share) {
      made = { hero: hero.png, share: share.png, styleId: "title_card", status: "fallback", alt: title, ...(prompt ? { prompt } : {}) };
      stampUse = { lookUsed: false, fallbackDrawn: true };
    }
  }

  // 5. Alt text for painted art.
  if (made?.art) {
    // With too little time left, the title stands in (a person can edit it on the card).
    const altMs = Math.min(ALT_MS, left() - 3_000);
    if (altMs >= 3_000) {
      made.alt = cleanAlt(await deps.alt(await inBrandLanguage(renderPrompt("content.image_alt_text", { title }), usage), made.art, altMs, usage).catch(() => null), title);
    }
  }

  // Store both files.
  let refs: { heroRef: string; shareRef: string } | null = null;
  if (made) {
    const hero = await deps.store(ctx.tenantId, workspaceId, made.hero, "image/png");
    const share = hero.ok ? await deps.store(ctx.tenantId, workspaceId, made.share, "image/png") : null;
    if (hero.ok && share?.ok) refs = { heroRef: hero.filename, shareRef: share.filename };
  }
  let recordedId: string | null = null;
  const stamp = settleStamp(learned.stamp, stampUse);
  if (made && refs) {
    recordedId = await deps
      .record(
        { tenantId: ctx.tenantId, region: ctx.region },
        {
          id: assetId,
          made: stamp,
          workspaceId,
          filename: refs.heroRef,
          mimeType: "image/png",
          kind: "blog_hero",
          prompt: (made.prompt ?? `${made.styleId}: ${title}`).slice(0, 1000),
          brief: title.slice(0, 1000),
          aspect: "16:9",
          style: made.styleId,
          channel: "blog",
          source: { planId, nodeId },
          styleChosen: choice.chosen,
          parentAssetId: null,
          byteSize: made.hero.length,
        },
      )
      .then((a) => a.id)
      .catch(() => null);
  }

  // 6. Save, if this run still holds the hero.
  const now = new Date(deps.now()).toISOString();
  const saved = await deps.update(ctx, workspaceId, planId, nodeId, (stored) => {
    if (!stored || stored.startedAt !== runId) return "keep";
    if (!made || !refs) {
      // Nothing new could be stored: the last good image, if any, stays.
      return BlogHeroSchema.parse({ ...stored, status: "failed", attempts, error: made ? "store_failed" : "render_failed", updatedAt: now });
    }
    return BlogHeroSchema.parse({
      ...stored,
      status: made.status,
      styleId: made.styleId,
      heroRef: refs.heroRef,
      shareRef: refs.shareRef,
      alt: made.alt,
      prompt: made.prompt ?? null,
      attempts,
      error: null,
      forTitle: title,
      note: made.note ?? null,
      ...(made.chart ? { chart: made.chart } : {}),
      assetId: recordedId,
      updatedAt: now,
    });
  });
  if (!saved) return { ok: false, status: 404, error: "not_found" };
  // Counted where it is saved (decision 20), and Make again marks the hero before it remade.
  if (made && refs && saved.wrote) {
    await countMade(ctx, "blog_hero", stamp, { type: "image_asset", ...loopsDeps });
    if (recordedId) await recordRemake(ctx, remake, recordedId, loopsDeps);
    // The image row is the only record that keeps a hero's stamp: the hero went on the article
    // without it, so its stamp is lost (4.1).
    else await countLostStamp(ctx, stamp, loopsDeps);
    // A style a person picked for this article, now or for a hero that then failed to save, or their
    // going back to the brand's, beside the one it would have had (PICKS_KEPT_ENABLED; soft). A hero
    // the canvas made by itself, in the brand's style or Vizzy's, is nobody's choice, and one made
    // again in a style already kept is the same choice, not a new one.
    const picked = input.styleOverride !== undefined || (unsaved && choice.chosen?.by === "person");
    await keepStylePick(ctx, { surface: "blogHero", piece: [planId, nodeId], picked }, choice, loopsDeps);
  }
  return { ok: true, node: saved.node, hero: saved.hero ?? claim.hero! };
}

/** A person's own words for the alt text. */
export async function setHeroAlt(
  ctx: TenantContext,
  ids: { workspaceId: string; planId: string; nodeId: string },
  alt: string,
  update: typeof updateBlogHero = updateBlogHero,
): Promise<ContentNode | null> {
  const clean = cleanAlt(alt, "");
  const r = await update(ctx, ids.workspaceId, ids.planId, ids.nodeId, (stored) =>
    stored && stored.heroRef ? BlogHeroSchema.parse({ ...stored, alt: clean, updatedAt: new Date().toISOString() }) : "keep",
  );
  return r?.wrote ? r.node : null;
}

/**
 * A person's own image as the hero: cropped to 1600x900, with a share card that lays the title
 * over it, and alt text from a vision pass. A person's upload wins over a run in progress (that
 * run's save then finds it no longer holds the hero, and keeps this one).
 */
export async function heroFromUpload(
  input: Pick<MakeHeroInput, "ctx" | "tenant" | "workspaceId" | "planId" | "nodeId">,
  upload: GeneratedImage,
  deps: HeroDeps = defaultDeps,
): Promise<MakeHeroResult> {
  const { ctx, tenant, workspaceId, planId, nodeId } = input;
  let article = true;
  const read = await deps.update(ctx, workspaceId, planId, nodeId, (_stored, node) => {
    article = isBlogArticle(node);
    return "keep";
  });
  if (!read) return { ok: false, status: 404, error: "not_found" };
  if (!article) return { ok: false, status: 400, error: "no_article" };
  const title = heroTitle(read.node);

  const hero = await deps.render({ ctx, tenant, template: "art_overlay", size: "hero", headline: "", art: upload.bytes, showHeadline: false, showLogo: false });
  const share = await deps.render({ ctx, tenant, template: "art_overlay", size: "share", headline: title, art: upload.bytes, showLogo: true });
  const heroBytes = hero?.png ?? upload.bytes;
  const heroMime = hero ? "image/png" : upload.mimeType;
  const storedHero = await deps.store(ctx.tenantId, workspaceId, heroBytes, heroMime);
  const storedShare = storedHero.ok
    ? share
      ? await deps.store(ctx.tenantId, workspaceId, share.png, "image/png")
      : storedHero
    : null;
  if (!storedHero.ok || !storedShare?.ok) return { ok: false, status: 502, error: "store_failed" };
  const alt = cleanAlt(
    await deps.alt(withWritingLanguage(renderPrompt("content.image_alt_text", { title }), writingLanguageOf(tenant)), upload, ALT_MS, aiUsage(ctx, "blog_hero", { tenant })).catch(() => null),
    title,
  );
  const now = new Date(deps.now()).toISOString();
  const saved = await deps.update(ctx, workspaceId, planId, nodeId, (stored) =>
    BlogHeroSchema.parse({
      ...(stored ?? {}),
      status: "ready",
      styleId: "upload",
      heroRef: storedHero.filename,
      shareRef: storedShare.filename,
      alt,
      prompt: null,
      attempts: 0,
      error: null,
      forTitle: title,
      note: null,
      assetId: null,
      startedAt: now,
      updatedAt: now,
    }),
  );
  if (!saved?.hero) return { ok: false, status: 404, error: "not_found" };
  return { ok: true, node: saved.node, hero: saved.hero };
}
