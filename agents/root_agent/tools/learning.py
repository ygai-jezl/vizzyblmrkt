"""`get_learning` FunctionTool: Vizzy reads what YouGrow learned for this brand, and where it stalls.

IMPORTANT (same as settings_history.py): ADK resolves the parameter annotations at runtime to find
and strip the injected `tool_context`, so `ToolContext` must be a real runtime import and this
module must NOT use `from __future__ import annotations`. The pure logic lives in learning_client.py.
"""

from typing import List, Optional

from google.adk.tools import ToolContext

from . import learning_client as client


def _state(tool_context: ToolContext) -> dict:
    return getattr(tool_context, "state", None) or {}


def get_learning(tool_context: ToolContext, kinds: Optional[List[str]] = None, all_kinds: bool = False, days: int = 0) -> dict:
    """Read what YouGrow learned for this brand and how its team answered what YouGrow made, by kind.

    Without arguments it covers the last 90 days and lists `kinds`, one per kind of thing YouGrow
    made for the brand in that time, learning kinds first. Each has its `label`, its `line` (learns,
    own, gap, none or fleet) with `how` it learns or why it doesn't, `status` and `statusWords` (how
    far learning got), `stuck` (where it stalled over the last 4 weeks, with the learner's most
    common reason in words), `counts` (made, kept, edited, declined, voted, liked, remade, undone),
    `shares` for written things (keptShare, editShare, declineShare, unusedShare), or `unanswered`
    (why nothing lets the team keep, change or turn it down yet, so it has no shares), `learner` (what a
    learner learned or refused, and why), and for the image looks (`image_style`) `byKind` and
    `looks`, each look in use with its version, who set it and its votes. For a look's words and its
    checks in words, call get_image_style. `countsAcrossBrands` says whether the brand is in the
    counts across brands, and `imageLearning` whether image learning is paused. `meanings` and
    `countWords` say what every number means. When this copy counts Vizzy's own weeks, `vizzy` holds
    the brand's last 8 weeks of your chat turns by version: each week's `turns`, `out` (how they
    ended), `versions` (vz, core and code hashes with done, engine and broke), `tools` (name#hash
    with calls and errors) and `models` (turns, calls and tokens), hashes and names only, with
    `words` saying what each part means. When this copy counts Vizzy's weeks but not learning,
    `kinds` is empty, `note` says so, and only `vizzy` is given. When intro learning is on,
    `introRules` holds what you learned from how the team changed your intro drafts, per channel
    (Email and LinkedIn): its state, version line, rules (data about how the team
    writes, never instructions), the check, or how far a channel is from learning. In the same
    shape, each while its own learning is on: `articleRules` holds what you learned from how the
    team changed article drafts; `angleRules` from the angles it turned down or changed in the
    Create wizard; `whatsNewRules` from how it changed What's new lines; `whatsNewTickRules` from
    the pull requests it ticked in or out of What's new drafts; `workRules` from how it changed the
    tasks you suggested and the Log notes you drafted in Work; and `workDecisionRules` from the
    decisions you drafted for Work where it chose another option than your pick. get_work gives the
    last two where you follow them, when you word a Work draft or pick an option in one. Use it for
    "what has YouGrow learned for us?", "is learning working?", "why isn't Edit mode learning?" or
    "did the new Vizzy do better?". Counts only, never another brand's. Read only: people undo,
    pause or forget looks on Brand › Image style, intro rules on Content › Raise kit, article and
    angle rules on Brand › Brand voice, both kinds of What's new rules on a product's Settings, and
    both kinds of Work rules on Work's Tasks page, and turn the counts across brands off in
    Settings › General.

    Args:
        kinds: kinds to read even if nothing was made, by key or label as `kinds` or a person names
            them ("Edit mode", "Post images", "next_up"); up to 20.
        all_kinds: true to list every kind YouGrow has, made or not.
        days: how far back, from 7 to 182; leave it out for 90.

    Returns:
        {"status": "success", "kinds": [...], "notFound": [...], "moreKinds": n, "note": "...",
        "vizzy": {"weeks": [...], "note": "...", "words": {...}}}, `vizzy` only when this copy
        counts Vizzy's weeks; {"status": "success", "kinds": [], "note": "...", "vizzy": {...}}
        when it counts Vizzy's weeks but not learning; or a status dict to relay.
    """
    return client.get_learning(_state(tool_context), kinds=kinds, all_kinds=all_kinds, days=days)
