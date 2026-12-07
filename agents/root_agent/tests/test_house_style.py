"""House style in Vizzy's replies: no dashes as punctuation, in every reply, whatever the topic.

The app's house style is src/lib/content/writingRules.ts (NO_DASHES): no em dash or en dash to
join, break or end a sentence, and no spaced hyphen in their place. Nothing rewrites Vizzy's chat
replies afterwards, so its instructions say it: in the root's operating principles, and in each
specialist's rules, as a specialist answers the operator itself once the root hands over. A lists
reply broke it ("in Review", an em dash, "nothing moves"), so the rule names no topic.
"""

from __future__ import annotations

import inspect
import re

import pytest

from root_agent_pkg.prompts.system_instruction import ROOT_SYSTEM_INSTRUCTION
from root_agent_pkg.sub_agents.campaign_ops.prompts.instruction import CAMPAIGN_OPS_INSTRUCTION
from root_agent_pkg.sub_agents.content_ops.prompts.instruction import CONTENT_OPS_INSTRUCTION
from root_agent_pkg.sub_agents.lifecycle_ops.prompts.instruction import LIFECYCLE_OPS_INSTRUCTION
from root_agent_pkg.sub_agents.raise_ops.prompts.instruction import RAISE_OPS_INSTRUCTION

# Built from code points, so no literal dash sits in the source (as test_raise_ops_instruction.py).
EM, EN = chr(0x2014), chr(0x2013)

SPECIALISTS = {
    "campaign_ops": CAMPAIGN_OPS_INSTRUCTION,
    "content_ops": CONTENT_OPS_INSTRUCTION,
    "lifecycle_ops": LIFECYCLE_OPS_INSTRUCTION,
    "raise_ops": RAISE_OPS_INSTRUCTION,
}


def _section(text: str, heading: str) -> str:
    """One `# Heading` section of an instruction, up to the next heading."""
    assert f"\n{heading}\n" in text, heading
    return text.split(f"\n{heading}\n", 1)[1].split("\n# ", 1)[0]


def _rule(text: str) -> str:
    """The no-dashes bullet: from its bold name to the end of its line."""
    found = re.search(r"^- \*\*No dashes, in any reply\.\*\*[^\n]*$", text, re.M)
    assert found, "no **No dashes, in any reply.** rule"
    return found.group(0)


def test_the_root_says_no_dashes_in_any_reply_among_its_operating_principles():
    rule = _rule(_section(ROOT_SYSTEM_INSTRUCTION, "# Operating principles"))
    assert "never use an em dash or an en dash to join, break or end a sentence" in rule
    assert "never a hyphen with a space on each side in their place" in rule
    assert "Use a full stop, a comma, a colon or brackets instead" in rule
    # Every reply, not one topic's.
    assert "everything you write, whatever the topic" in rule
    assert 'write "in Review. Nothing moves", never the two joined by a dash' in rule
    assert "A hyphen inside a word (follow-up) or a range (2024-2026) is fine." in rule
    assert "Quote someone's own words as they wrote them." in rule


def test_the_root_writes_no_dashes_itself():
    # Vizzy copies its instruction's own style, so the instruction keeps the rule it gives.
    assert EM not in ROOT_SYSTEM_INSTRUCTION
    assert EN not in ROOT_SYSTEM_INSTRUCTION
    assert re.search(r"\S - \S", ROOT_SYSTEM_INSTRUCTION) is None


def test_each_specialist_carries_the_same_rule_for_its_own_replies():
    root_rule = _rule(ROOT_SYSTEM_INSTRUCTION)
    for name, text in SPECIALISTS.items():
        assert _rule(text) == root_rule, name


# A dash as punctuation: an em or en dash, or a hyphen with a space each side between words. A
# sum ("N*24 - 8") isn't punctuation, so a digit or * beside the hyphen is left alone.
_SPACED_HYPHEN = re.compile(r"[^\s\d*] - [^\s\d]")


def _dashes(text: str) -> list[str]:
    return [line.strip() for line in text.splitlines() if EM in line or EN in line or _SPACED_HYPHEN.search(line)]


def test_no_specialist_writes_dashes_in_its_own_instruction():
    # A specialist answers the operator itself once the root hands over, and copies its own
    # instruction's style as the root does, so the instruction keeps the rule it gives.
    for name, text in SPECIALISTS.items():
        assert _dashes(text) == [], name


@pytest.mark.filterwarnings("ignore::UserWarning")
def test_campaign_and_lifecycle_ops_read_no_dashes_in_their_tools_or_hand_over():
    # The model reads each tool's description (its docstring) and the agent's description as
    # much as its instruction, so they keep the house style too.
    pytest.importorskip("google.adk")
    from root_agent_pkg.sub_agents.campaign_ops.agent import campaign_ops_agent
    from root_agent_pkg.sub_agents.lifecycle_ops.agent import lifecycle_ops_agent

    for agent in (campaign_ops_agent, lifecycle_ops_agent):
        assert _dashes(agent.description) == [], agent.name
        for tool in agent.tools:
            name = getattr(tool, "__name__", type(tool).__name__)
            assert _dashes(inspect.getdoc(tool) or "") == [], f"{agent.name}: {name}"


def test_the_messages_campaign_and_lifecycle_ops_relay_have_no_dashes():
    # Vizzy passes these on to the operator as they are written.
    from root_agent_pkg.sub_agents.campaign_ops.tools import canvas_client
    from root_agent_pkg.sub_agents.lifecycle_ops.tools import lifecycle_client

    tables = {name: value for name, value in vars(lifecycle_client).items() if name.endswith("_ERRORS") and isinstance(value, dict)}
    assert {"_ERRORS", "_PERSON_ERRORS", "_PLAN_ERRORS"} <= set(tables)
    for name, table in tables.items():
        for code, message in table.items():
            assert _dashes(message) == [], f"{name}[{code}]"
    for code in ("invites_locked", "unavailable", "campaign_not_found", "wave_not_found", "rate_limited", "canvas_auth_unconfigured", "other"):
        assert _dashes(canvas_client._invite_error_message({"error": code})) == [], code
