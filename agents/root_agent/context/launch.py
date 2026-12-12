"""The launch in view: the id this turn's envelope named, when it is one Vizzy can use.

The app's chat route sends `campaignId` in the [ctx:{...}] envelope while a launch's page is open,
and callbacks/context_envelope.py writes it into session state. An envelope without one clears it,
so what state holds is this turn's launch, never one the person has left.

The id goes into the system instruction (context/brand_context.py) and into a tool's query
(tools/results_client.py), and the app's chat route takes any string up to 200 characters. So only
letters, digits, `_`, `:`, `.` and `-`, at most 120, count: every launch id the app makes fits
(src/lib/admin/campaignSettings.ts), and the app's results route checks the same pattern.

Pure: no ADK import, so it stays unit-testable without ADK installed.
"""

from __future__ import annotations

import re
from typing import Any

#: The session state key the envelope's launch id lands in.
CAMPAIGN_KEY = "campaignId"

LAUNCH_ID = re.compile(r"[A-Za-z0-9_:.-]{1,120}")


def launch_in_view(state: Any) -> str:
    """The launch in view's id, or "" when there is none or it isn't one Vizzy can use."""
    if state is None:
        return ""
    try:
        value = state.get(CAMPAIGN_KEY)
    except Exception:  # noqa: BLE001  a state that can't be read has no launch
        return ""
    # fullmatch, not match with `$`: `$` also matches before a final newline.
    return value if isinstance(value, str) and LAUNCH_ID.fullmatch(value) else ""
