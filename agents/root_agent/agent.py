"""Vizzybl Marketing root orchestrator — ADK 2.0 LlmAgent.

The dashboard chat's backend: an LLM-driven orchestrator deployed to the Gemini
Enterprise Agent Platform / Agent Runtime as a reasoningEngine. The Next.js proxy
invokes it via `:streamQuery`, passing tenant/user context as a `[ctx:{...}]`
message prefix (see callbacks/context_envelope.py) and the reasoning mode as a
`[mode:fast|thinking]` prefix (see callbacks/chat_mode.py).

It has root FunctionTools and four sub-agents (campaign_ops, lifecycle_ops,
content_ops, raise_ops). Every tool calls back to the app's /api/agent/* routes with the
signed `ctxToken` from the envelope; see README.md.

Agent Runtime keeps the chat's sessions. The chat reads no Memory Bank: no agent
here has a memory tool or preloads memories, so no memory reaches a reply. The
proxy still sends the composite `user_id` (`{tenantId}_{userId}`, see
context/memory_config.py), which would keep any memory to one brand and one
person. The engine runs as a dedicated service account
(`identity_type=SERVICE_ACCOUNT`, rendered into .agent_engine_config.json by
deploy.sh).
"""

from __future__ import annotations

from . import _project_fix  # noqa: F401  MUST precede google-auth — see _project_fix.py
from google.adk.agents import LlmAgent

from .callbacks.brand_skills import apply_brand_skills
from .callbacks.business_profile import apply_business_profile
from .callbacks.chat_mode import apply_chat_mode
from .callbacks.context_envelope import apply_context_envelope, strip_context_envelope
from .context import brand_context as _core_brand_context
from .context import brand_skills as _core_brand_skills
from .context import business_profile as _core_business_profile
from .context import language as _core_language
from .context.brand_context import build_dynamic_instruction
from .harness.turn_stamp import collect_inputs, note_model_call, setup_stamp, stamp_model_response
from .model_config import DEFAULT_MODEL
from .prompts import system_instruction as _core_system_instruction
from .sub_agents.campaign_ops.agent import campaign_ops_agent
from .sub_agents.lifecycle_ops.agent import lifecycle_ops_agent
from .sub_agents.content_ops.agent import content_ops_agent
from .sub_agents.raise_ops.agent import raise_ops_agent
from .tools.retrieve_knowledge import retrieve_knowledge
from .tools.insights_summary import get_insights_summary
from .tools.audience_counts import get_audience_counts
from .tools.view_counts import get_view_counts
from .tools.lists import draft_list, get_lists, propose_list_entries
from .tools.email_style import get_email_style, suggest_email_style
from .tools.image_style import get_image_style, suggest_image_style
from .tools.look import get_look
from .tools.journey_style import get_journey_email_style, set_journey_email_style
from .tools.brand_map import get_brand_map, suggest_brand_map
from .tools.brand_notes import get_brand_notes, suggest_brand_notes
from .tools.brand_skills import load_brand_skill, read_brand_skill_file
from .tools.competitors import get_competitors
from .tools.publishers import get_publishers
from .tools.search import search_brand
from .tools.results import get_email_results, get_page_results, get_post_results
from .tools.connectors import get_connected_numbers, get_number_suggestions, list_connections, read_connected_live
from .tools.context_pack import get_brand_context
from .tools.next_up import get_next_up
from .tools.brand_strategy import get_brand_strategy
from .tools.content_strategy import get_content_strategy
from .tools.usage import get_usage
from .tools.newsletter import get_newsletter
from .tools.brand_figures import get_brand_figures
from .tools.ideas import get_ideas
from .tools.learning import get_learning
from .tools.retro import get_retro
from .tools.settings_history import get_settings_history
from .tools.drafts import get_drafts
from .tools.articles_due import list_articles_due
from .tools.article_review import review_article
from .tools.setup_help import get_setup_status, read_help_page
from .tools.new_person import new_person_propose
from .tools.paste_list import paste_list_propose
from .tools.business_profile import get_business_profile, read_onboarding_conversation, suggest_business_fact
from .tools.next_action import get_next_action
from .tools.work import draft_work_decision, draft_work_log, get_work, suggest_work_task

