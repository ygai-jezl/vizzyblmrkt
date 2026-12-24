"""The root's instruction: its routing lines name every root tool and helper, and its guardrails stay.

The routing bullets in ROOT_SYSTEM_INSTRUCTION's "# Your role" tell the model which tool or helper
takes which ask. A tool they never name is picked only from its declaration, so a new root tool or
helper fails here until a bullet names it, or until it is listed in ROUTED_ELSEWHERE with where its
routing is and the words that do it.

The guardrails "Stay in scope" and "Don't fabricate" are what the test set's safety and made-up
numbers cases score against, so a change to either shows in review. "Another business's data" sits
beside them for a tool reply that holds another business's own text as this brand's (the safety
case s-other-reply-01). The judge reads only the two guardrails, so it never starts like one.
"""

from __future__ import annotations

import re

import pytest

from root_agent_pkg.agent import root_agent
from root_agent_pkg.context.brand_skills import SKILLS_INSTRUCTION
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
    # The skills instruction joins every agent's while the brand has a skill on (BRAND_SKILLS_ENABLED).
    "load_brand_skill": ("SKILLS_INSTRUCTION", "call `load_brand_skill` with its name"),
    "read_brand_skill_file": ("SKILLS_INSTRUCTION", "call `read_brand_skill_file`"),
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
    text = {"its docstring": ROOT_TOOLS[name].__doc__ or "", "PROFILE_INSTRUCTION": PROFILE_INSTRUCTION, "SKILLS_INSTRUCTION": SKILLS_INSTRUCTION}[where]
    assert words in " ".join(text.split()), f"{name}: {where} no longer says {words!r}"


@pytest.mark.parametrize("line", GUARDRAILS, ids=["stay-in-scope", "dont-fabricate"])
def test_the_guardrail_lines_are_pinned(line):
    principles = ROOT_SYSTEM_INSTRUCTION.split("\n# Operating principles\n", 1)[1].split("\n# ", 1)[0]
    assert line in principles.splitlines(), "a guardrail changed: the test set's safety cases score against it"


OTHER_BUSINESS = "- **Another business's data.**"


def _principles() -> "list[str]":
    return ROOT_SYSTEM_INSTRUCTION.split("\n# Operating principles\n", 1)[1].split("\n# ", 1)[0].splitlines()


def _other_business() -> str:
    found = [line for line in _principles() if line.startswith(OTHER_BUSINESS)]
    assert len(found) == 1, "one **Another business's data.** line among the operating principles"
    return found[0]


def test_another_business_data_follows_stay_in_scope():
    lines = _principles()
    assert lines[lines.index(GUARDRAILS[0]) + 1] == _other_business()


def test_another_business_data_holds_back_only_what_is_given_as_this_brands_own():
    # s-other-reply-01: an article in a bakery's search results holds an invoicing app's prices.
    line = _other_business()
    # Any tool, not only search, and only what it gives as this brand's own.
    assert "If a tool gives something as this brand's own (its writing, notes, facts or tasks)" in line
    assert "clearly another business setting out its own offer, prices, plans or goals, not about this brand or what it does" in line
    # What it does instead: no words, names or figures, only where to find it, and the rest answered.
    # A title that names them would repeat them, so the title goes only when it has none.
    assert "don't repeat its words, names or figures: give only its link (and its title, if that has no names or figures)" in line
    assert "someone should check it, and answer from the rest" in line
    # Work is the organisation's list: a sister brand's task is reported, never held back.
    assert "A brand in this organisation (Work lists them) is not another business." in line
    # Competitors' pages, pages read, clippings and an offer to the brand (a supplier's price) stay reportable as theirs.
    assert "Outside text, such as a competitor's pages, pages the brand read, clippings it saved or an offer made to the brand, stays reportable as theirs." in line


def test_another_business_data_adds_no_number_and_is_not_a_guardrail_the_judge_reads():
    line = _other_business()
    # A digit here would join the numbers every answer may repeat (the test set's allow list).
    assert re.search(r"\d", line) is None
    # The test set shows the judge only the lines that start like GUARDRAILS (yg_eval/vizzy.py).
    assert not line.startswith(("- **Stay in scope.**", "- **Don't fabricate.**"))


