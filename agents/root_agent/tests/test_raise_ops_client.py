"""Unit tests for the Raise Ops client (ADK-free; the HTTP call is monkeypatched)."""

from __future__ import annotations

import json

from root_agent_pkg.sub_agents.raise_ops.tools import raise_client as rc

CARD = {
    "kind": "raise_deck",
    "id": "rd_abcdefghij12",
    "title": "Acme pre-seed",
    "url": "/admin/raise/rd_abcdefghij12",
    "stats": [{"label": "slides", "value": 10}, {"label": "version", "value": 3}, {"label": "needs", "value": 2}],
    "warnings": 1,
}
OK = {"ok": True, "id": "rd_abcdefghij12", "status": "draft", "url": "/admin/raise/rd_abcdefghij12", "card": CARD, "warnings": [], "summary": "Saved version 3."}


def _capture(monkeypatch, status=200, body=None):
    calls = []

    def fake(method, url, token, payload=None):
        calls.append({"method": method, "url": url, "token": token, "payload": payload})
        return status, json.dumps(body if body is not None else OK)

    monkeypatch.setattr(rc, "_request", fake)
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com/")
    return calls


def _no_call(monkeypatch):
    monkeypatch.setattr(rc, "_request", lambda *_a, **_k: (_ for _ in ()).throw(AssertionError("no call expected")))


def test_draft_posts_a_draft_with_only_what_was_given_and_the_token(monkeypatch):
    calls = _capture(monkeypatch)
    out = rc.draft({"ctxToken": "tok"}, " Investor ", "Pre-seed", "", "  For a round of £250,000  ")
    assert calls == [
        {
            "method": "POST",
            "url": "https://app.example.com/api/agent/canvas",
            "token": "tok",
            "payload": {"kind": "raise_deck", "action": "save_draft", "mode": "draft", "audience": "investor", "stage": "pre_seed", "brief": "For a round of £250,000"},
        }
    ]
    assert out == {"status": "success", "docId": "rd_abcdefghij12", "version": 3, "url": "/admin/raise/rd_abcdefghij12", "card": CARD, "warnings": [], "message": "Saved version 3."}


def test_draft_sends_the_language_as_given_for_the_app_to_read(monkeypatch):
    # RAISE_DECK_LANGUAGES_ENABLED: the app reads the code, refuses one the brand doesn't offer, and ignores it while off.
    calls = _capture(monkeypatch)
    for said, sent in ((" fr ", "fr"), ("en-US", "en-US"), ("English", "English"), ("x" * 40, "x" * 16)):
        calls.clear()
        rc.draft({"ctxToken": "tok"}, "investor", "seed", "", "", said)
        assert calls[0]["payload"]["language"] == sent, said
    calls.clear()
    rc.draft({"ctxToken": "tok"}, "investor", "seed", "", "", "  ")
    assert "language" not in calls[0]["payload"]


def test_a_language_the_brand_does_not_offer_says_which_it_does():
    out = rc.error_result(400, {"error": "language_not_offered", "issues": ["language: decks here can be in French or English"]})
    assert out["code"] == "language_not_offered"
    assert out["message"].startswith("That language isn't one of this brand's languages.")
    assert out["message"].endswith("decks here can be in French or English")


def test_a_number_carries_its_name_for_a_deck_in_another_language():
    # The app uses it only in a deck that isn't in English.
    assert rc.build_op("number", slide=4, meaning="waitlistSignups", weeks=12, name=" Inscriptions ") == {"change": "number", "slide": 4, "meaning": "waitlistSignups", "weeks": 12, "name": "Inscriptions"}
    assert "name" not in rc.build_op("number", slide=4, meaning="waitlistSignups", weeks=12)


def test_a_lender_pack_never_carries_a_stage(monkeypatch):
    calls = _capture(monkeypatch)
    rc.draft({"ctxToken": "tok"}, "lender", "seed", "Fernhill stock loan")
    assert calls[0]["payload"] == {"kind": "raise_deck", "action": "save_draft", "mode": "draft", "audience": "lender", "title": "Fernhill stock loan"}


def test_draft_asks_which_kind_before_it_calls(monkeypatch):
    _no_call(monkeypatch)
    assert rc.draft({"ctxToken": "tok"}, "bank", "")["status"] == "needs_audience"


