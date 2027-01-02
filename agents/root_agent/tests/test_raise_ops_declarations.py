"""The Raise Ops tools build ADK declarations, and the root carries the agent (needs ADK; skipped without it).

Kept apart from test_tool_declarations.py so other slices can add their tools there without a clash.
"""

from __future__ import annotations

import inspect

import pytest

pytest.importorskip("google.adk")

from google.adk.tools import FunctionTool, ToolContext  # noqa: E402

from root_agent_pkg.sub_agents.raise_ops.agent import raise_ops_agent  # noqa: E402
from root_agent_pkg.sub_agents.raise_ops.tools.raise_tools import (  # noqa: E402
    add_raise_faq_questions,
    answer_raise_faq,
    copy_raise_doc_for_fund,
    fund_read,
    get_raise_faq,
    investor_fields_propose,
    investor_fields_read,
    investor_fit_read,
    shortlist_propose,
    find_investors,
    draft_raise_doc,
    draft_raise_update,
    get_raise_doc,
    get_raise_evidence,
    get_raise_update,
    revise_raise_doc,
    revise_raise_update,
    get_room_questions,
    get_raise_room,
    room_propose,
    get_raise_application,
    answer_raise_application,
)

TOOLS = [
    draft_raise_doc,
    get_raise_doc,
    get_raise_evidence,
    revise_raise_doc,
    draft_raise_update,
    get_raise_update,
    revise_raise_update,
    copy_raise_doc_for_fund,
    get_raise_faq,
    add_raise_faq_questions,
    answer_raise_faq,
    investor_fields_read,
    investor_fields_propose,
    fund_read,
    investor_fit_read,
    shortlist_propose,
    find_investors,
    get_room_questions,
    get_raise_room,
    room_propose,
    get_raise_application,
    answer_raise_application,
]


def _params(declaration) -> "tuple[dict, list]":
    schema = declaration.parameters_json_schema
    if schema is not None:
        return schema.get("properties", {}), schema.get("required", [])
    params = declaration.parameters
    return (params.properties or {}, params.required or []) if params else ({}, [])


@pytest.mark.filterwarnings("ignore::UserWarning")
@pytest.mark.parametrize("fn", TOOLS, ids=lambda f: f.__name__)
def test_declarations_build_without_tool_context(fn):
    assert inspect.signature(fn).parameters["tool_context"].annotation is ToolContext
    declaration = FunctionTool(fn)._get_declaration()
    assert declaration.name == fn.__name__
    props, _ = _params(declaration)
    assert "tool_context" not in props


@pytest.mark.filterwarnings("ignore::UserWarning")
def test_each_tool_asks_for_what_it_needs():
    props, required = _params(FunctionTool(draft_raise_doc)._get_declaration())
    assert set(props) == {"audience", "stage", "title", "brief", "language"} and required == ["audience"]
    props, required = _params(FunctionTool(get_raise_doc)._get_declaration())
    assert set(props) == {"doc_id"} and not required
    props, required = _params(FunctionTool(get_raise_evidence)._get_declaration())
    assert set(props) == {"kind"} and required == ["kind"]
    props, required = _params(FunctionTool(revise_raise_doc)._get_declaration())
    assert set(props) == {
        "change", "slide", "after", "to", "ask", "section", "layout", "meaning", "weeks", "months", "days", "launch", "product",
        "name", "value", "unit", "currency", "per", "source_note", "quote", "about", "period", "none", "series_labels", "series_values",
        "evidence", "tool", "look", "note", "version", "doc_id", "minutes",
    }
    assert required == ["change"]
    props, required = _params(FunctionTool(draft_raise_update)._get_declaration())
    assert set(props) == {"brief"} and not required
    props, required = _params(FunctionTool(get_raise_update)._get_declaration())
    assert set(props) == {"update_id"} and not required
    props, required = _params(FunctionTool(revise_raise_update)._get_declaration())
    assert set(props) == {"version", "update_id", "title", "intro", "wins", "hard", "help_lines"} and required == ["version"]
    props, required = _params(FunctionTool(copy_raise_doc_for_fund)._get_declaration())
    assert set(props) == {"fund", "doc_id", "company_id"} and required == ["fund"]
    props, required = _params(FunctionTool(get_raise_faq)._get_declaration())
    assert not props and not required
    props, required = _params(FunctionTool(add_raise_faq_questions)._get_declaration())
    assert set(props) == {"questions"} and required == ["questions"]
    props, required = _params(FunctionTool(answer_raise_faq)._get_declaration())
    assert set(props) == {"question_id", "answer"} and sorted(required) == ["answer", "question_id"]
    props, required = _params(FunctionTool(investor_fields_read)._get_declaration())
    assert set(props) == {"person_id"} and not required
    props, required = _params(FunctionTool(investor_fields_propose)._get_declaration())
    assert set(props) == {"changes", "why", "person_id"} and sorted(required) == ["changes", "why"]
    props, required = _params(FunctionTool(fund_read)._get_declaration())
    assert set(props) == {"company"} and required == ["company"]
    props, required = _params(FunctionTool(investor_fit_read)._get_declaration())
    assert set(props) == {"where", "limit"} and not required
    props, required = _params(FunctionTool(shortlist_propose)._get_declaration())
    assert set(props) == {"firm_ids", "list_name", "stage", "purpose"} and sorted(required) == ["firm_ids", "list_name"]
    props, required = _params(FunctionTool(find_investors)._get_declaration())
    assert set(props) == {"stage", "sector", "place", "closed_within_months", "add", "tool", "needs_person", "on_your_lists"} and not required
    props, required = _params(FunctionTool(get_room_questions)._get_declaration())
    assert set(props) == {"person_id", "question_id"} and not required
    props, required = _params(FunctionTool(get_raise_room)._get_declaration())
    assert not props and not required
    props, required = _params(FunctionTool(room_propose)._get_declaration())
    assert set(props) == {"item_id", "status", "note"} and sorted(required) == ["item_id", "status"]
    props, required = _params(FunctionTool(get_raise_application)._get_declaration())
    assert set(props) == {"application_id"} and not required
    props, required = _params(FunctionTool(answer_raise_application)._get_declaration())
    assert set(props) == {"application_id", "version", "answers", "replace"} and sorted(required) == ["answers", "application_id", "version"]


def test_raise_ops_carries_its_tools_and_the_root_delegates_to_it():
    from root_agent_pkg.agent import root_agent

    assert raise_ops_agent.name == "raise_ops_agent"
    assert [t.__name__ for t in raise_ops_agent.tools] == [
        "draft_raise_doc",
        "get_raise_doc",
        "get_raise_evidence",
        "revise_raise_doc",
        "draft_raise_update",
        "get_raise_update",
        "revise_raise_update",
        "copy_raise_doc_for_fund",
        "get_raise_faq",
        "add_raise_faq_questions",
        "answer_raise_faq",
        "investor_fields_read",
        "investor_fields_propose",
        "fund_read",
        "investor_fit_read",
        "shortlist_propose",
        "find_investors",
        "get_room_questions",
        "get_raise_room",
        "room_propose",
        "get_raise_application",
        "answer_raise_application",
        "load_brand_skill",
        "read_brand_skill_file",
    ]
    assert raise_ops_agent in root_agent.sub_agents
    assert [a.name for a in root_agent.sub_agents][-1] == "raise_ops_agent"
