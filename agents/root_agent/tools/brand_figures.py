"""`get_brand_figures` FunctionTool: Vizzy reads what the brand can say from its own data (Work task 72).

IMPORTANT (same as next_up.py): ADK resolves the parameter annotations at runtime to find and
strip the injected `tool_context`, so `ToolContext` must be a real runtime import and this module
must NOT use `from __future__ import annotations`. The pure logic lives in brand_figures_client.py.
"""

from google.adk.tools import ToolContext

from . import brand_figures_client as client


def _state(tool_context: ToolContext) -> dict:
    return getattr(tool_context, "state", None) or {}


def get_brand_figures(tool_context: ToolContext) -> dict:
    """Read the brand's own figures: totals counted from what its connected product sends, never a person.

    Returns `products`, each with `approved` (figures an admin said yes to: `figure`, `sayItAs` is
    how to state it, whole, `mayBeUsed` false once it is too old, `statedIn` the articles that state
    it, `newerWaiting` a newer month that needs its own yes, and `noNewerYet` why there is none),
    `waitingForAnAdmin` (counted, not approved) and `notYet` (each with `why`, such as too few people), and a `url` to the tab where
    an admin decides. `counted` says how each was counted and `meanings` explains every number. Use
    it for "what can we say from our data?", "which of our numbers can we publish?" or before you
    put a number from the brand's product in something it will publish. Read only: you can't
    approve, change or withdraw a figure.
    """
    return client.get_brand_figures(_state(tool_context))
