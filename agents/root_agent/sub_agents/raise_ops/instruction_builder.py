"""Dynamic instruction for the Raise Ops sub-agent.

Prepends the operator language directive (the shared session `locale`, set by the `[ctx:]`
envelope's before agent callback) and notes the deck on screen (`raiseDocId`, while Vizzy can work on
decks). Adds What investors said only while the app sends `raiseReasons` "1" (RAISE_REASONS_ENABLED
on and the brand granted the Raise kit; "" clears it), and Investors that fit only while it sends
`raiseShortlist` "1" (RAISE_SHORTLIST_ENABLED, likewise), and Questions from investors only while it
sends `raiseRoomQuestions` "1" (ROOM_QUESTIONS_ENABLED, the Raise kit and room_chat), and Your data
room only while it sends `raiseRoom` "1" (RAISE_ROOM_VIZZY_ENABLED and the Raise kit), and Application
drafts only while it sends `raiseApplications` "1" (RAISE_APPLICATIONS_ENABLED and the Raise kit), with Cap table
figures in application drafts only while it sends `raiseCapTable` "1" too (RAISE_CAP_TABLE_ENABLED). Decks are in their own language,
with the Language section that says so, only while it sends `raiseDeckLanguages` "1" (RAISE_DECK_LANGUAGES_ENABLED); otherwise the
instruction says decks are in English, word for word as before. Pitch scripts only while it sends `raiseScripts` "1"
(RAISE_SCRIPTS_ENABLED). Find investors only while it sends `raiseFind` "1" (an admin, with a tool that finds
investors connected), and Investors on their own lists only while it sends `raiseLists` "1" (an admin, with
RAISE_BRIEF_ENABLED). Appends what the brand told Vizzy about its
business when the root has it cached (context/business_profile.py). Pure / ADK-free (ReadonlyContext stays under TYPE_CHECKING), so it's
unit-testable without ADK.
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING

from ...context.business_profile import profile_block_for
from ...context.language import language_directive
from .prompts.instruction import (
    RAISE_CAP_TABLE_APPLICATIONS_INSTRUCTION,
    RAISE_CAP_TABLE_INSTRUCTION,
    RAISE_FIND_INSTRUCTION,
    RAISE_FIRMS_INSTRUCTION,
    RAISE_LISTS_INSTRUCTION,
    RAISE_OPS_INSTRUCTION,
    RAISE_OPS_INSTRUCTION_DECK_LANGUAGES,
    RAISE_REASONS_INSTRUCTION,
    RAISE_ROOM_INSTRUCTION,
    RAISE_ROOM_QUESTIONS_INSTRUCTION,
    RAISE_SCRIPTS_INSTRUCTION,
    RAISE_SHORTLIST_INSTRUCTION,
    raise_applications_instruction,
)

if TYPE_CHECKING:
    from google.adk.agents.readonly_context import ReadonlyContext

_DECK_ID = re.compile(r"^rd_[a-z0-9]{12}$")


def deck_in_view(state: "dict | None") -> str:
    """The deck on screen, or "" (the envelope sends "" once the operator leaves a deck)."""
    value = (state or {}).get("raiseDocId")
    return value if isinstance(value, str) and _DECK_ID.match(value) else ""


def reasons_on(state: "dict | None") -> bool:
    """What investors said is on for this brand: the app sends "1", or "" once it isn't."""
    return (state or {}).get("raiseReasons") == "1"


def shortlist_on(state: "dict | None") -> bool:
    """Investors that fit is on for this brand: the app sends `raiseShortlist` "1", or "" once it isn't."""
    return (state or {}).get("raiseShortlist") == "1"


def room_questions_on(state: "dict | None") -> bool:
    """Ask the room's questions are on for this brand: the app sends `raiseRoomQuestions` "1", or "" once they aren't."""
    return (state or {}).get("raiseRoomQuestions") == "1"


def room_on(state: "dict | None") -> bool:
    """Vizzy and the data room are on for this brand: the app sends `raiseRoom` "1", or "" once they aren't."""
    return (state or {}).get("raiseRoom") == "1"


def applications_on(state: "dict | None") -> bool:
    """Application drafts are on for this brand: the app sends `raiseApplications` "1", or "" once they aren't."""
    return (state or {}).get("raiseApplications") == "1"


def cap_table_applications_on(state: "dict | None") -> bool:
    """The cap table in application drafts is on: the app sends `raiseCapTable` "1" with application drafts on, or "" once it isn't."""
    return applications_on(state) and (state or {}).get("raiseCapTable") == "1"


def deck_languages_on(state: "dict | None") -> bool:
    """Decks are in their own language: the app sends `raiseDeckLanguages` "1", or "" once they aren't."""
    return (state or {}).get("raiseDeckLanguages") == "1"


def scripts_on(state: "dict | None") -> bool:
    """Pitch scripts are on: the app sends `raiseScripts` "1", or "" once they aren't."""
    return (state or {}).get("raiseScripts") == "1"


def find_on(state: "dict | None") -> bool:
    """An admin with a tool that finds investors connected: the app sends `raiseFind` "1", or "" once not."""
    return (state or {}).get("raiseFind") == "1"


def firms_on(state: "dict | None") -> bool:
    """An admin can hear which firms added from a search have nobody on the board: `raiseFirms` "1", or "" once not."""
    return (state or {}).get("raiseFirms") == "1"


def lists_on(state: "dict | None") -> bool:
    """An admin can hear which of the brand's own investors fit what it is raising: `raiseLists` "1", or "" once not."""
    return (state or {}).get("raiseLists") == "1"


def build_raise_ops_instruction(ctx: "ReadonlyContext") -> str:
    """ADK invokes this each turn."""
    state = getattr(ctx, "state", None) if ctx else None
    locale = state.get("locale") if state else None
    parts = []
    directive = language_directive(locale)
    if directive:
        parts.append(directive)
    parts.append(RAISE_OPS_INSTRUCTION_DECK_LANGUAGES if deck_languages_on(state) else RAISE_OPS_INSTRUCTION)
    # Cap table figures stay in the chat, on every turn (its own block in prompts/instruction.py).
    parts.append(RAISE_CAP_TABLE_INSTRUCTION)
    if reasons_on(state):
        parts.append(RAISE_REASONS_INSTRUCTION)
    if shortlist_on(state):
        parts.append(RAISE_SHORTLIST_INSTRUCTION)
    if find_on(state):
        parts.append(RAISE_FIND_INSTRUCTION)
    if firms_on(state):
        parts.append(RAISE_FIRMS_INSTRUCTION)
    if lists_on(state):
        parts.append(RAISE_LISTS_INSTRUCTION)
    if room_questions_on(state):
        parts.append(RAISE_ROOM_QUESTIONS_INSTRUCTION)
    if room_on(state):
        parts.append(RAISE_ROOM_INSTRUCTION)
    if applications_on(state):
        parts.append(raise_applications_instruction(cap_table_applications_on(state)))
    # The one exception to Cap table figures, only while the cap table in application drafts is on.
    if cap_table_applications_on(state):
        parts.append(RAISE_CAP_TABLE_APPLICATIONS_INSTRUCTION)
    if scripts_on(state):
        parts.append(RAISE_SCRIPTS_INSTRUCTION)
    doc_id = deck_in_view(state)
    if doc_id:
        parts.append(
            "# This conversation\n"
            f"The operator is looking at deck {doc_id}. \"This deck\" and \"this slide\" mean that one: read it with get_raise_doc first."
        )
    profile = profile_block_for(state)
    if profile:
        parts.append(profile)
    return "\n\n".join(parts)
