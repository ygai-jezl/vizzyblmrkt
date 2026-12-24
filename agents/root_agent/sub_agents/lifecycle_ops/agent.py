"""Lifecycle Ops Agent — Vizzy's specialist for connected-product lifecycle journeys.

It builds and edits LIFECYCLE JOURNEYS (e.g. a post-signup onboarding sequence that
splits on each user's progress) and saves them as DRAFTS for human review. The
root agent (Vizzy) delegates to it for anything about a client's own product users,
onboarding or lifecycle email.

Its tools call back into the Next.js app with the signed capability token: read
the account's products/catalogs (aggregates only — never people), read a journey's
draft, and save drafts through the canvas endpoint, including a journey's own look
(its draft's Email style, with the root's tools for it). Where it is switched on, it
can also read ONE person's situation — the person whose page the operator is on —
with no name, address or product id in it, and that person's own fields of the
safe types, suggesting changes that someone on the team confirms. Where the investor and funding
board is switched on, it reads that board as counts only (by stage and reason, never a name). Where What's new is
switched on, it reads a product's What's new draft and drafts one from its merged pull requests;
a person approves it.
Publishing, delivery mode and AI-line approvals stay human-only, so no tool confirmation is needed here.
"""

from __future__ import annotations

from google.adk.agents import LlmAgent

from .instruction_builder import build_lifecycle_ops_instruction
from .tools.lifecycle_tools import (
    companies_filter,
    company_fields_list,
    company_read,
    draft_lifecycle_journey,
    get_lifecycle_context,
    get_lifecycle_journey,
    get_person_brief,
    get_repo_analysis,
    learn_product_from_repo,
    people_fields_list,
    person_fields_propose,
    person_fields_read,
    save_lifecycle_graph,
    save_person_plan,
)
from .tools.raise_pipeline import get_raise_pipeline
from .tools.whats_new import draft_whats_new, get_whats_new
from ...callbacks.brand_skills import apply_brand_skills
from ...callbacks.context_envelope import apply_context_envelope, strip_context_envelope
from ...harness.turn_stamp import collect_inputs, note_model_call, stamp_model_response
from ...model_config import DEFAULT_MODEL
from ...tools.brand_skills import load_brand_skill, read_brand_skill_file
from ...tools.journey_style import get_journey_email_style, set_journey_email_style

lifecycle_ops_agent = LlmAgent(
    name="lifecycle_ops_agent",
    model=DEFAULT_MODEL,
    description=(
        "Lifecycle Ops Agent: builds and edits lifecycle journeys for a client's "
        "CONNECTED PRODUCT users (post-signup onboarding sequences that nudge people "
        "who haven't finished onboarding and educate people who have) and saves them "
        "as drafts for human review. Delegate here for anything about product users, "
        "onboarding progress, lifecycle email or a journey page under Lifecycle, and for "
        "anything about one person's fields (their plan, seats, status and the like), "
        "including suggesting changes for the team to confirm, for reading the brand's "
        "companies' fields (one company, or the companies that match, such as which firms "
        "invest at Seed in Fintech), and for counts on the "
        "brand's investor or funding board (by stage, why people passed, how many are overdue), "
        "and for a product's What's new: the newsletter section drafted from its merged pull requests."
    ),
    instruction=build_lifecycle_ops_instruction,
    # This turn's [ctx:] envelope into state, and the app's prefix off every message
    # (callbacks/context_envelope.py): a turn can start here when this agent answered last.
    before_agent_callback=apply_context_envelope,
    # The brand's skills that are on (callbacks/brand_skills.py), then
    # Vizzy's version stamp on each finished model response (harness/turn_stamp.py).
    before_model_callback=[strip_context_envelope, apply_brand_skills, note_model_call],
    after_model_callback=stamp_model_response,
    after_tool_callback=collect_inputs,
    tools=[
        get_lifecycle_context,
        draft_lifecycle_journey,
        get_lifecycle_journey,
        save_lifecycle_graph,
        learn_product_from_repo,
        get_repo_analysis,
        # One person's situation, without their identity (the page in view), and a draft
        # plan for them that staff approve.
        get_person_brief,
        save_person_plan,
        # The brand's own fields on a person, of the types Vizzy may read, and suggested
        # changes the team confirms (with or without lifecycle).
        people_fields_list,
        person_fields_read,
        person_fields_propose,
        # The brand's companies: one by name or web address, or those whose fields match, by the
        # same field rules as People. Read only, never a person.
        company_fields_list,
        company_read,
        companies_filter,
        # The brand's investor or funding board on People, as counts by stage and reason: never a
        # name, read only.
        get_raise_pipeline,
        # A product's What's new (NEWSLETTER_WHATS_NEW_ENABLED): read its latest draft, and draft
        # one from its merged pull requests for a person to approve on the Weekly page.
        get_whats_new,
        draft_whats_new,
        # One journey's own look (header and button colours), in its draft.
        get_journey_email_style,
        set_journey_email_style,
        # How the brand's own team does a job (BRAND_SKILLS_ENABLED), read only.
        load_brand_skill,
        read_brand_skill_file,
    ],
)
