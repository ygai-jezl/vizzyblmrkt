"""`get_look` FunctionTool: Vizzy reads the brand's look for pages and decks.

IMPORTANT (same as search.py): ADK resolves the parameter annotations at runtime to find and
strip the injected `tool_context`, so `ToolContext` must be a real runtime import and this module
must NOT use `from __future__ import annotations`. The pure logic lives in look_client.py.
"""

from google.adk.tools import ToolContext

from . import look_client as client


def _state(tool_context: ToolContext) -> dict:
    return getattr(tool_context, "state", None) or {}


def get_look(tool_context: ToolContext) -> dict:
    """Read the brand's look: the one style its pages, the waitlist on its own pages and new decks take.

    `look` is the look a person picked, with its `label`, its one `line` and `decks` (true when new
    decks start in it too); `look: null` means none is picked yet, so say `noLook` as it is.
    `looks` lists all six with their lines: Clean, Bold, Dark and Paper are deck looks too
    (`decks: true`), Showcase and Friendly are for pages only. Each look is drawn from `colour`
    (the brand's main colour and its name, or null when there is none and the looks use a blue) and
    `fonts`, and works out its own text, link and button colours so they read. `links` holds the
    CSS variables and design tokens a developer or an editor links, once a look is picked. Say the
    labels, not the keys. Read only: never say you changed the look; a person picks it on
    Brand › Look (`url`), and only an admin can (`canPick`).
    """
    return client.get_look(_state(tool_context))
