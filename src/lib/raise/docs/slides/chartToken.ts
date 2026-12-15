import { z } from "zod";
import { createSecretBox } from "@/lib/security/secretBox";
import { Region } from "@/lib/types/tenant";
import { BLOCK_ID, RAISE_DOC_ID, SLIDE_ID } from "../types";

/**
 * The link Google fetches a chart picture from while it fills a Slides copy (createImage fetches
 * once, at insert). The token is sealed with AES-256-GCM under a key derived from CONNECTORS_VAULT_KEY
 * for this one purpose (raise-slides-chart-v1), so it shares no key with connection secrets and
 * says nothing readable about the brand or the deck. It names the brand (its id and region), the
 * deck, the version, the slide, the block and the picture's size, and stops working 15 minutes on.
 * Opening never throws: a wrong, changed or old token is null.
 */

export const CHART_TOKEN_TTL_MS = 15 * 60_000;
/** The binding sealed with every token, so a blob made for anything else never opens as one. */
const AAD = "raise-slides-chart";

const box = createSecretBox({
  envVar: "CONNECTORS_VAULT_KEY",
  encPurpose: "raise-slides-chart-v1",
  statePurpose: "raise-slides-chart-state-v1",
  unconfiguredError: "raise_slides_chart_key_unconfigured",
});

const Id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
const PayloadSchema = z
  .object({
    t: Id,
    r: Region,
    d: z.string().regex(RAISE_DOC_ID),
    v: z.number().int().min(1),
    s: z.string().regex(SLIDE_ID),
    b: z.string().regex(BLOCK_ID),
    w: z.number().int().min(100).max(1280),
    h: z.number().int().min(100).max(720),
    /** When it stops working, ms since 1970. */
    e: z.number().int(),
  })
  .strict();

export interface ChartRef {
  tenantId: string;
  region: z.infer<typeof Region>;
  docId: string;
  version: number;
  slideId: string;
  blockId: string;
  /** The picture's box on the 1280 by 720 frame. */
  width: number;
  height: number;
}

/** True when this copy can seal chart links (CONNECTORS_VAULT_KEY is set). */
export function canSealChartTokens(): boolean {
  return box.isConfigured();
}

/** A token for one chart, good for 15 minutes from `now`. Throws when the key is unset. */
export function sealChartToken(ref: ChartRef, now: Date = new Date()): string {
  const payload = { t: ref.tenantId, r: ref.region, d: ref.docId, v: ref.version, s: ref.slideId, b: ref.blockId, w: ref.width, h: ref.height, e: now.getTime() + CHART_TOKEN_TTL_MS };
  const blob = box.seal(JSON.stringify(PayloadSchema.parse(payload)), AAD);
  return [blob.iv, blob.ct, blob.tag].map((p) => Buffer.from(p, "base64").toString("base64url")).join(".");
}

/** The chart a token names, or null when it is wrong, changed, sealed with another key or past its time. */
export function openChartToken(token: string, now: Date = new Date()): ChartRef | null {
  if (typeof token !== "string" || token.length > 1000) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) return null;
  const [iv, ct, tag] = parts.map((p) => Buffer.from(p, "base64url").toString("base64")) as [string, string, string];
  let plain: string;
  try {
    if (!box.isConfigured()) return null;
    plain = box.open({ iv, ct, tag }, AAD);
  } catch {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(plain);
  } catch {
    return null;
  }
  const p = PayloadSchema.safeParse(raw);
  if (!p.success || p.data.e <= now.getTime() || p.data.e > now.getTime() + CHART_TOKEN_TTL_MS) return null;
  const { t, r, d, v, s, b, w, h } = p.data;
  return { tenantId: t, region: r, docId: d, version: v, slideId: s, blockId: b, width: w, height: h };
}
