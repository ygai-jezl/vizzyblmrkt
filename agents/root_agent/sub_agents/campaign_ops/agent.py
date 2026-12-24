"""Campaign Ops Agent — Vizzy's email-operations specialist (ADK 2.x sub-agent).

It programs email campaigns natively in the platform; its current skill is
authoring multi-step EMAIL JOURNEYS on the Journey Canvas and saving them as
DRAFTS for human review. The root agent (Vizzy) delegates to it.

It exposes one tool, `build_email_journey`, which calls back into the Next.js app
(the canvas endpoint) to fill copy via the Creative Director, validate, and
persist a draft. It NEVER activates a journey — the operator activates from the
canvas. Saving a draft is low-impact, so no tool confirmation is needed (a future
activate capability is where ADK `require_confirmation` would belong).
"""

from __future__ import annotations

from google.adk.agents import LlmAgent

from .instruction_builder import build_campaign_ops_instruction
from .tools.build_journey import build_email_journey
from .tools.invite_wave import draft_invite_wave
from .tools.site_page import change_idea_page, plan_idea_page, write_idea_page
from ...callbacks.brand_skills import apply_brand_skills
from ...callbacks.context_envelope import apply_context_envelope, strip_context_envelope
from ...harness.turn_stamp import collect_inputs, note_model_call, stamp_model_response
from ...model_config import DEFAULT_MODEL
from ...tools.brand_skills import load_brand_skill, read_brand_skill_file
from ...tools.retrieve_knowledge import retrieve_knowledge

campaign_ops_agent = LlmAgent(
    name="campaign_ops_agent",
    model=DEFAULT_MODEL,
    description=(
        "Campaign Ops Agent: authors multi-step email journeys on the Journey "
        "Canvas and saves them as drafts for human review. Delegate here when the "
        "operator wants to build, set up, or design an email journey / sign-up "
        "sequence / welcome series / onboarding drip for a launch, to invite a "
        "launch's waitlist into their product (drafts an invite wave), or, when "
        "pages are on for the brand, to plan, write or change an idea's page."
    ),
    # Callable instruction: prepends the operator language directive each turn.
    instruction=build_campaign_ops_instruction,
    # This turn's [ctx:] envelope into state, and the app's prefix off every message
    # (callbacks/context_envelope.py): a turn can start here when this agent answered last.
    before_agent_callback=apply_context_envelope,
    # The brand's skills that are on (callbacks/brand_skills.py), then
    # Vizzy's version stamp on each finished model response (harness/turn_stamp.py).
    before_model_callback=[strip_context_envelope, apply_brand_skills, note_model_call],
    after_model_callback=stamp_model_response,
    after_tool_callback=collect_inputs,
    # retrieve_knowledge grounds copy on the launch's ingested docs/site/repos
    # before authoring; build_email_journey persists the draft. The idea page tools
    # (VIZZY_SITES_ENABLED) answer in plain words while pages are off for the brand.
    tools=[build_email_journey, draft_invite_wave, retrieve_knowledge, plan_idea_page, write_idea_page, change_idea_page, load_brand_skill, read_brand_skill_file],
)