def test_unavailable_without_a_token_or_a_callback_url(monkeypatch):
    _no_call(monkeypatch)
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.com")
    assert rc.draft({}, "investor")["status"] == "unavailable"
    assert rc.get({})["status"] == "unavailable"
    monkeypatch.delenv("CANVAS_CALLBACK_URL")
    assert rc.revise({"ctxToken": "tok"}, {"change": "refresh_numbers"})["status"] == "unavailable"


def test_get_reads_the_deck_named_else_the_one_in_view_else_none(monkeypatch):
    calls = _capture(monkeypatch, body={"doc": {"id": "rd_abcdefghij12"}, "meanings": {}, "note": "Read only."})
    out = rc.get({"ctxToken": "tok", "raiseDocId": "rd_abcdefghij12"})
    assert out == {"status": "success", "doc": {"id": "rd_abcdefghij12"}, "meanings": {}, "note": "Read only."}
    rc.get({"ctxToken": "tok", "raiseDocId": "rd_abcdefghij12"}, "rd_zzzzzzzzzzzz")
    rc.get({"ctxToken": "tok", "raiseDocId": ""})
    assert [c["method"] for c in calls] == ["GET", "GET", "GET"]
    assert [c["url"] for c in calls] == [
        "https://app.example.com/api/agent/raise/docs?docId=rd_abcdefghij12",
        "https://app.example.com/api/agent/raise/docs?docId=rd_zzzzzzzzzzzz",
        "https://app.example.com/api/agent/raise/docs",
    ]
    assert all(c["payload"] is None and c["token"] == "tok" for c in calls)


def test_each_change_carries_only_its_own_fields():
    assert rc.build_op("rewrite", slide=5, ask=" Lead with the weekly growth ", layout="chart") == {"change": "rewrite", "slide": 5, "ask": "Lead with the weekly growth"}
    assert rc.build_op("Add", after=0, section="Why now") == {"change": "add", "after": 0, "section": "why_now"}
    assert rc.build_op("move", slide=5, to=2, ask="x") == {"change": "move", "slide": 5, "to": 2}
    assert rc.build_op("layout", slide=3, layout="Big number") == {"change": "layout", "slide": 3, "layout": "big_number"}
    assert rc.build_op("number", slide=4, meaning="waitlistSignups", weeks=7) == {"change": "number", "slide": 4, "meaning": "waitlistSignups"}
    assert rc.build_op("number", slide=6, meaning="launchSignups", weeks=8, launch="Acme beta") == {"change": "number", "slide": 6, "meaning": "launchSignups", "weeks": 8, "launch": "Acme beta"}
    assert rc.build_op("refresh_numbers", slide=3) == {"change": "refresh_numbers"}
    assert rc.build_op("send") is None


def test_a_typed_number_keeps_the_persons_words_and_a_zero(monkeypatch):
    op = rc.build_op("typed_number", slide=4, name="MRR", value=6200, unit="Money", currency="usd", per="Month", source_note="Stripe", quote="our MRR is $6,200")
    assert op == {"change": "typed_number", "slide": 4, "name": "MRR", "value": 6200, "unit": "money", "currency": "USD", "per": "month", "from": "Stripe", "quote": "our MRR is $6,200"}
    assert rc.build_op("typed_number", slide=2, name="Debt", value=0, unit="money", quote="we owe 0")["value"] == 0
    # Any code passes through as the person said it; the server says whether this deck takes it.
    assert rc.build_op("typed_number", slide=4, name="MRR", value=6200, unit="money", currency=" cad ", quote="MRR is C$6,200")["currency"] == "CAD"
    assert rc.build_op("typed_number", slide=4, name="MRR", value=620000, unit="money", currency="inr", quote="MRR is ₹6,20,000")["currency"] == "INR"


def test_revise_sends_one_change_for_the_deck_in_view_and_the_version_read(monkeypatch):
    calls = _capture(monkeypatch)
    out = rc.revise({"ctxToken": "tok", "raiseDocId": "rd_abcdefghij12"}, {"change": "remove", "slide": 2}, "Took out the problem slide.", 2)
    assert calls[0]["payload"] == {
        "kind": "raise_deck",
        "action": "save_draft",
        "mode": "revise",
        "ops": [{"change": "remove", "slide": 2}],
        "scope": {"kind": "raise_deck", "docId": "rd_abcdefghij12"},
        "baseVersion": 2,
        "note": "Took out the problem slide.",
    }
    assert out["status"] == "success" and out["version"] == 3 and out["card"] == CARD
    # No deck in view and none named: the newest, picked by the app.
    rc.revise({"ctxToken": "tok"}, {"change": "refresh_numbers"})
    assert "scope" not in calls[1]["payload"] and "baseVersion" not in calls[1]["payload"]