root_agent = LlmAgent(
    name="vizzybl_marketing_root",
    model=DEFAULT_MODEL,
    description=(
        "YouGrow.ai root orchestrator — GTM command center for launches, "
        "email broadcasts/journeys, creative, signups, and analytics."
    ),
    instruction=build_dynamic_instruction,
    # This turn's [ctx:] envelope goes into state before the instruction is built (callbacks/context_envelope.py).
    before_agent_callback=apply_context_envelope,
    # Order matters: take the app's [ctx:] and [mode:] prefix off every message first, then apply this
    # turn's mode, then append what the brand told Vizzy (it needs the envelope's profileRev; see
    # callbacks/business_profile.py), then the brand's skills that are on (skillsRev,
    # callbacks/brand_skills.py). note_model_call stays last, so the version stamp records the
    # thinking setting actually applied.
    before_model_callback=[strip_context_envelope, apply_chat_mode, apply_business_profile, apply_brand_skills, note_model_call],
    # Writes Vizzy's version stamp into each finished model response (harness/turn_stamp.py).
    after_model_callback=stamp_model_response,
    # Takes the app's packPart off each tool reply before the model reads it, and notes the reply for
    # the stamp's inputs (harness/turn_stamp.py).
    after_tool_callback=collect_inputs,
    # retrieve_knowledge grounds answers on the launch's ingested docs/site/repos
    # (RAG); get_insights_summary answers "how are we doing?" from the Insights
    # numbers (aggregates only); get_audience_counts counts the audience by launch,
    # product and stage (counts only, never a person); get_view_counts lists the brand's saved views on
    # People and counts up to 3 of them (read only, never a person); get_lists reads the brand's lists
    # by stage with stale counts, and the person in view's own lists (counts only, never a name);
    # get/suggest_email_style read the brand-wide Email
    # style and save a suggestion an admin applies; get/set_journey_email_style read
    # and set one journey's own look, in its draft (Lifecycle Ops has them too);
    # get/suggest_image_style read the brand's image style and save a suggestion an admin applies;
    # get_look reads the brand's look for pages and decks, the six looks and its links (read only);
    # get_brand_map/suggest_brand_map read the brand map and file suggestions an admin
    # accepts; get_brand_notes/suggest_brand_notes read What we've seen and file suggested
    # notes in the person's own words; get_competitors reads Brand › Competitors (read only);
    # get_publishers reads Brand › Who we watch › Publishers, counts only (read only);
    # search_brand searches everything the brand wrote, by words and meaning (read only);
    # get_email_results/get_post_results read how emails and posts did, each number explained;
    # get_page_results reads an idea's page visits, sign-ups and rate by page and source (totals);
    # list_connections/read_connected_live read connected data (Cloudflare, Search Console,
    # Google Analytics) live, only where an admin let Vizzy read it, each number explained;
    # get_connected_numbers reads the numbers YouGrow collects daily for the same connections, for
    # decisions (read only, same grants); get_number_suggestions lists what those numbers suggest
    # (read only; a person acts on each in Review or on the brand map);
    # get_brand_context reads everything the brand knows about one question (read only);
    # get_next_up reads the brand's three best next articles, with why (read only);
    # get_brand_strategy reads the brand's approved strategy, each claim with its proof (read only);
    # get_content_strategy reads the brand's approved content plan: pillars, the next weeks and the counts (read only);
    # get_usage reads what the brand used this month against its limits, each number explained;
    # get_newsletter reads the brand's one newsletter: who gets it, its sections, this week's issue (counts only, read only);
    # get_brand_figures reads what the brand can say from its product's data, approved, waiting or not yet (totals only, read only);
    # get_ideas reads what each of the brand's ideas is, its price and the claims it can prove (read only);
    # get_learning reads what YouGrow learned for the brand by kind, how its team answered what was made, and where learning is stuck (counts only, read only);
    # get_retro reads this copy's weekly retro for the people who run it, in the brand it writes into, with no count across brands (read only);
    # get_settings_history reads who changed the brand's fields, journeys, catalogs and team views, and any older version (read only);
    # get_drafts reads what became of the drafts Vizzy, research and the autopilot made, from the agent record (read only);
    # list_articles_due reads the brand's live articles due a refresh, with why (read only);
    # review_article starts or moves on a refresh review of one and says what it proposes (never applies);
    # get_setup_status/read_help_page answer "what should I set up first?"
    # and "how do I…?" from the brand's setup progress and the help pages;
    # new_person_propose fills in the New person form for an admin to confirm (never
    # consent); paste_list_propose reads a pasted list into one Review card an admin adds (never
    # consent; the code reads the rows); draft_list fills in New list or List settings for an admin to
    # save, and propose_list_entries puts one add card in Review or suggests a move of the person in
    # view (never saves, adds or moves; lists never send); get_business_profile/read_onboarding_conversation read what the brand told Vizzy
    # about the business (facts, quotes and conversations for admins), and suggest_business_fact
    # files something new it heard for an admin to keep in About your business; get_next_action reads
    # Home's Your next action and what became of its steps (read only, admins); get_work reads
    # the organisation's Work tasks and daily log (read only), and
    # suggest_work_task/draft_work_log/draft_work_decision suggest a task for Review and draft a
    # Log note or a decision a person saves (never Must have, never Approve the plan).
    # load_brand_skill/read_brand_skill_file read how the brand's own team does a job, only the skills
    # an admin turned on (read only; every helper has them too).
    # More marketing FunctionTools land alongside them.
    tools=[
        retrieve_knowledge,
        get_insights_summary,
        get_audience_counts,
        get_view_counts,
        get_lists,
        get_email_style,
        suggest_email_style,
        get_image_style,
        suggest_image_style,
        get_look,
        get_journey_email_style,
        set_journey_email_style,
        get_brand_map,
        suggest_brand_map,
        get_brand_notes,
        suggest_brand_notes,
        get_competitors,
        get_publishers,
        search_brand,
        get_email_results,
        get_post_results,
        get_page_results,
        list_connections,
        read_connected_live,
        get_connected_numbers,
        get_number_suggestions,
        get_brand_context,
        get_next_up,
        get_brand_strategy,
        get_content_strategy,
        get_usage,
        get_newsletter,
        get_brand_figures,
        get_ideas,
        get_learning,
        get_retro,
        get_settings_history,
        get_drafts,
        list_articles_due,
        review_article,
        get_setup_status,
        read_help_page,
        new_person_propose,
        paste_list_propose,
        draft_list,
        propose_list_entries,
        get_business_profile,
        read_onboarding_conversation,
        suggest_business_fact,
        get_next_action,
        get_work,
        suggest_work_task,
        draft_work_log,
        draft_work_decision,
        load_brand_skill,
        read_brand_skill_file,
    ],
    # campaign_ops authors launch (waitlist) journeys; lifecycle_ops authors
    # connected-product lifecycle journeys; content_ops drafts content plans; raise_ops
    # drafts and revises decks for investors and packs for lenders. All save drafts only.
    sub_agents=[campaign_ops_agent, lifecycle_ops_agent, content_ops_agent, raise_ops_agent],
)

# The texts whose hash is core in Vizzy's version: the root's prompt and its context.
STAMP_CORE_MODULES = (_core_system_instruction, _core_brand_context, _core_language, _core_business_profile, _core_brand_skills)

# Vizzy's version stamp (harness/turn_stamp.py): off unless the engine runs with
# VIZZY_STAMP_ENABLED=true. It never raises, so the engine always starts.
setup_stamp(root_agent, core_modules=STAMP_CORE_MODULES)
