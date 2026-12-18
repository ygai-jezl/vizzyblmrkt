"""Dynamic instruction for the Lifecycle Ops sub-agent.

Prepends the operator language directive (the shared session `locale`, set by the
`[ctx:]` envelope's before agent callback) onto the static instruction, notes the
journey page the operator is chatting from, if any, and adds the Email style rule
when the brand has a style saved (`emailStyleConfigured`, written by every
get_lifecycle_context read). Where journey styles are on (`journeyStyleEnabled`,
written by the same reads and by the journey style tools), it adds the rule for one
journey's own look and points the Email style rule at it. Where journeys can continue
from one another (`journeyLinksEnabled`, written by the same reads), it adds how to
build one that does; likewise how to branch on a date fact (`dateFactsEnabled`) and how
to build a journey that starts when a date passes (`dateStartEnabled`), and how to use the
What's new block (`whatsNewBlockEnabled`). Where one person's
situation can be read (`personBriefEnabled`, written by the same reads, or a `personId` in the
session: the app only names the person in view while it can), it adds how to read them and
the rules for it; and where a plan can be drafted for that person (`personPlansEnabled`,
written by the same reads and by each brief), how to write one. Where that person's own fields
can be read (a `personId` in the session, or `personFieldsEnabled` from a fields read, unless a
read said they are off), how to read and suggest them; and once a company read worked
(`companyFieldsEnabled`), how to read the brand's companies. Last, what the brand told Vizzy about its
business when the root has it cached (context/business_profile.py). Pure / ADK-free — ReadonlyContext stays under TYPE_CHECKING — so
it remains unit-testable without ADK.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from ...context.business_profile import profile_block_for
from ...context.language import language_directive
from .prompts.instruction import (
    DATE_FACTS_ADDENDUM,
    DATE_START_ADDENDUM,
    EMAIL_STYLE_ADDENDUM,
    EMAIL_STYLE_BRAND_LOOK,
    EMAIL_STYLE_JOURNEY_LOOK,
    JOURNEY_LINKS_ADDENDUM,
    JOURNEY_STYLE_ADDENDUM,
    LIFECYCLE_OPS_INSTRUCTION,
    COMPANY_FIELDS_ADDENDUM,
    PERSON_BRIEF_ADDENDUM,
    PERSON_FIELDS_ADDENDUM,
    PERSON_PLANS_ADDENDUM,
    WHATS_NEW_BLOCK_ADDENDUM,
)

if TYPE_CHECKING:
    from google.adk.agents.readonly_context import ReadonlyContext

# A launch's welcome journey on the lifecycle engine (waitlistJourneyId in the app).
_LAUNCH_JOURNEY_PREFIX = "lcjw_"


def build_lifecycle_ops_instruction(ctx: "ReadonlyContext") -> str:
    """ADK invokes this each turn."""
    state = getattr(ctx, "state", None) if ctx else None
    locale = state.get("locale") if state else None
    parts = []
    directive = language_directive(locale)
    if directive:
        parts.append(directive)
    parts.append(LIFECYCLE_OPS_INSTRUCTION)
    journey_id = state.get("journeyId") if state else None
    if journey_id and str(journey_id).startswith(_LAUNCH_JOURNEY_PREFIX):
        # Its emails and steps are edited on its page (get_lifecycle_journey 404s for it):
        # from chat, only its look.
        parts.append(
            "# This conversation\n"
            f"The operator is on the page of journey {journey_id}, a waitlist's welcome journey. "
            "They edit its emails and steps on that page: get_lifecycle_journey and "
            "save_lifecycle_graph can't open a waitlist's journey, so don't call them for it. For "
            'its look ("give this journey a navy header"), use get_journey_email_style and '
            "set_journey_email_style, which use this journey when journey_id is empty."
        )
    elif journey_id:
        parts.append(
            "# This conversation\n"
            f"The operator is on the page of journey {journey_id} (connected product "
            f"{state.get('connectionId') or 'unknown'}). Requests to change \"this journey\" "
            "mean that one: read it with get_lifecycle_journey before editing."
        )
    if state and state.get("journeyLinksEnabled"):
        parts.append(JOURNEY_LINKS_ADDENDUM)
    if state and state.get("dateFactsEnabled"):
        parts.append(DATE_FACTS_ADDENDUM)
    if state and state.get("dateStartEnabled"):
        parts.append(DATE_START_ADDENDUM)
    if state and state.get("whatsNewBlockEnabled"):
        parts.append(WHATS_NEW_BLOCK_ADDENDUM)
    journey_styles = bool(state and state.get("journeyStyleEnabled"))
    if state and state.get("emailStyleConfigured"):
        parts.append(
            EMAIL_STYLE_ADDENDUM.replace(EMAIL_STYLE_BRAND_LOOK, EMAIL_STYLE_JOURNEY_LOOK)
            if journey_styles
            else EMAIL_STYLE_ADDENDUM
        )
    if journey_styles:
        parts.append(JOURNEY_STYLE_ADDENDUM)
    # One person: the app only names a person in view while their situation can be read.
    person_id = state.get("personId") if state else None
    if person_id or (state and state.get("personBriefEnabled")):
        parts.append(PERSON_BRIEF_ADDENDUM)
    if state and state.get("personPlansEnabled"):
        parts.append(PERSON_PLANS_ADDENDUM)
    # Their fields: on a person's page (the app names one while their fields can be read) or after
    # a fields read worked, unless a read said fields are switched off.
    fields_state = state.get("personFieldsEnabled") if state else None
    fields_rules = fields_state is not False and bool(person_id or fields_state)
    if fields_rules:
        parts.append(PERSON_FIELDS_ADDENDUM)
    # The brand's companies: after a company read worked, until one says they are switched off.
    if state and state.get("companyFieldsEnabled"):
        parts.append(COMPANY_FIELDS_ADDENDUM)
    if person_id:
        reads = "read them with get_person_brief (leave product_user_id empty)"
        if fields_rules:
            reads += " and, for their fields, person_fields_read (leave person_id empty)"
        either = " If one says it is unavailable, answer from the other." if fields_rules else ""
        parts.append(
            "# The person in view\n"
            "The operator is on one person's page. \"This person\", \"they\" and \"them\" mean "
            f"that person: {reads} before you answer.{either}"
        )
    profile = profile_block_for(state)
    if profile:
        parts.append(profile)
    return "\n\n".join(parts)
