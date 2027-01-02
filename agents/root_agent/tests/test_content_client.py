"""Unit tests for the Content Ops client (ADK-free; the HTTP call is monkeypatched)."""

from __future__ import annotations

import json
from types import SimpleNamespace

from root_agent_pkg.sub_agents.content_ops.tools import content_client as cc


def test_intake_matches_the_wizard_shape():
    intake = cc.build_intake("Dinners", "newsletter_signups", "15-minute meals", spoke_channels=["linkedin"], topics=["audience"])
    assert intake == {
        "name": "Dinners",
        "strategy": {"objective": "newsletter_signups"},
        "scope": {"topics": ["audience"], "spark": "15-minute meals"},
        "knowledge": {},
        "topology": {"hubChannel": "newsletter", "spokeChannels": ["linkedin"]},
    }
    seq = cc.build_intake("Welcome", "email_sequence", "", sequence_type="welcome", hub_url="https://fernlight.test")
    assert seq["strategy"] == {"objective": "email_sequence", "hubUrl": "https://fernlight.test", "sequenceType": "welcome"}


def test_a_blog_hub_carries_what_the_operator_knows_buyers_ask():
    blog = cc.build_intake(
        "Visibility guide", "brand_visibility", "buyers ask AI for shortlists", hub_channel="blog",
        primary_question="How do I track my brand in AI answers?", buyer_questions="Which engines? Is there an API?",
    )
    assert blog["blog"] == {
        "primaryQuestion": "How do I track my brand in AI answers?",
        "buyerQuestions": "Which engines? Is there an API?",
    }
    # Nothing said, or not a blog: no brief is sent (research starts one).
    assert "blog" not in cc.build_intake("Visibility guide", "brand_visibility", "spark", hub_channel="blog")
    assert "blog" not in cc.build_intake("Issue 12", "newsletter_signups", "spark", primary_question="Why?")


def test_a_blog_hub_can_be_for_a_brand_map_subject_and_answer_its_question():
    blog = cc.build_intake(
        "Measuring share of voice", "brand_visibility", "spark", hub_channel="blog",
        primary_question="How is share of voice measured?", subject_id="sub_aaaaaaaa", question_id="q_bbbbbbbb",
    )
    assert blog["blog"] == {
        "primaryQuestion": "How is share of voice measured?",
        "buyerQuestions": "",
        "subjectId": "sub_aaaaaaaa",
        "questionId": "q_bbbbbbbb",
    }
    # "none" is a choice of its own: none of the map's subjects.
    assert cc.build_intake("x", "brand_visibility", "s", hub_channel="blog", subject_id="none")["blog"]["subjectId"] is None
    # Never on a newsletter.
    assert "blog" not in cc.build_intake("x", "newsletter_signups", "s", subject_id="sub_aaaaaaaa")


def test_a_press_release_is_a_plan_of_one_piece_with_the_news_as_its_idea():
    news = "Wrenfold Cycles sends a repair van to villages with no bike shop from 9 February."
    intake = cc.build_intake("Repair van", "brand_visibility", news, hub_channel="press_release", primary_question="Why?")
    assert intake["topology"] == {"hubChannel": "press_release", "spokeChannels": []}
    assert intake["scope"]["spark"] == news
    assert "blog" not in intake


