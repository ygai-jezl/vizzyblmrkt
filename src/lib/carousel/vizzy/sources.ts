import { listBrandAssets } from "@/lib/admin/brandAssets";
import { retrieveSemanticKnowledgeContext } from "@/lib/agents/knowledgeRetrieval";
import { ideasBlock, ideasToTell } from "@/lib/brandContext/ideas";
import { fenceProof, withIdeas } from "@/lib/content/create/generateNode";
import { resolveBrandVoiceText } from "@/lib/content/create/brandContext";
import { writingLanguageOf } from "@/lib/i18n/writingLanguage";
import { folderOf, readBrandAsset } from "@/lib/tenant/brandAssetStore";
import { getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { BrandAsset } from "@/lib/types/brandAsset";
import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import type { Tenant } from "@/lib/types/tenant";
import type { Workspace } from "@/lib/types/workspace";
import { densityOf } from "../crop";
import { isPhoneScreen } from "../edit";
import { forModel, greysOf, uprightSize } from "../draw/images";
import { greysWidth } from "../edges";
import { showable, type Screen } from "./crops";
import { mapOf, withMaps, type MapDeps } from "./screenMap";
import type { StoryFacts, StoryScreen } from "./story";

/** What Vizzy makes a carousel from: the post, what the brand knows and how it sounds, and its screenshots. Read through forTenant, so never another brand's. */

/** As many screenshots as the writer is told of, the newest first. */
export const SCREENS_TOLD = 12;

export interface SourceDeps {
  db?: FirestoreLike;
  knowledge?: typeof retrieveSemanticKnowledgeContext;
  list?: typeof listBrandAssets;
  read?: typeof readBrandAsset;
  /** The model, for a screenshot nobody has looked at yet. */
  ask?: MapDeps["ask"];
}

export interface Sources {
  tenant: Tenant | null;
  facts: StoryFacts;
  /** The screenshots behind `facts.screens`, each with its map when it has one. */
  assets: BrandAsset[];
  /** Every screenshot the brand has, for one that is named or already on a slide. */
  all: BrandAsset[];
  /** They couldn't be read, so the words are all there is. */
  unread?: true;
}

type Post = { workspace: Pick<Workspace, "id" | "brandVoice" | "audience">; plan: ContentPlan; node: ContentNode };

/** `look`: whether to look at screenshots nobody has looked at yet, which takes about ten seconds. */
export async function gatherSources(ctx: TenantContext, { workspace, plan, node }: Post, ask: string, { look }: { look: boolean }, deps: SourceDeps = {}): Promise<Sources> {
  const { db, knowledge = retrieveSemanticKnowledgeContext, list = listBrandAssets, ask: model, read } = deps;
  let unread = false;
  let all: BrandAsset[] = [];
  const screens = async (): Promise<BrandAsset[]> => {
    try {
      all = await list(ctx, "screenshot");
      const newest = all.slice(0, SCREENS_TOLD);
      return look ? await withMaps(ctx, newest, { ask: model, read }) : newest;
    } catch (err) {
      console.error("[carousel] the brand's screenshots couldn't be read:", err);
      unread = true;
      return [];
    }
  };
  const [tenant, found, ideas, assets] = await Promise.all([
    getTenantById(ctx.tenantId, db).catch(() => null),
    knowledge({ ctx, ownerKind: "workspace", ownerId: workspace.id, queryText: [ask, node.body.slice(0, 1_000)].filter(Boolean).join("\n"), limit: 6, bypassEnabledFlag: true }).catch(() => null),
    ideasToTell(ctx, db),
    screens(),
  ]);
  return {
    tenant,
    assets,
    all,
    ...(unread ? { unread: true } : {}),
    facts: {
      brandName: tenant?.tenantName?.trim() ?? "",
      language: writingLanguageOf(tenant),
      post: node.body,
      ask,
      voice: resolveBrandVoiceText({ tenantBrandVoice: tenant?.brandVoice, workspaceBrandVoice: workspace.brandVoice }) ?? "",
      audience: workspace.audience?.trim() ?? "",
      knowledge: [found?.formatted ?? "", withIdeas(fenceProof(plan.knowledge.proofAssets ?? []), ideasBlock(ideas))].filter(Boolean).join("\n\n"),
      screens: assets.map(storyScreen),
    },
  };
}

function storyScreen(asset: BrandAsset): StoryScreen {
  const { id, title, shows = "", madeUp = false, width, height } = asset;
  const map = mapOf(asset);
  return {
    id,
    title,
    shows: [shows, map?.about ?? ""].filter(Boolean).join(" "),
    parts: map && width && height ? showable(map, { madeUp, density: asset.density ?? densityOf({ width, height }) }) : null,
    madeUp,
    ...(!madeUp && map?.parts.some(({ people }) => people) ? { people: true } : {}),
    phone: !!width && !!height && isPhoneScreen({ width, height }),
  };
}

/** As large as the model sees a picture while it chooses. */
const SEEN_AT = 2000;

/** A screenshot opened to choose a part of it. Null when it's gone, can't be opened or has no map. */
export async function openScreen(ctx: TenantContext, asset: BrandAsset, { read = readBrandAsset }: SourceDeps = {}): Promise<Screen | null> {
  const map = mapOf(asset);
  if (!map) return null;
  const file = await read(ctx.tenantId, folderOf(asset), asset.filename);
  if (!file) return null;
  const size = await uprightSize(file.bytes);
  const greys = await greysOf(file.bytes, greysWidth(size));
  return { id: asset.id, ...size, density: asset.density ?? densityOf(size), greys, map, madeUp: asset.madeUp ?? false, seen: await forModel(file.bytes, SEEN_AT) };
}