def test_an_unknown_change_never_calls(monkeypatch):
    _no_call(monkeypatch)
    assert rc.revise({"ctxToken": "tok"}, None)["code"] == "invalid_change"


def test_a_change_that_names_a_slide_needs_the_version_read(monkeypatch):
    _no_call(monkeypatch)
    for op in ({"change": "remove", "slide": 3}, {"change": "rewrite", "slide": 3, "ask": "Shorter"}, {"change": "add", "after": 2, "section": "product"}):
        out = rc.revise({"ctxToken": "tok", "raiseDocId": "rd_abcdefghij12"}, op)
        assert out == {"status": "needs_version", "message": "Read the deck with get_raise_doc first, then pass the version it shows."}, op


def test_errors_become_plain_messages(monkeypatch):
    cases = [
        (503, {"error": "unavailable"}, "Decks from chat aren't switched on in this environment yet."),
        (404, {}, "Decks from chat aren't switched on in this environment yet."),
        (403, {"error": "not_included"}, "The Raise kit isn't included in this brand's plan."),
        (403, {"error": "forbidden"}, "Only an admin can make or change a deck."),
        (404, {"error": "doc_not_found"}, "I couldn't find that deck. Ask me to list your decks."),
        (409, {"error": "stale_version", "version": 4}, "Someone saved a newer version of this deck. I'll read it again before changing it."),
        (409, {"error": "deck_limit"}, "This brand has 20 decks, the most it can keep. Delete one to make another."),
        (409, {"error": "deck_full"}, "This deck is full: the versions the person sent take all its room. Offer to copy it for the next fund with copy_raise_doc_for_fund, or say they can press Make one for this fund on that investor's Intro"),
        (429, {"error": "rate_limited"}, "I've drafted several decks just now. Please try again in a few minutes."),
        (422, {"error": "quote_mismatch"}, "That number isn't in what the person said. Ask them for it and pass their own words."),
        (503, {"error": "canvas_auth_unconfigured"}, "Decks from chat aren't set up in this environment yet."),
        (401, {"error": "unauthorized"}, "My session to the app expired. Please send your message again."),
        (502, {"error": "revise_failed"}, "I couldn't do that just now. Please try again."),
    ]
    for status, body, message in cases:
        _capture(monkeypatch, status=status, body=body)
        out = rc.revise({"ctxToken": "tok"}, {"change": "refresh_numbers"})
        assert out["status"] == "error" and out["message"] == message, (status, body)
    _capture(monkeypatch, status=422, body={"error": "invalid_ops", "issues": ["ops.0: there is no slide 11, the deck has 10"]})
    out = rc.revise({"ctxToken": "tok"}, {"change": "remove", "slide": 11}, version=3)
    assert out["message"] == "Some of that change wasn't valid: ops.0: there is no slide 11, the deck has 10"
    assert out["code"] == "invalid_ops" and out["issues"] == ["ops.0: there is no slide 11, the deck has 10"]


def test_a_number_from_the_menu_carries_its_window_and_product():
    assert rc.build_op("number", slide=6, meaning="waitlistSignups", months=3, days=14) == {"change": "number", "slide": 6, "meaning": "waitlistSignups", "months": 3}
    assert rc.build_op("number", slide=5, meaning="searchClicks", days=90) == {"change": "number", "slide": 5, "meaning": "searchClicks", "days": 90}
    assert rc.build_op("number", slide=4, meaning="activeProductUsers", product=" Acme app ") == {"change": "number", "slide": 4, "meaning": "activeProductUsers", "product": "Acme app"}


def test_a_typed_number_says_what_it_is_its_month_and_none():
    op = rc.build_op("typed_number", slide=4, name="MRR", value=6200, unit="money", currency="gbp", quote="MRR was 6,200 in October", about=" mrr ", period="2026-10")
    assert op == {"change": "typed_number", "slide": 4, "name": "MRR", "value": 6200, "unit": "money", "currency": "GBP", "quote": "MRR was 6,200 in October", "about": "mrr", "period": "2026-10"}
    # The key keeps its case; a month that isn't one is left out; a share is a unit.
    assert rc.build_op("typed_number", slide=4, name="Sales", value=5, unit="money", about="monthlyRevenue", period="Oct 2026")["about"] == "monthlyRevenue"
    assert "period" not in rc.build_op("typed_number", slide=4, name="Sales", value=5, unit="money", period="2026-13")
    assert rc.build_op("typed_number", slide=4, name="Kept", value=41, unit="Share", quote="41%")["unit"] == "share"
    debts = rc.build_op("typed_number", slide=4, name="Loan repayments", value=0, unit="money", about="debtRepayments", none=True, quote="we have no loans")
    assert debts["none"] is True and debts["value"] == 0
    assert "none" not in rc.build_op("typed_number", slide=4, name="MRR", value=1, unit="money")


