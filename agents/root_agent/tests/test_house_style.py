"""House style in Vizzy's replies: no dashes as punctuation, in every reply, whatever the topic.

The app's house style is src/lib/content/writingRules.ts (NO_DASHES): no em dash or en dash to
join, break or end a sentence, and no spaced hyphen in their place. Nothing rewrites Vizzy's chat
replies afterwards, so its instructions say it: in the root's operating principles, and in each
specialist's rules, as a specialist answers the operator itself once the root hands over. A lists
reply broke it ("in Review", an em dash, "nothing moves"), so the rule names no topic.
"""

from __future__ import annotations

import re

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
