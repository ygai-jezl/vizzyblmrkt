import { listBrandAssets } from "@/lib/admin/brandAssets";
import { retrieveSemanticKnowledgeContext } from "@/lib/agents/knowledgeRetrieval";
import { ideasBlock, ideasToTell } from "@/lib/brandContext/ideas";
import type { SkillsDeps } from "@/lib/brandSkills/store";
import { lastPick, skillsForPiece, type SkillsForPiece } from "@/lib/brandSkills/writers/forPieces";
import { aboutCarousel } from "@/lib/brandSkills/writers/piece";
import { fenceProof, withIdeas } from "@/lib/content/create/generateNode";
import { resolveBrandVoiceText } from "@/lib/content/create/brandContext";
import { writingLanguageOf } from "@/lib/i18n/writingLanguage";
import { folderOf, readBrandAsset } from "@/lib/tenant/brandAssetStore";
import { getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { BrandAsset } from "@/lib/types/brandAsset";
import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import type { BrandKit, Tenant } from "@/lib/types/tenant";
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
  /** The model, for a screenshot nobody has looked at yet, and for which of the brand's skills fit. */
  ask?: MapDeps["ask"];
  files?: SkillsDeps["files"];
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
  /** The brand's skills the words follow. Null when none were asked for, or writers don't follow skills here. */
  skills: SkillsForPiece | null;
}

type Post = { workspace: Pick<Workspace, "id" | "brandVoice" | "audience">; plan: ContentPlan; node: ContentNode };

/**
 * `look`: whether to look at screenshots nobody has looked at yet, which takes about ten seconds.
 * `skillsFor`: what the carousel was asked to be, when its words are about to be written, so they
 * follow the brand's skills. The same ask, post and skills as last time are the same pick, with no call.
 */
export async function gatherSources(ctx: TenantContext, { workspace, plan, node }: Post, ask: string, { look, skillsFor }: { look: boolean; skillsFor?: string }, deps: SourceDeps = {}): Promise<Sources> {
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
  const [tenant, found, ideas, assets, skills] = await Promise.all([
    getTenantById(ctx.tenantId, db).catch(() => null),
    knowledge({ ctx, ownerKind: "workspace", ownerId: workspace.id, queryText: [ask, node.body.slice(0, 1_000)].filter(Boolean).join("\n"), limit: 6, bypassEnabledFlag: true }).catch(() => null),
    ideasToTell(ctx, db),
    screens(),
    skillsFor === undefined ? null : skillsForPiece(ctx, { job: "posts", about: aboutCarousel(plan, node, skillsFor), not: node.carouselSkills?.not, last: [lastPick(node.carouselSkills)] }, { db, files: deps.files, generate: model }),
  ]);
  return {
    tenant,
    assets,
    all,
    ...(unread ? { unread: true } : {}),
    skills,
    facts: {
      brandName: tenant?.tenantName?.trim() ?? "",
      language: writingLanguageOf(tenant),
      post: node.body,
      ask,
      voice: resolveBrandVoiceText({ tenantBrandVoice: tenant?.brandVoice, workspaceBrandVoice: workspace.brandVoice }) ?? "",
      guidelines: guidelinesOf(tenant?.brandKit),
      skills: skills?.block ?? "",
      audience: workspace.audience?.trim() ?? "",
      knowledge: [found?.formatted ?? "", withIdeas(fenceProof(plan.knowledge.proofAssets ?? []), ideasBlock(ideas))].filter(Boolean).join("\n\n"),
      screens: assets.map(storyScreen),
    },
  };
}

/** What Brand › Guidelines says about words. Its colours and fonts are in the slides already (brand.ts). */
function guidelinesOf(kit: BrandKit | undefined): string {
  const said = (what: string, words: string | null | undefined) => (words?.trim() ? [`${what}: ${words.trim()}`] : []);
  const list = (what: string, lines: string[] | null | undefined) => said(what, lines?.map((line) => line.trim()).filter(Boolean).join("; "));
  return [...said("Tone", kit?.tone), ...said("Voice", kit?.voice), ...list("Do", kit?.dos), ...list("Don't", kit?.donts)].join("\n");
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
