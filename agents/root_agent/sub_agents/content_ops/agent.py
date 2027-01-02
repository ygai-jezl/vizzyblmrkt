"""Content Ops Agent — Vizzy's specialist for content programmes (nav v2 phase 4).

It drafts CONTENT PLANS (a hub with promo and spoke posts, or an email sequence)
in a brand's programmes and rewrites pieces on request, saving DRAFTS only. The
root agent (Vizzy) delegates to it for posts, newsletters and content plans.

Its tools call back into the Next.js app with the signed capability token: read
the brand's programmes (brand content only, never people) and save drafts through
the canvas endpoint. Approving, scheduling and publishing stay human-only, so no
tool confirmation is needed here.
"""

from __future__ import annotations

from google.adk.agents import LlmAgent

from .instruction_builder import build_content_ops_instruction
from .tools.content_tools import (
    change_carousel,
    draft_carousel,
    draft_content_plan,
    get_content_context,
    get_content_plan,
    rewrite_content_nodes,
)
from ...callbacks.brand_skills import apply_brand_skills
from ...callbacks.context_envelope import apply_context_envelope, strip_context_envelope
from ...harness.turn_stamp import collect_inputs, note_model_call, stamp_model_response
from ...model_config import DEFAULT_MODEL
from ...tools.brand_skills import load_brand_skill, read_brand_skill_file

content_ops_agent = LlmAgent(
    name="content_ops_agent",
    model=DEFAULT_MODEL,
    description=(
        "Content Ops Agent: drafts content plans in the brand's content programmes — "
        "a newsletter or blog hub with social posts, or an email sequence — and rewrites "
        "pieces on request, and makes the carousel of a LinkedIn post or changes its slides, "
        "saving drafts for human review. Delegate here for planning posts, newsletters or a "
        "programme's content, and for LinkedIn carousels."
        " It also drafts a press release, and changes one."
    ),
    instruction=build_content_ops_instruction,
    # This turn's [ctx:] envelope into state, and the app's prefix off every message
    # (callbacks/context_envelope.py): a turn can start here when this agent answered last.
    before_agent_callback=apply_context_envelope,
    # The brand's skills that are on (callbacks/brand_skills.py), then
    # Vizzy's version stamp on each finished model response (harness/turn_stamp.py).
    before_model_callback=[strip_context_envelope, apply_brand_skills, note_model_call],
    after_model_callback=stamp_model_response,
    after_tool_callback=collect_inputs,
    tools=[get_content_context, draft_content_plan, get_content_plan, rewrite_content_nodes, draft_carousel, change_carousel, load_brand_skill, read_brand_skill_file],
)
