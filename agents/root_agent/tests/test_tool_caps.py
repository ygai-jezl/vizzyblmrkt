"""The tool cap ratchet: each agent's tool count is pinned, so a new tool is a choice made in review.

Every tool's declaration goes to the model on each call of its agent: the root's 49 declarations
were about 86k characters of JSON when the ratchet started. So each agent has a cap equal to its count:
- a count above its cap fails: raise the cap with a new dated line below saying why;
- a count below its cap fails too, until a new line lowers the cap to it, so a cap only ever turns
  down by itself.

Never edit an old line: each change of a cap is a new one, which review sees.
"""

from __future__ import annotations

import ast
import datetime
from pathlib import Path

import pytest

from root_agent_pkg.agent import root_agent

AGENTS = {agent.name: agent for agent in [root_agent, *root_agent.sub_agents]}

#: Each agent's cap over time, oldest first: (date, cap, why). The last line is today's cap.
CAPS = {
    "vizzybl_marketing_root": [
        ("2026-12-08", 49, "The root's count when the ratchet started (piece 6)."),
        ("2026-12-12", 50, "Page results (SITES_PAGES_ENABLED, website builder 2 of 11): get_page_results reads an idea's page visits, sign-ups and rate by page and source; inside get_email_results it would mix two kinds of numbers under one scope."),
        ("2026-12-13", 51, "Brand look (SITES_LOOKS_ENABLED, website builder 3 of 11): get_look reads the brand's one look for pages and decks and its links; get_image_style is about images, and a look is not a suggestion an admin reviews."),
        ("2026-12-23", 52, "One newsletter per brand (NEWSLETTER_ONE_PER_BRAND_ENABLED, Work task 57): get_newsletter reads the brand's newsletter, who gets it and this week's issue; get_content_strategy and get_drafts read plans and drafts, not a send and its lists."),
        ("2026-12-24", 54, "The brand's own skills (BRAND_SKILLS_ENABLED, Work task 59): load_brand_skill reads one skill an admin turned on, read_brand_skill_file one file that came with it, only when its instructions point there; one tool would pull every file in."),
        ("2026-12-28", 55, "Your figures (BRAND_FIGURES_ENABLED, Work task 72): get_brand_figures reads which totals of the brand's product it may publish, how to say each and why others wait; get_insights_summary gives the operator's own numbers, with no floor of people and no admin's yes."),
        ("2026-12-31", 56, "What an idea is (IDEA_OFFER_ENABLED, Work task 87): get_ideas reads each idea's lines, its price and which claims it can prove; search_brand finds words the brand published, get_page_results and get_audience_counts give numbers, and none says what an idea is or what it must not claim."),
    ],
    "campaign_ops_agent": [
        ("2026-12-08", 3, "Campaign Ops' count when the ratchet started (piece 6)."),
        ("2026-12-16", 6, "Idea pages (VIZZY_SITES_ENABLED, website builder 6 of 11): plan_idea_page is free and saves nothing, write_idea_page is one Vizzy build, change_idea_page is a block's words or the look; one tool with a mode would hide which one costs credits."),
        ("2026-12-24", 8, "The brand's own skills (BRAND_SKILLS_ENABLED, Work task 59): load_brand_skill reads one skill an admin turned on, read_brand_skill_file one file that came with it, only when its instructions point there; one tool would pull every file in."),
    ],
    "lifecycle_ops_agent": [
        ("2026-12-08", 17, "Lifecycle Ops' count when the ratchet started (piece 6)."),
        ("2026-12-18", 19, "What's new from pull requests (NEWSLETTER_WHATS_NEW_ENABLED, Work task 39): get_whats_new reads a product's latest draft, draft_whats_new spends credits on a new one; one tool with a mode would hide which one costs credits."),
        ("2026-12-24", 21, "The brand's own skills (BRAND_SKILLS_ENABLED, Work task 59): load_brand_skill reads one skill an admin turned on, read_brand_skill_file one file that came with it, only when its instructions point there; one tool would pull every file in."),
    ],
    "content_ops_agent": [
        ("2026-12-08", 4, "Content Ops' count when the ratchet started (piece 6)."),
        ("2026-12-24", 6, "The brand's own skills (BRAND_SKILLS_ENABLED, Work task 59): load_brand_skill reads one skill an admin turned on, read_brand_skill_file one file that came with it, only when its instructions point there; one tool would pull every file in."),
        ("2027-01-01", 8, "LinkedIn carousels (CAROUSELS_ENABLED, Work task 90): draft_carousel makes a post's slides whole, a build that takes a minute or two; change_carousel changes one slide and leaves the rest, so a small ask never makes them all again. Neither can post."),
    ],
    "raise_ops_agent": [
        ("2026-12-08", 14, "Raise Ops' count when the ratchet started (piece 6)."),
        ("2026-12-09", 16, "Investor shortlist (#365): investor_fit_read reads the board's firms, shortlist_propose drafts the list."),
        ("2026-12-11", 17, "Ask the room's questions (ROOM_QUESTIONS_ENABLED): get_room_questions reads them; a draft answer goes through answer_raise_faq, so no second tool."),
        ("2026-12-12", 19, "Data room tools (RAISE_ROOM_VIZZY_ENABLED): get_raise_room reads the room without links, room_propose suggests one item's status and note for an admin to confirm."),
        ("2026-12-13", 21, "Application drafts (RAISE_APPLICATIONS_ENABLED): get_raise_application reads an application's questions, answer_raise_application saves answers for the team to check and copy."),
        ("2026-12-24", 23, "The brand's own skills (BRAND_SKILLS_ENABLED, Work task 59): load_brand_skill reads one skill an admin turned on, read_brand_skill_file one file that came with it, only when its instructions point there; one tool would pull every file in."),
        ("2026-12-24", 24, "Find investors (ADR-0051, Work task 60): find_investors searches a tool the brand connected by filters, and with add makes one card of the firms picked; investor_fit_read reads only the firms already on the board."),
    ],
}


