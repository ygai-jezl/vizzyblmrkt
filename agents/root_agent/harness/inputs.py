"""The inputs: what went into one Vizzy answer, as hashes only (the app's STAMP_INPUTS_ENABLED).

The Python side of src/lib/agents/inputs.ts. The app keeps the ids in the brand's own region and
sends Vizzy only their hashes, each 12 hex digits:

- a covered `/api/agent/*` reply (business profile, brand notes, context pack, image style) carries
  `packPart`, the hash of the refs it read. collect_inputs (harness/turn_stamp.py) takes it off
  before the model sees the reply, and notes it for this turn;
- a reply with no part counts as `t:<tool>#<h6>` (tool_token), a hash of what the model read, so a
  later read can tell same from changed. A cached profile block whose view came with no part counts
  the same way, as `t:profile_block#<h6>` of its words (block_token);
- the chat's envelope carries `packEnv`, the hash of what the envelope itself carried. Only this
  turn's envelope counts: apply_context_envelope keeps it in temp state for this invocation.

The stamp then names the pack of inputs in force at each model call (pack_hash over the envelope's
part and the sorted tokens), and its tokens as `parts` the first time that pack shows in the turn.
The app works the pack out again from its own envelope part and those tokens before keeping it.

Pure, standard library only and with no relative import, so it can be loaded by file on its own,
as agents/evals loads version.py. Both sides test the same examples
(tests/data/inputs.golden.json).
"""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any, Dict, Iterable, List, Mapping, Optional, Tuple

#: The kinds a ref may be (INPUT_KINDS in src/lib/agents/inputs.ts), in the same order.
INPUT_KINDS = ("env", "r", "bp", "bf", "note", "lv", "ll", "q", "sub", "map", "hit", "cl", "know", "proof", "fig", "skill")

#: Characters in one ref; anything longer is kept as a hash.
REF_CHARS = 80
#: Refs in one part.
PART_REFS_MAX = 200
#: Part tokens on one stamp (STAMP_PARTS_MAX in version.py and src/lib/types/vizzyTrace.ts).
PARTS_MAX = 32

#: A part or pack hash, and a part token, as the app accepts them (src/lib/types/vizzyTrace.ts).
PART_RE = re.compile(r"^[0-9a-f]{12}$")
PART_TOKEN_RE = re.compile(r"^(?:[0-9a-f]{12}|t:[a-z][a-z0-9_]{0,63}#[0-9a-f]{6})$")
TOOL_NAME_RE = re.compile(r"^[a-z][a-z0-9_]{0,63}$")

#: The name a profile block with no part goes by in its token (callbacks/business_profile.py).
PROFILE_BLOCK_NAME = "profile_block"

#: The reply key a covered route adds, and the envelope key the chat route adds.
PACK_PART_KEY = "packPart"
PACK_ENV_KEY = "packEnv"

#: Temp state (never saved with the session), each keyed by invocation id so only this turn counts:
#: {invocation id: {function call id: token}}, {invocation id: packEnv} and {invocation id: {pack: 1}}.
TEMP_INPUTS = "temp:vizzy_inputs"
TEMP_PACK_ENV = "temp:vizzy_pack_env"
TEMP_PACKS = "temp:vizzy_packs"

_SEP = "\x1f"
_REF_RE = re.compile(r"([a-z]+):([\x21-\x7e]+)")
_ENVELOPE_SKIP = frozenset(("tenantId", "userId", "region", "traceId", "ctxToken", PACK_ENV_KEY))
_ENVELOPE_PERSON = frozenset(("personId",))
_ENVELOPE_WORDS = frozenset(("page",))
_ENVELOPE_KEY_RE = re.compile(r"[A-Za-z][A-Za-z0-9]{0,31}")
_PLAIN_VALUE_RE = re.compile(r"[A-Za-z0-9_.-]{1,64}")


