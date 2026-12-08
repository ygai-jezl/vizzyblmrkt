"""The masker, on made-up chats holding every kind of leak, a real-shaped signed token included."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json

import pytest

from yg_eval import mask


def _signed_token() -> str:
    """Shaped as src/lib/canvas/auth.ts signs one: base64url claims, a dot, a base64url HMAC."""
    claims = {"tenantId": "ten_madeup", "region": "eu", "userId": "Xk3mQ9pL2vR8sT1uW4yZ6aB7cD5e", "role": "admin", "jti": "8e1ad6e8-afb0-4f3b-bb62-5102b5bcd7b2", "iat": 1765000000, "exp": 1765000900}
    payload = base64.urlsafe_b64encode(json.dumps(claims).encode()).rstrip(b"=").decode()
    sig = base64.urlsafe_b64encode(hmac.new(b"made-up-key", payload.encode(), hashlib.sha256).digest()).rstrip(b"=").decode()
    return f"{payload}.{sig}"


TOKEN = _signed_token()
ENVELOPE = (
    '[ctx:{"tenantId":"ten_madeup","userId":"Xk3mQ9pL2vR8sT1uW4yZ6aB7cD5e","region":"eu","traceId":"tr_9f8e7d6c5b4a",'
    f'"ctxToken":"{TOKEN}","page":"Lifecycle"}}] [mode:thinking] '
)
CHAT = {
    "id": "session-1",
    "userId": "ten_madeup_Xk3mQ9pL2vR8sT1uW4yZ6aB7cD5e",
    "state": {"ctxToken": TOKEN, "tenantId": "ten_madeup", "profileRev": "31"},
    "events": [
        {
            "author": "user",
            "timestamp": 1765000001.5,
            "content": {"role": "user", "parts": [{"text": ENVELOPE + "Add Dana Reyes, dana.reyes@mail.invalid, +44 7700 900123, linkedin.com/in/dana-reyes-12345"}]},
        },
        {
            "author": "vizzybl_marketing_root",
            "custom_metadata": {"vizzy": {"vz": "3fa91c"}},
            "content": {"role": "model", "parts": [
                {"text": "thinking about it", "thought": True},
                {"function_call": {"name": "new_person_propose", "args": {"email": "dana.reyes@mail.invalid", "name": "Dana Reyes", "linkedin": "https://www.linkedin.com/in/dana-reyes-12345"}}},
            ]},
        },
        {
            "author": "vizzybl_marketing_root",
            "content": {"role": "user", "parts": [{"function_response": {"name": "new_person_propose", "response": {
                "ok": True, "id": "card_1", "summary": "Dana Reyes is ready to add",
                "person": {"name": "Dana Reyes", "email": "dana.reyes@mail.invalid", "phone": "+44 7700 900123"},
                "link": "https://app.example.com/admin/review?token=abc123&card=card_1",
                "traceId": "tr_9f8e7d6c5b4a", "notes": "met at the expo",
            }}}]},
        },
        {
            "author": "vizzybl_marketing_root",
            "content": {"role": "model", "parts": [{"text": "Dana Reyes (dana.reyes@mail.invalid, 07700 900123) is on a card in Review. Trace 0f9e8d7c6b5a49382716051f2e3d4c5b, see https://x.com/danareyes."}]},
        },
    ],
}
ALLOW = {"new_person_propose": ["ok", "summary", "person.name", "person.email"]}


def test_a_chat_with_every_leak_comes_out_clean():
    out = mask.mask_export(CHAT, ALLOW)
    text = json.dumps(out)
    for leak in (TOKEN, "Xk3mQ9pL2vR8sT1uW4yZ6aB7cD5e", "tr_9f8e7d6c5b4a", "mail.invalid", "7700 900123", "linkedin.com", "dana-reyes",
                 "token=abc123", "ten_madeup", "0f9e8d7c6b5a49382716051f2e3d4c5b", "x.com/danareyes", "[ctx:", "[mode:", "session-1", "3fa91c",
                 "met at the expo", "thinking about it", "Dana", "Reyes"):
        assert leak not in text, leak
    first = out["events"][0]["content"]["parts"][0]["text"]
    assert first == "Add Robin Example, [email], [phone], [profile]"
    # The same person is the same made-up person everywhere.
    assert "Robin Example is ready to add" in text and "Robin Example ([email], [phone]) is on a card" in text
    mask.assert_clean(out)


def test_tool_replies_keep_only_allowed_fields_and_people_are_made_up():
    out = mask.mask_export(CHAT, ALLOW)
    reply = out["events"][2]["content"]["parts"][0]["function_response"]["response"]
    assert set(reply) == {"ok", "summary", "person"}
    assert reply["person"] == {"name": "Robin Example", "email": "robin@example.com"}
    call = out["events"][1]["content"]["parts"][0]["function_call"]
    assert call["args"]["email"].endswith("@example.com") and "linkedin" not in call["args"]
    # A tool with nothing allowed keeps nothing.
    assert mask.mask_export(CHAT, {})["events"][2]["content"]["parts"][0]["function_response"]["response"] == {}


@pytest.mark.parametrize(
    "left",
    [
        "[ctx:{}]",
        TOKEN,
        "evaltok.t-1.1.ab12cd34ef56",
        "write to dana@mail.invalid",
        "call +44 7700 900123",
        "call Jane on 07700900123",  # a phone with no separators
        "her mobile is 5551234567",
        "office (020)79460958",
        "see linkedin.com/in/someone",
        "https://app.example.com/a?token=x",
    ],
)
def test_assert_clean_fails_on_anything_left(left):
    with pytest.raises(mask.MaskError):
        mask.assert_clean({"events": [{"content": {"parts": [{"text": left}]}}]})


def test_made_up_addresses_and_plain_numbers_pass():
    mask.assert_clean({"text": "robin@example.com and sam@shop.test made 1,240 sales on 2026-12-08 for $3,400."})


@pytest.mark.parametrize("raw", ["07700900123", "5551234567", "+447700900123", "(020)79460958", "(020) 7946 0958", "555-123-4567"])
def test_a_phone_number_is_masked_with_or_without_separators(raw):
    assert mask.mask_text(f"call Jane on {raw} today") == "call Jane on [phone] today"


def test_phone_keys_go_wherever_they_are():
    chat = {"events": [{"author": "vizzybl_marketing_root", "content": {"role": "model", "parts": [{"function_call": {"name": "new_person_propose", "args": {
        "name": "Pat Doe", "mobile": "07700900123", "tel": "020 7946 0958", "telephone": "x", "phone_number": "x", "whatsapp": "x", "note": "call 5551234567",
    }}}]}}]}
    args = mask.mask_export(chat, {})["events"][0]["content"]["parts"][0]["function_call"]["args"]
    assert set(args) == {"name", "note"} and args["note"] == "call [phone]"


def test_long_numbers_that_are_not_phones_stay():
    # Grouped counts, amounts, ISO dates and ids longer than a phone are not phone numbers.
    text = "1,240,567,890 views, $1,250,000.00, on 2026-12-08, post 71234567890123456789"
    assert mask.mask_text(text) == text
