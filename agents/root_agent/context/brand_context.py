"""Dynamic system instruction builder.

Layers brand context (name, domain, industry) onto the base root prompt so the
agent doesn't ask for info we already have.

Reads `brandSettings` from session state when something puts it there, and falls back to the
base prompt when absent (nothing does today). What the brand told Vizzy about its business (its
name, the four answers and the facts an admin kept) reaches the root agent another way: the
`apply_business_profile` before-model callback (callbacks/business_profile.py) fetches it when the
envelope's `profileRev` changes, caches it in process (never in session state) and appends a
fenced block to each model call; the sub-agents' instruction builders append the same cached
block. The agent never reads Firestore.

ADK's ReadonlyContext is imported under TYPE_CHECKING so this module (and
`_format_brand_block`) stays importable without ADK installed.
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any, Dict

from ..prompts.system_instruction import ROOT_SYSTEM_INSTRUCTION
from .language import language_directive
from .launch import launch_in_view

if TYPE_CHECKING:
    from google.adk.agents.readonly_context import ReadonlyContext


def _format_brand_block(brand: Dict[str, Any]) -> str:
    if not brand or not brand.get("brandName"):
        return ""

    industries = brand.get("industries") or []
    competitors = (brand.get("confirmedCompetitors") or [])[:5]
    description = (brand.get("brandAnalysis") or {}).get("industryDescription")

    lines = ["## Current Brand Context", "You are assisting with the following brand:"]
    lines.append(f"- **Brand Name:** {brand['brandName']}")
    lines.append(f"- **Primary Domain:** {brand.get('primaryDomain') or 'Not configured'}")
    if industries:
        lines.append(f"- **Industry:** {', '.join(industries)}")
    if competitors:
        lines.append(f"- **Key Competitors:** {', '.join(competitors)}")
    if description:
        lines.append(f"- **Description:** {description}")
    lines.append("")
    lines.append(
        "Use this context to provide relevant, brand-specific responses. You do "
        "NOT need to ask for the brand name or domain — you already have it."
    )
    return "\n".join(lines)


PERSON_IN_VIEW_BLOCK = (
    "## The person in view\n"
    "That page is one person's. For anything about \"this person\" (what has happened, why "
    "they stalled, what they should get next, their fields such as plan, seats or status, or a "
    "change to suggest), delegate to the Lifecycle Ops specialist (`lifecycle_ops_agent`), which "
    "can read their situation and their fields. You are never told who they are: "
    "don't ask for a name or an email address, and don't repeat one the operator types."
)


DECK_IN_VIEW_BLOCK = (
    "## The deck in view\n"
    "That page is one deck on Content › Raise kit. For anything about \"this deck\" or \"this slide\" "
    "(a message such as \"On slide 4: lead with the weekly growth\", its speaker notes, its numbers or "
    "a slide to add, move or remove), delegate to the Raise Ops specialist (`raise_ops_agent`), not "
    "Content Ops: only Raise Ops can read and change decks."
)

# What investors said (RAISE_REASONS_ENABLED): only while the app sends `raiseReasons` "1" for the
# brand. Off, a pasted reply routes as it always has.
RAISE_REASONS_BLOCK = (
    "## What investors said\n"
    "When the operator pastes an investor's reply or their notes from a call, or asks about the FAQ "
    "of questions investors asked, delegate to the Raise Ops specialist (`raise_ops_agent`): it proposes "
    "their Stage, Pass reason and Last touch for the founder to confirm, and keeps the questions they asked."
)

# Investors that fit (RAISE_SHORTLIST_ENABLED): only while the app sends `raiseShortlist` "1" for the
# brand. Off, an ask for investors routes as it always has.
RAISE_SHORTLIST_BLOCK = (
    "## Investors that fit\n"
    "When the operator asks which investors to contact, for investors or funds that fit the brand, or "
    "for a shortlist of investors, delegate to the Raise Ops specialist (`raise_ops_agent`): it reads "
    "the firms already on their Investors board and shortlists the ones that fit. Don't point them to "
    "public investor directories while they have firms on the board."
)

# Find investors (ADR-0051): only while the app sends `raiseFind` "1", for an admin of a brand with a tool
# that finds investors connected. Off, an ask for new investors routes as it always has.
RAISE_FIND_BLOCK = (
    "## Find investors\n"
    "When the operator asks to find or search for new investors or funds, by stage, sector or place, "
    "delegate to the Raise Ops specialist (`raise_ops_agent`): it searches through a tool the brand "
    "connected and puts the firms they pick on a card for an admin to add. Never answer with investors "
    "from your own knowledge or a web search instead."
)

# The firms added from a search that have nobody on the board (RAISE_FOUND_FIRMS_ENABLED): only while the app
# sends `raiseFirms` "1", with a tool connected or not.
RAISE_FIRMS_BLOCK = (
    "## Firms that still need a person\n"
    "When the operator asks which firms they added from a search still need a person on the investor "
    "board, delegate to the Raise Ops specialist (`raise_ops_agent`): it can name them."
)

# The investors on the brand's own lists that fit what it is raising (RAISE_BRIEF_ENABLED): only while the
# app sends `raiseLists` "1", with a tool connected or not.
RAISE_LISTS_BLOCK = (
    "## Investors on their own lists\n"
    "When the operator asks which of the investors they already have fit or match what they're raising, "
    "delegate to the Raise Ops specialist (`raise_ops_agent`): it reads what their lists say about each one."
)

# Questions from investors (ROOM_QUESTIONS_ENABLED): only while the app sends `raiseRoomQuestions` "1" for
# the brand. Off, an ask about investors' questions routes as it always has.
RAISE_ROOM_QUESTIONS_BLOCK = (
    "## Questions from investors\n"
    "When the operator asks what investors asked on their room pages (Ask the room), about one investor's "
    "questions, or for a draft answer to one, delegate to the Raise Ops specialist (`raise_ops_agent`): it "
    "reads them and drafts FAQ answers a person accepts."
)

# Your data room (RAISE_ROOM_VIZZY_ENABLED): only while the app sends `raiseRoom` "1" for the brand. Off,
# an ask about the data room routes as it always has.
RAISE_ROOM_BLOCK = (
    "## Your data room\n"
    "When the operator asks what's missing from their data room, about its items or gaps, or to mark an "
    "item as not yet or not needed, delegate to the Raise Ops specialist (`raise_ops_agent`): it reads the "
    "room without its links and suggests changes a person confirms on the Room tab."
)

# Application drafts (RAISE_APPLICATIONS_ENABLED): only while the app sends `raiseApplications` "1" for
# the brand. Off, the root never sends these questions to Raise Ops.
RAISE_APPLICATIONS_BLOCK = (
    "## Application drafts\n"
    "When the operator asks to answer an application's questions (an accelerator, a grant, a programme), "
    "about their applications from any page (\"which of my applications still have questions without answers?\"), "
    "or about one application (the Applications tab on Content › Raise kit, or one application's page, "
    "Content › Raise kit › Application), delegate to the Raise Ops specialist (`raise_ops_agent`): it drafts "
    "answers from their deck for them to check and copy. YouGrow never submits one."
)

# Idea pages (VIZZY_SITES_ENABLED): only while the app sends `sitePages` "1" for the brand. Off, an ask
# for a page routes as it always has.
SITE_PAGES_BLOCK = (
    "## Idea pages\n"
    "When the operator asks for a page for an idea (\"Write a page for Rare plant box\"), presses Write the "
    "draft or Replace the draft on a page plan, says \"Change the plan: ...\", or asks to change a block or "
    "the look of an idea's page, delegate to the Campaign Ops specialist (`campaign_ops_agent`): it plans "
    "the page first, writes it as a draft in the look they pick, and changes one block or the look. Nobody "
    "but a person publishes a page."
)

_DECK_ID = re.compile(r"^rd_[a-z0-9]{12}$")


def build_dynamic_instruction(ctx: "ReadonlyContext") -> str:
    """Callable instruction. ADK invokes this each turn to build the system prompt."""
    state = getattr(ctx, "state", None) if ctx else None
    brand_settings = (state.get("brandSettings") if state else None) or None
    # Operator content language, forwarded by the chat proxy in the [ctx:] envelope
    # (absent/"en" ⇒ no directive, so the English path is unchanged).
    locale = state.get("locale") if state else None

    base = ROOT_SYSTEM_INSTRUCTION
    brand_block = _format_brand_block(brand_settings) if brand_settings else ""
    instruction = f"{brand_block}\n\n{base}" if brand_block else base

    directive = language_directive(locale)
    if directive:
        # Prepend so the language constraint is the first thing the model reads.
        instruction = f"{directive}\n\n{instruction}"

    # The admin page the operator is chatting from (the Ask Vizzy panel sends its
    # breadcrumb in the [ctx:] envelope, e.g. "Launches › Beta › Signups"). Appended
    # so "this launch" / "here" resolve to what is on screen. The breadcrumb names a
    # launch, never its id, so the launch in view's id comes with it (context/launch.py).
    page_block = _format_page_block(state.get("page") if state else None, launch_in_view(state))
    if page_block:
        instruction = f"{instruction}\n\n{page_block}"
    # One person's page (the app sends `personId` only while their situation or fields can be read).
    if state and state.get("personId"):
        instruction = f"{instruction}\n\n{PERSON_IN_VIEW_BLOCK}"
    # One deck's page (the app sends `raiseDocId` only while Vizzy can work on decks; "" once they leave).
    deck = state.get("raiseDocId") if state else None
    if isinstance(deck, str) and _DECK_ID.match(deck):
        instruction = f"{instruction}\n\n{DECK_IN_VIEW_BLOCK}"
    if state and state.get("raiseReasons") == "1":
        instruction = f"{instruction}\n\n{RAISE_REASONS_BLOCK}"
    if state and state.get("raiseShortlist") == "1":
        instruction = f"{instruction}\n\n{RAISE_SHORTLIST_BLOCK}"
    if state and state.get("raiseFind") == "1":
        instruction = f"{instruction}\n\n{RAISE_FIND_BLOCK}"
    if state and state.get("raiseFirms") == "1":
        instruction = f"{instruction}\n\n{RAISE_FIRMS_BLOCK}"
    if state and state.get("raiseLists") == "1":
        instruction = f"{instruction}\n\n{RAISE_LISTS_BLOCK}"
    if state and state.get("raiseRoomQuestions") == "1":
        instruction = f"{instruction}\n\n{RAISE_ROOM_QUESTIONS_BLOCK}"
    if state and state.get("raiseRoom") == "1":
        instruction = f"{instruction}\n\n{RAISE_ROOM_BLOCK}"
    if state and state.get("raiseApplications") == "1":
        instruction = f"{instruction}\n\n{RAISE_APPLICATIONS_BLOCK}"
    if state and state.get("sitePages") == "1":
        instruction = f"{instruction}\n\n{SITE_PAGES_BLOCK}"
    return instruction


def _format_page_block(page: Any, launch: str = "") -> str:
    """The admin page in view and the launch in view's id, or "" when there is neither.

    `launch` is launch_in_view's answer: an id already checked as safe to put here, or "".
    """
    page = " ".join(page.split())[:160] if isinstance(page, str) else ""
    lines = []
    if page:
        lines.append(
            f"They are looking at this page of the YouGrow admin: {page}. "
            'When they say "this" or "here", assume they mean what is on that page.'
        )
    if launch:
        lines.append(f"The launch on this page has the id `{launch}`. Use that id when a tool asks for this launch.")
    if not lines:
        return ""
    return "## Where the admin is\n" + "\n".join(lines)