def h12(text: str) -> str:
    """The first 12 hex of the sha256 of some text, as UTF-8."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]


def is_h12(value: Any) -> bool:
    """A part or pack hash: 12 lower case hex digits."""
    return isinstance(value, str) and PART_RE.fullmatch(value) is not None


def _js_string(value: Any) -> str:
    """A value as JavaScript's String() writes it, for the ids and versions the app has."""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def input_ref(kind: str, id_: Any, ver: Any = None) -> Optional[str]:
    """One ref, `kind:id` or `kind:id@ver`; None with no id. One that is too long, or holds anything
    but printable ASCII with no space, is kept as `kind:#<hash of the whole ref>`, never cut."""
    i = "" if id_ is None else _js_string(id_)
    if not i:
        return None
    v = "" if ver is None or ver == "" else f"@{_js_string(ver)}"
    raw = f"{kind}:{i}{v}"
    return raw if len(raw) <= REF_CHARS and _REF_RE.fullmatch(raw) else f"{kind}:#{h12(raw)}"


def hashed_ref(kind: str, *parts: Optional[str]) -> str:
    """A ref for something with no id: its parts hashed together, never kept."""
    return f"{kind}:{h12(_SEP.join('' if p is None else p for p in parts))}"


def _sorted_unique(items: Iterable[str]) -> List[str]:
    """Sorted, each once. Refs and tokens are ASCII, so this is the same order as the app's."""
    return sorted(set(items))


def part_hash(refs: Iterable[str]) -> str:
    """A part's hash, from its refs."""
    return h12(_SEP.join(["ip1", *_sorted_unique(refs)]))


def pack_hash(env: str, tokens: Iterable[str]) -> str:
    """A pack's hash, from the envelope's part and the part tokens."""
    return h12(_SEP.join(["pack1", f"e:{env}", *_sorted_unique(tokens)]))


def part_of(refs: Iterable[Any]) -> Tuple[List[str], str, int]:
    """Refs as one part: (refs kept, its hash, refs left out). Each ref once, any that isn't a ref of
    a known kind dropped, sorted, at most PART_REFS_MAX with a reply's `r:` hash always kept."""
    valid = _sorted_unique(
        r for r in refs
        if isinstance(r, str) and len(r) <= REF_CHARS and _REF_RE.fullmatch(r) and r.split(":", 1)[0] in INPUT_KINDS
    )
    replies = [r for r in valid if r.startswith("r:")]
    kept = _sorted_unique([*replies, *(r for r in valid if not r.startswith("r:"))][:PART_REFS_MAX])
    return kept, part_hash(kept), len(valid) - len(kept)


def envelope_refs(payload: Mapping[str, Any], mode: Optional[str]) -> List[str]:
    """The refs of what an envelope carries (envelopeRefs in src/lib/agents/inputs.ts): every key but
    the brand's, the person's, the region, the trace id, the token and packEnv; empty values left
    out; a person in view as present only; the page, and any value that isn't a plain id, as a hash."""
    refs: List[Optional[str]] = []
    for key, value in payload.items():
        if key in _ENVELOPE_SKIP or not isinstance(key, str) or not _ENVELOPE_KEY_RE.fullmatch(key):
            continue
        if not isinstance(value, str) or value == "":
            continue
        if key in _ENVELOPE_PERSON:
            refs.append(input_ref("env", f"{key}=1"))
        elif key in _ENVELOPE_WORDS or not _PLAIN_VALUE_RE.fullmatch(value):
            refs.append(input_ref("env", f"{key}=#{h12(value)}"))
        else:
            refs.append(input_ref("env", f"{key}={value}"))
    if mode and isinstance(mode, str) and _PLAIN_VALUE_RE.fullmatch(mode):
        refs.append(input_ref("env", f"mode={mode}"))
    return _sorted_unique(r for r in refs if r is not None)


