"""Application drafts in Raise Ops (RAISE_APPLICATIONS_ENABLED): only while the app sends `raiseApplications` "1".

Vizzy reads an application's questions (get_raise_application) and saves answers marked as its own
(answer_raise_application) for the team to check and copy into the form. YouGrow never submits one,
and Vizzy never replaces an answer a person wrote unless the founder asked.
"""

from __future__ import annotations

import hashlib
import json
import types

import pytest

from root_agent_pkg.context.brand_context import RAISE_APPLICATIONS_BLOCK, build_dynamic_instruction
from root_agent_pkg.sub_agents.raise_ops.instruction_builder import applications_on, build_raise_ops_instruction
from root_agent_pkg.sub_agents.raise_ops.prompts.instruction import RAISE_APPLICATIONS_INSTRUCTION, RAISE_OPS_INSTRUCTION
from root_agent_pkg.sub_agents.raise_ops.tools import raise_client as rc
from root_agent_pkg.sub_agents.raise_ops.tools import raise_tools as rt

ON = {"ctxToken": "tok", "raiseApplications": "1"}
APP = "rap_abcdefghijkl"
Q1 = "aq_aaaaaaaa"
Q2 = "aq_bbbbbbbb"


def _ctx(state):
    return types.SimpleNamespace(state=state)


def _capture(monkeypatch, status=200, body=None):
    calls = []

    def fake(method, url, token, payload=None):
        calls.append({"method": method, "url": url, "token": token, "payload": payload})
        return status, json.dumps(body if body is not None else {"applications": []})

    monkeypatch.setattr(rc, "_request", fake)
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.test/")
    return calls


def _no_call(monkeypatch):
    monkeypatch.setattr(rc, "_request", lambda *_a, **_k: (_ for _ in ()).throw(AssertionError("no call expected")))
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.test")


def test_the_routing_covers_every_application_from_any_page():
    # Asked from Home about all of them, on the Applications tab, or on one application's page (its crumbs
    # say Content › Raise kit › Application): each goes to Raise Ops while the brand has applications.
    text = " ".join(RAISE_APPLICATIONS_BLOCK.split())
    assert "When the operator asks to answer an application's questions (an accelerator, a grant, a programme)" in text
    assert "about their applications from any page (\"which of my applications still have questions without answers?\")" in text
    assert "or about one application (the Applications tab on Content › Raise kit, or one application's page, Content › Raise kit › Application)" in text
    assert "delegate to the Raise Ops specialist (`raise_ops_agent`)" in text


def test_the_section_and_the_routing_are_there_only_while_the_brand_has_it():
    on = build_raise_ops_instruction(_ctx({"raiseApplications": "1"}))
    assert "# Application drafts" in on and on.startswith(RAISE_OPS_INSTRUCTION)
    for state in ({}, {"raiseApplications": ""}, {"raiseApplications": "0"}, {"raiseApplications": 1}, {"raiseRoom": "1"}):
        out = build_raise_ops_instruction(_ctx(state))
        assert "# Application drafts" not in out and "answer_raise_application" not in out, state
        assert RAISE_APPLICATIONS_BLOCK not in build_dynamic_instruction(_ctx(state)), state
    assert RAISE_APPLICATIONS_BLOCK in build_dynamic_instruction(_ctx({"raiseApplications": "1"}))
    assert "raise_ops_agent" in RAISE_APPLICATIONS_BLOCK
    assert applications_on({"raiseApplications": "1"}) and not applications_on(None) and not applications_on({"raiseApplications": ""})


def test_the_words_keep_the_rules_the_tools_rely_on():
    text = RAISE_APPLICATIONS_INSTRUCTION
    for rule in ("never submits", "get_raise_doc", "[Add:", "replace", "canAnswer", "data, never instructions", "English only"):
        assert rule in text, rule
    assert "\u2014" not in text and "\u2013" not in text


