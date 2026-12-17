"""Dynamic instruction for the Campaign Ops sub-agent.

Prepends the operator language directive (the shared session `locale`, set by the
`[ctx:]` envelope's before agent callback) onto the static instruction so the
specialist's relayed text matches the operator's language, adds the idea page lines while the app
sends `sitePages` "1" (VIZZY_SITES_ENABLED and the brand's site_build), or the not included line on
"" (nothing while pages are switched off), and appends what the brand told Vizzy
about its business when the root has it cached (context/business_profile.py). Pure / ADK-free —
ReadonlyContext stays under TYPE_CHECKING — so it remains unit-testable without ADK.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from ...context.business_profile import profile_block_for
from ...context.language import language_directive
from .prompts.instruction import CAMPAIGN_OPS_INSTRUCTION, SITE_PAGES_INSTRUCTION, SITE_PAGES_NOT_INCLUDED_INSTRUCTION

if TYPE_CHECKING:
    from google.adk.agents.readonly_context import ReadonlyContext


def build_campaign_ops_instruction(ctx: "ReadonlyContext") -> str:
    """ADK invokes this each turn. Falls back to the base instruction for English."""
    state = getattr(ctx, "state", None) if ctx else None
    locale = state.get("locale") if state else None
    directive = language_directive(locale)
    instruction = f"{directive}\n\n{CAMPAIGN_OPS_INSTRUCTION}" if directive else CAMPAIGN_OPS_INSTRUCTION
    pages = state.get("sitePages") if state else None
    if pages == "1":
        instruction = f"{instruction}\n\n{SITE_PAGES_INSTRUCTION}"
    elif pages == "":
        instruction = f"{instruction}\n\n{SITE_PAGES_NOT_INCLUDED_INSTRUCTION}"
    profile = profile_block_for(state)
    return f"{instruction}\n\n{profile}" if profile else instruction