def pack_env_of(envelope: Any) -> Optional[str]:
    """This turn's packEnv, from its envelope: 12 hex, or None."""
    if not isinstance(envelope, Mapping):
        return None
    value = envelope.get(PACK_ENV_KEY)
    return value if is_h12(value) else None


def tool_token(name: Any, reply: Any) -> Optional[str]:
    """`t:<tool>#<h6>` for a reply with no part: the first 6 hex of the sha256 of its JSON with sorted
    keys and no packPart. None for a name the app wouldn't accept or a reply that isn't a dict."""
    if not isinstance(name, str) or not TOOL_NAME_RE.fullmatch(name) or not isinstance(reply, Mapping):
        return None
    body = {k: v for k, v in reply.items() if k != PACK_PART_KEY}
    text = json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    return f"t:{name}#{hashlib.sha256(text.encode('utf-8')).hexdigest()[:6]}"


def block_token(name: Any, text: Any) -> Optional[str]:
    """`t:<name>#<h6>` for words the model read that came with no part: the first 6 hex of the sha256
    of the text. None for a name the app wouldn't accept, or no text."""
    if not isinstance(name, str) or not TOOL_NAME_RE.fullmatch(name) or not isinstance(text, str) or not text:
        return None
    return f"t:{name}#{hashlib.sha256(text.encode('utf-8')).hexdigest()[:6]}"


def _of(value: Any, invocation_id: Any) -> Any:
    """This invocation's entry in a temp value keyed by invocation id, or None."""
    return value.get(str(invocation_id)) if isinstance(value, Mapping) else None


def turn_pack_env(state_value: Any, invocation_id: Any) -> Optional[str]:
    """This turn's packEnv from temp state: only the one this invocation's envelope carried."""
    env = _of(state_value, invocation_id)
    return env if is_h12(env) else None


def turn_tokens(state_value: Any, invocation_id: Any) -> List[str]:
    """The part tokens this turn's replies gave so far, sorted, each once."""
    calls = _of(state_value, invocation_id)
    if not isinstance(calls, Mapping):
        return []
    return _sorted_unique(t for t in calls.values() if isinstance(t, str) and PART_TOKEN_RE.fullmatch(t))


def with_token(state_value: Any, invocation_id: Any, call_id: Any, token: str) -> Dict[str, Dict[str, str]]:
    """A new temp:vizzy_inputs value with one more reply's token, under its own call id, so replies
    that finish out of order, whose state ADK merges key by key, each keep theirs."""
    calls = _of(state_value, invocation_id)
    kept = {str(k): v for k, v in calls.items() if isinstance(v, str)} if isinstance(calls, Mapping) else {}
    kept[str(call_id) if call_id else f"n{len(kept)}"] = token
    return {str(invocation_id): kept}


def seen_packs(state_value: Any, invocation_id: Any) -> List[str]:
    """The packs this turn's stamps already named."""
    packs = _of(state_value, invocation_id)
    return [p for p in packs if is_h12(p)] if isinstance(packs, Mapping) else []


def with_pack(state_value: Any, invocation_id: Any, pack: str) -> Dict[str, Dict[str, int]]:
    """A new temp:vizzy_packs value with one more pack this turn's stamps named."""
    return {str(invocation_id): {**{p: 1 for p in seen_packs(state_value, invocation_id)}, pack: 1}}


def stamp_inputs(env: str, tokens: Iterable[str], seen: Iterable[str]) -> Tuple[str, Optional[List[str]]]:
    """(the pack, its parts or None) for one stamp: the parts go only the first time the pack shows
    in a turn, and only when there are some and at most PARTS_MAX (past it the app counts over)."""
    kept = _sorted_unique(t for t in tokens if isinstance(t, str) and PART_TOKEN_RE.fullmatch(t))
    pack = pack_hash(env, kept)
    parts = kept if pack not in set(seen) and 0 < len(kept) <= PARTS_MAX else None
    return pack, parts