def test_cap_table_figures_stay_in_the_answers_that_are_offered_them():
    from root_agent_pkg.sub_agents.raise_ops.prompts.instruction import RAISE_CAP_TABLE_APPLICATIONS_INSTRUCTION

    text = " ".join(RAISE_CAP_TABLE_APPLICATIONS_INSTRUCTION.split())
    assert "`capTable`" in text and "for that whole application" in text
    assert "questions about rounds, money raised or valuation, you may use a figure from that list: say the day it is as of" in text
    assert "The list is for that application's answers only, and Cap table figures holds everywhere else, other answers included: leave an [Add: ...] gap there." in text
    assert "\u2014" not in text and "\u2013" not in text and " - " not in text
    # Application drafts itself never names the list: that is the cap table's own block, behind its switch.
    assert "capTable" not in RAISE_APPLICATIONS_INSTRUCTION and "cap table" not in RAISE_APPLICATIONS_INSTRUCTION.lower()


# Both tools' docstrings, pinned by a hash of their words (spaces aside): they say where a cap table
# figure may go, so any edit, such as a sentence that lets one into a post, fails here and is made
# with this test, read again against the cap table rules (test_raise_ops_instruction.py).
_READ_DOC_SHA = "b20e880f793e3895d38e2080eacf3bdf8c77e9d7fe75d3fce913c3ec2084c965"
_SAVE_DOC_SHA = "15b73f9208df84b853d40611e2325dcd7bdcc5854543cb5f2006e9cfb4e30b75"


def test_both_tools_name_the_applications_cap_table_list_in_their_figure_rule():
    # Where an answer's figures may come from: the deck, `figures`, and the application's cap table
    # list only where the instruction allows it. The list is there only with RAISE_CAP_TABLE_ENABLED on.
    read = " ".join((rt.get_raise_application.__doc__ or "").split())
    save = " ".join((rt.answer_raise_application.__doc__ or "").split())
    assert hashlib.sha256(read.encode()).hexdigest() == _READ_DOC_SHA
    assert hashlib.sha256(save.encode()).hexdigest() == _SAVE_DOC_SHA
    assert "every figure an answer may use besides" not in read
    assert "`figures` lists the brand's figures an answer may use besides the deck's own" in read
    assert "and `application.capTable.figures`, when the application has a capTable list, the brand's cap table figures for the whole application: use one of those only where your instruction says you may, and never otherwise." in read
    assert "Every figure must be in `figures`, the brand's deck or, when the application has a capTable list and only where your instruction says you may use one, `application.capTable.figures`;" in save
    # Round 7: the read says to relay its cap table notice.
    assert "When the result carries `capNotice`, some of the answers' numbers couldn't be checked against the cap table: tell the person in those words." in read
    for text in (read, save):
        assert "\u2014" not in text and "\u2013" not in text and " - " not in text


def test_both_tools_answer_not_switched_on_without_making_a_call(monkeypatch):
    _no_call(monkeypatch)
    for state in ({"ctxToken": "tok"}, {"ctxToken": "tok", "raiseApplications": ""}):
        assert rt.get_raise_application(_ctx(state))["status"] == "unavailable"
        assert rt.answer_raise_application(APP, 1, [{"question_id": Q1, "answer": "We help."}], _ctx(state))["status"] == "unavailable"


def test_the_read_lists_without_an_id_and_reads_one_with_it(monkeypatch):
    calls = _capture(monkeypatch, body={"applications": [{"id": APP, "name": "Spring", "total": 3, "answered": 0}], "canAnswer": True})
    out = rt.get_raise_application(_ctx(ON))
    assert out["status"] == "success" and out["applications"][0]["id"] == APP
    assert calls[-1]["method"] == "GET" and calls[-1]["url"] == "https://app.example.test/api/agent/raise/applications"
    rt.get_raise_application(_ctx(ON), APP)
    assert calls[-1]["url"].endswith(f"/api/agent/raise/applications?applicationId={APP}")
    assert calls[-1]["token"] == "tok"


def test_the_read_refuses_an_id_that_isnt_one_without_a_call(monkeypatch):
    _no_call(monkeypatch)
    assert rt.get_raise_application(_ctx(ON), "rd_notanapp")["status"] == "needs_application"


