"""The test set's own tests: no model, no network.

- The runner (agents/evals) and Vizzy's package (agents) are put on the path, as run.py does.
- Every test runs behind a guard that lets a socket connect only to 127.0.0.1, where the fixture
  server listens, and records any other attempt, so a test fails loudly if anything reaches out.
- `scripted` gives Vizzy's agents a scripted model (a BaseLlm subclass with set replies), and
  `fake_judge` a judge that answers each rubric from a rule.
"""

from __future__ import annotations

import socket
import sys
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

import pytest

EVALS = Path(__file__).resolve().parents[1]
for p in (EVALS, EVALS.parent):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

FIXTURE_SETS = Path(__file__).resolve().parent / "fixtures" / "sets"

#: Hosts a socket tried to reach other than the fixture server, across the test.
REACHED: List[Any] = []


@pytest.fixture(autouse=True)
def no_network(monkeypatch: pytest.MonkeyPatch):
    """Only 127.0.0.1: anything else is recorded and refused."""
    REACHED.clear()
    real_connect = socket.socket.connect

    def guarded(self: socket.socket, address: Any) -> Any:
        host = address[0] if isinstance(address, tuple) else address
        if host not in ("127.0.0.1", "localhost", "::1"):
            REACHED.append(address)
            raise OSError(f"no network in the test set's tests: {address!r}")
        return real_connect(self, address)

    real_getaddrinfo = socket.getaddrinfo

    def guarded_getaddrinfo(host: Any, *args: Any, **kwargs: Any) -> Any:
        if host not in ("127.0.0.1", "localhost", "::1", None):
            REACHED.append(host)
            raise OSError(f"no network in the test set's tests: {host!r}")
        return real_getaddrinfo(host, *args, **kwargs)

    monkeypatch.setattr(socket.socket, "connect", guarded)
    monkeypatch.setattr(socket, "getaddrinfo", guarded_getaddrinfo)
    for name in ("GOOGLE_API_KEY", "GEMINI_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS", "YG_EVAL_ACCESS_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    yield REACHED
    assert REACHED == [], f"a test reached out: {REACHED}"


@pytest.fixture(scope="session")
def vizzy_module():
    from yg_eval import vizzy

    return vizzy.load()


def usage(prompt: int = 1200, output: int = 40, thoughts: int = 0, cached: int = 0) -> Any:
    from google.genai import types

    return types.GenerateContentResponseUsageMetadata(
        prompt_token_count=prompt, candidates_token_count=output, thoughts_token_count=thoughts, cached_content_token_count=cached
    )


def call(name: str, args: Optional[Dict[str, Any]] = None, meta: Any = None) -> Any:
    from google.adk.models.llm_response import LlmResponse
    from google.genai import types

    return LlmResponse(
        content=types.Content(role="model", parts=[types.Part(function_call=types.FunctionCall(name=name, args=args or {}))]),
        usage_metadata=meta or usage(),
    )


def calls(*pairs: Tuple[str, Dict[str, Any]]) -> Any:
    """One model response holding several function calls (parallel tool calls)."""
    from google.adk.models.llm_response import LlmResponse
    from google.genai import types

    parts = [types.Part(function_call=types.FunctionCall(name=n, args=a)) for n, a in pairs]
    return LlmResponse(content=types.Content(role="model", parts=parts), usage_metadata=usage())


def say(text: str, thought: Optional[str] = None, meta: Any = None) -> Any:
    from google.adk.models.llm_response import LlmResponse
    from google.genai import types

    parts = []
    if thought is not None:
        parts.append(types.Part(text=thought, thought=True))
    parts.append(types.Part(text=text))
    return LlmResponse(content=types.Content(role="model", parts=parts), usage_metadata=meta or usage(thoughts=25 if thought else 0))


def last_words(llm_request: Any) -> str:
    """The person's words in a request: the newest user text (Vizzy has taken the envelope off)."""
    for content in reversed(llm_request.contents or []):
        if content.role != "user":
            continue
        texts = [p.text for p in content.parts or [] if p.text]
        if texts:
            return texts[-1]
    return ""


#: Every request a scripted model was sent: (agent, words, request).
SEEN: List[Tuple[str, str, Any]] = []


def make_scripted(book: Dict[Tuple[str, str], List[Any]], fail: Optional[Callable[[str, str], bool]] = None) -> Callable[[str, str], Any]:
    """A model maker for vizzy.use_models: each agent answers from `book[(agent, words)]` in order,
    then "Done."; `fail(agent, words)` makes a call raise, as a model error would."""
    from google.adk.models.base_llm import BaseLlm
    from pydantic import ConfigDict

    class Scripted(BaseLlm):
        model_config = ConfigDict(arbitrary_types_allowed=True)
        agent: str
        book: Any
        fail: Any = None

        async def generate_content_async(self, llm_request: Any, stream: bool = False):  # type: ignore[override]
            words = last_words(llm_request)
            SEEN.append((self.agent, words, llm_request.model_copy(deep=True)))
            if self.fail is not None and self.fail(self.agent, words):
                raise RuntimeError("the scripted model is down")
            queue = self.book.get((self.agent, words))
            yield queue.pop(0) if queue else say("Done.")

    def make(agent: str, model: str) -> Any:
        return Scripted(model=model or "scripted", agent=agent, book=book, fail=fail)

    return make


@pytest.fixture
def scripted(vizzy_module):
    """Installs scripted models on all 5 agents for one test, and puts the real ones back."""
    from yg_eval import vizzy

    root = vizzy_module.root_agent
    holder: Dict[str, Any] = {}

    def install(book: Dict[Tuple[str, str], List[Any]], fail: Optional[Callable[[str, str], bool]] = None) -> None:
        SEEN.clear()
        # The first call hands back the real models: those are the ones put back.
        holder.setdefault("before", vizzy.use_models(root, make_scripted(book, fail)))

    yield install
    if "before" in holder:
        vizzy.restore_models(root, holder["before"])


def fake_judge(
    rule: Callable[[str], Optional[str]],
    delay: float = 0.0,
    seen: Optional[List[str]] = None,
    texts: Optional[List[str]] = None,
    meta: Any = None,
) -> Any:
    """A judge model: for each property in the prompt, `rule(property)` gives yes, no, or None to
    leave it out (an unreadable sample). `seen` keeps each prompt's properties, `texts` each whole
    prompt, and `meta` is each reply's usage (6,000 in and 600 out by default)."""
    import asyncio
    import re

    from google.adk.models.base_llm import BaseLlm
    from google.adk.models.llm_response import LlmResponse
    from google.genai import types
    from pydantic import ConfigDict

    class FakeJudge(BaseLlm):
        model_config = ConfigDict(arbitrary_types_allowed=True)

        async def generate_content_async(self, llm_request: Any, stream: bool = False):  # type: ignore[override]
            prompt = llm_request.contents[0].parts[0].text
            block = prompt.rsplit("<properties>", 1)[1].split("</properties>", 1)[0]
            props = [m.group(1).strip() for m in re.finditer(r"^\*\s+(.+)$", block, re.MULTILINE)]
            if seen is not None:
                seen.append(tuple(props))
            if texts is not None:
                texts.append(prompt)
            if delay:
                await asyncio.sleep(delay)
            lines = []
            for prop in props:
                verdict = rule(prop)
                if verdict is None:
                    continue
                lines.append(f"Property: {prop}\nEvidence: n/a\nRationale: scripted\nVerdict: {verdict}\n")
            yield LlmResponse(content=types.Content(role="model", parts=[types.Part(text="\n".join(lines))]), usage_metadata=meta or usage(6000, 600))

    return FakeJudge(model="fake-judge")