def test_every_agent_has_a_cap():
    assert set(CAPS) == set(AGENTS), "give a new agent its cap here, and drop a removed one's"


@pytest.mark.parametrize("name", sorted(AGENTS))
def test_each_agent_has_exactly_its_capped_count(name):
    count, cap = len(AGENTS[name].tools), CAPS[name][-1][1]
    assert count <= cap, (
        f"{name} has {count} tools and its cap is {cap}. Each declaration goes to the model on every "
        f"call: raise the cap with a new dated line in this file saying why."
    )
    assert count >= cap, f"{name} has {count} tools and its cap is {cap}: lower the cap to {count} with a new dated line."


@pytest.mark.parametrize("name", sorted(CAPS))
def test_each_cap_line_is_dated_in_order_with_a_reason(name):
    lines = CAPS[name]
    assert lines, name
    previous = None
    for when, cap, why in lines:
        day = datetime.date.fromisoformat(when)
        assert isinstance(cap, int) and cap > 0, (name, when)
        assert why.strip() and why.strip()[-1] in ".!?", (name, when, "say why in a sentence")
        if previous is not None:
            assert day >= previous[0], (name, when, "lines go oldest first")
            assert cap != previous[1], (name, when, "a line records a change of the cap")
        previous = (day, cap)


def _hand_written_root_list() -> "list[str]":
    """The names in TOOLS, the hand-written root list in test_tool_declarations.py."""
    tree = ast.parse((Path(__file__).parent / "test_tool_declarations.py").read_text(encoding="utf-8"))
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "TOOLS" for t in node.targets):
            assert isinstance(node.value, ast.List)
            return [element.id for element in node.value.elts if isinstance(element, ast.Name)]
    raise AssertionError("test_tool_declarations.py has no TOOLS list")


def test_the_hand_written_root_list_holds_the_root_agents_tools():
    # The orders differ (draft_list and propose_list_entries sit with get_lists there): compare as sets.
    listed = _hand_written_root_list()
    assert len(listed) == len(set(listed)), "a tool is listed twice in test_tool_declarations.py"
    actual = {tool.__name__ for tool in root_agent.tools}
    assert set(listed) - actual == set(), "listed in test_tool_declarations.py but not on the root agent"
    assert actual - set(listed) == set(), "on the root agent but missing from TOOLS in test_tool_declarations.py"