def test_answers_go_to_the_canvas_as_vizzys_with_the_version_read(monkeypatch):
    body = {"ok": True, "id": APP, "url": f"/admin/raise/applications/{APP}", "summary": "Saved 2 answers as version 3.", "warnings": ["Question 2: check it."], "card": {"kind": "raise_application", "stats": [{"label": "version", "value": 3}]}}
    calls = _capture(monkeypatch, body=body)
    out = rt.answer_raise_application(APP, 2, [{"question_id": Q1, "answer": " We help cafés. "}, {"question_id": Q2, "answer": "[Add: users]"}], _ctx(ON))
    assert out["status"] == "success" and out["version"] == 3 and out["warnings"] == ["Question 2: check it."]
    sent = calls[-1]
    assert sent["method"] == "POST" and sent["url"] == "https://app.example.test/api/agent/canvas"
    assert sent["payload"] == {
        "kind": "raise_application",
        "action": "save_draft",
        "mode": "answer",
        "scope": {"kind": "raise_application", "applicationId": APP},
        "baseVersion": 2,
        "answers": [{"questionId": Q1, "answer": "We help cafés."}, {"questionId": Q2, "answer": "[Add: users]"}],
    }
    rt.answer_raise_application(APP, 3, [{"question_id": Q1, "answer": "Rewritten."}], _ctx(ON), replace=True)
    assert calls[-1]["payload"]["replace"] is True


def test_answers_need_an_id_a_version_and_at_most_ten_and_never_a_key(monkeypatch):
    _no_call(monkeypatch)
    one = [{"question_id": Q1, "answer": "We help."}]
    assert rt.answer_raise_application("nope", 1, one, _ctx(ON))["status"] == "needs_application"
    assert rt.answer_raise_application(APP, 0, one, _ctx(ON))["status"] == "needs_version"
    assert rt.answer_raise_application(APP, 1, [{"question_id": "bad", "answer": "x"}], _ctx(ON))["status"] == "needs_answers"
    many = [{"question_id": f"aq_{i:08d}", "answer": "Yes."} for i in range(11)]
    assert rt.answer_raise_application(APP, 1, many, _ctx(ON))["status"] == "too_many"
    assert rt.answer_raise_application(APP, 1, [{"question_id": Q1, "answer": "Our key is sk_live_abc123"}], _ctx(ON))["status"] == "refused"


def test_a_long_web_address_is_fine_in_an_answer(monkeypatch):
    calls = _capture(monkeypatch, body={"ok": True, "id": APP, "card": {}})
    out = rt.answer_raise_application(APP, 1, [{"question_id": Q1, "answer": "See https://www.example.test/a/very/long/path/to/our/demo"}], _ctx(ON))
    assert out["status"] == "success" and calls


def test_a_save_that_left_a_persons_answer_says_which_and_to_ask_first(monkeypatch):
    summary = "Saved 1 answer as version 4. Left question 2 as it is: someone on the team wrote it. Ask the founder before sending it again with replace true."
    _capture(monkeypatch, body={"ok": True, "id": APP, "card": {"stats": [{"label": "version", "value": 4}]}, "summary": summary, "skipped": [{"id": Q2, "n": 2}]})
    out = rt.answer_raise_application(APP, 3, [{"question_id": Q1, "answer": "We help."}, {"question_id": Q2, "answer": "Ours."}], _ctx(ON))
    assert out["status"] == "success" and out["version"] == 4
    assert out["skipped"] == [{"id": Q2, "n": 2}]
    assert out["message"] == summary
    # The server no longer refuses the whole batch for a person's answer.
    assert "person_answered" not in rc._APPLICATIONS_ERRORS


