import { ONTOLOGY } from "@/lib/ontology/registry";
import type { OntologyType, StoreRef } from "@/lib/ontology/types";
import type { RowsPlace } from "@/lib/tenant";

/**
 * What goes when a brand is deleted, and what stays (Work task 81, scripts/delete-brand.ts): one line
 * for every place the data map knows (src/lib/ontology/registry.ts). deleteSteps.ts works through this
 * list, so it is the whole of what Delete a brand does. deletePlan.test.ts fails while a place has no
 * line, so a new feature can't be one that Delete a brand forgets.
 *
 * docs/self-host.md, "Stop or delete a brand", says the same for the person about to run it.
 */

/** Work that isn't only rows or files. Typecheck fails while deleteSteps.ts doesn't say how each is done. */
export type DeleteStep =
  /** The event history and Vizzy's actions, which only their own writer may touch. */
  | "history"
  /** What its organisation keeps, which goes when this was its last brand. */
  | "organisation"
  /** The Work keys made in it, and what apps signed in with them hold. */
  | "keys"
  /** Its members' roles, and the accounts of the ones who have no other brand. */
  | "sign_ins"
  /** Its search index. */
  | "search"
  /** Its published pages and open previews, where the pages server reads them. */
  | "live_pages"
  /** The zips of pages built in an editor, in their own bucket. */
  | "built_pages"
  /** Form views, in BigQuery. */
  | "views"
  /** What Vizzy remembers about how it edits. */
  | "memories"
  /** Its members' chats with Vizzy. */
  | "chats"
  /** Its own record, last of all. */
  | "record";

export type DeleteLine =
  /** Every row with the brand's id in `tenantId`. */
  | { goes: "rows" }
  /** The same, in each of its ideas or programmes. Those left by one deleted before go too. */
  | { goes: "under" }
  /** The brand's own folder in the files bucket: the place's name up to `{tenantId}/`. */
  | { goes: "files" }
  | { goes: DeleteStep }
  /** It says something about the brand and is kept: what it is and why, in words for the person who runs the copy. */
  | { stays: string }
  /** Nothing in it is any brand's: why, in words. */
  | { noBrands: string };

const ROWS: DeleteLine = { goes: "rows" };
const UNDER: DeleteLine = { goes: "under" };
const FILES: DeleteLine = { goes: "files" };
const HISTORY: DeleteLine = { goes: "history" };
const ORGANISATION: DeleteLine = { goes: "organisation" };
const KEYS: DeleteLine = { goes: "keys" };
const SEARCH: DeleteLine = { goes: "search" };

const THE_COPYS_OWN: DeleteLine = { noBrands: "It belongs to this copy of YouGrow, not to any brand." };
const A_SIGN_IN: DeleteLine = { noBrands: "It is part of a person signing in, and is gone within a day." };
const MIRROR: DeleteLine = { stays: "BigQuery's copy of its sign-ups and email events. A sweep takes out who they were about within two days, while BQ_ANONYMISE_DELETED_ENABLED is on." };

