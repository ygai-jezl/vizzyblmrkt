"""`load_brand_skill` and `read_brand_skill_file` FunctionTools: how the brand's team does a job.

IMPORTANT (same as brand_map.py): ADK resolves the parameter annotations at runtime to
find and strip the injected `tool_context`, so `ToolContext` must be a real runtime
import and this module must NOT use `from __future__ import annotations`. The pure logic
lives in brand_skills_client.py.
"""

from google.adk.tools import ToolContext

from . import brand_skills_client as client


def _state(tool_context: ToolContext) -> dict:
    return getattr(tool_context, "state", None) or {}


def load_brand_skill(skill: str, tool_context: ToolContext) -> dict:
    """Read one of the brand's own skills: its team's instructions for a kind of job.

    Call it before you do a job that clearly fits the "use when" of a skill listed in your
    instructions. Don't call it when no skills are listed. At most two different skills in one reply.

    Args:
        skill: The skill's name as listed (or its id, when two share a name).

    Returns:
        `instructions` to follow, `files` you can open with read_brand_skill_file, `scripts` that
        came with it and never run here, and `how` to weigh it. Or an error to act on.
    """
    return client.load_skill(_state(tool_context), skill, str(getattr(tool_context, "invocation_id", "")))


def read_brand_skill_file(skill: str, path: str, tool_context: ToolContext, start: int = 0) -> dict:
    """Read one text file that came with a brand skill, when its instructions point to it.

    Args:
        skill: The skill's name or id, as you loaded it.
        path: The file's path, exactly as `files` gives it.
        start: Where to read on from: the `next` of the last piece. 0 for the beginning.

    Returns:
        The file's `text`, with `next` when there is more. Or an error to act on.
    """
    return client.read_file(_state(tool_context), skill, path, start)