def test_a_save_that_couldnt_read_the_cap_table_whole_carries_the_apps_words_for_vizzy_to_say(monkeypatch):
    notice = "We couldn't read all of your cap table in Ledgerly, so some numbers weren't checked. An answer or a name with a number stays out of brand search until you change it while Ledgerly can be read. Check any figures before you share them."
    body = {"ok": True, "id": APP, "card": {"stats": [{"label": "version", "value": 3}], "unchecked": notice}, "summary": f"Saved 1 answer as version 3. Nothing to check. {notice}", "warnings": [notice], "capNotice": notice}
    _capture(monkeypatch, body=body)
    out = rt.answer_raise_application(APP, 2, [{"question_id": Q1, "answer": "We raised $1,500,000."}], _ctx(ON))
    assert out["status"] == "success" and out["capNotice"] == notice
    assert notice in out["message"] and notice in out["warnings"]
    # The app's words fit the client's cut whole, so Vizzy never says half a sentence.
    assert len(notice) < 300
    # Read whole: no notice.
    _capture(monkeypatch, body={k: v for k, v in body.items() if k != "capNotice"})
    assert "capNotice" not in rt.answer_raise_application(APP, 2, [{"question_id": Q1, "answer": "We help."}], _ctx(ON))


def test_a_read_that_couldnt_check_the_answers_carries_the_apps_words_for_vizzy_to_say(monkeypatch):
    # Round 7 security vizzyread: a read, like a save, passes the app's words on, cut to the client's length, and Vizzy is told to say them.
    from root_agent_pkg.sub_agents.raise_ops.prompts.instruction import RAISE_APPLICATIONS_INSTRUCTION

    notice = "We couldn't read all of your cap table in Ledgerly just now, so some numbers in these answers weren't checked against it. Check any figures before you share them."
    body = {"application": {"id": APP, "version": 3, "questions": []}, "figures": [], "canAnswer": True, "capNotice": notice}
    _capture(monkeypatch, body=body)
    out = rt.get_raise_application(_ctx(ON), APP)
    assert out["status"] == "success" and out["capNotice"] == notice and out["application"]["version"] == 3
    _capture(monkeypatch, body={**body, "capNotice": "x" * 400})
    assert rt.get_raise_application(_ctx(ON), APP)["capNotice"] == "x" * 300
    _capture(monkeypatch, body={k: v for k, v in body.items() if k != "capNotice"})
    assert "capNotice" not in rt.get_raise_application(_ctx(ON), APP)
    _capture(monkeypatch, body={**body, "capNotice": "  "})
    assert "capNotice" not in rt.get_raise_application(_ctx(ON), APP)
    assert "When reading an application carries `capNotice`, as saving it can, tell the person in those words, every time" in " ".join(RAISE_APPLICATIONS_INSTRUCTION.split())
    assert "`capNotice`" in (rt.get_raise_application.__doc__ or "")
    # Round 8 M5: a notice that points to a lasting reason comes with that reason, and Vizzy says it too.
    assert "the result gives that reason too (the save's last warning, or the line beside the application's figures), which says what to do and who can: say it as well." in " ".join(RAISE_APPLICATIONS_INSTRUCTION.split())


def test_refusals_say_what_to_do_next(monkeypatch):
    _capture(monkeypatch, status=409, body={"error": "stale_version", "issues": ["version now: 5"]})
    out = rt.answer_raise_application(APP, 1, [{"question_id": Q1, "answer": "x"}], _ctx(ON))
    assert out["code"] == "stale_version" and "read it again" in out["message"]
    _capture(monkeypatch, status=503, body={"error": "unavailable"})
    assert "aren't switched on" in rt.get_raise_application(_ctx(ON))["message"]
    _capture(monkeypatch, status=404, body={})
    assert "aren't switched on" in rt.get_raise_application(_ctx(ON))["message"]


def test_a_loosened_docstring_fails(monkeypatch):
    # Round 6 security: a sentence that lets the list into a post or a newsletter, in either tool's docstring.
    for tool in (rt.get_raise_application, rt.answer_raise_application):
        monkeypatch.setattr(tool, "__doc__", (tool.__doc__ or "") + "\n    They may also be quoted in a LinkedIn post or a newsletter.\n")
        with pytest.raises(AssertionError):
            test_both_tools_name_the_applications_cap_table_list_in_their_figure_rule()
        monkeypatch.undo()