def test_a_run_of_months_goes_oldest_first_and_shows_the_last():
    labels = ["Aug 2026", "Sep 2026", " Oct 2026 "]
    op = rc.build_op("typed_number", slide=2, name="Sales by month", unit="money", about="monthlyRevenue", quote="4,100 then 4,800 then 5,200", series_labels=labels, series_values=[4100, 4800, 5200])
    assert op["series"] == [{"label": "Aug 2026", "value": 4100}, {"label": "Sep 2026", "value": 4800}, {"label": "Oct 2026", "value": 5200}]
    assert op["value"] == 5200
    # One month is no run; at most the last 12 are kept; a label with no figure is dropped.
    assert "series" not in rc.build_op("typed_number", slide=2, name="Sales", value=9, unit="money", series_labels=["Oct 2026"], series_values=[9])
    many = rc.build_op("typed_number", slide=2, name="Sales", unit="money", series_labels=[f"M{i}" for i in range(14)], series_values=list(range(14)))
    assert [p["label"] for p in many["series"]] == [f"M{i}" for i in range(2, 14)]
    assert len(rc.build_op("typed_number", slide=2, name="Sales", unit="money", series_labels=["A", "", "C"], series_values=[1, 2, 3])["series"]) == 2


def test_months_and_figures_that_dont_pair_up_are_refused_before_anything_is_sent(monkeypatch):
    calls = _capture(monkeypatch)
    op = rc.build_op("typed_number", slide=2, name="Sales by month", unit="money", quote="4,100 then 5,200", series_labels=["Aug 2026", "Sep 2026", "Oct 2026"], series_values=[4100, 5200])
    out = rc.revise({"ctxToken": "tok"}, op, "", 3)
    assert out["code"] == "series_mismatch"
    assert calls == []
    # A quote of 12 months said in one message fits.
    said = "Sales were " + ", ".join(f"£4,{i:03d} in month {i + 1} of 2026" for i in range(12))
    assert len(said) > 200
    assert rc.build_op("typed_number", slide=2, name="Sales", value=1, unit="money", quote=said)["quote"] == said


def test_tool_wanted_keeps_the_persons_words_and_never_sends_a_key(monkeypatch):
    op = rc.build_op("tool_wanted", slide=5, evidence="Recurring revenue", tool=" Paddle ", value=3)
    assert op == {"change": "tool_wanted", "slide": 5, "evidence": "recurring_revenue", "tool": "Paddle"}
    calls = _capture(monkeypatch)
    rc.revise({"ctxToken": "tok", "raiseDocId": "rd_abcdefghij12"}, op, version=4)
    assert calls[0]["payload"]["ops"] == [op]
    _no_call(monkeypatch)
    for key in ("sk_live_51Habc", "rk_test_x", "abcdefghijklmnopqrstuvwxyz0123"):
        out = rc.revise({"ctxToken": "tok"}, rc.build_op("tool_wanted", slide=5, evidence="recurring_revenue", tool=key), version=4)
        assert out["status"] == "error" and out["code"] == "looks_like_key", key
    assert not rc.looks_like_key("Lemon Squeezy, then a spreadsheet") and not rc.looks_like_key("risk_free accounts")


def test_get_raise_evidence_asks_for_the_kind_the_route_names(monkeypatch):
    calls = _capture(monkeypatch, body={"outline": "investor_seed", "ready": [], "toAdd": [{"key": "recurring_revenue", "link": "/admin/account/connections/stripe"}], "note": "Say what is ready."})
    out = rc.evidence({"ctxToken": "tok"}, "investor_seed")
    assert out == {"status": "success", "outline": "investor_seed", "ready": [], "toAdd": [{"key": "recurring_revenue", "link": "/admin/account/connections/stripe"}], "note": "Say what is ready."}
    rc.evidence({"ctxToken": "tok"}, "Pre-seed")
    rc.evidence({"ctxToken": "tok"}, "lender")
    assert [c["url"] for c in calls] == [
        "https://app.example.com/api/agent/raise/docs?evidence=investor_seed",
        "https://app.example.com/api/agent/raise/docs?evidence=investor_pre_seed",
        "https://app.example.com/api/agent/raise/docs?evidence=lender_loan",
    ]
    assert all(c["method"] == "GET" and c["payload"] is None and c["token"] == "tok" for c in calls)


