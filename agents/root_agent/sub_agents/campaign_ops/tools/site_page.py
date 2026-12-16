"""Idea page FunctionTools (VIZZY_SITES_ENABLED): thin ADK wrappers over site_page_client.

Like invite_wave.py, this module must NOT use `from __future__ import annotations`: ADK resolves
the parameter annotations at runtime to strip the injected `tool_context`. The pure logic lives in
site_page_client.py.
"""

from google.adk.tools import ToolContext

from ....callbacks.context_envelope import split_app_prefix
from .site_page_client import ERROR_WORDS, person_asked_to_replace, site_page_via_canvas


def _person_words(tool_context: ToolContext) -> str:
    """The operator's own words in the message that started this turn, without the app's prefix."""
    content = getattr(tool_context, "user_content", None)
    for part in getattr(content, "parts", None) or []:
        text = getattr(part, "text", None)
        if text:
            return split_app_prefix(text)[0]
    return ""


def plan_idea_page(campaign_id: str, tool_context: ToolContext, note: str = "") -> dict:
    """Show the plan for an idea's page: what each of its six blocks will say and where it comes
    from, and three looks to pick from. It saves nothing and charges nothing: the card it returns
    has Write the draft, which the operator presses. Use it first whenever they ask for a page and
    haven't named a look, and again when they say "Change the plan: ...".

    Args:
        campaign_id: The idea whose page this is. If empty, the idea the operator is looking at.
        note: The operator's own words about the page ("aim it at landlords", "leave out the FAQ"),
            shown on the plan and used when the draft is written.

    Returns:
        A status dict to relay, with the plan card the chat shows.
    """
    state = getattr(tool_context, "state", None) or {}
    return site_page_via_canvas(state, "plan", campaign_id, ask=note)


def write_idea_page(campaign_id: str, look: str, tool_context: ToolContext, note: str = "", replace: bool = False) -> dict:
    """Write an idea's page as its draft, in the look the operator picked, from the idea, the brand
    map, the brand voice and the brand's knowledge. It saves a draft only; it never publishes: the
    operator reads it, changes what they like and publishes it themselves. About 20 credits.

    Args:
        campaign_id: The idea whose page this is. If empty, the idea the operator is looking at.
        look: One of clean, bold, dark, paper, showcase or friendly: the look they picked from the plan.
        note: Their words about the page from the plan ("aim it at landlords"), if any.
        replace: True only when they pressed Replace the draft or said to replace the unpublished
            draft in their own message this turn; otherwise it is answered with needs_replace.

    Returns:
        A status dict to relay, with the drafted card. needs_replace means ask whether to replace
        the draft that isn't published.
    """
    if replace and not person_asked_to_replace(_person_words(tool_context)):
        return {"status": "needs_replace", "code": "replace_needed", "message": ERROR_WORDS["replace_needed"]}
    state = getattr(tool_context, "state", None) or {}
    return site_page_via_canvas(state, "write", campaign_id, look=look, ask=note, replace=replace)


def change_idea_page(campaign_id: str, tool_context: ToolContext, block: str = "", ask: str = "", look: str = "") -> dict:
    """Change one block's words on an idea's page draft as the operator asks (2 credits), or its look
    (free). The other blocks stay exactly as they were. It saves a draft change only; it never
    publishes, and never saves over words someone is typing.

    Args:
        campaign_id: The idea whose page this is. If empty, the idea the operator is looking at.
        block: hero, waitlist, count, proof, faq or footer, for a change to one block's words.
        ask: What should change in that block, in the operator's words.
        look: clean, bold, dark, paper, showcase or friendly, for a new look with no block.

    Returns:
        A status dict to relay, with the page's card.
    """
    state = getattr(tool_context, "state", None) or {}
    return site_page_via_canvas(state, "change", campaign_id, look=look, ask=ask, block=block)