def test_what_changed_in_a_press_release_is_passed_on_as_the_app_says_it(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com")
    url = "/admin/workspace/ws1/create/p1/release"
    summary = "Changed the headline. Everything else stays word for word. It was approved, so it needs approving again. Nothing is published."
    sent = []

    def fake(method, to, token, payload=None):
        sent.append(payload)
        return 200, json.dumps({"ok": True, "id": "p1", "status": "ready", "url": url, "card": {"kind": "content_plan", "id": "p1", "url": url}, "summary": summary})

    monkeypatch.setattr(cc, "_request", fake)
    out = cc.rewrite_nodes({"ctxToken": "t", "workspaceId": "ws1", "planId": "p1"}, "", "", ["hub_release"], "Put the van in the headline")
    assert out["message"] == summary and out["card"]["url"] == url
    assert sent[0]["mode"] == "refill" and sent[0]["nodeIds"] == ["hub_release"]
    assert sent[0]["instructions"] == "Put the van in the headline"


def test_a_turn_that_built_nothing_is_no_success(monkeypatch):
    """The app charges a success as something Vizzy built (subAgentBuilt)."""
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com")
    card = {"kind": "content_plan", "id": "p1", "url": "/admin/workspace/ws1/create/p1/release"}
    for not_built in ("unchanged", "needs_writing"):
        answer = {"ok": True, "id": "p1", "card": card, "summary": "Nothing in this press release changed.", "notBuilt": not_built}
        monkeypatch.setattr(cc, "_request", lambda *a, _answer=answer, **k: (200, json.dumps(_answer)))
        out = cc.rewrite_nodes({"ctxToken": "t", "workspaceId": "ws1", "planId": "p1"}, "", "", ["hub_release"], "Shorter")
        assert out["status"] == not_built
        assert out["message"] == answer["summary"] and out["card"] == card


def test_words_too_long_to_send_are_refused_plainly_and_never_cut(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com")
    sent = []
    monkeypatch.setattr(cc, "_request", lambda m, u, t, payload=None: (sent.append(payload), (200, json.dumps({"ok": True, "id": "p1"})))[1])
    here = {"ctxToken": "t", "workspaceId": "ws1", "planId": "p1"}
    out = cc.rewrite_nodes(here, "", "", ["hub_release"], "a" * 1501)
    assert (out["status"], out["code"]) == ("error", "too_long")
    assert out["message"] == "The change you asked for is 1,501 characters, and from the chat it can be 1,500 at most. Nothing was saved."
    assert cc.draft_plan(here, "", {"name": "x"}, "a" * 4001)["message"].startswith("What you told me is 4,001 characters")
    # A letter outside the first 65,536 counts as two, as it does in the app.
    assert cc.rewrite_nodes(here, "", "", ["hub_release"], "\U0001f6b2" * 751)["code"] == "too_long"
    assert sent == []
    cc.rewrite_nodes(here, "", "", ["hub_release"], "a" * 1500)
    cc.draft_plan(here, "", {"name": "x"}, "a" * 4000)
    assert len(sent[0]["instructions"]) == 1500 and len(sent[1]["brief"]) == 4000


def test_draft_uses_the_programme_in_view_and_relays_the_card(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    seen = {}
    card = {"kind": "content_plan", "id": "p1", "url": "/admin/workspace/ws1/create/p1"}

    def fake(method, url, token, payload=None):
        seen.update(method=method, url=url, token=token, payload=payload)
        return 200, json.dumps({"ok": True, "id": "p1", "status": "generating", "url": card["url"], "card": card, "summary": "Drafted"})

    monkeypatch.setattr(cc, "_request", fake)
    out = cc.draft_plan({"ctxToken": "tok", "workspaceId": "ws1"}, "", {"name": "x"}, "brief")
    assert out["status"] == "success" and out["card"] == card and out["planId"] == "p1"
    assert seen["url"] == "https://app.example.com/api/agent/canvas"
    assert seen["payload"]["kind"] == "content_plan" and seen["payload"]["mode"] == "create"
    assert seen["payload"]["scope"] == {"workspaceId": "ws1"}


def test_draft_sends_this_articles_hero_style_only_when_asked(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    sent = []
    monkeypatch.setattr(cc, "_request", lambda m, u, t, payload=None: (sent.append(payload), (200, json.dumps({"ok": True, "id": "p1"})))[1])
    cc.draft_plan({"ctxToken": "tok", "workspaceId": "ws1"}, "", {"name": "x"}, "brief", "Natural photo")
    cc.draft_plan({"ctxToken": "tok", "workspaceId": "ws1"}, "", {"name": "x"}, "brief")
    assert sent[0]["heroStyleId"] == "natural_photo"
    assert "heroStyleId" not in sent[1]


def test_rewrite_needs_a_plan_and_pieces_and_explains_locked_pieces(monkeypatch):
    assert cc.rewrite_nodes({"ctxToken": "t", "workspaceId": "ws1"}, "", "", ["s1"], "shorter")["status"] == "needs_plan"
    assert cc.rewrite_nodes({"ctxToken": "t", "workspaceId": "ws1", "planId": "p1"}, "", "", [], "x")["status"] == "needs_nodes"
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com")
    monkeypatch.setattr(
        cc, "_request", lambda *a, **k: (409, json.dumps({"error": "nodes_locked", "issues": ["s1: approve the hub first"]}))
    )
    out = cc.rewrite_nodes({"ctxToken": "t", "workspaceId": "ws1", "planId": "p1"}, "", "", ["s1"], "shorter")
    assert out["status"] == "error" and "approve the hub first" in out["message"]


def test_context_asks_about_the_programme_in_view(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com")
    seen = {}

    def fake(method, url, token, payload=None):
        seen["url"] = url
        return 200, json.dumps({"programmes": [], "allowed": {}})

    monkeypatch.setattr(cc, "_request", fake)
    out = cc.get_context({"ctxToken": "t", "workspaceId": "weekly-plate"})
    assert out["status"] == "success"
    assert seen["url"].endswith("/api/agent/content/context?workspaceId=weekly-plate")


def test_unavailable_without_a_token_or_callback(monkeypatch):
    assert cc.get_context({})["status"] == "unavailable"
    monkeypatch.delenv("CANVAS_CALLBACK_URL", raising=False)
    assert cc.get_context({"ctxToken": "t"})["status"] == "unavailable"


def test_a_blog_hub_can_be_for_a_buying_situation():
    intake = cc.build_intake("x", "brand_visibility", "s", hub_channel="blog", situation_id="sit_aaaaaaaa")
    assert intake["blog"]["situationId"] == "sit_aaaaaaaa"
    assert cc.build_intake("x", "brand_visibility", "s", hub_channel="blog", situation_id="none")["blog"]["situationId"] is None
    assert "blog" not in cc.build_intake("x", "newsletter_signups", "s", situation_id="sit_aaaaaaaa")


CAROUSEL_CARD = {"kind": "post_carousel", "id": "hub", "url": "/admin/workspace/ws1/create/p1/carousel?post=hub"}


def _carousel_app(monkeypatch, status=200, body=None):
    """The app's answer to a carousel request, and what it was sent."""
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    sent = []

    def fake(method, url, token, payload=None):
        sent.append(payload)
        return status, json.dumps(body or {"ok": True, "id": "hub", "status": "draft", "url": CAROUSEL_CARD["url"], "card": CAROUSEL_CARD, "summary": "Made it"})

    monkeypatch.setattr(cc, "_request", fake)
    return sent


def test_a_carousel_is_made_for_the_post_in_view(monkeypatch):
    sent = _carousel_app(monkeypatch)
    out = cc.draft_carousel({"ctxToken": "tok", "workspaceId": "ws1", "planId": "p1"}, "", "", "", "Show a day")
    assert out["status"] == "success" and out["card"] == CAROUSEL_CARD and out["message"] == "Made it"
    assert (out["planId"], out["postId"]) == ("p1", "hub")
    assert sent == [{"kind": "post_carousel", "action": "save_draft", "scope": {"workspaceId": "ws1", "planId": "p1"}, "brief": "Show a day", "mode": "draft", "ask": "Show a day"}]
    # Only when the operator asked to start again, and only about the post they named.
    cc.draft_carousel({"ctxToken": "tok"}, "ws1", "p2", "spoke_1", "", True)
    assert sent[1]["replace"] is True and sent[1]["scope"] == {"workspaceId": "ws1", "planId": "p2", "nodeId": "spoke_1"}


def test_one_slide_is_changed_at_a_time(monkeypatch):
    sent = _carousel_app(monkeypatch)
    state = {"ctxToken": "tok", "workspaceId": "ws1", "planId": "p1"}
    cc.change_carousel(state, "", "", "", "Picture", 3, "Show the ovens", 0, "", " The ovens ")
    cc.change_carousel(state, "", "", "", "move", 3, "", 1)
    cc.change_carousel(state, "", "", "", "add", 0, "A hook", 0, "Cover")
    asked = [{k: v for k, v in p.items() if k not in ("kind", "action", "scope", "brief", "mode")} for p in sent]
    assert asked == [
        {"what": "picture", "slide": 3, "ask": "Show the ovens", "screenshot": "The ovens"},
        {"what": "move", "slide": 3, "ask": "", "to": 1},
        {"what": "add", "slide": 0, "ask": "A hook", "slideKind": "cover"},
    ]
    assert cc.change_carousel(state, "", "", "", "redo", 3)["status"] == "needs_change"
    assert cc.change_carousel({"ctxToken": "tok"}, "", "", "", "words", 3)["status"] == "needs_plan"
    assert len(sent) == 3


def test_a_carousel_that_cant_be_made_says_why(monkeypatch):
    state = {"ctxToken": "tok", "workspaceId": "ws1", "planId": "p1"}

    def refused(code, status=409, issues=None):
        _carousel_app(monkeypatch, status, {"error": code, **({"issues": issues} if issues else {})})
        return cc.draft_carousel(state, "", "", "", "x")

    assert "approved or scheduled" in refused("post_locked")["message"]
    assert refused("which_screenshot", 422, ["The ovens", "Today's orders"])["message"].endswith("The brand has: The ovens; Today's orders")
    assert "carousels" in refused("unavailable", 503)["message"]
    assert "plans" not in refused("rate_limited", 429)["message"]
    for code in ("not_included", "not_found", "which_post", "not_linkedin", "no_post", "has_slides", "no_carousel", "no_slide", "only_slide", "too_many", "changed", "no_screenshots", "phone_shows_all", "screenshot_too_long", "nothing_to_show", "screenshots_unread", "write_failed", "busy", "too_big"):
        assert refused(code)["message"] != cc.error_result(409, {"error": "anything else"})["message"], code


def test_no_answer_in_time_says_the_slides_may_be_there_all_the_same(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")

    def slow(req, timeout):
        raise TimeoutError("The read operation timed out")

    monkeypatch.setattr(cc.urllib.request, "urlopen", slow)
    out = cc.draft_carousel({"ctxToken": "tok", "workspaceId": "ws1", "planId": "p1"}, "", "", "", "x")
    assert (out["status"], out["code"]) == ("error", "network_error") and "Read the plan again" in out["message"]


def test_starting_again_counts_only_when_the_operator_said_so_this_turn():
    for words in (
        "Start again", "start the carousel over please", "Make it again with more screens", "Redo the carousel", "Replace it", "From scratch this time", "I want a new one",
        "Recommence le carrousel", "Refais-le", "Fang von vorne an", "Mach es nochmal", "Hazlo de nuevo", "Empieza desde cero", "最初から作り直して", "ابدأ من جديد",
    ):
        assert cc.person_asked_to_start_again(words), words
    for words in ("", "yes", "Make a carousel for this post", "Show the newsletter on slide 3", "What does the carousel say?"):
        assert not cc.person_asked_to_start_again(words), words


def test_slides_are_only_replaced_on_the_operators_own_words(monkeypatch):
    from root_agent_pkg.sub_agents.content_ops.tools import content_tools

    sent = _carousel_app(monkeypatch)
    for words in ("Make a carousel for this post", "Start the carousel again"):
        said = SimpleNamespace(parts=[SimpleNamespace(text=words)])
        ctx = SimpleNamespace(state={"ctxToken": "tok", "workspaceId": "ws1", "planId": "p1"}, user_content=said)
        assert content_tools.draft_carousel("Show a day", ctx, start_again=True)["status"] == "success"
    assert ["replace" in each for each in sent] == [False, True]
