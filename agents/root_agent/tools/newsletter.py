"""`get_newsletter` FunctionTool: Vizzy reads the brand's one newsletter (Work task 57).

IMPORTANT (same as next_up.py): ADK resolves the parameter annotations at runtime to find and
strip the injected `tool_context`, so `ToolContext` must be a real runtime import and this module
must NOT use `from __future__ import annotations`. The pure logic lives in newsletter_client.py.
"""

from google.adk.tools import ToolContext

from . import newsletter_client as client


def _state(tool_context: ToolContext) -> dict:
    return getattr(tool_context, "state", None) or {}


def get_newsletter(tool_context: ToolContext) -> dict:
    """Read the brand's one newsletter: who gets it, what goes in each issue, and this week's issue.

    Returns `newsletter` (its name and the links to its Settings and This week), or null with a
    `note` when the brand has none yet. `whoGetsIt.lists` are the launch lists it sends to, each
    with `listPeople`; `newsletterReach` is the most people an issue can go to; `counted` says
    whether Mailchimp gave the counts. `notTicked` lists the brand's other lists. `sections` are in
    issue order, `whatsNew` names the products it takes What's new from and the heading, and
    `thisWeek` says whether this week's issue is written and how its send stands. `meanings`
    explains every number. Use it for "who gets our newsletter?", "what's in this week's issue?"
    or "did the newsletter go out?". Read only: people write, send and schedule issues on This
    week, and change who gets it in the newsletter's Settings.
    """
    return client.get_newsletter(_state(tool_context))
