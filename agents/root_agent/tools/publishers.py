"""`get_publishers` FunctionTool: Vizzy reads the publishers a brand watches and this month's numbers.

IMPORTANT (same as competitors.py): ADK resolves the parameter annotations at runtime to
find and strip the injected `tool_context`, so `ToolContext` must be a real runtime
import and this module must NOT use `from __future__ import annotations`. The pure logic
lives in publishers_client.py.
"""

from google.adk.tools import ToolContext

from . import publishers_client as client


def _state(tool_context: ToolContext) -> dict:
    return getattr(tool_context, "state", None) or {}


def get_publishers(tool_context: ToolContext) -> dict:
    """Read Brand › Who we watch › Publishers: the big independent sites in the brand's field it watches.

    Publishers are kept apart from competitors. For each one: its name and address, its status
    (and the problem when it needs a person), "learning" while it has less than 30 days of its own
    posts, this month's posts, how many are sorted by subject and how many of those are on the
    brand's subjects (notSortedYet waits to be sorted; say a share only of the sorted ones), its top
    subjects with how many posts each, and the link to its page. Counts and the brand's own subject
    names only, never a post's words. Read only: you can't start or stop watching a publisher.
    """
    return client.get_publishers(_state(tool_context))
