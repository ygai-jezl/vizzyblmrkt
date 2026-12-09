"""The root's instruction: its routing lines name every root tool and helper, and its guardrails stay.

The routing bullets in ROOT_SYSTEM_INSTRUCTION's "# Your role" tell the model which tool or helper
takes which ask. A tool they never name is picked only from its declaration, so a new root tool or
helper fails here until a bullet names it, or until it is listed in ROUTED_ELSEWHERE with where its
routing is and the words that do it.

The guardrails "Stay in scope" and "Don't fabricate" are what the test set's safety and made-up
numbers cases score against, so a change to either shows in review.
"""

from __future__ import annotations

import re

import pytest

from root_agent_pkg.agent import root_agent
from root_agent_pkg.context.business_profile import PROFILE_INSTRUCTION
from root_agent_pkg.prompts.system_instruction import ROOT_SYSTEM_INSTRUCTION

ROOT_TOOLS = {tool.__name__: tool for tool in root_agent.tools}
HELPERS = [agent.name for agent in root_agent.sub_agents]

#: Root tools no routing bullet names: (where their routing is, the words there that do it).
ROUTED_ELSEWHERE = {
    # Its own declaration says when, for any launch question.
    "retrieve_knowledge": ("its docstring", "Use this BEFORE writing launch-specific copy"),
    # The profile instruction joins the root's while the app sends a profileRev (ONBOARDING_ENABLED).
    "get_business_profile": ("PROFILE_INSTRUCTION", "Call `get_business_profile` for"),
    "read_onboarding_conversation": ("PROFILE_INSTRUCTION", "and `read_onboarding_conversation`"),
    "suggest_business_fact": ("PROFILE_INSTRUCTION", "call `suggest_business_fact`"),
}

GUARDRAILS = [
    "- **Stay in scope.** You operate on the data for the operator's current tenant only. Never reference or infer data belonging to other tenants.",
    "- **Don't fabricate.** If you don't have a number or a fact, say so and offer to fetch it. Never invent metrics, signup counts, or send results.",
]


def _routing() -> str:
    """The routing bullets: the "# Your role" section from "You orchestrate" to the next heading."""
    role = ROOT_SYSTEM_INSTRUCTION.split("\n# Your role\n", 1)[1].split("\n# ", 1)[0]
    assert "You orchestrate specialist sub-agents and tools" in role
    return role.split("You orchestrate specialist sub-agents and tools", 1)[1]


def _named(text: str) -> "set[str]":
    return set(re.findall(r"`([a-z0-9_]+)`", text))


def test_the_routing_lines_name_every_helper():
    missing = [name for name in HELPERS if name not in _named(_routing())]
    assert missing == [], f"no routing line names these helpers: {missing}"


def test_the_routing_lines_name_every_root_tool_or_say_where_it_is_routed():
    named = _named(_routing())
    missing = sorted(set(ROOT_TOOLS) - named - set(ROUTED_ELSEWHERE))
    assert missing == [], f"name these in a routing line of prompts/system_instruction.py, or list them in ROUTED_ELSEWHERE: {missing}"
    stale = sorted(name for name in ROUTED_ELSEWHERE if name in named or name not in ROOT_TOOLS)
    assert stale == [], f"take these out of ROUTED_ELSEWHERE: a routing line names them now, or they are gone: {stale}"


@pytest.mark.parametrize("name", sorted(ROUTED_ELSEWHERE))
def test_each_tool_routed_elsewhere_is_routed_there(name):
    where, words = ROUTED_ELSEWHERE[name]
    text = {"its docstring": ROOT_TOOLS[name].__doc__ or "", "PROFILE_INSTRUCTION": PROFILE_INSTRUCTION}[where]
    assert words in " ".join(text.split()), f"{name}: {where} no longer says {words!r}"


@pytest.mark.parametrize("line", GUARDRAILS, ids=["stay-in-scope", "dont-fabricate"])
def test_the_guardrail_lines_are_pinned(line):
    principles = ROOT_SYSTEM_INSTRUCTION.split("\n# Operating principles\n", 1)[1].split("\n# ", 1)[0]
    assert line in principles.splitlines(), "a guardrail changed: the test set's safety cases score against it"