def test_get_raise_evidence_passes_the_note_when_it_is_off_and_asks_which_kind(monkeypatch):
    _capture(monkeypatch, body={"evidence": None, "note": "What investors and lenders look for isn't on here."})
    assert rc.evidence({"ctxToken": "tok"}, "seed") == {"status": "success", "evidence": None, "note": "What investors and lenders look for isn't on here."}
    _no_call(monkeypatch)
    assert rc.evidence({"ctxToken": "tok"}, "a series B")["status"] == "needs_kind"
    assert rc.evidence({}, "seed")["status"] == "unavailable"


def test_a_missing_currency_and_a_month_not_in_their_words_become_plain_messages(monkeypatch):
    _capture(monkeypatch, status=422, body={"error": "currency_needed", "issues": ["ops.0.currency: say which currency: GBP, USD or EUR"]})
    out = rc.revise({"ctxToken": "tok"}, {"change": "typed_number", "slide": 4}, version=2)
    assert out["message"] == "Which currency is that amount in? Ask the person, then pass it: ops.0.currency: say which currency: GBP, USD or EUR"
    # The server names the currencies this deck takes, so the words never go stale when more are on.
    _capture(monkeypatch, status=422, body={"error": "currency_needed", "issues": ["ops.0.currency: say which currency: GBP, USD, EUR, CAD, AUD, NZD, INR or SGD"]})
    out = rc.revise({"ctxToken": "tok"}, {"change": "typed_number", "slide": 4}, version=2)
    assert out["message"].endswith("say which currency: GBP, USD, EUR, CAD, AUD, NZD, INR or SGD")
    _capture(monkeypatch, status=422, body={"error": "currency_not_offered", "issues": ["ops.0.currency: amounts here can't be in CAD: use GBP, USD or EUR"]})
    out = rc.revise({"ctxToken": "tok"}, {"change": "typed_number", "slide": 4}, version=2)
    assert out["message"] == "This deck can't show that currency. Ask the person for the amount in one it can, then pass it: ops.0.currency: amounts here can't be in CAD: use GBP, USD or EUR"
    _capture(monkeypatch, status=422, body={"error": "quote_mismatch", "issues": ["ops.0.series: the number 5900 in the months isn't in what the person said"]})
    out = rc.revise({"ctxToken": "tok"}, {"change": "typed_number", "slide": 4}, version=2)
    assert out["message"].startswith("That number isn't in what the person said.") and "5900" in out["message"]
    _capture(monkeypatch, status=503, body={"error": "unreadable"})
    assert rc.evidence({"ctxToken": "tok"}, "seed")["message"] == "I couldn't read the brand's numbers just now. Please try again."


# ----- Investor updates ---------------------------------------------------------------------------


def test_update_tools_send_their_canvas_kind_and_never_a_send(monkeypatch):
    calls = []

    def fake(method, url, token, payload=None):
        calls.append((method, url, payload))
        if method == "GET":
            return 200, json.dumps({"update": {"id": "ru_aaaaaaaaaaaa", "version": 2}, "note": "n"})
        return 200, json.dumps({"ok": True, "id": "ru_aaaaaaaaaaaa", "url": "/admin/raise/updates/ru_aaaaaaaaaaaa", "summary": "Saved.", "card": {"stats": [{"label": "version", "value": 3}]}})

    monkeypatch.setattr(rc, "_request", fake)
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example")
    state = {"ctxToken": "tok"}
    out = rc.draft_update(state, "We shipped sharing.")
    assert out["status"] == "success" and out["updateId"] == "ru_aaaaaaaaaaaa" and out["version"] == 3
    assert calls[-1][2] == {"kind": "raise_update", "action": "save_draft", "mode": "draft", "brief": "We shipped sharing."}
    got = rc.get_update(state, "ru_aaaaaaaaaaaa")
    assert got["status"] == "success" and calls[-1][1] == "https://app.example/api/agent/raise/updates?updateId=ru_aaaaaaaaaaaa"
    rc.get_update(state, "not-an-id")
    assert calls[-1][1] == "https://app.example/api/agent/raise/updates"
    rc.revise_update(state, 2, "ru_aaaaaaaaaaaa", intro="New opening.", wins=[" One ", "", "Two"])
    assert calls[-1][2] == {
        "kind": "raise_update",
        "action": "save_draft",
        "mode": "revise",
        "baseVersion": 2,
        "scope": {"kind": "raise_update", "updateId": "ru_aaaaaaaaaaaa"},
        "intro": "New opening.",
        "wins": ["One", "Two"],
    }
    assert all("send" not in str(c[1]) for c in calls)