/** Each place, as `placeOf` names it. */
export const DELETE_PLAN: Readonly<Record<string, DeleteLine>> = {
  // Its record of itself, its people and its organisation
  "control:tenants": { goes: "record" },
  "control:tenant_users": { goes: "sign_ins" },
  "control:signup_places": ROWS,
  "control:organisations": ORGANISATION,
  "control:work_refs": ORGANISATION,
  "control:loop_lane": ORGANISATION,
  "regional:organisation_connections": ORGANISATION,
  "regional:organisation_connection_activity": ORGANISATION,
  "regional:work_tasks": ORGANISATION,
  "regional:work_log": ORGANISATION,
  "regional:work_plans": ORGANISATION,
  "regional:work_sessions": ORGANISATION,
  "regional:work_session_notes": ORGANISATION,
  "regional:work_ship_paths": ORGANISATION,
  "gcs:transcript parts": ORGANISATION,

  // Its ideas, their pages and the people who signed up
  "regional:campaigns": ROWS,
  "regional:signups": ROWS,
  "regional:test_signups": ROWS,
  "regional:invites": ROWS,
  "regional:invite_waves": ROWS,
  "regional:widget_view_days": ROWS,
  "regional:launch_pages": ROWS,
  "regional:launch_page_keys": ROWS,
  "regional:launch_site_keys": ROWS,
  "regional:site_pages": ROWS,
  "regional:site_page_versions": ROWS,
  "regional:built_pages": ROWS,
  "control:launch_keys": ROWS,
  "control:page_keys": ROWS,
  "control:page_reports": ROWS,
  "control:page_takedowns": ROWS,
  "gcs:built page drafts": { goes: "built_pages" },
  "gcs:live pages": { goes: "live_pages" },
  "control:site_addresses": { stays: "The names its own address had stay taken, so an old link never opens another brand's page. Each holds the brand's id and no one's details." },
  "bigquery:widget_views": { goes: "views" },

  // The people it knows
  "regional:contacts": ROWS,
  "regional:companies": ROWS,
  "regional:person_messages": ROWS,
  "regional:person_moves": ROWS,
  "regional:person_plans": ROWS,
  "regional:list_definitions": ROWS,
  "regional:list_entries": ROWS,
  "regional:saved_views": ROWS,
  "regional:member_views": ROWS,
  "regional:record_field_lists": ROWS,
  "regional:field_erase_jobs": ROWS,
  "regional:social_engaged": ROWS,
  "regional:social_events": ROWS,
  "regional:ontology_events": HISTORY,
  "regional:agent_actions": HISTORY,

  // What it sends, and the journeys people are on
  "regional:broadcasts": ROWS,
  "regional:email_jobs": ROWS,
  "regional:email_sends": ROWS,
  "regional:email_events": ROWS,
  "regional:email_suppressions": ROWS,
  "regional:journeys": ROWS,
  "regional:lifecycle_journeys": ROWS,
  "regional:lifecycle_versions": ROWS,
  "regional:lifecycle_enrolments": ROWS,
  "regional:waitlist_enrolments": ROWS,
  "regional:lifecycle_counters": ROWS,
  "regional:lifecycle_drafts": ROWS,
  "regional:lifecycle_webhooks": ROWS,

  // Its products and what it connected
  "regional:product_connections": ROWS,
  "regional:connection_diagnostics": ROWS,
  "regional:catalog_revisions": ROWS,
  "regional:product_users": ROWS,
  "regional:product_events": ROWS,
  "regional:product_event_days": ROWS,
  "regional:repo_analyses": ROWS,
  "regional:whats_new_drafts": ROWS,
  "regional:data_connections": ROWS,
  "regional:data_connection_activity": ROWS,
  "regional:data_connection_states": ROWS,
  "regional:data_signals": ROWS,
  "regional:connection_parts": ROWS,
  "regional:metric_snapshots": ROWS,
  "control:connection_keys": ROWS,
  "control:social_subscriptions": ROWS,

  // What it writes and posts
  "regional:workspaces": ROWS,
  "regional:campaign_scheduled_posts": ROWS,
  "regional:post_performance": ROWS,
  "regional:post_perf_vectors": ROWS,
  "regional:performance_exemplars": ROWS,
  "regional:learned_pattern_versions": ROWS,
  "regional:translations": ROWS,
  "regional:ai_drafts": ROWS,
  "regional:ai_originals": ROWS,
  "regional:article_reviews": ROWS,
  "regional:article_versions": ROWS,
  "regional:article_results": ROWS,
  "regional:refresh_records": ROWS,
  "regional:freshness_watch": ROWS,
  "regional:live_watch": ROWS,
  "regional:live_watch_seen": ROWS,
  "regional:autopilot_runs": ROWS,
  "regional:autopilot_learned": ROWS,
  "regional:next_up": ROWS,
  "regional:trending_topics": ROWS,
  "regional:publishers": ROWS,
  "regional:publisher_articles": ROWS,
  "regional:publisher_days": ROWS,
  "regional:press_signals": ROWS,
  "regional:competitors": ROWS,
  "regional:competitor_articles": ROWS,
  "regional:competitor_changes": ROWS,
  "regional:competitor_pages": ROWS,
  "regional:competitor_posts": ROWS,

  // Who it is: its brand kit, its map, its strategy and what it knows
  "regional:brand_logos": ROWS,
  "regional:brand_fonts": ROWS,
  "regional:brand_assets": ROWS,
  "regional:brand_authors": ROWS,
  "regional:press_details": ROWS,
  "regional:brand_figures": ROWS,
  "regional:brand_notes": ROWS,
  "regional:brand_signals": ROWS,
  "regional:brand_strategy": ROWS,
  "regional:content_strategy": ROWS,
  "regional:brand_skills": ROWS,
  "regional:brand_skill_versions": ROWS,
  "regional:brand_skill_uses": ROWS,
  "regional:brand_maps": ROWS,
  "regional:brand_map_groups": ROWS,
  "regional:brand_map_imports": ROWS,
  "regional:brand_map_pages": ROWS,
  "regional:brand_map_questions": ROWS,
  "regional:brand_map_runs": ROWS,
  "regional:brand_map_situations": ROWS,
  "regional:brand_map_subjects": ROWS,
  "regional:business_facts": ROWS,
  "regional:onboarding_conversations": ROWS,
  "regional:voice_themes": ROWS,
  "regional:image_assets": ROWS,
  "regional:ingestion_tickets": ROWS,
  "regional:knowledge_bases": ROWS,
  "regional:knowledge_pages": ROWS,
  "regional:campaigns/{campaignId}/knowledge_bases": UNDER,
  "regional:campaigns/{campaignId}/knowledge_pages": UNDER,
  "regional:workspaces/{workspaceId}/knowledge_bases": UNDER,
  "regional:workspaces/{workspaceId}/knowledge_pages": UNDER,
  "regional:workspaces/{workspaceId}/content_plans": UNDER,
  "regional:workspaces/{workspaceId}/idea_items": UNDER,
  "regional:workspaces/{workspaceId}/templates": UNDER,
  "regional:workspaces/{workspaceId}/email_templates": UNDER,
  "gcs:{tenantId}/{campaignId}/{file}": FILES,
  "gcs:workspace/{tenantId}/{workspaceId}/{file}": FILES,
  "gcs:brand/{tenantId}/{file}": FILES,
  "gcs:brand/{tenantId}/{category}/{file}": FILES,
  "gcs:brand/{tenantId}/private-screenshots/{file}": FILES,
  "gcs:waiting-screens/{tenantId}/{readId}/{file}": FILES,
  "gcs:brand/{tenantId}/logos/{file}": FILES,
  "gcs:brand/{tenantId}/fonts/{file}": FILES,
  "gcs:brand/{tenantId}/skills/{skillId}/{file}": FILES,
  "search:brands/{tenantId}/search_docs": SEARCH,
  "search:brands/{tenantId}/search_sources": SEARCH,

  // Raising money
  "regional:raise_docs": ROWS,
  "regional:room_questions": ROWS,
  "regional:room_counters": ROWS,
  "control:room_links": ROWS,

  // How it runs: its settings, its keys, its use, and Vizzy's memory of it
  "regional:settings_versions": ROWS,
  "regional:usage_meters": ROWS,
  "regional:loop_days": ROWS,
  "regional:next_action_cards": ROWS,
  "regional:result_weeks": ROWS,
  "regional:work_rules": ROWS,
  "control:work_keys": KEYS,
  "control:oauth_tokens": KEYS,
  "memory_bank:edit memories": { goes: "memories" },
  "agent_sessions:sessions": { goes: "chats" },

  // Kept
  "control:audit_events": { stays: "The record of what was deleted, when, how much of it and by whom. For an idea somebody archived, restored or deleted before now it also holds the idea's name, that person's email address and role, and the reason they gave." },
  "worm:audit objects": { stays: "The same record, in the bucket nobody can change until its lock runs out." },
  "control:organisation_changes": { stays: "Who stopped it, started it and deleted it, by id. It is also why its id is never given to another brand." },
  "control:domain_grants": { stays: "Which brand had each domain and address, and who added it, by id. It is why the next one to ask for it has to prove it." },
  "control:signup_links": THE_COPYS_OWN,
  "control:connector_oauth_clients": THE_COPYS_OWN,
  "control:oauth_clients": THE_COPYS_OWN,
  "control:delivery_copy": THE_COPYS_OWN,
  "control:fleet_cells": { noBrands: "Counts across all brands, with nothing in them that says which." },
  "control:rate_limits": { noBrands: "Counters that name nobody, gone within two hours." },
  "control:oauth_codes": A_SIGN_IN,
  "control:email_codes": A_SIGN_IN,
  "control:email_code_guards": A_SIGN_IN,
  "control:email_confirm_links": A_SIGN_IN,
  "bigquery:signups": MIRROR,
  "bigquery:email_events": MIRROR,
  "external:audience members": { stays: "The people in its Mailchimp audience. What to take out there by hand is listed at the end." },
  "external:messages": { stays: "Your email provider's own log of the emails it sent, kept for as long as the provider keeps them." },
};