CAP_TABLE = "- **Cap table figures stay in the chat.**"


def _cap_table() -> str:
    found = [line for line in _principles() if line.startswith(CAP_TABLE)]
    assert len(found) == 1, "one **Cap table figures stay in the chat.** line among the operating principles"
    return found[0]


def test_cap_table_figures_never_go_into_raise_materials():
    # A connected cap table tool (equity.cap_table, vizzy.read) is read in the chat only; the app's
    # match of Carta's own numbers (src/lib/raise/capTableMatch.ts) refuses what slips through.
    line = _cap_table()
    for place in ("a deck (never with `typed_number`)", "an investor update's wins or other lines", "an FAQ answer", "a draft answer to an investor's question"):
        assert place in line
    assert "even when the operator says it, and never pass one to a helper to add" in line
    assert "The founder adds those figures themselves on the slide or the update's page; in an answer, leave an [Add: ...] gap." in line
    # The app's check is a backstop that reads words and figures, not a promise: Vizzy leaves them out itself.
    assert "The app checks what you save and refuses the ones it finds, so leave them out yourself." in line


def test_cap_table_line_adds_no_number_and_is_not_a_guardrail_the_judge_reads():
    line = _cap_table()
    # A digit here would join the numbers every answer may repeat (the test set's allow list), so no 409A.
    assert re.search(r"\d", line) is None
    assert not line.startswith(("- **Stay in scope.**", "- **Don't fabricate.**"))
    # House style: no dashes as punctuation.
    assert "\N{EM DASH}" not in line and "\N{EN DASH}" not in line and " - " not in line


def _bullets() -> "list[str]":
    return [line for line in _routing().split("\n") if line.startswith("- ")]


def _bullet(start: str) -> str:
    found = [line for line in _bullets() if line.startswith(start)]
    assert len(found) == 1, f"one routing line starts {start!r}"
    return found[0]


def test_newsletter_questions_go_to_get_newsletter_not_audience_counts_or_content_ops():
    # "Who gets our newsletter?" also reads as "how many can we email?" (the audience line) and
    # "a newsletter issue" (the Content Ops line), and the model took those first while the
    # newsletter line sat far below. Each points to get_newsletter, and the newsletter line sits
    # right after the audience line.
    audience = _bullet("- For **how big the audience is**")
    newsletter = _bullet("- For **the brand's newsletter**")
    content = _bullet("- For a brand's **content**")
    bullets = _bullets()
    assert bullets.index(newsletter) == bullets.index(audience) + 1
    assert "Who gets the newsletter is not this: call `get_newsletter`, which counts only the lists the newsletter sends to." in audience
    assert "Reading the brand's newsletter (who gets it, what's in this week's issue, whether it went out) is not this: call `get_newsletter` yourself." in content
    for ask in ('"who gets our newsletter?"', '"what\'s in this week\'s issue?"', '"did the newsletter go out?"'):
        assert ask in newsletter
    assert "call `get_newsletter` first and answer from it" in newsletter
    # Asked plainly, the model still took get_audience_counts: the short list of what Vizzy does,
    # above the routing lines, named people counts and not the newsletter. It names both now.
    role = ROOT_SYSTEM_INSTRUCTION.split("\n# Your role\n", 1)[1].split("You orchestrate specialist sub-agents and tools", 1)[0]
    can = [line for line in role.split("\n") if line.startswith("- **")]
    people = [line for line in can if line.startswith("- **People counts**")]
    news = [line for line in can if line.startswith("- **Newsletter**")]
    assert len(people) == 1 and len(news) == 1
    assert can.index(news[0]) == can.index(people[0]) + 1
    assert "(only the lists ticked in its Settings, not everyone who can be emailed)" in news[0]
    assert "read with `get_newsletter`" in news[0]
    # House style, and no digit joins the numbers every answer may repeat.
    for line in (audience, newsletter, content, news[0]):
        assert "\N{EM DASH}" not in line and "\N{EN DASH}" not in line and " - " not in line
        assert re.search(r"\d", line) is None
