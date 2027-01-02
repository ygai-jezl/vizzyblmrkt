"""Raise Ops Agent: Vizzy's specialist for raising money.

It drafts DECKS for investors and PACKS for lenders, and changes them slide by slide, saving each
change as a new DRAFT version. The root agent (Vizzy) delegates to it for pitch decks, lender packs,
a deck's speaker notes (its talk track) or changing one slide.

Its tools call back into the Next.js app with the signed capability token: read the brand's decks
and save drafts through the canvas endpoint. Sending or sharing a deck stays human only, so no tool
confirmation is needed here.
"""

from __future__ import annotations

from google.adk.agents import LlmAgent

from .instruction_builder import build_raise_ops_instruction
from .tools.raise_tools import (
    add_raise_faq_questions,
    answer_raise_application,
    answer_raise_faq,
    copy_raise_doc_for_fund,
    draft_raise_doc,
    draft_raise_update,
    find_investors,
    fund_read,
    get_raise_application,
    get_raise_doc,
    get_raise_evidence,
    get_raise_faq,
    get_raise_room,
    get_raise_update,
    get_room_questions,
    investor_fields_propose,
    investor_fields_read,
    investor_fit_read,
    revise_raise_doc,
    revise_raise_update,
    room_propose,
    shortlist_propose,
)
from ...callbacks.brand_skills import apply_brand_skills
from ...callbacks.context_envelope import apply_context_envelope, strip_context_envelope
from ...harness.turn_stamp import collect_inputs, note_model_call, stamp_model_response
from ...model_config import DEFAULT_MODEL
from ...tools.brand_skills import load_brand_skill, read_brand_skill_file

raise_ops_agent = LlmAgent(
    name="raise_ops_agent",
    model=DEFAULT_MODEL,
    description=(
        "Raise Ops Agent: drafts and revises decks for investors and packs for lenders from what "
        "YouGrow knows about the brand, slide by slide, saving drafts only. Delegate here for pitch "
        "decks, lender packs, a deck's speaker notes, changing one slide, what the brand can "
        "show investors or lenders, a monthly investor update (drafted, never sent), a deck for one "
        "fund, a deck's look, a data room's gaps or answers to an application's questions."
    ),
    instruction=build_raise_ops_instruction,
    # This turn's [ctx:] envelope into state, and the app's prefix off every message
    # (callbacks/context_envelope.py): a turn can start here when this agent answered last.
    before_agent_callback=apply_context_envelope,
    # The brand's skills that are on (callbacks/brand_skills.py), then
    # Vizzy's version stamp on each finished model response (harness/turn_stamp.py).
    before_model_callback=[strip_context_envelope, apply_brand_skills, note_model_call],
    after_model_callback=stamp_model_response,
    after_tool_callback=collect_inputs,
    tools=[
        draft_raise_doc,
        get_raise_doc,
        get_raise_evidence,
        revise_raise_doc,
        draft_raise_update,
        get_raise_update,
        revise_raise_update,
        # What investors said (RAISE_REASONS_ENABLED): a deck per fund, the FAQ, and a pasted reply as
        # field suggestions the founder confirms. The field and fund reads answer "not switched on"
        # unless the app sends raiseReasons "1" for the brand (raise_tools.py).
        copy_raise_doc_for_fund,
        get_raise_faq,
        add_raise_faq_questions,
        answer_raise_faq,
        investor_fields_read,
        investor_fields_propose,
        fund_read,
        # Investors that fit (RAISE_SHORTLIST_ENABLED): the board's firms and a shortlist list, firms
        # only. Both answer "not switched on" unless the app sends raiseShortlist "1" (raise_tools.py).
        investor_fit_read,
        shortlist_propose,
        # Find investors (ADR-0051): new firms through a tool the brand connected, and a card of the ones
        # picked for an admin to add. Answers "not on" unless the app sends raiseFind "1", or raiseLists "1"
        # when it is asked for the brand's own investors that fit (RAISE_BRIEF_ENABLED).
        find_investors,
        # Questions from investors (ROOM_QUESTIONS_ENABLED): what they asked Ask the room. Answers "not
        # switched on" unless the app sends raiseRoomQuestions "1"; drafting goes through answer_raise_faq.
        get_room_questions,
        # Your data room (RAISE_ROOM_VIZZY_ENABLED): read the room without its links, and suggest one
        # item's status and note for an admin to confirm on the Room tab. Both answer "not switched on"
        # unless the app sends raiseRoom "1".
        get_raise_room,
        room_propose,
        # Application drafts (RAISE_APPLICATIONS_ENABLED): read an application's questions and save answers
        # for the team to check and copy into the form. Both answer "not switched on" unless the app sends
        # raiseApplications "1".
        get_raise_application,
        answer_raise_application,
        # How the brand's own team does a job (BRAND_SKILLS_ENABLED), read only.
        load_brand_skill,
        read_brand_skill_file,
    ],
)