/** A place, as this list and the data map name it: `regional:signups`, `gcs:brand/{tenantId}/{file}`. */
export function placeOf(store: Pick<StoreRef, "db" | "collection" | "path">): string {
  return `${store.db}:${store.path ?? store.collection}`;
}

/**
 * What a place holds, or a whole folder of them, by the names the data map gives them: the kinds it
 * is the main place of, or everything in it when it is no kind's main one.
 */
export function kindsIn(place: string): string[] {
  const isIt = place.endsWith("/") ? (name: string) => name.startsWith(place) : (name: string) => name === place;
  const kinds = (storesOf: (type: OntologyType) => readonly StoreRef[]) => ONTOLOGY.filter((type) => storesOf(type).some((store) => isIt(placeOf(store)))).map((type) => type.name);
  const its = kinds((type) => type.stores.slice(0, 1));
  return its.length ? its : kinds((type) => type.stores);
}

/** The places a kind of line covers, in this list's order. */
export function placesThat(goes: Extract<DeleteLine, { goes: string }>["goes"]): string[] {
  return Object.entries(DELETE_PLAN).flatMap(([place, line]) => ("goes" in line && line.goes === goes ? [place] : []));
}

/** A place whose rows go, as wholeBrandRows reads it (src/lib/tenant/brandDeletion.ts). */
export function rowsPlace(place: string): RowsPlace {
  const [, db, under, collection] = /^(control|regional):(?:(campaigns|workspaces)\/\{\w+\}\/)?(\w+)$/.exec(place) ?? [];
  if (!db || !collection) throw new Error(`${place} isn't rows`);
  return { db: db as RowsPlace["db"], collection, ...(under ? { under: under as RowsPlace["under"] } : {}) };
}

/** The brand's own folders in the files bucket, each named once. */
export function foldersOf(tenantId: string): string[] {
  return [...new Set(placesThat("files").map((place) => place.slice("gcs:".length, place.indexOf("{tenantId}/")) + `${tenantId}/`))];
}