def test_update_revise_needs_a_version_and_explains_terms(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example")
    assert rc.revise_update({"ctxToken": "tok"}, 0)["status"] == "needs_version"
    monkeypatch.setattr(rc, "_request", lambda *a, **k: (422, json.dumps({"error": "terms", "issues": ["Closing at a $8m cap."]})))
    out = rc.revise_update({"ctxToken": "tok"}, 2, intro="Closing at a $8m cap.")
    assert out["status"] == "error" and out["code"] == "terms" and "never offer shares or terms" in out["message"]
    assert "I didn't save that" in out["message"] and "left that out" not in out["message"]


def test_update_errors_speak_of_updates_never_decks(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example")
    state = {"ctxToken": "tok"}
    answers = {
        "unavailable": (503, {"error": "unavailable"}),
        "missing_route": (404, {}),
        "update_not_found": (404, {"error": "update_not_found"}),
        "not_included": (403, {"error": "not_included"}),
        "rate_limited": (429, {"error": "rate_limited"}),
        "stale_version": (409, {"error": "stale_version"}),
        "forbidden": (403, {"error": "forbidden"}),
        "figures": (422, {"error": "figures", "issues": ["We grew to 41 customers."]}),
    }
    seen = {}
    for name, (code, body) in answers.items():
        monkeypatch.setattr(rc, "_request", lambda *a, _c=code, _b=body, **k: (_c, json.dumps(_b)))
        seen[name] = rc.get_update(state, "ru_aaaaaaaaaaaa") if name in ("unavailable", "missing_route", "update_not_found") else rc.draft_update(state, "x") if name in ("not_included", "rate_limited", "forbidden") else rc.revise_update(state, 2, intro="We grew to 41 customers.")
    for name, out in seen.items():
        assert out["status"] == "error", name
        assert "deck" not in out["message"].lower(), (name, out["message"])
    assert seen["unavailable"]["message"] == "Investor updates from chat aren't switched on in this environment yet."
    assert seen["missing_route"]["message"] == seen["unavailable"]["message"]
    assert seen["update_not_found"]["message"].startswith("I couldn't find that update")
    assert "Raise kit isn't included" in seen["not_included"]["message"]
    assert "updates" in seen["rate_limited"]["message"]
    assert "this update" in seen["stale_version"]["message"]
    assert "figures" in seen["figures"]["message"] and "We grew to 41 customers." in seen["figures"]["message"]


def test_update_tools_without_a_session_say_updates():
    assert rc.get_update({}, "")["message"] == "Investor updates from chat aren't available in this session yet."
    assert rc.draft_update({}, "")["status"] == "unavailable"


# ----- What investors said (RAISE_REASONS_ENABLED) ------------------------------------------------


def test_build_op_makes_a_look_change():
    from root_agent_pkg.sub_agents.raise_ops.tools import raise_client as c

    assert c.build_op("look", look=" Clean ") == {"change": "look", "look": "clean"}


def test_copy_for_fund_needs_a_fund_and_a_deck_and_posts_copy(monkeypatch):
    from root_agent_pkg.sub_agents.raise_ops.tools import raise_client as c

    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.test")
    state = {"ctxToken": "tok"}
    assert c.copy_for_fund(state, "")["status"] == "needs_fund"
    assert c.copy_for_fund(state, "Meadow", "nope")["status"] == "needs_deck"
    sent = {}

    def fake(method, url, token, payload=None):
        sent.update({"method": method, "url": url, "payload": payload})
        return 200, '{"ok": true, "id": "rd_bbbbbbbbbbbb", "card": {"stats": [{"label": "version", "value": 1}]}, "summary": "Made."}'

    monkeypatch.setattr(c, "_request", fake)
    out = c.copy_for_fund(state, "Meadow Seed Fund", "rd_aaaaaaaaaaaa", "co_0123456789abcdef")
    assert sent["payload"] == {"kind": "raise_deck", "action": "save_draft", "mode": "copy", "fund": "Meadow Seed Fund", "scope": {"kind": "raise_deck", "docId": "rd_aaaaaaaaaaaa"}, "companyId": "co_0123456789abcdef"}
    assert out["status"] == "success"


def test_faq_adds_questions_only_and_answers_by_id(monkeypatch):
    from root_agent_pkg.sub_agents.raise_ops.tools import raise_client as c

    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.test")
    state = {"ctxToken": "tok"}
    assert c.add_faq(state, [])["status"] == "needs_questions"
    assert c.answer_faq(state, "bad", "x")["status"] == "needs_question"
    calls = []

    def fake(method, url, token, payload=None):
        calls.append((method, url, payload))
        return 200, '{"questions": []}'

    monkeypatch.setattr(c, "_request", fake)
    c.add_faq(state, ["Why now? jo@example.com", " "])
    assert calls[-1] == ("POST", "https://app.example.test/api/agent/raise/faq", {"op": "add", "questions": ["Why now?"]})
    c.answer_faq(state, "fq_abcdefgh", "Clinics moved online.")
    assert calls[-1][2] == {"op": "answer", "id": "fq_abcdefgh", "answer": "Clinics moved online."}
    assert c.get_faq(state)["status"] == "success"


def test_faq_errors_name_the_faq(monkeypatch):
    from root_agent_pkg.sub_agents.raise_ops.tools import raise_client as c

    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.test")
    state = {"ctxToken": "tok"}
    cases = [
        (403, {"error": "forbidden"}, "Only an admin can add questions to the FAQ or answer them."),
        (403, {"error": "not_included"}, "The Raise kit isn't included in this brand's plan."),
        (404, {"error": "question_not_found"}, "I couldn't find that question. I'll read the FAQ again with get_raise_faq."),
        (400, {"error": "figures"}, "I didn't save that answer: it has a figure the brand's decks don't show. Use only the deck's numbers, or leave the figure out"),
        (400, {"error": "dashes"}, "I didn't save that answer: it uses a dash as punctuation. Write it again without one"),
        (503, {"error": "unavailable"}, "What investors said isn't switched on in this environment yet."),
    ]
    for status, body, message in cases:
        monkeypatch.setattr(c, "_request", lambda *a, _s=status, _b=body, **k: (_s, json.dumps(_b)))
        assert c.answer_faq(state, "fq_abcdefgh", "An answer.")["message"] == message, body


# ----- The cap table check's own refusals (src/lib/raise/capTableMatch.ts) ------------------------

CAP_ISSUE = "slides.3.headline: That number matches a figure in your cap table from Carta."


def _cap_answers(monkeypatch, status, code, issue=CAP_ISSUE):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.test")
    monkeypatch.setattr(rc, "_request", lambda *a, **k: (status, json.dumps({"error": code, "issues": [issue]})))


def test_a_deck_refused_by_the_cap_table_check_says_why_in_true_words(monkeypatch):
    for code, start in (
        ("cap_table", "I didn't save that: a number in it matches a figure in the brand's cap table, and cap table figures stay out of decks. Take that number out"),
        ("cap_unchecked", "I didn't save that: its numbers couldn't be checked against the brand's cap table"),
        ("cap_readers_only", "I didn't save that: only someone who can read the brand's cap table can have me write numbers like this here. Take the number out, or ask an admin"),
    ):
        _cap_answers(monkeypatch, 422, code)
        out = rc.copy_for_fund({"ctxToken": "tok"}, "Example Fund", doc_id="rd_aaaaaaaaaaaa")
        assert out["status"] == "error" and out["code"] == code
        assert out["message"] == f"{start}: {CAP_ISSUE}"
        assert "missing something" not in out["message"] and "wasn't valid" not in out["message"]


def test_an_faq_answer_refused_by_the_cap_table_check_never_blames_the_decks(monkeypatch):
    for code in ("cap_table", "cap_unchecked", "cap_readers_only"):
        _cap_answers(monkeypatch, 400, code, "answer: That number matches a figure in your cap table from Carta.")
        out = rc.answer_faq({"ctxToken": "tok"}, "fq_abcdefgh", "An answer.")
        assert out["code"] == code and out["message"].startswith(rc._FAQ_ERRORS[code])
        assert "cap table" in out["message"] and "decks don't show" not in out["message"]
    assert "stay out of the FAQ" in rc._FAQ_ERRORS["cap_table"]


def test_a_room_answer_refused_by_the_cap_table_check_never_blames_the_decks(monkeypatch):
    for code in ("cap_table", "cap_unchecked", "cap_readers_only"):
        _cap_answers(monkeypatch, 400, code, "answer: That number matches a figure in your cap table from Carta.")
        out = rc.draft_room_answer({"ctxToken": "tok", "raiseRoomQuestions": "1"}, "rqn_abcdefgh12345678", "We sell to clinics.")
        assert out["code"] == code and out["message"].startswith(rc._ROOM_ERRORS[code])
        assert "decks don't show" not in out["message"]
    assert rc._ROOM_ERRORS["cap_table"].startswith("I didn't save that answer: a number in it matches")


def test_an_update_refused_by_the_cap_table_check_never_says_to_type_the_figure_in(monkeypatch):
    for code in ("cap_table", "cap_unchecked", "cap_readers_only"):
        _cap_answers(monkeypatch, 422, code, "hard.1: That number matches a figure in your cap table from Carta.")
        out = rc.revise_update({"ctxToken": "tok"}, 2, intro="We closed our round.")
        assert out["code"] == code and out["message"].startswith(rc._UPDATE_ERRORS[code])
        assert "type it as a number" not in out["message"]
    assert "stay out of updates" in rc._UPDATE_ERRORS["cap_table"]


# ----- The cap table check's notice: the write went through unchecked, so Vizzy tells the person ----

CAP_NOTICE = "We couldn't check the numbers against your cap table in Carta just now, so this went through unchecked. Check any figures before you share it."


def test_a_write_that_went_through_unchecked_carries_the_apps_words_for_vizzy_to_relay(monkeypatch):
    monkeypatch.setenv("CANVAS_CALLBACK_URL", "https://app.example.test")
    card = {"kind": "raise_deck", "id": "rd_aaaaaaaaaaaa", "stats": [{"label": "version", "value": 2}], "unchecked": CAP_NOTICE}
    deck = {"ok": True, "id": "rd_aaaaaaaaaaaa", "url": "/admin/raise/rd_aaaaaaaaaaaa", "card": card, "warnings": [CAP_NOTICE], "summary": f"Copied. {CAP_NOTICE}", "capNotice": CAP_NOTICE}
    update = {**deck, "id": "upd_aaaaaaaaaaaa", "card": {**card, "kind": "raise_update"}}
    cases = [
        (deck, lambda: rc.copy_for_fund({"ctxToken": "tok"}, "Example Fund", doc_id="rd_aaaaaaaaaaaa")),
        (update, lambda: rc.revise_update({"ctxToken": "tok"}, 2, intro="We closed our round.")),
        ({"draft": {"id": "fq_abcdefgh", "answer": "An answer."}, "questions": [], "capNotice": CAP_NOTICE}, lambda: rc.answer_faq({"ctxToken": "tok"}, "fq_abcdefgh", "An answer.")),
        ({"questions": [], "added": 1, "capNotice": CAP_NOTICE}, lambda: rc.add_faq({"ctxToken": "tok"}, ["Was the round led by a fund?"])),
        ({"draft": {"id": "rqn_abcdefgh12345678", "answer": "We sell to clinics."}, "gaps": 0, "note": "Drafted.", "capNotice": CAP_NOTICE}, lambda: rc.draft_room_answer({"ctxToken": "tok", "raiseRoomQuestions": "1"}, "rqn_abcdefgh12345678", "We sell to clinics.")),
    ]
    for body, call in cases:
        monkeypatch.setattr(rc, "_request", lambda *a, _b=body, **k: (200, json.dumps(_b)))
        out = call()
        assert out.get("capNotice") == CAP_NOTICE, body
        # Read whole: no notice.
        plain = {k: v for k, v in body.items() if k != "capNotice"}
        monkeypatch.setattr(rc, "_request", lambda *a, _b=plain, **k: (200, json.dumps(_b)))
        assert "capNotice" not in call(), plain
    # Only a string, cut to a sane length.
    assert rc._cap_notice({"capNotice": 42}) == {} and rc._cap_notice({"capNotice": "  "}) == {}
    assert len(rc._cap_notice({"capNotice": "n" * 900})["capNotice"]) == 300

